import { Router } from "express";
import { db, usersTable, transactionsTable } from "@workspace/db";
import { eq, desc, sql } from "drizzle-orm";
import { requireAuth } from "../middlewares/auth.middleware";
import { getPaymentBalances, getTransactionTotals } from "../lib/funds";

const router = Router();

// GET /api/wallet
router.get("/", requireAuth, async (req, res) => {
  try {
    const [user] = await db.select().from(usersTable).where(eq(usersTable.id, req.userId!)).limit(1);
    if (!user) return res.status(404).json({ error: "Usuario no encontrado" });

    const paymentBalances = await getPaymentBalances(req.userId!);
    const { totalDeposited, totalWithdrawn, totalWon, totalLost } = await getTransactionTotals(req.userId!);

    return res.json({
      userId: user.id,
      balance: parseFloat(user.balance),
      retainedBalance: parseFloat(user.retainedBalance),
      totalDeposited,
      totalWithdrawn,
      totalWon,
      totalLost,
      paymentBalances: paymentBalances.map(balance => ({
        method: balance.method,
        availableBalance: parseFloat(balance.availableBalance),
        retainedBalance: parseFloat(balance.retainedBalance),
      })),
    });
  } catch (err) {
    req.log.error(err);
    return res.status(500).json({ error: "Error interno" });
  }
});

// GET /api/wallet/history
router.get("/history", requireAuth, async (req, res) => {
  try {
    const page = Math.max(1, parseInt(req.query.page as string) || 1);
    const limit = Math.min(100, Math.max(1, parseInt(req.query.limit as string) || 20));
    const offset = (page - 1) * limit;

    const data = await db
      .select()
      .from(transactionsTable)
      .where(eq(transactionsTable.userId, req.userId!))
      .orderBy(desc(transactionsTable.createdAt))
      .limit(limit)
      .offset(offset);

    const [{ count }] = await db.select({ count: sql<number>`count(*)::int` }).from(transactionsTable).where(eq(transactionsTable.userId, req.userId!));

    return res.json({
      data: data.map(t => ({ ...t, amount: parseFloat(t.amount) })),
      total: count,
      page,
      limit,
    });
  } catch (err) {
    req.log.error(err);
    return res.status(500).json({ error: "Error interno" });
  }
});

export default router;
