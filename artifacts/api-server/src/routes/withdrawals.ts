import { Router } from "express";
import { db, withdrawalsTable, usersTable, userPaymentBalancesTable, transactionsTable, settingsTable, adminUserRolesTable, adminRolesTable, adminRolePermissionsTable, adminPermissionsTable, auditLogTable } from "@workspace/db";
import { and, eq, desc, sql, isNull } from "drizzle-orm";
import { requireAuth, requirePermission } from "../middlewares/auth.middleware";
import { parseWithdrawalInput } from "../lib/withdrawal-validation";
import { createNotification } from "../lib/notifications";
import { getPaymentBalances, PAYMENT_METHODS, type PaymentMethod } from "../lib/funds";
import { validateIdParam } from "../lib/input";
import { recordFinancialOperation } from "../lib/financial-operations";
import { fingerprintFinancialRequest, parseIdempotencyKey, IDEMPOTENCY_KEY_REQUIRED } from "../lib/financial-request-idempotency";
import { requiresSecondWithdrawalApproval } from "../lib/withdrawal-approval";

const router = Router();
router.param("id", validateIdParam);

function envNumber(name: string, fallback: number): number {
  const value = Number(process.env[name]);
  return Number.isFinite(value) && value > 0 ? value : fallback;
}
const WITHDRAWAL_LIMITS = { min: envNumber("MIN_WITHDRAWAL", 1), max: envNumber("MAX_WITHDRAWAL", 1_000_000) };
const DEFAULT_FINANCIAL_RULES = { minDeposit: 200, minWithdrawal: 300, depositFeePercent: 10, withdrawalFeePercent: 30 };
async function readFinancialRules() {
  const [row] = await db.select({ value: settingsTable.value }).from(settingsTable).where(eq(settingsTable.key, "financial_rules")).limit(1);
  if (!row) return DEFAULT_FINANCIAL_RULES;
  try {
    const parsed = JSON.parse(row.value);
    const rules = { ...DEFAULT_FINANCIAL_RULES, ...parsed };
    return Object.fromEntries(Object.entries(DEFAULT_FINANCIAL_RULES).map(([key, fallback]) => {
      const n = Number((rules as any)[key]);
      return [key, Number.isFinite(n) ? n : fallback];
    })) as typeof DEFAULT_FINANCIAL_RULES;
  } catch { return DEFAULT_FINANCIAL_RULES; }
}
function feeSnapshot(amount: number, percent: number) {
  const fee = Math.round((amount * percent / 100 + Number.EPSILON) * 100) / 100;
  return { fee: fee.toFixed(2), net: (Math.round((amount - fee + Number.EPSILON) * 100) / 100).toFixed(2) };
}

const MAX_PENDING_WITHDRAWALS = 5;

class InsufficientFundsError extends Error {}
class TooManyPendingWithdrawalsError extends Error {}

async function enrichWithdrawal(w: typeof withdrawalsTable.$inferSelect) {
  const [user] = await db.select().from(usersTable).where(eq(usersTable.id, w.userId)).limit(1);
  return { ...w, amount: parseFloat(w.amount), user: user ? { id: user.id, name: user.name, username: user.username, email: user.email, phone: user.phone, role: user.role, status: user.status, balance: parseFloat(user.balance), retainedBalance: parseFloat(user.retainedBalance), createdAt: user.createdAt } : null };
}

