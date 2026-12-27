import jwt from "jsonwebtoken";
import bcrypt from "bcryptjs";
import crypto from "node:crypto";
import { resolveSecret, isAccessPayload, isRefreshPayload, isTwoFactorPayload } from "./security";

// En producción faltan secretos => el servidor no arranca (ver resolveSecret).
const NODE_ENV = process.env.NODE_ENV;
const JWT_SECRET = resolveSecret("JWT_SECRET", process.env.JWT_SECRET, "betpro-dev-only-jwt-secret", NODE_ENV);
const JWT_REFRESH_SECRET = resolveSecret("JWT_REFRESH_SECRET", process.env.JWT_REFRESH_SECRET, "betpro-dev-only-refresh-secret", NODE_ENV);
const ACCESS_EXPIRES = "15m";
const REFRESH_EXPIRES = "7d";
const TWO_FACTOR_EXPIRES = "5m";
// Clave dedicada para TOTP. La clave legacy se conserva solo para descifrar secretos ya almacenados.
const LEGACY_ENCRYPTION_KEY = crypto.createHash("sha256")
  .update(resolveSecret("SESSION_SECRET", process.env.SESSION_SECRET || process.env.JWT_SECRET, "betpro-dev-only-two-factor-key", NODE_ENV))
  .digest();
const ENCRYPTION_KEY = process.env.MFA_ENCRYPTION_KEY
  ? crypto.createHash("sha256").update(resolveSecret("MFA_ENCRYPTION_KEY", process.env.MFA_ENCRYPTION_KEY, "", NODE_ENV)).digest()
  : LEGACY_ENCRYPTION_KEY;

export function hashPassword(password: string): Promise<string> {
  return bcrypt.hash(password, 12);
}

export function comparePassword(password: string, hash: string): Promise<boolean> {
  return bcrypt.compare(password, hash);
}

export function signAccessToken(payload: { userId: number; role: string; sessionId: string }) {
  return jwt.sign(payload, JWT_SECRET, { expiresIn: ACCESS_EXPIRES });
}

export function signRefreshToken(payload: { userId: number; sessionId: string; tokenId: string }) {
  return jwt.sign(payload, JWT_REFRESH_SECRET, { expiresIn: REFRESH_EXPIRES });
}

export function verifyAccessToken(token: string): { userId: number; role: string; sessionId: string; iat?: number } {
  const payload = jwt.verify(token, JWT_SECRET);
  // Rechaza el token temporal de 2FA (mismo secreto, lleva `purpose`): no puede usarse como sesión.
  if (!isAccessPayload(payload)) throw new Error("Invalid access token");
  return { userId: payload.userId, role: payload.role, sessionId: payload.sessionId, iat: (payload as { iat?: number }).iat };
}

export function verifyRefreshToken(token: string): { userId: number; sessionId: string; tokenId: string; iat?: number } {
  const payload = jwt.verify(token, JWT_REFRESH_SECRET);
  if (!isRefreshPayload(payload)) throw new Error("Invalid refresh token");
  return { userId: payload.userId, sessionId: payload.sessionId, tokenId: payload.tokenId, iat: (payload as { iat?: number }).iat };
}

export function signTwoFactorToken(payload: { userId: number; role: string }) {
  return jwt.sign({ ...payload, purpose: "2fa" }, JWT_SECRET, { expiresIn: TWO_FACTOR_EXPIRES });
}

export function verifyTwoFactorToken(token: string): { userId: number; role: "admin"; purpose: "2fa" } {
  const payload = jwt.verify(token, JWT_SECRET);
  if (!isTwoFactorPayload(payload)) throw new Error("Invalid two-factor token");
  return payload;
}

export function encryptTwoFactorSecret(secret: string): string {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", ENCRYPTION_KEY, iv);
  const encrypted = Buffer.concat([cipher.update(secret, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return Buffer.concat([iv, tag, encrypted]).toString("base64url");
}

export function decryptTwoFactorSecret(value: string): string {
  const raw = Buffer.from(value, "base64url");
  const iv = raw.subarray(0, 12);
  const tag = raw.subarray(12, 28);
  const encrypted = raw.subarray(28);
  const decryptWith = (key: Buffer) => {
    const decipher = crypto.createDecipheriv("aes-256-gcm", key, iv);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(encrypted), decipher.final()]).toString("utf8");
  };
  try {
    return decryptWith(ENCRYPTION_KEY);
  } catch (primaryError) {
    if (ENCRYPTION_KEY.equals(LEGACY_ENCRYPTION_KEY)) throw primaryError;
    // Lectura compatible durante la rotación; los secretos nuevos se cifran con la clave dedicada.
    return decryptWith(LEGACY_ENCRYPTION_KEY);
  }
}

export function generateTotpSecret(): string {
  return base32Encode(crypto.randomBytes(20));
}

export function generateRecoveryCode(): string {
  return crypto.randomBytes(5).toString("hex").toUpperCase();
}

function base32Encode(input: Buffer): string {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  let bits = 0;
  let value = 0;
  let output = "";
  for (const byte of input) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      output += alphabet[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) output += alphabet[(value << (5 - bits)) & 31];
  return output;
}

function base32Decode(input: string): Buffer {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  let bits = 0;
  let value = 0;
  const output: number[] = [];
  for (const char of input.toUpperCase().replace(/=+$/, "")) {
    const index = alphabet.indexOf(char);
    if (index < 0) throw new Error("Invalid base32 secret");
    value = (value << 5) | index;
    bits += 5;
    if (bits >= 8) {
      output.push((value >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  return Buffer.from(output);
}

function hotp(secret: string, counter: number): string {
  const counterBuffer = Buffer.alloc(8);
  counterBuffer.writeBigUInt64BE(BigInt(counter));
  const digest = crypto.createHmac("sha1", base32Decode(secret)).update(counterBuffer).digest();
  const offset = digest[digest.length - 1] & 0x0f;
  const binary = ((digest[offset] & 0x7f) << 24) |
    ((digest[offset + 1] & 0xff) << 16) |
    ((digest[offset + 2] & 0xff) << 8) |
    (digest[offset + 3] & 0xff);
  return String(binary % 1_000_000).padStart(6, "0");
}

export function getTotpCounter(timestamp = Date.now()): number {
  return Math.floor(timestamp / 30_000);
}

export function verifyTotp(secret: string, code: string, lastUsedCounter?: number | null): number | null {
  const normalized = String(code).replace(/\s/g, "");
  if (!/^\d{6}$/.test(normalized)) return null;
  const current = getTotpCounter();
  for (const offset of [-1, 0, 1]) {
    const counter = current + offset;
    if (counter <= (lastUsedCounter ?? -1)) continue;
    if (hotp(secret, counter) === normalized) return counter;
  }
  return null;
}

export function createOtpAuthUrl(secret: string, email: string): string {
  return `otpauth://totp/BetPro:${encodeURIComponent(email)}?secret=${secret}&issuer=BetPro&algorithm=SHA1&digits=6&period=30`;
}
