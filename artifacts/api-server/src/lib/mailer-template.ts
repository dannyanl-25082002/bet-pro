/** Plantillas de email (puras, sin dependencias). */
export interface Email {
  to: string;
  subject: string;
  html: string;
  text: string;
}

export function buildPasswordResetEmail(to: string, resetUrl: string): Email {
  return {
    to,
    subject: "Recupera tu contraseña de BetPro",
    text: `Recibimos una solicitud para restablecer tu contraseña.\n\nAbre este enlace (válido por 1 hora):\n${resetUrl}\n\nSi no fuiste tú, ignora este mensaje.`,
    html: `<p>Recibimos una solicitud para restablecer tu contraseña.</p><p><a href="${resetUrl}">Restablecer contraseña</a> (el enlace es válido por 1 hora).</p><p>Si no fuiste tú, ignora este mensaje.</p>`,
  };
}

const escapeHtml = (value: string) => value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

export function buildVerifyEmail(to: string, verifyUrl: string): Email {
  return {
    to,
    subject: "Confirma tu correo en BetPro",
    text: `Confirma tu correo electrónico abriendo este enlace (válido por 24 horas):\n${verifyUrl}\n\nSi no creaste una cuenta, ignora este mensaje.`,
    html: `<p>Confirma tu correo electrónico para poder retirar tus fondos.</p><p><a href="${verifyUrl}">Confirmar correo</a> (el enlace es válido por 24 horas).</p><p>Si no creaste una cuenta, ignora este mensaje.</p>`,
  };
}

/** Aviso al correo anterior cuando alguien cambia el email de la cuenta (protege contra robo de cuenta). */
export function buildEmailChangedNotice(to: string, newEmail: string): Email {
  return {
    to,
    subject: "El correo de tu cuenta de BetPro fue cambiado",
    text: `El correo de tu cuenta se cambió a ${newEmail}.\nSi no fuiste tú, contacta a soporte de inmediato.`,
    html: `<p>El correo de tu cuenta se cambió a <strong>${escapeHtml(newEmail)}</strong>.</p><p>Si no fuiste tú, contacta a soporte de inmediato.</p>`,
  };
}

/** Correo genérico para avisos importantes (depósitos, retiros, ajustes de saldo). */
export function buildNotificationEmail(to: string, title: string, message: string): Email {
  return {
    to,
    subject: title,
    text: `${title}\n\n${message}`,
    html: `<p><strong>${escapeHtml(title)}</strong></p><p>${escapeHtml(message)}</p>`,
  };
}
