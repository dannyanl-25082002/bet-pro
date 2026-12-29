import { Router } from "express";
import { db, usersTable, eventsTable, userPaymentBalancesTable, depositsTable, withdrawalsTable, betsTable, betSelectionsTable, auditLogTable, settingsTable, transactionsTable, adminUserRolesTable, adminRolePermissionsTable, adminPermissionsTable } from "@workspace/db";
import { eq, desc, like, and, sql, or, ilike, inArray, getTableColumns, type SQL } from "drizzle-orm";
import { requireAdmin, requirePermission } from "../middlewares/auth.middleware";
import { hashPassword } from "../lib/auth";
import { writeAudit } from "../lib/audit";
import { createNotification } from "../lib/notifications";
import { parsePaging, escapeLike } from "../lib/paging";
import { parseRegistration, validatePassword } from "../lib/auth-validation";
import { DEFAULT_BETTING_SETTINGS, parseBettingSettings, parseStake } from "../lib/bet-rules";
import { getTransactionTotals, getPaymentBalances, settleBetFunding, type PaymentMethod, PAYMENT_METHODS } from "../lib/funds";
import { validateIdParam, cleanString } from "../lib/input";
import { recordFinancialOperation } from "../lib/financial-operations";
import { revokeAllSessions } from "../lib/sessions";

const router = Router();
const DEFAULT_FINANCIAL_RULES = { minDeposit: 200, minWithdrawal: 300, depositFeePercent: 10, withdrawalFeePercent: 30 };
async function readFinancialRules() {
  const [row] = await db.select({ value: settingsTable.value }).from(settingsTable).where(eq(settingsTable.key, "financial_rules")).limit(1);
  if (!row) return DEFAULT_FINANCIAL_RULES;
  try { const parsed = JSON.parse(row.value); return { ...DEFAULT_FINANCIAL_RULES, ...parsed }; }
  catch { return DEFAULT_FINANCIAL_RULES; }
}
router.param("id", validateIdParam);

// Permisos efectivos del administrador autenticado para filtrar la navegación del panel.
// La seguridad real sigue en cada endpoint protegido por requirePermission.
router.get("/access/permissions", requireAdmin, async (req, res) => {
  try {
    const rows = await db.select({ key: adminPermissionsTable.key })
      .from(adminUserRolesTable)
      .innerJoin(adminRolePermissionsTable, eq(adminUserRolesTable.roleId, adminRolePermissionsTable.roleId))
      .innerJoin(adminPermissionsTable, eq(adminRolePermissionsTable.permissionId, adminPermissionsTable.id))
      .where(eq(adminUserRolesTable.userId, req.userId!));
    return res.json({ permissions: [...new Set(rows.map(row => row.key))] });
  } catch (err) {
    req.log.error(err);
    return res.status(500).json({ error: "No se pudieron consultar los permisos administrativos" });
  }
});

function formatUser(u: typeof usersTable.$inferSelect) {
  return { id: u.id, name: u.name, username: u.username, email: u.email, phone: u.phone, role: u.role, status: u.status, balance: parseFloat(u.balance), retainedBalance: parseFloat(u.retainedBalance), emailVerified: Boolean(u.emailVerifiedAt), createdAt: u.createdAt };
}


/** Usuarios de una página de resultados (solo los necesarios, no toda la tabla). */
async function usersById(ids: number[]) {
  const unique = [...new Set(ids)];
  if (unique.length === 0) return new Map<number, ReturnType<typeof formatUser>>();
  const rows = await db.select().from(usersTable).where(inArray(usersTable.id, unique));
  return new Map(rows.map(u => [u.id, formatUser(u)] as const));
}

function isUniqueViolation(err: unknown): boolean {
  const e = err as { code?: string; cause?: { code?: string } } | null;
  return e?.code === "23505" || e?.cause?.code === "23505";
}

const defaultBettingSettings = DEFAULT_BETTING_SETTINGS;

// GET /api/admin/dashboard
router.get("/dashboard", requirePermission("dashboard.view"), async (req, res) => {
  try {
    const today = new Date(); today.setHours(0, 0, 0, 0);
    const todayStart = sql`${today.toISOString()}::timestamp`;
    // Todo se calcula en la base de datos: antes se cargaban todas las tablas en memoria.
    const result = await db.execute(sql`SELECT
      (SELECT count(*)::int FROM users) AS total_users,
      (SELECT count(*)::int FROM users WHERE status = 'active') AS active_users,
      (SELECT count(*)::int FROM users WHERE status = 'blocked') AS blocked_users,
      (SELECT COALESCE(SUM(amount), 0) FROM deposits WHERE status = 'approved') AS total_deposits,
      (SELECT COALESCE(SUM(amount), 0) FROM withdrawals WHERE status = 'completed') AS total_withdrawals,
      (SELECT count(*)::int FROM deposits WHERE status = 'pending') AS pending_deposits,
      (SELECT count(*)::int FROM withdrawals WHERE status = 'pending') AS pending_withdrawals,
      (SELECT count(*)::int FROM bets) AS total_bets,
      (SELECT count(*)::int FROM bets WHERE status = 'pending') AS pending_bets,
      (SELECT COALESCE(SUM(amount), 0) FROM bets WHERE status <> 'cancelled') AS total_bet_amount,
      (SELECT COALESCE(SUM(actual_win), 0) FROM bets WHERE status IN ('won','cashed_out')) AS total_win_paid,
      (SELECT COALESCE(SUM(amount), 0) FROM deposits WHERE status = 'approved' AND created_at >= ${todayStart}) AS today_deposits,
      (SELECT COALESCE(SUM(amount), 0) FROM withdrawals WHERE status = 'completed' AND created_at >= ${todayStart}) AS today_withdrawals`);
    const row = result.rows[0] as Record<string, unknown>;
    const money = (value: unknown) => Math.round(Number(value ?? 0) * 100) / 100;
    const recentAudit = await db.select().from(auditLogTable).orderBy(desc(auditLogTable.createdAt)).limit(10);

    return res.json({
      totalUsers: Number(row.total_users),
      activeUsers: Number(row.active_users),
      blockedUsers: Number(row.blocked_users),
      totalDeposits: money(row.total_deposits),
      totalWithdrawals: money(row.total_withdrawals),
      pendingDeposits: Number(row.pending_deposits),
      pendingWithdrawals: Number(row.pending_withdrawals),
      totalBets: Number(row.total_bets),
      pendingBets: Number(row.pending_bets),
      platformProfit: money(Number(row.total_bet_amount) - Number(row.total_win_paid)),
      todayDeposits: money(row.today_deposits),
      todayWithdrawals: money(row.today_withdrawals),
      recentActivity: recentAudit,
    });
  } catch (err) {
    req.log.error(err);
    return res.status(500).json({ error: "Error interno" });
  }
});

