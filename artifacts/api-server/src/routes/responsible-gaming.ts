import { Router } from "express";
import { db } from "@workspace/db";
import { sql } from "drizzle-orm";
import { requireAuth, requirePermission } from "../middlewares/auth.middleware";

const router = Router();
const LIMIT_FIELDS = [
  "dailyLossLimit", "weeklyLossLimit", "monthlyLossLimit",
  "dailyDepositLimit", "weeklyDepositLimit", "monthlyDepositLimit",
] as const;
const DB_FIELDS = [
  "daily_loss_limit", "weekly_loss_limit", "monthly_loss_limit",
  "daily_deposit_limit", "weekly_deposit_limit", "monthly_deposit_limit",
] as const;

function parseLimit(value: unknown): string | null | undefined {
  if (value === undefined) return undefined;
  if (value === null || value === "") return null;
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0 || n > 1_000_000_000) return undefined;
  return n.toFixed(2);
}
function parseFutureDate(value: unknown): Date | null | undefined {
  if (value === undefined) return undefined;
  if (value === null || value === "") return null;
  if (typeof value !== "string") return undefined;
  const d = new Date(value);
  return Number.isFinite(d.getTime()) && d.getTime() > Date.now() ? d : undefined;
}
function serialize(row: Record<string, unknown> | undefined) {
  const value = row ?? {};
  const exclusions = [value.self_excluded_until, value.legacy_self_excluded_until]
    .filter(Boolean).map(item => new Date(String(item))).filter(item => Number.isFinite(item.getTime()));
  const effectiveExclusion = exclusions.sort((a, b) => a.getTime() - b.getTime()).at(-1) ?? null;
  return {
    dailyLossLimit: value.daily_loss_limit == null ? null : Number(value.daily_loss_limit),
    weeklyLossLimit: value.weekly_loss_limit == null ? null : Number(value.weekly_loss_limit),
    monthlyLossLimit: value.monthly_loss_limit == null ? null : Number(value.monthly_loss_limit),
    dailyDepositLimit: value.daily_deposit_limit == null ? null : Number(value.daily_deposit_limit),
    weeklyDepositLimit: value.weekly_deposit_limit == null ? null : Number(value.weekly_deposit_limit),
    monthlyDepositLimit: value.monthly_deposit_limit == null ? null : Number(value.monthly_deposit_limit),
    coolOffUntil: value.cool_off_until && new Date(String(value.cool_off_until)).getTime() > Date.now() ? value.cool_off_until : null,
    selfExcludedUntil: effectiveExclusion && effectiveExclusion.getTime() > Date.now() ? effectiveExclusion : null,
    selfExclusionPermanent: Boolean(value.self_exclusion_permanent),
  };
}

router.get("/", requireAuth, async (req, res) => {
  try {
    const result = await db.execute(sql`SELECT c.*, u.self_excluded_until AS legacy_self_excluded_until
      FROM users u LEFT JOIN responsible_gaming_controls c ON c.user_id = u.id
      WHERE u.id = ${req.userId} LIMIT 1`);
    return res.json(serialize(result.rows[0] as Record<string, unknown> | undefined));
  } catch (err) {
    req.log.error(err);
    return res.status(500).json({ error: "No se pudieron consultar los controles de juego responsable" });
  }
});

