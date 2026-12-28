import { Router } from "express";
import { db, depositsTable, usersTable, userPaymentBalancesTable, transactionsTable, settingsTable, auditLogTable } from "@workspace/db";
import { and, eq, ne, desc, sql, inArray, getTableColumns } from "drizzle-orm";
import { requireAuth, requirePermission } from "../middlewares/auth.middleware";
import { createNotification } from "../lib/notifications";
import { getPaymentBalances } from "../lib/funds";
import { parseDepositInput } from "../lib/deposit-validation";
import { validateIdParam } from "../lib/input";
import { recordFinancialOperation } from "../lib/financial-operations";

const router = Router();
router.param("id", validateIdParam);

function envNumber(name: string, fallback: number): number {
  const value = Number(process.env[name]);
  return Number.isFinite(value) && value > 0 ? value : fallback;
}
const DEPOSIT_LIMITS = { min: envNumber("MIN_DEPOSIT", 1), max: envNumber("MAX_DEPOSIT", 1_000_000) };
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

const MAX_PENDING_DEPOSITS = 5;

async function isPaymentMethodEnabled(method: string): Promise<boolean> {
  if (method === "crypto") return false;
  const [setting] = await db.select({ value: settingsTable.value }).from(settingsTable)
    .where(eq(settingsTable.key, "payment_info")).limit(1);
  if (!setting) return false;
  try {
    const config = JSON.parse(setting.value) as Record<string, { enabled?: boolean }>;
    const key = method === "saldo_movil" ? "saldoMovil" : method;
    return config[key]?.enabled === true;
  } catch {
    return false;
  }
}

function isUniqueViolation(err: unknown): boolean {
  const code = (err as { code?: string; cause?: { code?: string } } | null);
  return code?.code === "23505" || code?.cause?.code === "23505";
}

async function getUserDeposit(deposit: typeof depositsTable.$inferSelect) {
  const [user] = await db.select().from(usersTable).where(eq(usersTable.id, deposit.userId)).limit(1);
  return {
    ...deposit,
    amount: parseFloat(deposit.amount),
    user: user ? { id: user.id, name: user.name, username: user.username, email: user.email, phone: user.phone, role: user.role, status: user.status, balance: parseFloat(user.balance), retainedBalance: parseFloat(user.retainedBalance), createdAt: user.createdAt } : null,
  };
}

// GET /api/deposits
router.get("/", requireAuth, async (req, res) => {
  try {
    const { status } = req.query;
    const pageNum = Math.max(1, parseInt(req.query.page as string) || 1);
    const limitNum = Math.min(100, Math.max(1, parseInt(req.query.limit as string) || 20));
    const filters = [eq(depositsTable.userId, req.userId!)];
    if (typeof status === "string" && status) {
      if (!["pending", "approved", "rejected", "more_info"].includes(status)) return res.status(400).json({ error: "Estado no válido" });
      filters.push(eq(depositsTable.status, status as typeof depositsTable.$inferSelect.status));
    }
    const where = and(...filters);
    const [{ count }] = await db.select({ count: sql<number>`count(*)::int` }).from(depositsTable).where(where);
    // El comprobante (imagen en base64) no viaja en los listados: se pide con GET /deposits/:id.
    const { proofImageUrl: _proof, ...listColumns } = getTableColumns(depositsTable);
    const rows = await db.select({ ...listColumns, hasProof: sql<boolean>`${depositsTable.proofImageUrl} IS NOT NULL` }).from(depositsTable).where(where)
      .orderBy(desc(depositsTable.createdAt)).limit(limitNum).offset((pageNum - 1) * limitNum);
    return res.json({ data: rows.map(d => ({ ...d, amount: parseFloat(d.amount) })), total: count, page: pageNum, limit: limitNum });
  } catch (err) {
    req.log.error(err);
    return res.status(500).json({ error: "Error interno" });
  }
});