// GET /api/withdrawals
router.get("/", requireAuth, async (req, res) => {
  try {
    const { status } = req.query;
    const pageNum = Math.max(1, parseInt(req.query.page as string) || 1);
    const limitNum = Math.min(100, Math.max(1, parseInt(req.query.limit as string) || 20));
    const filters = [eq(withdrawalsTable.userId, req.userId!)];
    if (typeof status === "string" && status) {
      if (!["pending", "completed", "rejected"].includes(status)) return res.status(400).json({ error: "Estado no válido" });
      filters.push(eq(withdrawalsTable.status, status as typeof withdrawalsTable.$inferSelect.status));
    }
    const where = and(...filters);
    const [{ count }] = await db.select({ count: sql<number>`count(*)::int` }).from(withdrawalsTable).where(where);
    const rows = await db.select().from(withdrawalsTable).where(where)
      .orderBy(desc(withdrawalsTable.createdAt)).limit(limitNum).offset((pageNum - 1) * limitNum);
    return res.json({ data: rows.map(w => ({ ...w, amount: parseFloat(w.amount) })), total: count, page: pageNum, limit: limitNum });
  } catch (err) {
    req.log.error(err);
    return res.status(500).json({ error: "Error interno" });
  }
});

// POST /api/withdrawals
router.post("/", requireAuth, async (req, res) => {
  try {
    const parsed = parseWithdrawalInput(req.body, WITHDRAWAL_LIMITS);
    if (!parsed.ok) return res.status(400).json({ error: parsed.error });
    const { amount: withdrawalAmount, method, toPhone, holderName, notes } = parsed.value;
    const rules = await readFinancialRules();
    if (withdrawalAmount < rules.minWithdrawal) return res.status(400).json({ error: `El retiro mínimo es ${rules.minWithdrawal.toFixed(2)} CUP.` });
    const snapshot = feeSnapshot(withdrawalAmount, rules.withdrawalFeePercent);

    const clientKey = parseIdempotencyKey(req.get("Idempotency-Key"));
    if (!clientKey) return res.status(400).json({ error: IDEMPOTENCY_KEY_REQUIRED });
    const requestFingerprint = fingerprintFinancialRequest({
      amount: withdrawalAmount.toFixed(2),
      method,
      toPhone,
      holderName,
      notes: notes ?? null,
    });
    const requestKey = ["withdrawal", req.userId, clientKey].join(":");

    const previousWithdrawal = await db.transaction(async (tx) => {
      await tx.execute(sql`SELECT id FROM users WHERE id = ${req.userId} FOR UPDATE`);
      const prior = await tx.execute(sql`SELECT request_type, fingerprint, resource_id
        FROM financial_request_idempotency WHERE idempotency_key = ${requestKey} LIMIT 1`);
      if (prior.rows.length === 0) return null;
      const row = prior.rows[0] as { request_type: string; fingerprint: string; resource_id: number | string };
      if (row.request_type !== "withdrawal" || row.fingerprint !== requestFingerprint) throw new Error("IDEMPOTENCY_KEY_REUSED");
      const [existing] = await tx.select().from(withdrawalsTable)
        .where(and(eq(withdrawalsTable.id, Number(row.resource_id)), eq(withdrawalsTable.userId, req.userId!))).limit(1);
      if (!existing) throw new Error("IDEMPOTENCY_RESOURCE_MISSING");
      return existing;
    });
    if (previousWithdrawal) return res.status(200).json({ ...previousWithdrawal, amount: parseFloat(previousWithdrawal.amount), user: null });

    // Con REQUIRE_EMAIL_VERIFICATION=true solo retiran las cuentas con el correo verificado.
    if (process.env.REQUIRE_EMAIL_VERIFICATION === "true") {
      const [account] = await db.select({ emailVerifiedAt: usersTable.emailVerifiedAt }).from(usersTable).where(eq(usersTable.id, req.userId!)).limit(1);
      if (!account?.emailVerifiedAt) return res.status(403).json({ error: "Verifica tu correo electrónico antes de solicitar un retiro", code: "EMAIL_NOT_VERIFIED" });
    }

    await getPaymentBalances(req.userId!);
    let withdrawalResult: { withdrawal: typeof withdrawalsTable.$inferSelect; replayed: boolean };
    try {
      withdrawalResult = await db.transaction(async (tx) => {
        // El bloqueo por usuario hace atómico el límite de retiros pendientes.
        await tx.execute(sql`SELECT id FROM users WHERE id = ${req.userId} FOR UPDATE`);

        const prior = await tx.execute(sql`SELECT request_type, fingerprint, resource_id
          FROM financial_request_idempotency WHERE idempotency_key = ${requestKey} LIMIT 1`);
        if (prior.rows.length > 0) {
          const row = prior.rows[0] as { request_type: string; fingerprint: string; resource_id: number | string };
          if (row.request_type !== "withdrawal" || row.fingerprint !== requestFingerprint) throw new Error("IDEMPOTENCY_KEY_REUSED");
          const [existing] = await tx.select().from(withdrawalsTable)
            .where(and(eq(withdrawalsTable.id, Number(row.resource_id)), eq(withdrawalsTable.userId, req.userId!))).limit(1);
          if (!existing) throw new Error("IDEMPOTENCY_RESOURCE_MISSING");
          return { withdrawal: existing, replayed: true };
        }
        const pendingResult = await tx.execute(sql`SELECT count(*)::int AS count FROM withdrawals WHERE user_id = ${req.userId} AND status = 'pending'`);
        if (Number((pendingResult.rows[0] as { count: number }).count) >= MAX_PENDING_WITHDRAWALS) {
          throw new TooManyPendingWithdrawalsError();
        }
        await tx.insert(userPaymentBalancesTable).values({ userId: req.userId!, method: method as PaymentMethod }).onConflictDoNothing();
        const reserved = await tx.execute(sql`UPDATE user_payment_balances
          SET available_balance = available_balance - ${withdrawalAmount.toFixed(2)},
              retained_balance = retained_balance + ${withdrawalAmount.toFixed(2)},
              updated_at = NOW()
          WHERE user_id = ${req.userId} AND method = ${method} AND available_balance >= ${withdrawalAmount.toFixed(2)}
          RETURNING id`);
        if (reserved.rows.length === 0) throw new InsufficientFundsError("No tienes saldo suficiente asociado a ese método de pago");

        const globalBalance = await tx.execute(sql`UPDATE users
          SET balance = balance - ${withdrawalAmount.toFixed(2)},
              retained_balance = retained_balance + ${withdrawalAmount.toFixed(2)}
          WHERE id = ${req.userId} AND balance >= ${withdrawalAmount.toFixed(2)}
          RETURNING id`);
        if (globalBalance.rows.length === 0) throw new InsufficientFundsError("Saldo total insuficiente");

        const [created] = await tx.insert(withdrawalsTable).values({
          userId: req.userId!,
          amount: withdrawalAmount.toFixed(2),
          feePercent: rules.withdrawalFeePercent.toFixed(4), feeAmount: snapshot.fee, netAmount: snapshot.net,
          method: method as PaymentMethod,
          toPhone,
          holderName,
          notes,
        }).returning();
        await recordFinancialOperation(tx, { idempotencyKey: `withdrawal-reserve:${created.id}`, operationType: "withdrawal_reserve", userId: req.userId!, referenceType: "withdrawal", referenceId: created.id, amount: created.amount, metadata: { method } });
        await tx.execute(sql`INSERT INTO financial_request_idempotency (idempotency_key, user_id, request_type, fingerprint, resource_id)
          VALUES (${requestKey}, ${req.userId}, 'withdrawal', ${requestFingerprint}, ${created.id})`);
        return { withdrawal: created, replayed: false };
      });
    } catch (error) {
      // Solo la falta de saldo es un error del usuario; cualquier otro fallo es un 500 y queda en el log.
      if (error instanceof Error && error.message === "IDEMPOTENCY_KEY_REUSED") return res.status(409).json({ error: "La clave de idempotencia ya fue utilizada para otra solicitud de retiro", code: "IDEMPOTENCY_KEY_REUSED" });
      if (error instanceof Error && error.message === "IDEMPOTENCY_RESOURCE_MISSING") throw error;
      if (error instanceof InsufficientFundsError) return res.status(400).json({ error: error.message });
      if (error instanceof TooManyPendingWithdrawalsError) return res.status(429).json({ error: "Tienes demasiados retiros pendientes. Espera a que se procesen antes de solicitar otro." });
      throw error;
    }
    const { withdrawal, replayed } = withdrawalResult;
    if (!replayed) await createNotification({ userId: req.userId!, type: "withdrawal", title: "Retiro solicitado", message: `Retiro bruto ${withdrawalAmount.toFixed(2)} CUP; comisión ${snapshot.fee} CUP; recibirás ${snapshot.net} CUP si se aprueba.` });

    return res.status(replayed ? 200 : 201).json({ ...withdrawal, amount: parseFloat(withdrawal.amount), user: null });
  } catch (err) {
    if (err instanceof Error && err.message === "IDEMPOTENCY_KEY_REUSED") return res.status(409).json({ error: "La clave de idempotencia ya fue utilizada para otra solicitud de retiro", code: "IDEMPOTENCY_KEY_REUSED" });
    if (err instanceof Error && err.message === "IDEMPOTENCY_RESOURCE_MISSING") return res.status(500).json({ error: "No se encontró el retiro asociado a la clave de idempotencia" });
    req.log.error(err);
    return res.status(500).json({ error: "Error interno" });
  }
});

