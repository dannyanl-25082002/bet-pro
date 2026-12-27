import { logger } from "./logger";
import type { Email } from "./mailer-template";
import { randomBytes } from "node:crypto";

export { buildPasswordResetEmail, buildVerifyEmail, buildEmailChangedNotice, buildNotificationEmail } from "./mailer-template";
export type { Email } from "./mailer-template";

type GoogleTokenResponse = { access_token?: string; expires_in?: number; error?: string };
let cachedAccessToken: string | null = null;
let accessTokenExpiresAt = 0;
let tokenRequest: Promise<string> | null = null;

function requiredEnv(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) throw new Error("Missing required email configuration: " + name);
  return value;
}

async function getGoogleAccessToken(): Promise<string> {
  if (cachedAccessToken && Date.now() < accessTokenExpiresAt - 60_000) return cachedAccessToken;
  if (tokenRequest) return tokenRequest;
  tokenRequest = (async () => {
    const body = new URLSearchParams({
      client_id: requiredEnv("GMAIL_CLIENT_ID"),
      client_secret: requiredEnv("GMAIL_CLIENT_SECRET"),
      refresh_token: requiredEnv("GMAIL_REFRESH_TOKEN"),
      grant_type: "refresh_token",
    });
    const response = await fetch("https://oauth2.googleapis.com/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body,
      signal: AbortSignal.timeout(15_000),
    });
    const payload = await response.json().catch(() => ({})) as GoogleTokenResponse;
    if (!response.ok || !payload.access_token) {
      logger.error({ status: response.status, providerError: payload.error ?? "invalid_token_response" }, "Gmail OAuth token refresh failed");
      throw new Error("Gmail OAuth token refresh failed");
    }
    cachedAccessToken = payload.access_token;
    accessTokenExpiresAt = Date.now() + Math.max(60, payload.expires_in ?? 3600) * 1000;
    return cachedAccessToken;
  })();
  try {
    return await tokenRequest;
  } finally {
    tokenRequest = null;
  }
}

function base64Url(value: string): string {
  return Buffer.from(value, "utf8").toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function encodeHeader(value: string): string {
  return "=?UTF-8?B?" + Buffer.from(value, "utf8").toString("base64") + "?=";
}

function buildRawMessage(email: Email, sender: string): string {
  if (/[\r\n]/.test(email.to) || /[\r\n]/.test(email.subject) || /[\r\n]/.test(sender)) {
    throw new Error("Invalid email header value");
  }
  const boundary = "betpro_" + randomBytes(18).toString("hex");
  const lines = [
    "From: BetPro <" + sender + ">",
    "To: " + email.to,
    "Subject: " + encodeHeader(email.subject),
    "MIME-Version: 1.0",
    'Content-Type: multipart/alternative; boundary="' + boundary + '"',
    "",
    "--" + boundary,
    'Content-Type: text/plain; charset="UTF-8"',
    "Content-Transfer-Encoding: base64",
    "",
    Buffer.from(email.text, "utf8").toString("base64").replace(/.{1,76}/g, "$&\r\n").trim(),
    "--" + boundary,
    'Content-Type: text/html; charset="UTF-8"',
    "Content-Transfer-Encoding: base64",
    "",
    Buffer.from(email.html, "utf8").toString("base64").replace(/.{1,76}/g, "$&\r\n").trim(),
    "--" + boundary + "--",
    "",
  ];
  return base64Url(lines.join("\r\n"));
}

/** Sends transactional mail through Gmail API using OAuth2 refresh-token credentials. */
export async function sendEmail(email: Email): Promise<boolean> {
  try {
    const sender = requiredEnv("GMAIL_SENDER_EMAIL").toLowerCase();
    if (!/^[^\s<>@]+@[^\s<>@]+\.[^\s<>@]+$/.test(sender)) throw new Error("GMAIL_SENDER_EMAIL is invalid");
    if (!/^[^\s<>@]+@[^\s<>@]+\.[^\s<>@]+$/.test(email.to) || /[\r\n]/.test(email.to)) throw new Error("Recipient email address is invalid");

    const accessToken = await getGoogleAccessToken();
    const response = await fetch("https://gmail.googleapis.com/gmail/v1/users/me/messages/send", {
      method: "POST",
      headers: { Authorization: "Bearer " + accessToken, "Content-Type": "application/json" },
      body: JSON.stringify({ raw: buildRawMessage(email, sender) }),
      signal: AbortSignal.timeout(20_000),
    });
    if (!response.ok) {
      logger.error({ status: response.status }, "Gmail API rejected the email");
      if (response.status === 401) {
        cachedAccessToken = null;
        accessTokenExpiresAt = 0;
      }
      return false;
    }
    return true;
  } catch (err) {
    logger.error({ err }, "Gmail email delivery failed");
    return false;
  }
}