// GET /api/admin/users
router.get("/users", requirePermission("users.read"), async (req, res) => {
  try {
    const { search, status } = req.query;
    const { page, limit, offset } = parsePaging(req.query);
    const filters: SQL[] = [eq(usersTable.role, "user")];
    if (typeof search === "string" && search.trim()) {
      const pattern = `%${escapeLike(search.trim())}%`;
      filters.push(or(ilike(usersTable.name, pattern), ilike(usersTable.email, pattern), ilike(usersTable.username, pattern))!);
    }
    if (typeof status === "string" && status) {
      if (!["active", "blocked"].includes(status)) return res.status(400).json({ error: "Estado no válido" });
      filters.push(eq(usersTable.status, status as "active" | "blocked"));
    }
    const where = filters.length > 0 ? and(...filters) : undefined;
    const [{ count }] = await db.select({ count: sql<number>`count(*)::int` }).from(usersTable).where(where);
    const rows = await db.select().from(usersTable).where(where).orderBy(desc(usersTable.createdAt)).limit(limit).offset(offset);
    return res.json({ data: rows.map(formatUser), total: count, page, limit });
  } catch (err) {
    req.log.error(err);
    return res.status(500).json({ error: "Error interno" });
  }
});

// POST /api/admin/users
router.post("/users", requirePermission("users.manage"), async (req, res) => {
  try {
    const role = req.body?.role ?? "user";
    if (role !== "user") return res.status(403).json({ error: "La creación de administradores requiere el flujo exclusivo de superadministrador" });
    const parsed = parseRegistration({ ...req.body, acceptTerms: true });
    if (!parsed.ok) return res.status(400).json({ error: parsed.error });
    const { name, username, email, phone, password } = parsed.value;
    const duplicate = await db.select({ id: usersTable.id }).from(usersTable)
      .where(or(sql`lower(${usersTable.email}) = ${email}`, sql`lower(${usersTable.username}) = ${username.toLowerCase()}`)).limit(1);
    if (duplicate.length > 0) return res.status(409).json({ error: "El email o el nombre de usuario ya están registrados" });
    const passwordHash = await hashPassword(password);
    const user = await db.transaction(async (tx) => {
      const [created] = await tx.insert(usersTable).values({ name, username, email, phone, passwordHash, role, emailVerifiedAt: new Date() }).returning();
      await writeAudit(tx, { action: "create_user", entityType: "user", entityId: created.id, performedBy: req.userId!, details: `Usuario creado: ${email} (${role})` });
      return created;
    });
    return res.status(201).json(formatUser(user));
  } catch (err) {
    if (isUniqueViolation(err)) return res.status(409).json({ error: "El email o el nombre de usuario ya están registrados" });
    req.log.error(err);
    return res.status(500).json({ error: "Error interno" });
  }
});

// GET /api/admin/users/:id
router.get("/users/:id", requirePermission("users.read"), async (req, res) => {
  try {
    const userId = parseInt(req.params.id as string);
    const [user] = await db.select().from(usersTable).where(eq(usersTable.id, userId)).limit(1);
    if (!user) return res.status(404).json({ error: "Usuario no encontrado" });
    if (user.role === "admin") return res.status(403).json({ error: "Las cuentas administrativas solo se gestionan desde el módulo de superadministrador" });

    const { totalDeposited, totalWithdrawn, totalWon, totalLost } = await getTransactionTotals(userId);

    const recentBets = await db.select().from(betsTable).where(eq(betsTable.userId, userId)).orderBy(desc(betsTable.createdAt)).limit(5);
    const recentDeposits = await db.select().from(depositsTable).where(eq(depositsTable.userId, userId)).orderBy(desc(depositsTable.createdAt)).limit(5);
    const recentWithdrawals = await db.select().from(withdrawalsTable).where(eq(withdrawalsTable.userId, userId)).orderBy(desc(withdrawalsTable.createdAt)).limit(5);

    return res.json({
      ...formatUser(user),
      wallet: { userId: user.id, balance: parseFloat(user.balance), retainedBalance: parseFloat(user.retainedBalance), totalDeposited, totalWithdrawn, totalWon, totalLost },
      recentBets: recentBets.map(b => ({ ...b, amount: parseFloat(b.amount), potentialWin: parseFloat(b.potentialWin), totalOdds: parseFloat(b.totalOdds), actualWin: b.actualWin ? parseFloat(b.actualWin) : null })),
      recentDeposits: recentDeposits.map(d => ({ ...d, amount: parseFloat(d.amount), user: null })),
      recentWithdrawals: recentWithdrawals.map(w => ({ ...w, amount: parseFloat(w.amount), user: null })),
    });
  } catch (err) {
    req.log.error(err);
    return res.status(500).json({ error: "Error interno" });
  }
});