// POST /api/deposits
router.post("/", requireAuth, async (req, res) => {
  try {
    const ageVerificationRequired = process.env.REQUIRE_AGE_VERIFICATION === "true"
      || (process.env.NODE_ENV === "production" && process.env.REQUIRE_AGE_VERIFICATION !== "false");
    if (ageVerificationRequired) {
      const ageCheck = await db.execute(sql`SELECT age_verified_at FROM users WHERE id = ${req.userId} LIMIT 1`);
      if (!(ageCheck.rows[0] as { age_verified_at?: Date | null } | undefined)?.age_verified_at) {
        return res.status(403).json({ error: "Tu edad aún no ha sido verificada. Contacta con soporte.", code: "AGE_VERIFICATION_REQUIRED" });
      }
    }
    const parsed = parseDepositInput(req.body, DEPOSIT_LIMITS);
    if (!parsed.ok) return res.status(400).json({ error: parsed.error });
    const { amount, method, fromPhone, reference, txHash, proofImageUrl, notes } = parsed.value;
    const rules = await readFinancialRules();
    if (amount < rules.minDeposit) return res.status(400).json({ error: `El depósito mínimo es ${rules.minDeposit.toFixed(2)} CUP.` });
    const snapshot = feeSnapshot(amount, rules.depositFeePercent);
    if (!(await isPaymentMethodEnabled(method))) {
      return res.status(409).json({ error: "Este método de depósito no está habilitado actualmente. Consulta los métodos disponibles en la pantalla de depósitos." });
    }

    const [{ count: pendingCount }] = await db.select({ count: sql<number>`count(*)::int` }).from(depositsTable)
      .where(and(eq(depositsTable.userId, req.userId!), eq(depositsTable.status, "pending")));
    if (pendingCount >= MAX_PENDING_DEPOSITS) {
      return res.status(429).json({ error: "Tienes demasiados depósitos pendientes. Espera a que se revisen antes de enviar otro." });
    }

    // Una misma referencia (por método) o hash solo puede usarse en un depósito que no haya sido rechazado.
    const duplicateFilter = reference
      ? and(eq(depositsTable.method, method), eq(depositsTable.reference, reference), ne(depositsTable.status, "rejected"))
      : and(eq(depositsTable.txHash, txHash!), ne(depositsTable.status, "rejected"));
    const [duplicate] = await db.select({ id: depositsTable.id }).from(depositsTable).where(duplicateFilter).limit(1);
    if (duplicate) return res.status(409).json({ error: "Esta referencia o transacción ya fue registrada en otro depósito" });

    const [deposit] = await db.insert(depositsTable).values({
      userId: req.userId!,
      amount: amount.toFixed(2),
      feePercent: rules.depositFeePercent.toFixed(4), feeAmount: snapshot.fee, netAmount: snapshot.net,
      method,
      fromPhone,
      reference,
      txHash,
      proofImageUrl,
      notes,
    }).returning();
    await createNotification({ userId: req.userId!, type: "deposit", title: "Depósito enviado", message: `Tu solicitud de depósito de $${amount} está siendo revisada.` });
    return res.status(201).json({ ...deposit, amount: parseFloat(deposit.amount), user: null });
  } catch (err) {
    if (isUniqueViolation(err)) return res.status(409).json({ error: "Esta referencia o transacción ya fue registrada en otro depósito" });
    req.log.error(err);
    const dbErrorMessage = (err as { message?: string; cause?: { message?: string } } | null)?.cause?.message
      ?? (err as { message?: string } | null)?.message ?? "";
    if (dbErrorMessage.startsWith("RESPONSIBLE_GAMING_")) return res.status(403).json({ error: "Tu cuenta o tus límites de juego responsable no permiten este depósito." });
    return res.status(500).json({ error: "Error interno" });
  }
});

// GET /api/deposits/:id
router.get("/:id", requireAuth, async (req, res) => {
  try {
    const [deposit] = await db.select().from(depositsTable).where(eq(depositsTable.id, parseInt(req.params.id as string))).limit(1);
    if (!deposit) return res.status(404).json({ error: "Depósito no encontrado" });
    if (deposit.userId !== req.userId && req.userRole !== "admin") return res.status(403).json({ error: "Acceso denegado" });
    return res.json(await getUserDeposit(deposit));
  } catch (err) {
    req.log.error(err);
    return res.status(500).json({ error: "Error interno" });
  }
});

