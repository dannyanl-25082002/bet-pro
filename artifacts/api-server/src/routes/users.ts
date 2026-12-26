import { Router } from "express";
import { db, usersTable } from "@workspace/db";
import { eq } from "drizzle-orm";
import { requireAuth } from "../middlewares/auth.middleware";
import { cleanString } from "../lib/input";
import { checkSelfExclusionChange } from "../lib/responsible";

const router = Router();

function formatUser(user: typeof usersTable.$inferSelect) {
  return {
    id: user.id,
    name: user.name,
    username: user.username,
    email: user.email,
    phone: user.phone,
    role: user.role,
    status: user.status,
    balance: parseFloat(user.balance),
    retainedBalance: parseFloat(user.retainedBalance),
    emailVerified: Boolean(user.emailVerifiedAt),
    createdAt: user.createdAt,
  };
}

// GET /api/users/me
router.get("/me", requireAuth, async (req, res) => {
  try {
    const [user] = await db.select().from(usersTable).where(eq(usersTable.id, req.userId!)).limit(1);
    if (!user) return res.status(404).json({ error: "Usuario no encontrado" });
    return res.json(formatUser(user));
  } catch (err) {
    req.log.error(err);
    return res.status(500).json({ error: "Error interno" });
  }
});

// PATCH /api/users/me
router.patch("/me", requireAuth, async (req, res) => {
  try {
    const { name, phone } = req.body ?? {};
    const updates: Record<string, unknown> = { updatedAt: new Date() };
    if (name !== undefined && name !== "") {
      const clean = cleanString(name, 2, 80);
      if (!clean) return res.status(400).json({ error: "El nombre debe tener entre 2 y 80 caracteres" });
      updates.name = clean;
    }
    if (phone !== undefined && phone !== "") {
      const clean = cleanString(phone, 6, 20);
      if (!clean || !/^[+\d][\d\s-]{5,19}$/.test(clean)) return res.status(400).json({ error: "El teléfono no es válido" });
      updates.phone = clean;
    }
    const [user] = await db.update(usersTable).set(updates).where(eq(usersTable.id, req.userId!)).returning();
    return res.json(formatUser(user));
  } catch (err) {
    req.log.error(err);
    return res.status(500).json({ error: "Error interno" });
  }
});

function responsibleSettings(user: typeof usersTable.$inferSelect) {
  return {
    dailyBetLimit: user.dailyBetLimit ? parseFloat(user.dailyBetLimit) : null,
    weeklyBetLimit: user.weeklyBetLimit ? parseFloat(user.weeklyBetLimit) : null,
    monthlyBetLimit: user.monthlyBetLimit ? parseFloat(user.monthlyBetLimit) : null,
    selfExcludedUntil: user.selfExcludedUntil,
  };
}

router.get("/responsible-settings", requireAuth, async (req, res) => {
  try {
    const [user] = await db.select().from(usersTable).where(eq(usersTable.id, req.userId!)).limit(1);
    if (!user) return res.status(404).json({ error: "Usuario no encontrado" });
    return res.json(responsibleSettings(user));
  } catch (err) {
    req.log.error(err);
    return res.status(500).json({ error: "Error interno" });
  }
});

router.patch("/responsible-settings", requireAuth, async (req, res) => {
  try {
    const { dailyBetLimit, weeklyBetLimit, monthlyBetLimit, selfExcludedUntil } = req.body;
    const updates: Record<string, unknown> = { updatedAt: new Date() };
    for (const [key, value] of [["dailyBetLimit", dailyBetLimit], ["weeklyBetLimit", weeklyBetLimit], ["monthlyBetLimit", monthlyBetLimit]] as const) {
      if (value !== undefined && value !== null && (!Number.isFinite(Number(value)) || Number(value) < 1 || Number(value) > 1_000_000_000)) {
        return res.status(400).json({ error: "Los límites deben ser mayores que cero y razonables" });
      }
      if (value !== undefined) updates[key] = value === null ? null : String(value);
    }
    if (selfExcludedUntil !== undefined) {
      const [current] = await db.select({ selfExcludedUntil: usersTable.selfExcludedUntil }).from(usersTable).where(eq(usersTable.id, req.userId!)).limit(1);
      let requested: Date | null = null;
      if (selfExcludedUntil !== null && selfExcludedUntil !== "") {
        requested = new Date(selfExcludedUntil);
        if (Number.isNaN(requested.getTime()) || requested <= new Date()) return res.status(400).json({ error: "La fecha de autoexclusión debe ser futura" });
      }
      // Una autoexclusión activa no se puede levantar ni acortar, solo ampliar.
      const blocked = checkSelfExclusionChange(current?.selfExcludedUntil, requested);
      if (blocked) return res.status(400).json({ error: blocked });
      updates.selfExcludedUntil = requested;
    }
    const [user] = await db.update(usersTable).set(updates).where(eq(usersTable.id, req.userId!)).returning();
    return res.json(responsibleSettings(user));
  } catch (err) {
    req.log.error(err);
    return res.status(500).json({ error: "Error interno" });
  }
});

export default router;
