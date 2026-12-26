import { test } from "node:test";
import assert from "node:assert/strict";
import { buildVerifyEmail, buildEmailChangedNotice, buildNotificationEmail, buildPasswordResetEmail } from "./mailer-template";

test("correo de verificación incluye el enlace en texto y HTML", () => {
  const email = buildVerifyEmail("a@b.com", "https://app.test/verify-email?token=abc");
  assert.equal(email.to, "a@b.com");
  assert.ok(email.text.includes("https://app.test/verify-email?token=abc"));
  assert.ok(email.html.includes('href="https://app.test/verify-email?token=abc"'));
});

test("el aviso de cambio de correo escapa HTML del correo nuevo", () => {
  const email = buildEmailChangedNotice("old@b.com", '<script>alert(1)</script>@x.com');
  assert.ok(!email.html.includes("<script>"));
  assert.ok(email.html.includes("&lt;script&gt;"));
  assert.ok(email.text.includes("@x.com"));
});

test("el correo de avisos escapa título y mensaje", () => {
  const email = buildNotificationEmail("a@b.com", "Depósito <b>aprobado</b>", 'Tu saldo "subió" & más');
  assert.equal(email.subject, "Depósito <b>aprobado</b>");
  assert.ok(!email.html.includes("<b>aprobado</b>"));
  assert.ok(email.html.includes("&amp;"));
  assert.ok(email.html.includes("&quot;subió&quot;"));
});

test("el correo de recuperación sigue incluyendo su enlace", () => {
  assert.ok(buildPasswordResetEmail("a@b.com", "https://x.test/r?token=1").text.includes("https://x.test/r?token=1"));
});