// PATCH /api/admin/users/:id
router.patch("/users/:id", requirePermission("users.manage"), async (req, res) => {
  try {
    const userId = parseInt(req.params.id as string);
    if (!Number.isInteger(userId)) return res.status(400).json({ error: "ID de usuario no válido" });
    const { name, phone, role, status } = req.body ?? {};
    if (role !== undefined) return res.status(403).json({ error: "Los privilegios administrativos no se modifican desde la gestión genérica de usuarios" });
    if (status !== undefined && status !== "active" && status !== "blocked") return res.status(400).json({ error: "Estado no válido" });
    if (name !== undefined && (typeof name !== "string" || name.trim().length < 2 || name.trim().length > 80)) return res.status(400).json({ error: "El nombre debe tener entre 2 y 80 caracteres" });
    if (phone !== undefined && (typeof phone !== "string" || !/^[+\d][\d\s-]{5,19}$/.test(phone.trim()))) return res.status(400).json({ error: "El teléfono no es válido" });

    const [target] = await db.select().from(usersTable).where(eq(usersTable.id, userId)).limit(1);
    if (!target) return res.status(404).json({ error: "Usuario no encontrado" });
    if (target.role === "admin") return res.status(403).json({ error: "Las cuentas administrativas solo se gestionan desde el módulo de superadministrador" });
    // La gestión genérica se limita a usuarios finales.
    const updates: Record<string, unknown> = { updatedAt: new Date() };
    if (name !== undefined) updates.name = name.trim();
    if (phone !== undefined) updates.phone = phone.trim();
    if (status !== undefined) updates.status = status;
    const user = await db.transaction(async (tx) => {
      const [updated] = await tx.update(usersTable).set(updates).where(eq(usersTable.id, userId)).returning();
      if (!updated) throw new Error("USER_NOT_FOUND");
      await writeAudit(tx, { action: "update_user", entityType: "user", entityId: updated.id, performedBy: req.userId!, details: JSON.stringify(updates) });
      return updated;
    });
    if (status === "blocked") await revokeAllSessions(userId, "account_blocked");
    return res.json(formatUser(user));
  } catch (err) {
    req.log.error(err);
    return res.status(500).json({ error: "Error interno" });
  }
});

// DELETE /api/admin/users/:id
router.delete("/users/:id", requirePermission("users.manage"), async (req, res) => {
  try {
    const userId = parseInt(req.params.id as string);
    if (!Number.isInteger(userId)) return res.status(400).json({ error: "ID de usuario no válido" });
    if (userId === req.userId) return res.status(400).json({ error: "No puedes eliminar tu propia cuenta" });
    const [target] = await db.select().from(usersTable).where(eq(usersTable.id, userId)).limit(1);
    if (!target) return res.status(404).json({ error: "Usuario no encontrado" });
    if (target.role === "admin") return res.status(403).json({ error: "Las cuentas administrativas solo se gestionan desde el módulo de superadministrador" });
    // Un usuario con historial (apuestas, dinero, soporte o auditoría) no se borra: se bloquea. Así no se pierde el rastro contable.
    const history = await db.execute(sql`SELECT
      (SELECT count(*) FROM bets WHERE user_id = ${userId}) +
      (SELECT count(*) FROM deposits WHERE user_id = ${userId}) +
      (SELECT count(*) FROM withdrawals WHERE user_id = ${userId}) +
      (SELECT count(*) FROM transactions WHERE user_id = ${userId}) +
      (SELECT count(*) FROM support_tickets WHERE user_id = ${userId}) +
      (SELECT count(*) FROM support_messages WHERE sender_id = ${userId}) +
      (SELECT count(*) FROM audit_log WHERE performed_by = ${userId}) +
      (SELECT count(*) FROM auth_session_audit WHERE user_id = ${userId}) AS n`);
    if (Number((history.rows[0] as { n: string }).n) > 0) {
      return res.status(409).json({ error: "El usuario tiene historial y no se puede eliminar. Bloquéalo en su lugar." });
    }
    await db.transaction(async (tx) => {
      await tx.execute(sql`DELETE FROM notifications WHERE user_id = ${userId}`);
      await tx.execute(sql`DELETE FROM favorites WHERE user_id = ${userId}`);
      await tx.execute(sql`DELETE FROM user_payment_balances WHERE user_id = ${userId}`);
      await tx.execute(sql`DELETE FROM user_two_factor WHERE user_id = ${userId}`);
      await tx.execute(sql`DELETE FROM users WHERE id = ${userId}`);
      await writeAudit(tx, { action: "delete_user", entityType: "user", entityId: userId, performedBy: req.userId!, details: `Usuario eliminado: ${target.email}` });
    });
    return res.json({ message: "Usuario eliminado" });
  } catch (err) {
    req.log.error(err);
    return res.status(500).json({ error: "Error interno" });
  }
});