router.patch("/", requireAuth, async (req, res) => {
  try {
    const body = req.body ?? {};
    const limits: Array<string | null> = [];
    for (const field of LIMIT_FIELDS) {
      const parsed = parseLimit(body[field]);
      if (body[field] !== undefined && parsed === undefined) return res.status(400).json({ error: "Los límites deben ser números positivos y no superar 1.000.000.000" });
      limits.push(parsed === undefined ? null : parsed);
    }
    const coolOff = parseFutureDate(body.coolOffUntil);
    const exclusion = parseFutureDate(body.selfExcludedUntil);
    if ((body.coolOffUntil !== undefined && body.coolOffUntil !== null && body.coolOffUntil !== "" && coolOff === undefined)
      || (body.selfExcludedUntil !== undefined && body.selfExcludedUntil !== null && body.selfExcludedUntil !== "" && exclusion === undefined)) {
      return res.status(400).json({ error: "Las fechas deben ser válidas y futuras" });
    }
    if (body.selfExclusionPermanent !== undefined && typeof body.selfExclusionPermanent !== "boolean") {
      return res.status(400).json({ error: "selfExclusionPermanent debe ser booleano" });
    }

    const result = await db.transaction(async (tx) => {
      const userResult = await tx.execute(sql`SELECT id, self_excluded_until FROM users WHERE id = ${req.userId} FOR UPDATE`);
      const userState = userResult.rows[0] as { id: number; self_excluded_until: Date | null } | undefined;
      if (!userState) throw new Error("Usuario no encontrado");
      const currentResult = await tx.execute(sql`SELECT * FROM responsible_gaming_controls WHERE user_id = ${req.userId} FOR UPDATE`);
      const current = currentResult.rows[0] as Record<string, unknown> | undefined;
      const now = Date.now();
      const currentCoolOff = current?.cool_off_until ? new Date(String(current.cool_off_until)) : null;
      const exclusionDates = [current?.self_excluded_until, userState.self_excluded_until]
        .filter(Boolean).map(value => new Date(String(value))).filter(value => Number.isFinite(value.getTime()));
      const currentExclusion = exclusionDates.sort((a, b) => a.getTime() - b.getTime()).at(-1) ?? null;
      const currentPermanent = Boolean(current?.self_exclusion_permanent);
      if (currentPermanent && body.selfExclusionPermanent === false) {
        throw new Error("No se puede revertir una autoexclusión permanente.");
      }
      if (currentCoolOff && currentCoolOff.getTime() > now && body.coolOffUntil !== undefined) {
        if (coolOff === null || (coolOff && coolOff.getTime() < currentCoolOff.getTime())) {
          throw new Error("Un período de enfriamiento activo no se puede cancelar ni acortar.");
        }
      }
      if (currentExclusion && currentExclusion.getTime() > now && body.selfExcludedUntil !== undefined) {
        if (exclusion === null || (exclusion && exclusion.getTime() < currentExclusion.getTime())) {
          throw new Error("Una autoexclusión activa no se puede cancelar ni acortar.");
        }
      }
      const values = DB_FIELDS.map((field, index) => {
        const input = LIMIT_FIELDS[index];
        const parsed = parseLimit(body[input]);
        return body[input] === undefined ? (current?.[field] ?? null) : parsed ?? null;
      });
      const nextCoolOff = body.coolOffUntil === undefined ? currentCoolOff : coolOff;
      const nextExclusion = body.selfExcludedUntil === undefined ? currentExclusion : exclusion;
      const permanent = body.selfExclusionPermanent === undefined ? currentPermanent : body.selfExclusionPermanent;
      await tx.execute(sql`INSERT INTO responsible_gaming_controls (
        user_id, daily_loss_limit, weekly_loss_limit, monthly_loss_limit,
        daily_deposit_limit, weekly_deposit_limit, monthly_deposit_limit,
        cool_off_until, self_excluded_until, self_exclusion_permanent, updated_at
      ) VALUES (
        ${req.userId}, ${values[0]}, ${values[1]}, ${values[2]}, ${values[3]}, ${values[4]}, ${values[5]},
        ${nextCoolOff}, ${permanent ? null : nextExclusion}, ${permanent}, now()
      ) ON CONFLICT (user_id) DO UPDATE SET
        daily_loss_limit = EXCLUDED.daily_loss_limit,
        weekly_loss_limit = EXCLUDED.weekly_loss_limit,
        monthly_loss_limit = EXCLUDED.monthly_loss_limit,
        daily_deposit_limit = EXCLUDED.daily_deposit_limit,
        weekly_deposit_limit = EXCLUDED.weekly_deposit_limit,
        monthly_deposit_limit = EXCLUDED.monthly_deposit_limit,
        cool_off_until = EXCLUDED.cool_off_until,
        self_excluded_until = EXCLUDED.self_excluded_until,
        self_exclusion_permanent = EXCLUDED.self_exclusion_permanent,
        updated_at = now()`);
      const action = permanent || exclusion ? (currentExclusion || currentPermanent ? "self_exclusion_extended" : "self_exclusion_started")
        : nextCoolOff && (!currentCoolOff || nextCoolOff.getTime() > currentCoolOff.getTime()) ? "cool_off_started" : "limits_updated";
      await tx.execute(sql`UPDATE users SET self_excluded_until = ${permanent ? null : nextExclusion}, updated_at = now()
        WHERE id = ${req.userId}`);
      await tx.execute(sql`INSERT INTO responsible_gaming_audit (user_id, actor_user_id, action, details)
        VALUES (${req.userId}, ${req.userId}, ${action}, ${JSON.stringify({ limits: values, coolOffUntil: nextCoolOff, selfExcludedUntil: nextExclusion, selfExclusionPermanent: permanent })}::jsonb)`);
      const updated = await tx.execute(sql`SELECT c.*, u.self_excluded_until AS legacy_self_excluded_until
        FROM responsible_gaming_controls c JOIN users u ON u.id = c.user_id
        WHERE c.user_id = ${req.userId}`);
      return updated.rows[0] as Record<string, unknown>;
    });
    return res.json(serialize(result));
  } catch (err) {
    const message = err instanceof Error ? err.message : "";
    if (message.includes("no se puede") || message.includes("No se puede")) return res.status(409).json({ error: message });
    req.log.error(err);
    return res.status(500).json({ error: "No se pudieron guardar los controles" });
  }
});

