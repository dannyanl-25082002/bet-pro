import test from "node:test";
import assert from "node:assert/strict";
import { decryptProviderSecret, encryptProviderSecret } from "./provider-secret-crypto";

test("provider credentials encrypt and decrypt with AES-256-GCM", () => {
  const previous = process.env.SPORTS_PROVIDER_ENCRYPTION_KEY;
  process.env.SPORTS_PROVIDER_ENCRYPTION_KEY = "a".repeat(64);
  try {
    const encrypted = encryptProviderSecret("provider-api-token-example", 42);
    assert.notEqual(encrypted.ciphertext, "provider-api-token-example");
    assert.equal(decryptProviderSecret({ ...encrypted, providerId: 42 }), "provider-api-token-example");
    assert.notEqual(encrypted.nonce, encryptProviderSecret("provider-api-token-example", 42).nonce);
  } finally {
    if (previous === undefined) delete process.env.SPORTS_PROVIDER_ENCRYPTION_KEY;
    else process.env.SPORTS_PROVIDER_ENCRYPTION_KEY = previous;
  }
});

test("provider credential ciphertext cannot be moved to another provider", () => {
  const previous = process.env.SPORTS_PROVIDER_ENCRYPTION_KEY;
  process.env.SPORTS_PROVIDER_ENCRYPTION_KEY = "b".repeat(64);
  try {
    const encrypted = encryptProviderSecret("provider-api-token-example", 42);
    assert.throws(() => decryptProviderSecret({ ...encrypted, providerId: 43 }));
  } finally {
    if (previous === undefined) delete process.env.SPORTS_PROVIDER_ENCRYPTION_KEY;
    else process.env.SPORTS_PROVIDER_ENCRYPTION_KEY = previous;
  }
});

test("invalid or missing master key fails closed", () => {
  const previous = process.env.SPORTS_PROVIDER_ENCRYPTION_KEY;
  delete process.env.SPORTS_PROVIDER_ENCRYPTION_KEY;
  try {
    assert.throws(() => encryptProviderSecret("provider-api-token-example", 42), /SPORTS_PROVIDER_ENCRYPTION_KEY_MISSING_OR_INVALID/);
  } finally {
    if (previous === undefined) delete process.env.SPORTS_PROVIDER_ENCRYPTION_KEY;
    else process.env.SPORTS_PROVIDER_ENCRYPTION_KEY = previous;
  }
});