// POST /api/admin/users/:id/balance
router.post("/users/:id/balance", requirePermission("finance.balance.adjust"), async (req, res) => {
  try {
    const { amount, type, method } = req.body ?? {};
    const idempotencyKey = req.get("Idempotency-Key")?.trim();
    if (!idempotencyKey || !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(idempotencyKey)) {
      return res.status(400).json({ error: "Se requiere un encabezado Idempotency-Key UUID v4" });
    }
    const userId = parseInt(req.params.id as string);
    const reason = cleanString(req.body?.reason, 3, 300);
    if (amount === undefined || !type || !reason) return res.status(400).json({ error: "Monto, tipo y razón (3 a 300 caracteres) son requeridos" });
    const adjustmentAmount = parseStake(amount);
    if (adjustmentAmount === null) return res.status(400).json({ error: "El monto debe ser mayor que cero y tener como máximo 2 decimales" });
    if (type !== "add" && type !== "subtract") return res.status(400).json({ error: "Tipo de ajuste inválido" });
    if (!PAYMENT_METHODS.includes(method as PaymentMethod)) return res.status(400).json({ error: "El método de origen es requerido para mantener el saldo separado" });

    if (userId === req.userId) return res.status(403).json({ error: "No puedes ajustar tu propio saldo", code: "SELF_BALANCE_ADJUSTMENT_FORBIDDEN" });
    const [targetUser] = await db.select().from(usersTable).where(eq(usersTable.id, userId)).limit(1);
    if (!targetUser) return res.status(404).json({ error: "Usuario no encontrado" });
    if (targetUser.role === "admin") return res.status(403).json({ error: "No se pueden ajustar saldos de cuentas administrativas desde la gestión de usuarios" });
    await getPaymentBalances(userId);
    const signedAmount = (type === "add" ? adjustmentAmount : -adjustmentAmount).toFixed(2);
    const operationKey = `admin-adjustment:${req.userId}:${idempotencyKey}`;
    let replayed = false;
    try {
      replayed = await db.transaction(async (tx) => {
        await tx.execute(sql`SELECT id FROM users WHERE id = ${userId} FOR UPDATE`);
        const existing = await tx.execute(sql`SELECT user_id, amount, metadata
          FROM financial_operations WHERE idempotency_key = ${operationKey} LIMIT 1`);
        if (existing.rows.length > 0) {
          const previous = existing.rows[0] as { user_id: number; amount: string; metadata: { direction?: string; reason?: string; method?: string } };
          const sameRequest = Number(previous.user_id) === userId &&
            Number(previous.amount) === Number(signedAmount) &&
            previous.metadata?.direction === type &&
            previous.metadata?.reason === reason &&
            previous.metadata?.method === method;
          if (!sameRequest) throw new Error("IDEMPOTENCY_KEY_REUSED");
          return true;
        }

        await tx.insert(userPaymentBalancesTable).values({ userId, method: method as PaymentMethod }).onConflictDoNothing();
        if (type === "add") {
          await tx.execute(sql`UPDATE user_payment_balances
            SET available_balance = available_balance + ${adjustmentAmount.toFixed(2)}, updated_at = NOW()
            WHERE user_id = ${userId} AND method = ${method}`);
          await tx.execute(sql`UPDATE users SET balance = balance + ${adjustmentAmount.toFixed(2)} WHERE id = ${userId}`);
        } else {
          const balanceResult = await tx.execute(sql`UPDATE user_payment_balances
            SET available_balance = available_balance - ${adjustmentAmount.toFixed(2)}, updated_at = NOW()
            WHERE user_id = ${userId} AND method = ${method} AND available_balance >= ${adjustmentAmount.toFixed(2)}
            RETURNING id`);
          if (balanceResult.rows.length === 0) throw new Error("Saldo insuficiente para el método seleccionado");
          const userResult = await tx.execute(sql`UPDATE users
            SET balance = balance - ${adjustmentAmount.toFixed(2)}
            WHERE id = ${userId} AND balance >= ${adjustmentAmount.toFixed(2)}
            RETURNING id`);
          if (userResult.rows.length === 0) throw new Error("Saldo total insuficiente");
        }
        await tx.insert(transactionsTable).values({
          userId,
          type: "adjustment",
          amount: signedAmount,
          description: `Ajuste manual ${type === "add" ? "+" : ""}${signedAmount}: ${reason}`,
        });
        await recordFinancialOperation(tx, {
          idempotencyKey: operationKey,
          operationType: "admin_adjustment",
          userId,
          referenceType: "admin_adjustment",
          referenceId: userId,
          amount: signedAmount,
          metadata: { direction: type, reason, method, performedBy: req.userId },
        });
        await tx.insert(auditLogTable).values({
          action: "adjust_balance", entityType: "user", entityId: userId,
          performedBy: req.userId!, details: `${type} ${amount}: ${reason}`,
        });
        return false;
      });
    } catch (error) {
      if (error instanceof Error && error.message === "IDEMPOTENCY_KEY_REUSED") { return res.status(409).json({ error: "La clave de idempotencia ya fue utilizada para otro ajuste" }); }
      if (error instanceof Error && error.message.includes("Saldo")) {
        return res.status(400).json({ error: error.message });
      }
      throw error;
    }

    const [user] = await db.select().from(usersTable).where(eq(usersTable.id, userId)).limit(1);
    if (!replayed) await createNotification({ userId, type: "system", title: "Saldo ajustado", message: `Tu saldo fue ajustado por el administrador. Razón: ${reason}`, email: true });

    const { totalDeposited, totalWithdrawn, totalWon, totalLost } = await getTransactionTotals(userId);
    return res.json({ userId, balance: parseFloat(user!.balance), retainedBalance: parseFloat(user!.retainedBalance), totalDeposited, totalWithdrawn, totalWon, totalLost });
  } catch (err) {
    req.log.error(err);
    return res.status(500).json({ error: "Error interno" });
  }
});