router.get("/admin/overview", requirePermission("dashboard.view"), async (req, res) => {
  try {
    const result = await db.execute(sql`SELECT u.id AS "userId", u.username, u.email,
      c.daily_loss_limit AS "dailyLossLimit", c.weekly_loss_limit AS "weeklyLossLimit",
      c.monthly_loss_limit AS "monthlyLossLimit", c.daily_deposit_limit AS "dailyDepositLimit",
      c.weekly_deposit_limit AS "weeklyDepositLimit", c.monthly_deposit_limit AS "monthlyDepositLimit",
      c.cool_off_until AS "coolOffUntil", GREATEST(c.self_excluded_until, u.self_excluded_until) AS "selfExcludedUntil",
      COALESCE(c.self_exclusion_permanent, false) AS "selfExclusionPermanent", COALESCE(c.updated_at, u.updated_at) AS "updatedAt"
      FROM users u LEFT JOIN responsible_gaming_controls c ON c.user_id = u.id
      WHERE c.self_exclusion_permanent = true OR c.self_excluded_until > now()
        OR u.self_excluded_until > now() OR c.cool_off_until > now()
      ORDER BY c.updated_at DESC LIMIT 200`);
    return res.json({ data: result.rows });
  } catch (err) {
    req.log.error(err);
    return res.status(500).json({ error: "No se pudo consultar el resumen de cumplimiento" });
  }
});

router.get("/admin/age-verification/pending", requirePermission("responsible_gaming.manage"), async (req, res) => {
  try {
    const result = await db.execute(sql`SELECT id, username, email,
      terms_accepted_at AS "termsAcceptedAt", created_at AS "createdAt"
      FROM users WHERE age_verification_status = 'pending' AND age_verified_at IS NULL AND role = 'user'
      ORDER BY created_at ASC LIMIT 200`);
    return res.json({ data: result.rows });
  } catch (err) {
    req.log.error(err);
    return res.status(500).json({ error: "No se pudieron consultar las verificaciones pendientes" });
  }
});

router.post("/admin/users/:id/age-verification", requirePermission("responsible_gaming.manage"), async (req, res) => {
  try {
    const userId = Number(req.params.id);
    const { verified, reason } = req.body ?? {};
    if (!Number.isSafeInteger(userId) || userId <= 0) return res.status(400).json({ error: "ID de usuario no válido" });
    if (typeof verified !== "boolean") return res.status(400).json({ error: "verified debe ser booleano" });
    if (typeof reason !== "string" || reason.trim().length < 10 || reason.trim().length > 500) {
      return res.status(400).json({ error: "Debes registrar un motivo de revisión de entre 10 y 500 caracteres" });
    }
    const result = await db.transaction(async (tx) => {
      const updated = await tx.execute(sql`UPDATE users SET age_verified_at = ${verified ? new Date() : null},
        age_verification_status = ${verified ? "verified" : "rejected"}, updated_at = now()
        WHERE id = ${userId} AND role = 'user' RETURNING id, age_verified_at, age_verification_status`);
      if (!updated.rows.length) return null;
      await tx.execute(sql`INSERT INTO responsible_gaming_audit (user_id, actor_user_id, action, details)
        VALUES (${userId}, ${req.userId}, 'admin_review',
          ${JSON.stringify({ type: "age_verification", verified, reason: reason.trim() })}::jsonb)`);
      return updated.rows[0] as { id: number; age_verified_at: Date | null; age_verification_status: string };
    });
    if (!result) return res.status(404).json({ error: "Usuario no encontrado" });
    return res.json({ userId: result.id, ageVerifiedAt: result.age_verified_at, status: result.age_verification_status });
  } catch (err) {
    req.log.error(err);
    return res.status(500).json({ error: "No se pudo registrar la revisión de edad" });
  }
});

export default router;
