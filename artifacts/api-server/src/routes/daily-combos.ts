import { Router } from "express";
import { db } from "@workspace/db";
import { sql } from "drizzle-orm";
import { requirePermission } from "../middlewares/auth.middleware";
import { logAudit } from "../lib/audit";

const router = Router();
const validId = (value: unknown) => Number.isSafeInteger(Number(value)) && Number(value) > 0;
const dateOnly = (value: unknown) => typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value);

router.get("/today", async (_req, res) => {
  try {
    const combo = await db.execute(sql`SELECT id, combo_date AS "comboDate", title, description
      FROM daily_combos WHERE status = 'published' AND combo_date = (now() AT TIME ZONE 'America/Havana')::date LIMIT 1`);
    if (!combo.rows.length) return res.json({ combo: null });
    const row = combo.rows[0] as { id: number; comboDate: string; title: string; description: string };
    const items = await db.execute(sql`SELECT i.event_id AS "eventId", i.market_id AS "marketId", i.odds_id AS "oddsId",
      i.event_name AS "eventName", i.market_name AS "marketName", i.odds_label AS "oddsLabel",
      i.odds_value AS "oddsValue", e.status AS "eventStatus", e.start_time AS "startTime",
      o.value AS "currentOdds", o.is_active AS "oddsActive", m.is_active AS "marketActive", m.is_locked AS "marketLocked"
      FROM daily_combo_items i JOIN events e ON e.id = i.event_id
      JOIN markets m ON m.id = i.market_id JOIN odds o ON o.id = i.odds_id
      WHERE i.combo_id = ${row.id} ORDER BY i.sort_order`);
    const selections = items.rows.map(item => item as Record<string, unknown>);
    const valid = selections.length >= 2 && selections.every(item =>
      (String(item.eventStatus) === "live" || (String(item.eventStatus) === "upcoming" && new Date(String(item.startTime)).getTime() > Date.now())) &&
      item.oddsActive === true && item.marketActive === true && item.marketLocked === false &&
      Number(item.currentOdds) >= 1.01);
    if (!valid) return res.json({ combo: null, unavailable: true });
    const totalOdds = selections.reduce((total, item) => total * Number(item.currentOdds), 1);
    return res.json({ combo: { ...row, totalOdds: Number(totalOdds.toFixed(2)), selections: selections.map(item => ({
      eventId: item.eventId, marketId: item.marketId, oddsId: item.oddsId,
      eventName: item.eventName, marketName: item.marketName, oddsLabel: item.oddsLabel,
      oddsValue: Number(item.currentOdds), startTime: item.startTime,
    })) } });
  } catch (error) {
    res.req.log.error(error);
    return res.status(500).json({ error: "No se pudo cargar el Combo del Día" });
  }
});

router.get("/admin", requirePermission("events.manage"), async (_req, res) => {
  try {
    const result = await db.execute(sql`SELECT c.id, c.combo_date AS "comboDate", c.title, c.description,
      c.status, c.created_at AS "createdAt", count(i.id)::int AS "selectionCount"
      FROM daily_combos c LEFT JOIN daily_combo_items i ON i.combo_id = c.id
      GROUP BY c.id ORDER BY c.combo_date DESC LIMIT 60`);
    return res.json(result.rows);
  } catch (error) {
    res.req.log.error(error);
    return res.status(500).json({ error: "No se pudieron cargar los combos" });
  }
});