// POST /api/admin/users/:id/block
router.post("/users/:id/block", requirePermission("users.manage"), async (req, res) => {
  try {
    const userId = parseInt(req.params.id as string);
    if (!Number.isInteger(userId)) return res.status(400).json({ error: "ID de usuario no válido" });
    if (userId === req.userId) return res.status(400).json({ error: "No puedes bloquear tu propia cuenta" });
    const [target] = await db.select().from(usersTable).where(eq(usersTable.id, userId)).limit(1);
    if (!target) return res.status(404).json({ error: "Usuario no encontrado" });
    if (target.role === "admin") return res.status(403).json({ error: "Las cuentas administrativas solo se gestionan desde el módulo de superadministrador" });
    await db.transaction(async (tx) => {
      const [updated] = await tx.update(usersTable).set({ status: "blocked", updatedAt: new Date() }).where(eq(usersTable.id, userId)).returning({ id: usersTable.id });
      if (!updated) throw new Error("USER_NOT_FOUND");
      await writeAudit(tx, { action: "block_user", entityType: "user", entityId: userId, performedBy: req.userId!, details: "Usuario bloqueado" });
    });
    await revokeAllSessions(userId, "account_blocked");
    return res.json({ message: "Usuario bloqueado correctamente" });
  } catch (err) {
    req.log.error(err);
    return res.status(500).json({ error: "Error interno" });
  }
});

// POST /api/admin/users/:id/unblock
router.post("/users/:id/unblock", requirePermission("users.manage"), async (req, res) => {
  try {
    const userId = parseInt(req.params.id as string);
    if (!Number.isInteger(userId)) return res.status(400).json({ error: "ID de usuario no válido" });
    const [target] = await db.select({ role: usersTable.role }).from(usersTable).where(eq(usersTable.id, userId)).limit(1);
    if (!target) return res.status(404).json({ error: "Usuario no encontrado" });
    if (target.role === "admin") return res.status(403).json({ error: "Las cuentas administrativas solo se desbloquean desde el módulo de superadministrador" });
    await db.transaction(async (tx) => {
      const [updated] = await tx.update(usersTable).set({ status: "active", updatedAt: new Date() }).where(eq(usersTable.id, userId)).returning({ id: usersTable.id });
      if (!updated) throw new Error("USER_NOT_FOUND");
      await writeAudit(tx, { action: "unblock_user", entityType: "user", entityId: userId, performedBy: req.userId!, details: "Usuario desbloqueado" });
    });
    return res.json({ message: "Usuario desbloqueado correctamente" });
  } catch (err) {
    req.log.error(err);
    return res.status(500).json({ error: "Error interno" });
  }
});

// POST /api/admin/users/:id/reset-password
router.post("/users/:id/reset-password", requirePermission("users.manage"), async (req, res) => {
  try {
    const { newPassword } = req.body ?? {};
    const passwordError = validatePassword(newPassword);
    if (passwordError) return res.status(400).json({ error: passwordError });
    const userId = parseInt(req.params.id as string);
    if (!Number.isInteger(userId)) return res.status(400).json({ error: "ID de usuario no válido" });
    const [target] = await db.select({ role: usersTable.role }).from(usersTable).where(eq(usersTable.id, userId)).limit(1);
    if (!target) return res.status(404).json({ error: "Usuario no encontrado" });
    if (target.role === "admin") return res.status(403).json({ error: "Las contraseñas administrativas solo se gestionan desde el módulo de superadministrador" });
    const passwordHash = await hashPassword(newPassword);
    // Se cierran las sesiones abiertas de esa cuenta.
    await db.transaction(async (tx) => {
      const [updated] = await tx.update(usersTable).set({ passwordHash, tokensValidAfter: new Date(), updatedAt: new Date() }).where(eq(usersTable.id, userId)).returning({ id: usersTable.id });
      if (!updated) throw new Error("USER_NOT_FOUND");
      await writeAudit(tx, { action: "reset_password", entityType: "user", entityId: userId, performedBy: req.userId!, details: "Contraseña restablecida por admin" });
    });
    await revokeAllSessions(userId, "admin_password_reset");
    return res.json({ message: "Contraseña restablecida correctamente" });
  } catch (err) {
    req.log.error(err);
    return res.status(500).json({ error: "Error interno" });
  }
});

// GET /api/admin/pending-selections
// Selecciones de eventos ya liquidados que el sistema no pudo resolver solo y esperan decisión de un admin.
router.get("/pending-selections", requirePermission("bets.read"), async (req, res) => {
  try {
    const { page, limit, offset } = parsePaging(req.query);
    const where = and(eq(betSelectionsTable.status, "pending"), eq(eventsTable.status, "finished"));
    const [{ count }] = await db.select({ count: sql<number>`count(*)::int` }).from(betSelectionsTable)
      .innerJoin(eventsTable, eq(betSelectionsTable.eventId, eventsTable.id)).where(where);
    const rows = await db.select({
      id: betSelectionsTable.id,
      betId: betSelectionsTable.betId,
      eventName: betSelectionsTable.eventName,
      marketName: betSelectionsTable.marketName,
      oddsLabel: betSelectionsTable.oddsLabel,
      oddsValue: betSelectionsTable.oddsValue,
      homeScore: eventsTable.homeScore,
      awayScore: eventsTable.awayScore,
      stake: betsTable.amount,
      betType: betsTable.type,
    }).from(betSelectionsTable)
      .innerJoin(eventsTable, eq(betSelectionsTable.eventId, eventsTable.id))
      .innerJoin(betsTable, eq(betSelectionsTable.betId, betsTable.id))
      .where(where).orderBy(desc(eventsTable.updatedAt)).limit(limit).offset(offset);
    return res.json({ data: rows.map(r => ({ ...r, oddsValue: parseFloat(r.oddsValue), stake: parseFloat(r.stake) })), total: count, page, limit });
  } catch (err) {
    req.log.error(err);
    return res.status(500).json({ error: "Error interno" });
  }
});

