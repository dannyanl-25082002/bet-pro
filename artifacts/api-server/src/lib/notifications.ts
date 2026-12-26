import { eq } from "drizzle-orm";
import { db, notificationsTable, usersTable } from "@workspace/db";
import { logger } from "./logger";
import { buildNotificationEmail, sendEmail } from "./mailer";

/**
 * Crea la notificación interna. Con `email: true` también se envía por correo (solo para avisos que importan:
 * depósitos y retiros resueltos, ajustes de saldo). Nunca bloquea la operación principal; si falla, queda en el log.
 */
export async function createNotification(params: {
  userId: number;
  type: "deposit" | "withdrawal" | "bet" | "system";
  title: string;
  message: string;
  email?: boolean;
}) {
  const { email, ...values } = params;
  try {
    await db.insert(notificationsTable).values(values);
  } catch (err) {
    logger.error({ err, userId: params.userId, type: params.type }, "No se pudo crear la notificación");
  }
  if (!email) return;
  try {
    const [user] = await db.select({ email: usersTable.email }).from(usersTable).where(eq(usersTable.id, params.userId)).limit(1);
    if (user) void sendEmail(buildNotificationEmail(user.email, params.title, params.message));
  } catch (err) {
    logger.error({ err, userId: params.userId }, "No se pudo enviar el aviso por correo");
  }
}
