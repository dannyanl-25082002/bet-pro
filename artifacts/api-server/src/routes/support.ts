import { Router } from "express";
import { db, supportTicketsTable, supportMessagesTable, usersTable } from "@workspace/db";
import { and, desc, eq, inArray, sql } from "drizzle-orm";
import { requireAuth, requirePermission } from "../middlewares/auth.middleware";
import { createNotification } from "../lib/notifications";
import { validateIdParam, parseId, cleanString } from "../lib/input";

const router = Router();
router.param("id", validateIdParam);

const TICKET_STATUSES = ["open", "in_progress", "waiting_user", "resolved", "closed"];
const TICKET_PRIORITIES = ["low", "normal", "high", "urgent"];
const MAX_TICKETS_OPEN_PER_USER = 10;

async function ticketDetail(id: number) {
  const [ticket] = await db.select().from(supportTicketsTable).where(eq(supportTicketsTable.id, id)).limit(1);
  if (!ticket) return null;
  const messages = await db.select().from(supportMessagesTable).where(eq(supportMessagesTable.ticketId, id)).orderBy(supportMessagesTable.createdAt);
  const [user] = await db.select().from(usersTable).where(eq(usersTable.id, ticket.userId)).limit(1);
  return { ...ticket, messages, user: user ? { id: user.id, name: user.name, username: user.username, email: user.email, phone: user.phone, role: user.role, status: user.status, balance: parseFloat(user.balance), retainedBalance: parseFloat(user.retainedBalance), createdAt: user.createdAt } : null };
}

router.get("/tickets", requireAuth, async (req, res) => {
  try {
    const tickets = await db.select().from(supportTicketsTable).where(eq(supportTicketsTable.userId, req.userId!)).orderBy(desc(supportTicketsTable.updatedAt));
    return res.json(tickets);
  } catch (err) {
    req.log.error(err);
    return res.status(500).json({ error: "Error interno" });
  }
});

router.post("/tickets", requireAuth, async (req, res) => {
  try {
    const subject = cleanString(req.body?.subject, 3, 120);
    const category = cleanString(req.body?.category, 2, 40);
    const message = cleanString(req.body?.message, 1, 4000);
    if (!subject || !category || !message) return res.status(400).json({ error: "Asunto (3-120 caracteres), categoría y mensaje (hasta 4000) son requeridos" });
    const [{ count: openTickets }] = await db.select({ count: sql<number>`count(*)::int` }).from(supportTicketsTable)
      .where(and(eq(supportTicketsTable.userId, req.userId!), inArray(supportTicketsTable.status, ["open", "in_progress", "waiting_user"])));
    if (openTickets >= MAX_TICKETS_OPEN_PER_USER) return res.status(429).json({ error: "Tienes demasiados tickets abiertos. Espera a que se resuelvan antes de abrir otro." });
    const [ticket] = await db.insert(supportTicketsTable).values({ userId: req.userId!, subject, category }).returning();
    await db.insert(supportMessagesTable).values({ ticketId: ticket.id, senderId: req.userId!, message });
    return res.status(201).json(await ticketDetail(ticket.id));
  } catch (err) {
    req.log.error(err);
    return res.status(500).json({ error: "Error interno" });
  }
});

router.get("/tickets/:id", requireAuth, async (req, res) => {
  try {
    const detail = await ticketDetail(Number(req.params.id));
    if (!detail) return res.status(404).json({ error: "Ticket no encontrado" });
    if (detail.userId !== req.userId && req.userRole !== "admin") return res.status(403).json({ error: "Acceso denegado" });
    return res.json(detail);
  } catch (err) {
    req.log.error(err);
    return res.status(500).json({ error: "Error interno" });
  }
});

router.post("/tickets/:id/messages", requireAuth, async (req, res) => {
  try {
    const ticketId = Number(req.params.id);
    const detail = await ticketDetail(ticketId);
    if (!detail) return res.status(404).json({ error: "Ticket no encontrado" });
    if (detail.userId !== req.userId && req.userRole !== "admin") return res.status(403).json({ error: "Acceso denegado" });
    const message = cleanString(req.body?.message, 1, 4000);
    if (!message) return res.status(400).json({ error: "El mensaje es requerido (hasta 4000 caracteres)" });
    const [created] = await db.insert(supportMessagesTable).values({ ticketId, senderId: req.userId!, message }).returning();
    await db.update(supportTicketsTable).set({ status: req.userRole === "admin" ? "waiting_user" : "open", updatedAt: new Date() }).where(eq(supportTicketsTable.id, ticketId));
    if (req.userRole === "admin") await createNotification({ userId: detail.userId, type: "system", title: "Respuesta de soporte", message: `Hay una nueva respuesta en tu ticket #${ticketId}.` });
    return res.status(201).json(created);
  } catch (err) {
    req.log.error(err);
    return res.status(500).json({ error: "Error interno" });
  }
});

router.get("/admin/tickets", requirePermission("support.manage"), async (req, res) => {
  try {
    const status = req.query.status as string | undefined;
    if (status && !TICKET_STATUSES.includes(status)) return res.status(400).json({ error: "Estado no válido" });
    const tickets = await db.select().from(supportTicketsTable)
      .where(status ? eq(supportTicketsTable.status, status as any) : undefined)
      .orderBy(desc(supportTicketsTable.updatedAt));
    return res.json(tickets);
  } catch (err) {
    req.log.error(err);
    return res.status(500).json({ error: "Error interno" });
  }
});

router.patch("/admin/tickets/:id", requirePermission("support.manage"), async (req, res) => {
  try {
    const id = Number(req.params.id);
    const { status, priority, assignedTo } = req.body ?? {};
    const reply = req.body?.message === undefined ? null : cleanString(req.body.message, 1, 4000);
    if (status !== undefined && !TICKET_STATUSES.includes(status)) return res.status(400).json({ error: "Estado no válido" });
    if (priority !== undefined && !TICKET_PRIORITIES.includes(priority)) return res.status(400).json({ error: "Prioridad no válida" });
    if (assignedTo !== undefined && assignedTo !== null && parseId(assignedTo) === null) return res.status(400).json({ error: "assignedTo no es válido" });
    if (req.body?.message !== undefined && !reply) return res.status(400).json({ error: "El mensaje debe tener entre 1 y 4000 caracteres" });
    const updates: Record<string, unknown> = { updatedAt: new Date() };
    if (status) updates.status = status;
    if (priority) updates.priority = priority;
    if (assignedTo !== undefined) updates.assignedTo = assignedTo;
    const [updated] = await db.update(supportTicketsTable).set(updates).where(eq(supportTicketsTable.id, id)).returning();
    if (!updated) return res.status(404).json({ error: "Ticket no encontrado" });
    if (reply) {
      await db.insert(supportMessagesTable).values({ ticketId: id, senderId: req.userId!, message: reply });
      await createNotification({ userId: updated.userId, type: "system", title: "Actualización de soporte", message: `Tu ticket #${id} ha sido actualizado.` });
    }
    return res.json(updated);
  } catch (err) {
    req.log.error(err);
    return res.status(500).json({ error: "Error interno" });
  }
});

export default router;