// POST /api/deposits/:id/review
router.post("/:id/review", requirePermission("finance.deposits.review"), async (req, res) => {
  try {
    const { action, adminNotes } = req.body;
    if (!["approved", "rejected", "more_info"].includes(action)) return res.status(400).json({ error: "Acción inválida" });
    const depositId = parseInt(req.params.id as string);
    if (!Number.isInteger(depositId)) return res.status(400).json({ error: "ID de depósito no válido" });
    const [deposit] = await db.select().from(depositsTable).where(eq(depositsTable.id, depositId)).limit(1);
    if (!deposit) return res.status(404).json({ error: "Depósito no encontrado" });
    if (deposit.userId === req.userId) return res.status(403).json({ error: "No puedes revisar tu propia solicitud financiera", code: "SELF_FINANCIAL_REVIEW_FORBIDDEN" });
    // "more_info" sigue abierto: tras pedir información el admin debe poder aprobar o rechazar.
    if (deposit.status !== "pending" && deposit.status !== "more_info") return res.status(400).json({ error: "Depósito ya fue procesado" });
    if (action === "approved") await getPaymentBalances(deposit.userId);

    const reviewResult = await db.transaction(async (tx) => {
      const [updatedDeposit] = await tx.update(depositsTable)
        .set({ status: action, adminNotes, reviewedAt: new Date() })
        .where(and(eq(depositsTable.id, deposit.id), inArray(depositsTable.status, ["pending", "more_info"])))
        .returning();
      if (!updatedDeposit) return null;
      if (action === "approved") {
        await tx.insert(userPaymentBalancesTable).values({ userId: deposit.userId, method: deposit.method }).onConflictDoNothing();
        await tx.execute(sql`UPDATE user_payment_balances
          SET available_balance = available_balance + ${deposit.netAmount}, updated_at = NOW()
          WHERE user_id = ${deposit.userId} AND method = ${deposit.method}`);
        await tx.execute(sql`UPDATE users SET balance = balance + ${deposit.netAmount} WHERE id = ${deposit.userId}`);
        await tx.insert(transactionsTable).values({ userId: deposit.userId, type: "deposit", amount: deposit.netAmount, description: `Depósito #${deposit.id} aprobado (bruto ${deposit.amount}, comisión ${deposit.feeAmount})` });
        await recordFinancialOperation(tx, { idempotencyKey: `deposit-credit:${deposit.id}`, operationType: "deposit_credit", userId: deposit.userId, referenceType: "deposit", referenceId: deposit.id, amount: deposit.netAmount, metadata: { method: deposit.method, grossAmount: deposit.amount, feePercent: deposit.feePercent, feeAmount: deposit.feeAmount, netAmount: deposit.netAmount } });
      }
      await tx.insert(auditLogTable).values({
        action: `deposit_${action}`, entityType: "deposit", entityId: deposit.id,
        performedBy: req.userId!, details: adminNotes || "",
      });
      return updatedDeposit;
    });
    if (!reviewResult) return res.status(400).json({ error: "Depósito ya fue procesado" });
    const updated = reviewResult;

    if (action === "approved") {
      await createNotification({ userId: deposit.userId, type: "deposit", title: "Depósito aprobado", message: `Tu depósito de ${parseFloat(deposit.amount)} fue aprobado. Comisión: ${parseFloat(deposit.feeAmount)}. Acreditado: ${parseFloat(deposit.netAmount)} CUP.`, email: true });
    } else if (action === "rejected") {
      await createNotification({ userId: deposit.userId, type: "deposit", title: "Depósito rechazado", message: `Tu depósito de $${parseFloat(deposit.amount)} fue rechazado. ${adminNotes || ""}`, email: true });
    } else {
      await createNotification({ userId: deposit.userId, type: "deposit", title: "Información requerida", message: `Se necesita más información sobre tu depósito. ${adminNotes || ""}`, email: true });
    }

    return res.json(await getUserDeposit(updated));
  } catch (err) {
    req.log.error(err);
    return res.status(500).json({ error: "Error interno" });
  }
});

export default router;
