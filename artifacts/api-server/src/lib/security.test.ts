import { test } from "node:test";
import assert from "node:assert/strict";
import { resolveSecret, isAccessPayload, isRefreshPayload, isTwoFactorPayload, parseAllowedOrigins, isTrustedRequestOrigin } from "./security";
import { normalizeEmail, validatePassword, parseRegistration } from "./auth-validation";
import { createRateLimiter } from "./rate-limit";
import { buildPasswordResetEmail } from "./mailer-template";

test("resolveSecret: en producción exige el secreto y 32+ caracteres", () => {
  assert.throws(() => resolveSecret("JWT_SECRET", undefined, "dev", "production"));
  assert.throws(() => resolveSecret("JWT_SECRET", "corto", "dev", "production"));
  assert.equal(resolveSecret("JWT_SECRET", "x".repeat(32), "dev", "production"), "x".repeat(32));
});

test("resolveSecret: fuera de producción usa el valor de desarrollo", () => {
  assert.equal(resolveSecret("JWT_SECRET", undefined, "dev", "development"), "dev");
  assert.equal(resolveSecret("JWT_SECRET", undefined, "dev", undefined), "dev");
  assert.equal(resolveSecret("JWT_SECRET", "real", "dev", "development"), "real");
});

test("isAccessPayload rechaza roles desconocidos, IDs inválidos y tokens temporales", () => {
  assert.equal(isAccessPayload({ userId: 1, role: "admin" }), true);
  assert.equal(isAccessPayload({ userId: 2, role: "user" }), true);
  assert.equal(isAccessPayload({ userId: 1, role: "admin", purpose: "2fa" }), false);
  assert.equal(isAccessPayload({ userId: "1", role: "admin" }), false);
  assert.equal(isAccessPayload({ userId: 0, role: "admin" }), false);
  assert.equal(isAccessPayload({ userId: 1, role: "owner" }), false);
  assert.equal(isAccessPayload({ userId: 1 }), false);
  assert.equal(isAccessPayload(null), false);
  assert.equal(isAccessPayload("token"), false);
});

test("isRefreshPayload acepta solo IDs válidos y rechaza payloads con otros propósitos", () => {
  assert.equal(isRefreshPayload({ userId: 7 }), true);
  assert.equal(isRefreshPayload({ userId: "7" }), false);
  assert.equal(isRefreshPayload({ userId: 0 }), false);
  assert.equal(isRefreshPayload({ userId: 7, role: "admin" }), false);
  assert.equal(isRefreshPayload({ userId: 7, purpose: "2fa" }), false);
  assert.equal(isRefreshPayload(null), false);
});

test("isTwoFactorPayload exige un administrador y el propósito 2FA", () => {
  assert.equal(isTwoFactorPayload({ userId: 7, role: "admin", purpose: "2fa" }), true);
  assert.equal(isTwoFactorPayload({ userId: 7, role: "user", purpose: "2fa" }), false);
  assert.equal(isTwoFactorPayload({ userId: 7, role: "admin" }), false);
  assert.equal(isTwoFactorPayload({ userId: 0, role: "admin", purpose: "2fa" }), false);
  assert.equal(isTwoFactorPayload(null), false);
});

test("normalizeEmail: minúsculas, recorta y valida formato", () => {
  assert.equal(normalizeEmail("  Juan@Example.COM "), "juan@example.com");
  for (const bad of ["", "juan", "juan@", "@x.com", "a b@x.com", 5, null, undefined, "a@b.c"]) {
    assert.equal(normalizeEmail(bad), null, String(bad));
  }
});

test("validatePassword: longitud, letra y número, máximo 72 bytes", () => {
  assert.equal(validatePassword("abc12345"), null);
  assert.notEqual(validatePassword("abc1234"), null);
  assert.notEqual(validatePassword("abcdefgh"), null);
  assert.notEqual(validatePassword("12345678"), null);
  assert.notEqual(validatePassword("a1".repeat(40)), null);
  assert.notEqual(validatePassword(undefined), null);
});

