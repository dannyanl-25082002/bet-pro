import { Router } from "express";
import { db, notificationsTable } from "@workspace/db";
import { eq, desc, and, inArray } from "drizzle-orm";
import { requireAuth } from "../middlewares/auth.middleware";
import { parseId } from "../lib/input";

const router = Router();

// GET /api/notifications
router.get("/", requireAuth, async (req, res) => {
  try {
    const unreadOnly = req.query.unreadOnly === "true";
    let notifications;
    if (unreadOnly) {
      notifications = await db.select().from(notificationsTable).where(and(eq(notificationsTable.userId, req.userId!), eq(notificationsTable.isRead, false))).orderBy(desc(notificationsTable.createdAt));
    } else {
      notifications = await db.select().from(notificationsTable).where(eq(notificationsTable.userId, req.userId!)).orderBy(desc(notificationsTable.createdAt));
    }
    return res.json(notifications);
  } catch (err) {
    req.log.error(err);
    return res.status(500).json({ error: "Error interno" });
  }
});

// POST /api/notifications/mark-read
router.post("/mark-read", requireAuth, async (req, res) => {
  try {
    const { ids, all } = req.body ?? {};
    if (all === true) {
      await db.update(notificationsTable).set({ isRead: true }).where(eq(notificationsTable.userId, req.userId!));
    } else if (Array.isArray(ids) && ids.length > 0) {
      const validIds = ids.slice(0, 500).map(parseId).filter((id): id is number => id !== null);
      if (validIds.length !== Math.min(ids.length, 500)) return res.status(400).json({ error: "Alguno de los ids no es válido" });
      await db.update(notificationsTable).set({ isRead: true }).where(and(eq(notificationsTable.userId, req.userId!), inArray(notificationsTable.id, validIds)));
    }
    return res.json({ message: "Notificaciones marcadas como leídas" });
  } catch (err) {
    req.log.error(err);
    return res.status(500).json({ error: "Error interno" });
  }
});

export default router;