// GET /api/admin/deposits
router.get("/deposits", requirePermission("finance.deposits.review"), async (req, res) => {
  try {
    const { status } = req.query;
    const { page, limit, offset } = parsePaging(req.query);
    const filters: SQL[] = [];
    if (typeof status === "string" && status) {
      if (!["pending", "approved", "rejected", "more_info"].includes(status)) return res.status(400).json({ error: "Estado no válido" });
      filters.push(eq(depositsTable.status, status as typeof depositsTable.$inferSelect.status));
    }
    const where = filters.length > 0 ? and(...filters) : undefined;
    const [{ count }] = await db.select({ count: sql<number>`count(*)::int` }).from(depositsTable).where(where);
    // El comprobante se carga bajo demanda con GET /deposits/:id: así la lista no arrastra megas de base64.
    const { proofImageUrl: _proof, ...listColumns } = getTableColumns(depositsTable);
    const rows = await db.select({ ...listColumns, hasProof: sql<boolean>`${depositsTable.proofImageUrl} IS NOT NULL` }).from(depositsTable)
      .where(where).orderBy(desc(depositsTable.createdAt)).limit(limit).offset(offset);
    const userMap = await usersById(rows.map(d => d.userId));
    const data = rows.map(d => ({ ...d, amount: parseFloat(d.amount), user: userMap.get(d.userId) || null }));
    return res.json({ data, total: count, page, limit });
  } catch (err) {
    req.log.error(err);
    return res.status(500).json({ error: "Error interno" });
  }
});

// GET /api/admin/withdrawals
router.get("/withdrawals", requirePermission("finance.withdrawals.review"), async (req, res) => {
  try {
    const { status } = req.query;
    const { page, limit, offset } = parsePaging(req.query);
    const filters: SQL[] = [];
    if (typeof status === "string" && status) {
      if (!["pending", "completed", "rejected"].includes(status)) return res.status(400).json({ error: "Estado no válido" });
      filters.push(eq(withdrawalsTable.status, status as typeof withdrawalsTable.$inferSelect.status));
    }
    const where = filters.length > 0 ? and(...filters) : undefined;
    const [{ count }] = await db.select({ count: sql<number>`count(*)::int` }).from(withdrawalsTable).where(where);
    const rows = await db.select().from(withdrawalsTable).where(where).orderBy(desc(withdrawalsTable.createdAt)).limit(limit).offset(offset);
    const userMap = await usersById(rows.map(w => w.userId));
    const data = rows.map(w => ({ ...w, amount: parseFloat(w.amount), user: userMap.get(w.userId) || null }));
    return res.json({ data, total: count, page, limit });
  } catch (err) {
    req.log.error(err);
    return res.status(500).json({ error: "Error interno" });
  }
});

// GET /api/admin/settlement-audit
// Evidencia append-only de cierres de eventos, resoluciones manuales y liquidaciones forzadas.
router.get("/settlement-audit", requirePermission("audit.view"), async (req, res) => {
  try {
    const { page, limit, offset } = parsePaging(req.query);
    const entityType = typeof req.query.entityType === "string" ? req.query.entityType : undefined;
    if (entityType && !["event", "selection", "bet"].includes(entityType)) {
      return res.status(400).json({ error: "entityType no válido" });
    }
    const result = await db.execute(sql`SELECT id, action, entity_type AS "entityType", entity_id AS "entityId", event_id AS "eventId", bet_id AS "betId",
      selection_id AS "selectionId", user_id AS "userId", performed_by AS "performedBy", outcome,
      home_score AS "homeScore", away_score AS "awayScore", notes, metadata, created_at AS "createdAt"
      FROM bet_settlement_audit
      WHERE (${entityType ?? null}::text IS NULL OR entity_type = ${entityType ?? null})
      ORDER BY created_at DESC, id DESC LIMIT ${limit} OFFSET ${offset}`);
    const count = await db.execute(sql`SELECT count(*)::int AS total FROM bet_settlement_audit
      WHERE (${entityType ?? null}::text IS NULL OR entity_type = ${entityType ?? null})`);
    return res.json({ data: result.rows, total: Number((count.rows[0] as { total: number }).total), page, limit });
  } catch (err) {
    req.log.error(err);
    return res.status(500).json({ error: "Error interno" });
  }
});

// GET /api/admin/bets
router.get("/bets", requirePermission("bets.read"), async (req, res) => {
  try {
    const { userId, status } = req.query;
    const { page, limit, offset } = parsePaging(req.query);
    const filters: SQL[] = [];
    if (typeof userId === "string" && userId) {
      const id = parseInt(userId);
      if (!Number.isInteger(id)) return res.status(400).json({ error: "userId no válido" });
      filters.push(eq(betsTable.userId, id));
    }
    if (typeof status === "string" && status) {
      if (!["pending", "won", "lost", "cancelled", "cashed_out"].includes(status)) return res.status(400).json({ error: "Estado no válido" });
      filters.push(eq(betsTable.status, status as typeof betsTable.$inferSelect.status));
    }
    const where = filters.length > 0 ? and(...filters) : undefined;
    const [{ count }] = await db.select({ count: sql<number>`count(*)::int` }).from(betsTable).where(where);
    const rows = await db.select().from(betsTable).where(where).orderBy(desc(betsTable.createdAt)).limit(limit).offset(offset);
    const data = rows.map(b => ({ ...b, amount: parseFloat(b.amount), potentialWin: parseFloat(b.potentialWin), totalOdds: parseFloat(b.totalOdds), actualWin: b.actualWin ? parseFloat(b.actualWin) : null }));
    return res.json({ data, total: count, page, limit });
  } catch (err) {
    req.log.error(err);
    return res.status(500).json({ error: "Error interno" });
  }
});

