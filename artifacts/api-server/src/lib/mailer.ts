import { logger } from "./logger";
import type { Email } from "./mailer-template";

export { buildPasswordResetEmail, buildVerifyEmail, buildEmailChangedNotice, buildNotificationEmail } from "./mailer-template";
export type { Email } from "./mailer-template";

/**
 * Envía un email con la API de Resend (https://resend.com), sin dependencias extra.
 * Variables: RESEND_API_KEY y MAIL_FROM (por ejemplo "BetPro <no-reply@tudominio.com>").
 * Devuelve false si no hay configuración o si el proveedor rechaza el envío.
 */
export async function sendEmail(email: Email): Promise<boolean> {
  const apiKey = process.env.RESEND_API_KEY;
  const from = process.env.MAIL_FROM;
  if (!apiKey || !from) {
    logger.warn("Email no configurado (RESEND_API_KEY / MAIL_FROM): no se envió el mensaje");
    return false;
  }
  try {
    const response = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
      body: JSON.stringify({ from, to: [email.to], subject: email.subject, html: email.html, text: email.text }),
    });
    if (!response.ok) {
      logger.error({ status: response.status }, "El proveedor de email rechazó el envío");
      return false;
    }
    return true;
  } catch (err) {
    logger.error({ err }, "No se pudo enviar el email");
    return false;
  }
}
