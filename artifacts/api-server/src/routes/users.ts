import { Router } from "express";
import { db, usersTable } from "@workspace/db";
import { eq, sql } from "drizzle-orm";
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
    const { dailyBetLimit, weeklyBetLimit, monthlyBetLimit, selfExcludedUntil } = req.body ?? {};
    const updates: Record<string, unknown> = { updatedAt: new Date() };
    for (const [key, value] of [["dailyBetLimit", dailyBetLimit], ["weeklyBetLimit", weeklyBetLimit], ["monthlyBetLimit", monthlyBetLimit]] as const) {
      if (value !== undefined && value !== null && (!Number.isFinite(Number(value)) || Number(value) < 1 || Number(value) > 1_000_000_000)) {
        return res.status(400).json({ error: "Los límites deben ser mayores que cero y razonables" });
      }
      if (value !== undefined) updates[key] = value === null ? null : String(value);
    }
    let requested: Date | null | undefined;
    if (selfExcludedUntil !== undefined) {
      requested = null;
      if (selfExcludedUntil !== null && selfExcludedUntil !== "") {
        requested = new Date(selfExcludedUntil);
        if (Number.isNaN(requested.getTime()) || requested <= new Date()) {
          return res.status(400).json({ error: "La fecha de autoexclusión debe ser futura" });
        }
      }
    }

    const user = await db.transaction(async (tx) => {
      const userStateResult = await tx.execute(sql`SELECT id, self_excluded_until FROM users WHERE id = ${req.userId} FOR UPDATE`);
      const userState = userStateResult.rows[0] as { id: number; self_excluded_until: Date | null } | undefined;
      if (!userState) return null;
      const controlsResult = await tx.execute(sql`SELECT self_excluded_until, self_exclusion_permanent
        FROM responsible_gaming_controls WHERE user_id = ${req.userId} FOR UPDATE`);
      const controls = controlsResult.rows[0] as { self_excluded_until: Date | null; self_exclusion_permanent: boolean } | undefined;
      if (requested !== undefined) {
        if (controls?.self_exclusion_permanent) {
          throw new Error("RG_LOCKED:Una autoexclusión permanente no se puede modificar.");
        }
        const exclusions = [userState.self_excluded_until, controls?.self_excluded_until]
          .filter(Boolean).map(value => new Date(String(value)));
        const current = exclusions.sort((a, b) => a.getTime() - b.getTime()).at(-1);
        const blocked = checkSelfExclusionChange(current, requested);
        if (blocked) throw new Error("RG_LOCKED:" + blocked);
        updates.selfExcludedUntil = requested;
      }

      const [updated] = await tx.update(usersTable).set(updates).where(eq(usersTable.id, req.userId!)).returning();
      if (requested !== undefined) {
        await tx.execute(sql`INSERT INTO responsible_gaming_controls (user_id, self_excluded_until)
          VALUES (${req.userId}, ${requested})
          ON CONFLICT (user_id) DO UPDATE SET self_excluded_until = EXCLUDED.self_excluded_until, updated_at = now()`);
      }
      const changed = dailyBetLimit !== undefined || weeklyBetLimit !== undefined ||
        monthlyBetLimit !== undefined || requested !== undefined;
      if (changed) {
        const action = requested !== undefined
          ? requested === null ? "limits_updated"
            : controls?.self_excluded_until || userState.self_excluded_until ? "self_exclusion_extended" : "self_exclusion_started"
          : "limits_updated";
        await tx.execute(sql`INSERT INTO responsible_gaming_audit (user_id, actor_user_id, action, details)
          VALUES (${req.userId}, ${req.userId}, ${action},
            ${JSON.stringify({ source: "legacy_users_responsible_settings", dailyBetLimit, weeklyBetLimit, monthlyBetLimit, selfExcludedUntil: requested ?? undefined })}::jsonb)`);
      }
      return updated;
    });
    if (!user) return res.status(404).json({ error: "Usuario no encontrado" });
    return res.json(responsibleSettings(user));
  } catch (err) {
    const message = err instanceof Error ? err.message : "";
    if (message.startsWith("RG_LOCKED:")) return res.status(409).json({ error: message.slice("RG_LOCKED:".length) });
    req.log.error(err);
    return res.status(500).json({ error: "Error interno" });
  }
});

export default router;