// POST /api/admin/bets/:id/settle
router.post("/bets/:id/settle", requirePermission("bets.settle"), async (req, res) => {
  try {
    const betId = parseInt(req.params.id as string);
    const { status, notes } = req.body;
    if (!["won", "lost", "cancelled"].includes(status)) return res.status(400).json({ error: "Estado inválido" });

    if (!Number.isInteger(betId) || betId <= 0) return res.status(400).json({ error: "ID de apuesta no válido" });
    const reason = typeof notes === "string" ? notes.trim() : "";
    const force = req.body.force === true;
    if (force && reason.length < 3) return res.status(400).json({ error: "Una liquidación forzada requiere un motivo de al menos 3 caracteres" });
    if (reason.length > 2000) return res.status(400).json({ error: "El motivo no puede superar 2000 caracteres" });

    const [bet] = await db.select().from(betsTable).where(eq(betsTable.id, betId)).limit(1);
    if (!bet) return res.status(404).json({ error: "Apuesta no encontrada" });
    if (bet.status !== "pending") return res.status(409).json({ error: "Apuesta ya fue liquidada" });

    const amount = parseFloat(bet.amount);
    const potentialWin = parseFloat(bet.potentialWin);
    const selections = await db.select().from(betSelectionsTable).where(eq(betSelectionsTable.betId, betId));
    const hasPending = selections.some(selection => selection.status === "pending");
    // El resultado administrativo debe coincidir con todas las piernas; cualquier excepción exige force + motivo.
    const conflictsWithSelection = selections.some(selection => selection.status !== status);
    if ((hasPending || conflictsWithSelection) && (!force || reason.length < 3)) {
      return res.status(409).json({ error: "La liquidación contradice o deja selecciones pendientes. Para forzarla debes enviar force: true y un motivo explícito." });
    }

    const settlement = await settleBetFunding(
      betId, bet.userId, amount, status as "won" | "lost" | "cancelled",
      status === "won" ? potentialWin : 0, reason,
      {
        resolvePendingSelections: true, performedBy: req.userId!, source: "admin_manual",
        auditAction: `settle_bet_${status}`, auditDetails: reason,
      },
    );
    if (settlement === "already") return res.status(409).json({ error: "Apuesta ya fue liquidada" });

    if (status === "won") {
      await createNotification({ userId: bet.userId, type: "bet", title: "Apuesta ganada", message: `Ganaste ${potentialWin.toFixed(2)} en tu apuesta #${betId}.` });
    } else if (status === "cancelled") {
      await createNotification({ userId: bet.userId, type: "bet", title: "Apuesta cancelada", message: `Tu apuesta #${betId} fue cancelada y el monto reembolsado.` });
    }

    const [updated] = await db.select().from(betsTable).where(eq(betsTable.id, betId)).limit(1);
    return res.json({ ...updated!, amount: parseFloat(updated!.amount), potentialWin: parseFloat(updated!.potentialWin), totalOdds: parseFloat(updated!.totalOdds), actualWin: updated!.actualWin ? parseFloat(updated!.actualWin) : null });
  } catch (err) {
    req.log.error(err);
    return res.status(500).json({ error: "Error interno" });
  }
});

function defaultPaymentInfo() {
  return {
    transfermovil: { enabled: false, cardNumber: "", holderName: "", bank: "", instructions: "Realiza la transferencia al número de tarjeta indicado y guarda el comprobante." },
    enzona: { enabled: false, accountNumber: "", holderName: "", instructions: "Paga desde tu app EnZona al número de cuenta indicado." },
    saldoMovil: { enabled: false, phone: "", holderName: "", carrier: "ETECSA", instructions: "Envía el saldo al número de teléfono indicado." },
    crypto: { enabled: false, btcAddress: "", usdtTrc20: "", usdtErc20: "", instructions: "Envía la cantidad exacta a la dirección indicada y proporciona el hash de la transacción." },
  };
}

// GET /api/admin/payment-info
router.get("/payment-info", requirePermission("settings.manage"), async (req, res) => {
  try {
    const [setting] = await db.select().from(settingsTable).where(eq(settingsTable.key, "payment_info")).limit(1);
    if (!setting) return res.json({ ...defaultPaymentInfo(), financialRules: await readFinancialRules() });
    const saved = JSON.parse(setting.value);
    return res.json({ ...defaultPaymentInfo(), ...saved, financialRules: await readFinancialRules(), crypto: { ...defaultPaymentInfo().crypto, enabled: false } });
  } catch (err) {
    req.log.error(err);
    return res.status(500).json({ error: "Error interno" });
  }
});

