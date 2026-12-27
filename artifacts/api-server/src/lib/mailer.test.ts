import { test } from "node:test";
import assert from "node:assert/strict";
import { sendEmail } from "./mailer";

test("Gmail API refreshes OAuth token and sends a MIME message", async () => {
  const originalFetch = globalThis.fetch;
  const originalEnv = {
    clientId: process.env.GMAIL_CLIENT_ID,
    clientSecret: process.env.GMAIL_CLIENT_SECRET,
    refreshToken: process.env.GMAIL_REFRESH_TOKEN,
    sender: process.env.GMAIL_SENDER_EMAIL,
  };
  process.env.GMAIL_CLIENT_ID = "client-id";
  process.env.GMAIL_CLIENT_SECRET = "client-secret";
  process.env.GMAIL_REFRESH_TOKEN = "refresh-token";
  process.env.GMAIL_SENDER_EMAIL = "betpro.sender@gmail.com";

  const requests: Array<{ url: string; init?: RequestInit }> = [];
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    requests.push({ url, init });
    if (url === "https://oauth2.googleapis.com/token") {
      return new Response(JSON.stringify({ access_token: "access-token", expires_in: 3600 }), { status: 200 });
    }
    return new Response(JSON.stringify({ id: "gmail-message-id" }), { status: 200 });
  }) as typeof fetch;

  try {
    const sent = await sendEmail({
      to: "player@example.com",
      subject: "Confirma tu correo en BetPro",
      text: "Abre https://betpro.example/verify",
      html: '<p><a href="https://betpro.example/verify">Confirmar</a></p>',
    });
    assert.equal(sent, true);
    assert.equal(requests.length, 2);
    assert.equal(requests[0].url, "https://oauth2.googleapis.com/token");
    assert.equal(requests[1].url, "https://gmail.googleapis.com/gmail/v1/users/me/messages/send");
    const payload = JSON.parse(String(requests[1].init?.body)) as { raw: string };
    const raw = Buffer.from(payload.raw.replace(/-/g, "+").replace(/_/g, "/"), "base64").toString("utf8");
    assert.match(raw, /To: player@example.com/);
    assert.match(raw, /Subject: =\?UTF-8\?B\?/);
    assert.match(raw, /text\/html/);
    assert.match(raw, /text\/plain/);
  } finally {
    globalThis.fetch = originalFetch;
    if (originalEnv.clientId === undefined) delete process.env.GMAIL_CLIENT_ID; else process.env.GMAIL_CLIENT_ID = originalEnv.clientId;
    if (originalEnv.clientSecret === undefined) delete process.env.GMAIL_CLIENT_SECRET; else process.env.GMAIL_CLIENT_SECRET = originalEnv.clientSecret;
    if (originalEnv.refreshToken === undefined) delete process.env.GMAIL_REFRESH_TOKEN; else process.env.GMAIL_REFRESH_TOKEN = originalEnv.refreshToken;
    if (originalEnv.sender === undefined) delete process.env.GMAIL_SENDER_EMAIL; else process.env.GMAIL_SENDER_EMAIL = originalEnv.sender;
  }
});
