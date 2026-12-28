import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

const KEY_VERSION = 1;
const ALGORITHM = "aes-256-gcm";

function encryptionKey(): Buffer {
  const configured = process.env.SPORTS_PROVIDER_ENCRYPTION_KEY;
  if (!configured || !/^[a-fA-F0-9]{64}$/.test(configured)) {
    throw new Error("SPORTS_PROVIDER_ENCRYPTION_KEY_MISSING_OR_INVALID");
  }
  return Buffer.from(configured, "hex");
}

function associatedData(providerId: number): Buffer {
  return Buffer.from(`betpro:sports-provider-secret:v${KEY_VERSION}:provider:${providerId}`, "utf8");
}

export function encryptProviderSecret(plaintext: string, providerId: number) {
  if (typeof plaintext !== "string" || plaintext.length === 0) throw new Error("PROVIDER_SECRET_EMPTY");
  const nonce = randomBytes(12);
  const cipher = createCipheriv(ALGORITHM, encryptionKey(), nonce);
  cipher.setAAD(associatedData(providerId));
  const ciphertext = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  return {
    ciphertext: ciphertext.toString("base64"),
    nonce: nonce.toString("base64"),
    authTag: cipher.getAuthTag().toString("base64"),
    keyVersion: KEY_VERSION,
  };
}

export function decryptProviderSecret(input: {
  providerId: number;
  ciphertext: string;
  nonce: string;
  authTag: string;
  keyVersion: number;
}): string {
  if (input.keyVersion !== KEY_VERSION) throw new Error("PROVIDER_SECRET_KEY_VERSION_UNSUPPORTED");
  const decipher = createDecipheriv(ALGORITHM, encryptionKey(), Buffer.from(input.nonce, "base64"));
  decipher.setAAD(associatedData(input.providerId));
  decipher.setAuthTag(Buffer.from(input.authTag, "base64"));
  return Buffer.concat([
    decipher.update(Buffer.from(input.ciphertext, "base64")),
    decipher.final(),
  ]).toString("utf8");
}