// PUT /api/admin/payment-info
router.put("/payment-info", requirePermission("settings.manage"), async (req, res) => {
  try {
    const { transfermovil, enzona, saldoMovil, financialRules } = req.body ?? {};
    const validObject = (value: unknown): value is Record<string, unknown> =>
      Boolean(value) && typeof value === "object" && !Array.isArray(value);
    if (![transfermovil, enzona, saldoMovil].every(validObject)) {
      return res.status(400).json({ error: "Debes enviar la configuración de Transfermóvil, EnZona y Saldo Móvil" });
    }
    const required = (method: Record<string, unknown>, fields: string[]) =>
      fields.every(field => typeof method[field] === "string" && String(method[field]).trim().length > 0);
    for (const [name, method] of [["Transfermóvil", transfermovil], ["EnZona", enzona], ["Saldo Móvil", saldoMovil]] as const) {
      if (typeof method.enabled !== "boolean") return res.status(400).json({ error: `Indica si ${name} está habilitado` });
    }
    if (transfermovil.enabled && !required(transfermovil, ["cardNumber", "holderName", "bank"])) {
      return res.status(400).json({ error: "Para activar Transfermóvil completa tarjeta, titular y banco" });
    }
    if (transfermovil.enabled && !/^[0-9\\s-]{12,24}$/.test(String(transfermovil.cardNumber))) {
      return res.status(400).json({ error: "El número de tarjeta de Transfermóvil no tiene un formato válido" });
    }
    if (enzona.enabled && !required(enzona, ["accountNumber", "holderName"])) {
      return res.status(400).json({ error: "Para activar EnZona completa cuenta y titular" });
    }
    if (saldoMovil.enabled && !required(saldoMovil, ["phone", "holderName"])) {
      return res.status(400).json({ error: "Para activar Saldo Móvil completa teléfono y titular" });
    }
    if (saldoMovil.enabled && !/^[+0-9][0-9\\s-]{6,18}$/.test(String(saldoMovil.phone))) {
      return res.status(400).json({ error: "El teléfono de Saldo Móvil no tiene un formato válido" });
    }
    // BetPro opera en Cuba y CUP: se fuerza crypto deshabilitado incluso para clientes antiguos.
    const crypto = { ...defaultPaymentInfo().crypto, enabled: false };
    const rules = financialRules ?? await readFinancialRules();
    const nextRules = {
      minDeposit: Number(rules.minDeposit), minWithdrawal: Number(rules.minWithdrawal),
      depositFeePercent: Number(rules.depositFeePercent), withdrawalFeePercent: Number(rules.withdrawalFeePercent),
    };
    if (!Number.isFinite(nextRules.minDeposit) || !Number.isFinite(nextRules.minWithdrawal) || nextRules.minDeposit <= 0 || nextRules.minWithdrawal <= 0
      || !Number.isFinite(nextRules.depositFeePercent) || !Number.isFinite(nextRules.withdrawalFeePercent)
      || nextRules.depositFeePercent < 0 || nextRules.depositFeePercent > 100 || nextRules.withdrawalFeePercent < 0 || nextRules.withdrawalFeePercent > 100) {
      return res.status(400).json({ error: "Los mínimos deben ser positivos y las comisiones deben estar entre 0 y 100%" });
    }
    const value = JSON.stringify({
      transfermovil: { ...defaultPaymentInfo().transfermovil, ...transfermovil },
      enzona: { ...defaultPaymentInfo().enzona, ...enzona },
      saldoMovil: { ...defaultPaymentInfo().saldoMovil, ...saldoMovil },
      crypto,
    });
    await db.transaction(async (tx) => {
      const existing = await tx.select().from(settingsTable).where(eq(settingsTable.key, "payment_info")).limit(1);
      if (existing.length > 0) {
        await tx.update(settingsTable).set({ value, updatedAt: new Date() }).where(eq(settingsTable.key, "payment_info"));
      } else {
        await tx.insert(settingsTable).values({ key: "payment_info", value });
      }
      const [rulesRow] = await tx.select().from(settingsTable).where(eq(settingsTable.key, "financial_rules")).limit(1);
      if (rulesRow) await tx.update(settingsTable).set({ value: JSON.stringify(nextRules), updatedAt: new Date() }).where(eq(settingsTable.key, "financial_rules"));
      else await tx.insert(settingsTable).values({ key: "financial_rules", value: JSON.stringify(nextRules) });
      await writeAudit(tx, { action: "update_payment_info_and_financial_rules", entityType: "settings", performedBy: req.userId!, details: JSON.stringify(nextRules) });
    });
    return res.json({ transfermovil, enzona, saldoMovil, crypto, financialRules: nextRules });
  } catch (err) {
    req.log.error(err);
    return res.status(500).json({ error: "Error interno" });
  }
});

router.get("/betting-settings", requirePermission("settings.manage"), async (req, res) => {
  try {
    const [setting] = await db.select().from(settingsTable).where(eq(settingsTable.key, "betting_settings")).limit(1);
    return res.json(parseBettingSettings(setting?.value));
  } catch (err) {
    req.log.error(err);
    return res.status(500).json({ error: "Error interno" });
  }
});

router.put("/betting-settings", requirePermission("settings.manage"), async (req, res) => {
  try {
    const next = {
      minStake: Number(req.body.minStake),
      maxStake: Number(req.body.maxStake),
      maxPayout: Number(req.body.maxPayout),
      acceptOddsChanges: Boolean(req.body.acceptOddsChanges),
      maxEventExposure: req.body.maxEventExposure === undefined || req.body.maxEventExposure === "" ? 0 : Number(req.body.maxEventExposure),
    };
    if (![next.minStake, next.maxStake, next.maxPayout, next.maxEventExposure].every(Number.isFinite) || next.maxEventExposure < 0 || next.minStake < 0 || next.maxStake < next.minStake || next.maxPayout < 0) {
      return res.status(400).json({ error: "Los límites configurados no son válidos" });
    }
    const value = JSON.stringify(next);
    await db.transaction(async (tx) => {
      const [existing] = await tx.select().from(settingsTable).where(eq(settingsTable.key, "betting_settings")).limit(1);
      if (existing) await tx.update(settingsTable).set({ value, updatedAt: new Date() }).where(eq(settingsTable.key, "betting_settings"));
      else await tx.insert(settingsTable).values({ key: "betting_settings", value });
      await writeAudit(tx, { action: "update_betting_settings", entityType: "settings", performedBy: req.userId!, details: value });
    });
    return res.json(next);
  } catch (err) {
    req.log.error(err);
    return res.status(500).json({ error: "Error interno" });
  }
});

// GET /api/admin/audit-log
router.get("/audit-log", requirePermission("audit.view"), async (req, res) => {
  try {
    const { page, limit, offset } = parsePaging(req.query, { defaultLimit: 50, maxLimit: 200 });
    const [{ count }] = await db.select({ count: sql<number>`count(*)::int` }).from(auditLogTable);
    const rows = await db.select().from(auditLogTable).orderBy(desc(auditLogTable.createdAt)).limit(limit).offset(offset);
    return res.json({ data: rows, total: count, page, limit });
  } catch (err) {
    req.log.error(err);
    return res.status(500).json({ error: "Error interno" });
  }
});

export default router;