router.post("/admin", requirePermission("events.manage"), async (req, res) => {
  const { date, title, description, items } = req.body ?? {};
  if (!dateOnly(date) || typeof title !== "string" || title.trim().length < 3 || title.trim().length > 120 ||
      (description !== undefined && (typeof description !== "string" || description.length > 500)) ||
      !Array.isArray(items) || items.length < 2 || items.length > 10 ||
      items.some((item: any) => !validId(item?.eventId) || !validId(item?.marketId) || !validId(item?.oddsId))) {
    return res.status(400).json({ error: "Datos no válidos: indica fecha, título y entre 2 y 10 selecciones." });
  }
  const ids = items.map((item: any) => Number(item.oddsId));
  if (new Set(ids).size !== ids.length) return res.status(400).json({ error: "No repitas selecciones en el mismo combo." });\n  const eventIds = items.map((item: any) => Number(item.eventId));\n  if (new Set(eventIds).size !== eventIds.length) return res.status(400).json({ error: "El Combo del Día debe contener eventos diferentes." });
  try {
    const result = await db.transaction(async tx => {
      const verified = await tx.execute(sql`SELECT e.id AS "eventId", m.id AS "marketId", o.id AS "oddsId",
        concat(ht.name, ' vs ', at.name) AS "eventName", m.name AS "marketName", o.label AS "oddsLabel",
        o.value AS "oddsValue", e.status AS "eventStatus"
        FROM odds o JOIN markets m ON m.id = o.market_id JOIN events e ON e.id = m.event_id
        JOIN teams ht ON ht.id = e.home_team_id JOIN teams at ON at.id = e.away_team_id
        WHERE o.id = ANY(${ids}::int[]) AND o.is_active = true AND o.value::numeric >= 1.01
          AND m.is_active = true AND m.is_locked = false AND e.status IN ('upcoming','live')`);
      if (verified.rows.length !== items.length) throw new Error("SELECTION_UNAVAILABLE");
      const byOdds = new Map(verified.rows.map((item: any) => [Number(item.oddsId), item]));
      for (const item of items as any[]) {
        const row = byOdds.get(Number(item.oddsId)) as any;
        if (!row || Number(row.eventId) !== Number(item.eventId) || Number(row.marketId) !== Number(item.marketId)) throw new Error("SELECTION_MISMATCH");
      }
      const inserted = await tx.execute(sql`INSERT INTO daily_combos (combo_date, title, description, status, created_by)
        VALUES (${date}::date, ${title.trim()}, ${typeof description === "string" ? description.trim() : ""}, 'draft', ${req.userId})
        ON CONFLICT (combo_date) DO UPDATE SET title = EXCLUDED.title, description = EXCLUDED.description,
          status = 'draft', updated_at = now()
        RETURNING id`);
      const comboId = Number((inserted.rows[0] as { id: number }).id);
      await tx.execute(sql`DELETE FROM daily_combo_items WHERE combo_id = ${comboId}`);
      for (let index = 0; index < items.length; index++) {
        const row = byOdds.get(Number((items[index] as any).oddsId)) as any;
        await tx.execute(sql`INSERT INTO daily_combo_items
          (combo_id, event_id, market_id, odds_id, sort_order, event_name, market_name, odds_label, odds_value)
          VALUES (${comboId}, ${row.eventId}, ${row.marketId}, ${row.oddsId}, ${index},
            ${row.eventName}, ${row.marketName}, ${row.oddsLabel}, ${row.oddsValue})`);
      }
      return { id: comboId, selections: items.length };
    });
    await logAudit({ action: "save_daily_combo", entityType: "daily_combo", entityId: result.id, performedBy: req.userId!, details: JSON.stringify({ date, selections: result.selections }) });
    return res.status(201).json({ ...result, status: "draft", message: "Combo guardado como borrador. Publícalo cuando esté revisado." });
  } catch (error) {
    const message = error instanceof Error ? error.message : "";
    if (message === "SELECTION_UNAVAILABLE") return res.status(409).json({ error: "Una o varias selecciones ya no están disponibles." });
    if (message === "SELECTION_MISMATCH") return res.status(400).json({ error: "La selección no coincide con su evento o mercado." });
    res.req.log.error(error);
    return res.status(500).json({ error: "No se pudo guardar el Combo del Día" });
  }
});

router.patch("/admin/:id", requirePermission("events.manage"), async (req, res) => {
  const id = Number(req.params.id);
  const status = req.body?.status;
  if (!validId(id) || !["published", "archived", "draft"].includes(status)) return res.status(400).json({ error: "ID o estado no válido" });
  try {
    if (status === "published") {
      const check = await db.execute(sql`SELECT c.id, c.combo_date, count(i.id)::int AS items,
        count(*) FILTER (WHERE e.status NOT IN ('upcoming','live') OR e.status IS NULL OR (e.status = 'upcoming' AND e.start_time <= NOW()) OR
          o.is_active = false OR m.is_active = false OR m.is_locked = true OR o.value::numeric < 1.01)::int AS invalid
        FROM daily_combos c LEFT JOIN daily_combo_items i ON i.combo_id = c.id
        LEFT JOIN events e ON e.id = i.event_id LEFT JOIN markets m ON m.id = i.market_id
        LEFT JOIN odds o ON o.id = i.odds_id WHERE c.id = ${id}
        GROUP BY c.id`);
      const row = check.rows[0] as { items: number; invalid: number; combo_date: string } | undefined;
      if (!row) return res.status(404).json({ error: "Combo no encontrado" });
      if (Number(row.items) < 2 || Number(row.invalid) > 0) return res.status(409).json({ error: "El combo tiene selecciones suspendidas o no válidas." });
    }
    const updated = await db.execute(sql`UPDATE daily_combos SET status = ${status}, updated_at = now()
      WHERE id = ${id} RETURNING id, status, combo_date AS "comboDate"`);
    if (!updated.rows.length) return res.status(404).json({ error: "Combo no encontrado" });
    await logAudit({ action: "update_daily_combo", entityType: "daily_combo", entityId: id, performedBy: req.userId!, details: status });
    return res.json(updated.rows[0]);
  } catch (error) {
    res.req.log.error(error);
    return res.status(500).json({ error: "No se pudo actualizar el Combo del Día" });
  }
});

export default router;