test("parseRegistration: caso válido y errores comunes", () => {
  const body = { name: "Juan Pérez", username: "juan_p", email: "Juan@Mail.com", phone: "+53 5555 1234", password: "clave1234", acceptTerms: true };
  const ok = parseRegistration(body);
  assert.equal(ok.ok, true);
  if (ok.ok) assert.equal(ok.value.email, "juan@mail.com");
  assert.equal(parseRegistration({ ...body, username: "a b" }).ok, false);
  assert.equal(parseRegistration({ ...body, username: "ab" }).ok, false);
  assert.equal(parseRegistration({ ...body, email: "nope" }).ok, false);
  assert.equal(parseRegistration({ ...body, phone: "abc" }).ok, false);
  assert.equal(parseRegistration({ ...body, password: "corta1" }).ok, false);
  assert.equal(parseRegistration({ ...body, name: "J" }).ok, false);
  assert.equal(parseRegistration({ ...body, acceptTerms: false }).ok, false);
  assert.equal(parseRegistration({ ...body, acceptTerms: "true" }).ok, false);
  assert.equal(parseRegistration({ ...body, acceptTerms: undefined }).ok, false);
  assert.equal(parseRegistration(undefined).ok, false);
});

test("rate limiter: bloquea al pasar el máximo y se libera con la ventana", () => {
  let time = 0;
  const limiter = createRateLimiter(() => time);
  for (let i = 0; i < 3; i++) assert.equal(limiter.hit("k", 3, 1000).limited, false);
  const blocked = limiter.hit("k", 3, 1000);
  assert.equal(blocked.limited, true);
  assert.ok(blocked.retryAfterSec >= 1);
  assert.equal(limiter.hit("otra", 3, 1000).limited, false);
  time = 1001;
  assert.equal(limiter.hit("k", 3, 1000).limited, false);
});

test("rate limiter: reset y barrido de entradas vencidas", () => {
  let time = 0;
  const limiter = createRateLimiter(() => time);
  limiter.hit("a", 1, 1000);
  limiter.hit("a", 1, 1000);
  limiter.reset("a");
  assert.equal(limiter.hit("a", 1, 1000).limited, false);
  limiter.hit("b", 1, 1000);
  time = 5000;
  limiter.sweep();
  assert.equal(limiter.size(), 0);
});

test("isTrustedRequestOrigin exige un Origin exacto permitido en producción", () => {
  const allowed = ["https://app.example.com", "https://admin.example.com"];
  assert.equal(isTrustedRequestOrigin("https://app.example.com", "production", allowed), true);
  assert.equal(isTrustedRequestOrigin("https://evil.example", "production", allowed), false);
  assert.equal(isTrustedRequestOrigin(undefined, "production", allowed), false);
  assert.equal(isTrustedRequestOrigin("", "production", allowed), false);
  assert.equal(isTrustedRequestOrigin("https://app.example.com/", "production", allowed), false);
  assert.equal(isTrustedRequestOrigin(undefined, "test", allowed), true);
});

test("parseAllowedOrigins acepta solo orígenes HTTP(S) sin rutas ni credenciales", () => {
  assert.deepEqual(
    parseAllowedOrigins(" https://app.example.com/,http://localhost:5173,https://evil.example/path,ftp://example.com,https://user:pass@example.com,not-a-url,https://app.example.com "),
    ["https://app.example.com", "http://localhost:5173"],
  );
  assert.deepEqual(parseAllowedOrigins(undefined), []);
});

test("email de recuperación incluye el enlace", () => {
  const email = buildPasswordResetEmail("a@b.com", "https://app.test/reset-password?token=abc");
  assert.equal(email.to, "a@b.com");
  assert.ok(email.text.includes("https://app.test/reset-password?token=abc"));
  assert.ok(email.html.includes("https://app.test/reset-password?token=abc"));
});