// GET /api/withdrawals/:id
router.get("/:id", requireAuth, async (req, res) => {
  try {
    const [w] = await db.select().from(withdrawalsTable).where(eq(withdrawalsTable.id, parseInt(req.params.id as string))).limit(1);
    if (!w) return res.status(404).json({ error: "Retiro no encontrado" });
    if (w.userId !== req.userId && req.userRole !== "admin") return res.status(403).json({ error: "Acceso denegado" });
    return res.json(await enrichWithdrawal(w));
  } catch (err) {
    req.log.error(err);
    return res.status(500).json({ error: "Error interno" });
  }
});

// POST /api/withdrawals/:id/review
router.post("/:id/review", requirePermission("finance.withdrawals.review"), async (req, res) => {
  try {
    const { action, adminNotes } = req.body;
    if (!["completed", "rejected"].includes(action)) return res.status(400).json({ error: "Acción inválida" });
    const withdrawalId = Number(req.params.id);
    if (!Number.isSafeInteger(withdrawalId) || withdrawalId <= 0) return res.status(400).json({ error: "ID de retiro no válido" });
    const [w] = await db.select().from(withdrawalsTable).where(eq(withdrawalsTable.id, withdrawalId)).limit(1);
    if (!w) return res.status(404).json({ error: "Retiro no encontrado" });
    if (w.userId === req.userId) return res.status(403).json({ error: "No puedes revisar tu propia solicitud financiera", code: "SELF_FINANCIAL_REVIEW_FORBIDDEN" });
    if (w.status !== "pending") return res.status(409).json({ error: "Retiro ya fue procesado" });

    const [thresholdSetting] = await db.select({ value: settingsTable.value }).from(settingsTable)
      .where(eq(settingsTable.key, "withdrawal_second_approval_threshold")).limit(1);
    const envThreshold = Number(process.env.WITHDRAWAL_SECOND_APPROVAL_THRESHOLD ?? 0);
    const configuredThreshold = thresholdSetting ? Number(thresholdSetting.value) : envThreshold;
    const threshold = Number.isFinite(configuredThreshold) && configuredThreshold > 0 ? configuredThreshold : 0;
    const needsSecondApproval = requiresSecondWithdrawalApproval({
      action,
      persistedRequirement: w.secondApprovalRequired,
      firstApproverId: w.reviewedBy,
      amount: Number(w.amount),
      threshold,
    });

    if (needsSecondApproval && !w.reviewedBy) {
      const firstApproval = await db.transaction(async (tx) => {
        const [row] = await tx.update(withdrawalsTable)
          .set({ reviewedBy: req.userId!, reviewedAt: new Date(), secondApprovalRequired: true, adminNotes: typeof adminNotes === "string" ? adminNotes : null })
          .where(and(eq(withdrawalsTable.id, w.id), eq(withdrawalsTable.status, "pending"), isNull(withdrawalsTable.reviewedBy)))
          .returning();
        if (row) await tx.insert(auditLogTable).values({
          action: "withdrawal_first_approval", entityType: "withdrawal", entityId: w.id,
          performedBy: req.userId!, details: adminNotes || "Primera aprobación; requiere un segundo administrador",
        });
        return row;
      });
      if (!firstApproval) return res.status(409).json({ error: "El retiro ya recibió una primera aprobación o fue procesado" });
      return res.status(202).json({
        ...await enrichWithdrawal(firstApproval),
        approvalState: "awaiting_second_approval",
        message: "Primera aprobación registrada. Un administrador diferente con permiso de segunda aprobación debe completar el retiro.",
      });
    }

    if (needsSecondApproval && w.reviewedBy === req.userId) {
      return res.status(403).json({ error: "La segunda aprobación debe realizarla un administrador diferente" });
    }

    const reviewResult = await db.transaction(async (tx) => {
      const [locked] = await tx.select().from(withdrawalsTable)
        .where(eq(withdrawalsTable.id, w.id)).for("update").limit(1);
      if (!locked || locked.status !== "pending") return null;
      // Serialize policy changes with the superadmin settings endpoint so a stale
      // threshold cannot waive a second approval during a concurrent review.
      await tx.execute(sql`SELECT pg_advisory_xact_lock(731942, 12003)`);
      const [lockedThresholdSetting] = await tx.select({ value: settingsTable.value }).from(settingsTable)
        .where(eq(settingsTable.key, "withdrawal_second_approval_threshold")).limit(1);
      const lockedConfiguredThreshold = lockedThresholdSetting
        ? Number(lockedThresholdSetting.value)
        : Number(process.env.WITHDRAWAL_SECOND_APPROVAL_THRESHOLD ?? 0);
      const lockedThreshold = Number.isFinite(lockedConfiguredThreshold) && lockedConfiguredThreshold > 0
        ? lockedConfiguredThreshold : 0;
      const lockedNeedsSecondApproval = requiresSecondWithdrawalApproval({
        action,
        persistedRequirement: locked.secondApprovalRequired,
        firstApproverId: locked.reviewedBy,
        amount: Number(locked.amount),
        threshold: lockedThreshold,
      });
      // If the approval policy or first approval changed after the initial read, do not
      // let a stale request complete the withdrawal. The administrator must retry.
      if (lockedNeedsSecondApproval !== needsSecondApproval) return null;
      if (lockedNeedsSecondApproval && (!locked.reviewedBy || locked.reviewedBy === req.userId)) return null;
      if (lockedNeedsSecondApproval) {
        // Serialize the permission check with role assignment, blocking and permission edits.
        await tx.execute(sql`SELECT pg_advisory_xact_lock(731942, 12002)`);
        const secondApproverPermission = await tx.select({ id: adminPermissionsTable.id })
          .from(adminUserRolesTable)
          .innerJoin(adminRolesTable, eq(adminUserRolesTable.roleId, adminRolesTable.id))
          .innerJoin(adminRolePermissionsTable, eq(adminRolePermissionsTable.roleId, adminRolesTable.id))
          .innerJoin(adminPermissionsTable, eq(adminRolePermissionsTable.permissionId, adminPermissionsTable.id))
          .where(and(eq(adminUserRolesTable.userId, req.userId!), eq(adminPermissionsTable.key, "finance.withdrawals.second_approve")))
          .limit(1);
        if (secondApproverPermission.length === 0) throw new Error("SECOND_APPROVAL_PERMISSION_REQUIRED");
      }
      const [updatedWithdrawal] = await tx.update(withdrawalsTable)
        .set({
          status: action,
          adminNotes: typeof adminNotes === "string" ? adminNotes : null,
          reviewedAt: new Date(),
          reviewedBy: lockedNeedsSecondApproval ? locked.reviewedBy : req.userId!,
          secondApprovedBy: lockedNeedsSecondApproval ? req.userId! : null,
        })
        .where(and(eq(withdrawalsTable.id, w.id), eq(withdrawalsTable.status, "pending")))
        .returning();
      if (!updatedWithdrawal) return null;
      await tx.insert(userPaymentBalancesTable).values({ userId: w.userId, method: w.method as PaymentMethod }).onConflictDoNothing();
      if (action === "completed") {
        await tx.execute(sql`UPDATE user_payment_balances
          SET retained_balance = GREATEST(retained_balance - ${w.amount}, 0), updated_at = NOW()
          WHERE user_id = ${w.userId} AND method = ${w.method}`);
        await tx.execute(sql`UPDATE users SET retained_balance = retained_balance - ${w.amount} WHERE id = ${w.userId}`);
        await tx.insert(transactionsTable).values({ userId: w.userId, type: "withdrawal", amount: w.amount, description: `Retiro #${w.id} completado (bruto ${w.amount}, comisión ${w.feeAmount}, neto pagado ${w.netAmount})` });
        await recordFinancialOperation(tx, { idempotencyKey: `withdrawal-complete:${w.id}`, operationType: "withdrawal_complete", userId: w.userId, referenceType: "withdrawal", referenceId: w.id, amount: w.amount, metadata: { method: w.method, grossAmount: w.amount, feePercent: w.feePercent, feeAmount: w.feeAmount, netAmount: w.netAmount, firstApprovedBy: updatedWithdrawal.reviewedBy, secondApprovedBy: updatedWithdrawal.secondApprovedBy } });
      } else {
        await tx.execute(sql`UPDATE user_payment_balances
          SET available_balance = available_balance + ${w.amount},
              retained_balance = GREATEST(retained_balance - ${w.amount}, 0), updated_at = NOW()
          WHERE user_id = ${w.userId} AND method = ${w.method}`);
        await tx.execute(sql`UPDATE users SET balance = balance + ${w.amount}, retained_balance = retained_balance - ${w.amount} WHERE id = ${w.userId}`);
        await recordFinancialOperation(tx, { idempotencyKey: `withdrawal-release:${w.id}`, operationType: "withdrawal_release", userId: w.userId, referenceType: "withdrawal", referenceId: w.id, amount: w.amount, metadata: { method: w.method } });
      }
      await tx.insert(auditLogTable).values({
        action: needsSecondApproval ? "withdrawal_second_approval_completed" : `withdrawal_${action}`,
        entityType: "withdrawal", entityId: w.id, performedBy: req.userId!,
        details: JSON.stringify({ notes: adminNotes || "", firstApprovedBy: updatedWithdrawal.reviewedBy, secondApprovedBy: updatedWithdrawal.secondApprovedBy }),
      });
      return updatedWithdrawal;
    });
    if (!reviewResult) return res.status(409).json({ error: "El retiro cambió de estado durante la revisión. Actualiza la lista e inténtalo de nuevo." });

    if (action === "completed") {
      await createNotification({ userId: w.userId, type: "withdrawal", title: "Retiro completado", message: `Tu retiro bruto de ${parseFloat(w.amount)} CUP fue procesado. Comisión: ${parseFloat(w.feeAmount)} CUP. Enviado: ${parseFloat(w.netAmount)} CUP.`, email: true });
    } else {
      await createNotification({ userId: w.userId, type: "withdrawal", title: "Retiro rechazado", message: `Tu retiro de ${parseFloat(w.amount)} fue rechazado. El saldo fue devuelto. ${adminNotes || ""}`, email: true });
    }

    return res.json(await enrichWithdrawal(reviewResult));
  } catch (err) {
    if (err instanceof Error && err.message === "SECOND_APPROVAL_PERMISSION_REQUIRED") {
      return res.status(403).json({ error: "No tienes permiso para la segunda aprobación de retiros", code: "SECOND_APPROVAL_PERMISSION_REQUIRED" });
    }
    req.log.error(err);
    return res.status(500).json({ error: "Error interno" });
  }
});

export default router;
