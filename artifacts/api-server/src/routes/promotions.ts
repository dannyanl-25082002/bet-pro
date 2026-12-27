import { Router } from "express";
import { db } from "@workspace/db";
import { sql } from "drizzle-orm";
import { requireAuth, requirePermission } from "../middlewares/auth.middleware";
import { logAudit } from "../lib/audit";

const router = Router();
const normalizeCode = (value: unknown) => typeof value === "string" ? value.trim().toUpperCase() : "";

router.get("/active", requireAuth, async (req, res) => {
  try {
    const result = await db.execute(sql`SELECT p.id, p.code, p.title, p.description,
      p.odds_boost_percent AS "oddsBoostPercent", p.starts_at AS "startsAt", p.ends_at AS "endsAt",
      p.max_redemptions AS "maxRedemptions",
      (SELECT count(*)::int FROM promotion_redemptions r WHERE r.promotion_id = p.id AND r.user_id = ${req.userId}) AS "userRedemptions",
      p.max_per_user AS "maxPerUser"
      FROM promotions p WHERE p.is_active = true AND p.starts_at <= NOW() AND p.ends_at > NOW()
      AND (p.max_redemptions IS NULL OR (SELECT count(*) FROM promotion_redemptions r WHERE r.promotion_id = p.id) < p.max_redemptions)
      ORDER BY p.ends_at ASC`);
    return res.json(result.rows);
  } catch (err) {
    req.log.error(err);
    return res.status(500).json({ error: "No se pudieron cargar las promociones" });
  }
});

router.post("/redeem", requireAuth, async (req, res) => {
  const code = normalizeCode(req.body?.code);
  if (!/^[A-Z0-9_-]{3,32}$/.test(code)) return res.status(400).json({ error: "Código promocional no válido" });
  try {
    const result = await db.transaction(async tx => {
      const rows = await tx.execute(sql`SELECT * FROM promotions WHERE code = ${code} AND is_active = true FOR UPDATE`);
      const promo = rows.rows[0] as { id: number; title: string; odds_boost_percent: string; starts_at: Date; ends_at: Date; max_redemptions: number | null; max_per_user: number } | undefined;
      if (!promo || new Date(promo.starts_at).getTime() > Date.now() || new Date(promo.ends_at).getTime() <= Date.now()) throw new Error("PROMO_UNAVAILABLE");
      const totals = await tx.execute(sql`SELECT count(*)::int AS total,
        count(*) FILTER (WHERE user_id = ${req.userId})::int AS mine
        FROM promotion_redemptions WHERE promotion_id = ${promo.id}`);
      const counts = totals.rows[0] as { total: number; mine: number };
      if ((promo.max_redemptions !== null && counts.total >= promo.max_redemptions) || counts.mine >= promo.max_per_user) throw new Error("PROMO_LIMIT");
      await tx.execute(sql`INSERT INTO promotion_redemptions (promotion_id, user_id, odds_boost_percent)
        VALUES (${promo.id}, ${req.userId}, ${promo.odds_boost_percent})`);
      return { id: promo.id, title: promo.title, oddsBoostPercent: Number(promo.odds_boost_percent) };
    });
    return res.status(201).json({ message: "Promoción activada para tu cuenta", promotion: result });
  } catch (err) {
    const message = err instanceof Error ? err.message : "";
    if (message === "PROMO_UNAVAILABLE") return res.status(404).json({ error: "Promoción no disponible" });
    if (message === "PROMO_LIMIT") return res.status(409).json({ error: "Ya utilizaste esta promoción o se agotaron sus usos" });
    req.log.error(err);
    return res.status(500).json({ error: "No se pudo activar la promoción" });
  }
});

router.get("/", requirePermission("promotions.manage"), async (req, res) => {
  try {
    const result = await db.execute(sql`SELECT p.*, count(r.id)::int AS redemption_count
      FROM promotions p LEFT JOIN promotion_redemptions r ON r.promotion_id = p.id
      GROUP BY p.id ORDER BY p.created_at DESC`);
    return res.json(result.rows);
  } catch (err) {
    req.log.error(err);
    return res.status(500).json({ error: "No se pudieron cargar las promociones" });
  }
});

router.post("/", requirePermission("promotions.manage"), async (req, res) => {
  const code = normalizeCode(req.body?.code);
  const title = typeof req.body?.title === "string" ? req.body.title.trim() : "";
  const description = typeof req.body?.description === "string" ? req.body.description.trim().slice(0, 500) : "";
  const boost = Number(req.body?.oddsBoostPercent);
  const startsAt = new Date(req.body?.startsAt);
  const endsAt = new Date(req.body?.endsAt);
  const maxRedemptions = req.body?.maxRedemptions === null || req.body?.maxRedemptions === undefined ? null : Number(req.body.maxRedemptions);
  const maxPerUser = Number(req.body?.maxPerUser ?? 1);
  if (!/^[A-Z0-9_-]{3,32}$/.test(code) || title.length < 3 || title.length > 100
    || !Number.isFinite(boost) || boost <= 0 || boost > 100
    || Number.isNaN(startsAt.getTime()) || Number.isNaN(endsAt.getTime()) || endsAt <= startsAt
    || (maxRedemptions !== null && (!Number.isInteger(maxRedemptions) || maxRedemptions < 1))
    || !Number.isInteger(maxPerUser) || maxPerUser < 1 || maxPerUser > 10) {
    return res.status(400).json({ error: "Datos de promoción no válidos" });
  }
  try {
    const result = await db.execute(sql`INSERT INTO promotions
      (code, title, description, odds_boost_percent, starts_at, ends_at, max_redemptions, max_per_user, is_active, created_by)
      VALUES (${code}, ${title}, ${description}, ${boost.toFixed(2)}, ${startsAt.toISOString()}, ${endsAt.toISOString()},
        ${maxRedemptions}, ${maxPerUser}, ${req.body?.isActive === true}, ${req.userId})
      RETURNING *`);
    await logAudit({ action: "create_promotion", entityType: "promotion", entityId: Number((result.rows[0] as { id: number }).id), performedBy: req.userId!, details: code });
    return res.status(201).json(result.rows[0]);
  } catch (err) {
    req.log.error(err);
    return res.status(409).json({ error: "No se pudo crear la promoción; comprueba que el código no exista" });
  }
});

router.patch("/:id", requirePermission("promotions.manage"), async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isSafeInteger(id) || id <= 0 || typeof req.body?.isActive !== "boolean") return res.status(400).json({ error: "Identificador o estado no válido" });
  try {
    const result = await db.execute(sql`UPDATE promotions SET is_active = ${req.body.isActive}
      WHERE id = ${id} RETURNING id, code, title, is_active AS "isActive", starts_at AS "startsAt", ends_at AS "endsAt"`);
    if (!result.rows.length) return res.status(404).json({ error: "Promoción no encontrada" });
    await logAudit({ action: "update_promotion", entityType: "promotion", entityId: id, performedBy: req.userId!, details: JSON.stringify({ isActive: req.body.isActive }) });
    return res.json(result.rows[0]);
  } catch (err) { req.log.error(err); return res.status(500).json({ error: "No se pudo actualizar la promoción" }); }
});

export default router;
