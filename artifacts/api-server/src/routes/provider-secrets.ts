import { Router } from "express";
import { desc, eq } from "drizzle-orm";
import {
  db, sportsProvidersTable, sportsProviderSecretsTable, providerSyncRunsTable, auditLogTable,
} from "@workspace/db";
import { requireSuperAdmin } from "../middlewares/auth.middleware";
import { encryptProviderSecret, decryptProviderSecret } from "../lib/provider-secret-crypto";
import { isSelfAssignableCommercialStatus } from "../lib/provider-commercial-status";

const router = Router();
router.use(requireSuperAdmin);

function validId(value: string): number | null {
  const id = Number(value);
  return Number.isSafeInteger(id) && id > 0 ? id : null;
}
function cleanText(value: unknown, max: number): string | null {
  if (typeof value !== "string") return null;
  const text = value.trim();
  return text.length > 0 && text.length <= max ? text : null;
}
function validHttpsUrl(value: unknown): string | null {
  const text = cleanText(value, 500);
  if (!text) return null;
  try {
    const url = new URL(text);
    if (url.protocol !== "https:" || url.username || url.password) return null;
    return url.toString();
  } catch { return null; }
}
function safeCode(value: unknown): string | null {
  return typeof value === "string" && /^[a-z][a-z0-9_-]{1,39}$/.test(value) ? value : null;
}
function validPoll(value: unknown): number | null {
  const n = Number(value);
  return Number.isSafeInteger(n) && n >= 15 && n <= 86400 ? n : null;
}
function isUniqueViolation(error: unknown) {
  const e = error as { code?: string; cause?: { code?: string } } | null;
  return e?.code === "23505" || e?.cause?.code === "23505";
}

async function audit(action: string, providerId: number, userId: number, details: string) {
  await db.insert(auditLogTable).values({
    action, entityType: "sports_provider", entityId: providerId, performedBy: userId, details,
  });
}

router.get("/access", (_req, res) => res.json({ allowed: true }));

router.get("/", async (req, res) => {
  try {
    const rows = await db.select().from(sportsProvidersTable).orderBy(sportsProvidersTable.name);
    const data = await Promise.all(rows.map(async provider => {
      const [secret] = await db.select({ updatedAt: sportsProviderSecretsTable.updatedAt })
        .from(sportsProviderSecretsTable)
        .where(eq(sportsProviderSecretsTable.providerId, provider.id)).limit(1);
      const [lastRun] = await db.select({
        status: providerSyncRunsTable.status,
        startedAt: providerSyncRunsTable.startedAt,
        finishedAt: providerSyncRunsTable.finishedAt,
        message: providerSyncRunsTable.message,
      }).from(providerSyncRunsTable)
        .where(eq(providerSyncRunsTable.providerId, provider.id))
        .orderBy(desc(providerSyncRunsTable.startedAt)).limit(1);
      return {
        ...provider,
        credentialConfigured: Boolean(secret),
        credentialUpdatedAt: secret?.updatedAt ?? null,
        lastRun: lastRun ?? null,
      };
    }));
    return res.json({ data });
  } catch (error) {
    req.log.error({ err: error }, "Unable to list provider settings");
    return res.status(500).json({ error: "No se pudo consultar la configuración de proveedores" });
  }
});

router.post("/", async (req, res) => {
  const code = safeCode(req.body?.code);
  const name = cleanText(req.body?.name, 100);
  const baseUrl = validHttpsUrl(req.body?.baseUrl);
  const minPollIntervalSeconds = validPoll(req.body?.minPollIntervalSeconds ?? 60);
  const termsUrl = req.body?.termsUrl ? validHttpsUrl(req.body.termsUrl) : null;
  const commercialStatus = "unverified" as const;
  if (!code || !name || !baseUrl || !minPollIntervalSeconds
      || (req.body?.commercialStatus !== undefined && req.body.commercialStatus !== "unverified")
      || (req.body?.termsUrl && !termsUrl)) {
    return res.status(400).json({ error: "Revisa código, nombre, URL HTTPS, intervalo y estado comercial" });
  }
  const attributionText = req.body?.attributionText === undefined ? null : cleanText(req.body.attributionText, 500);
  const attributionUrl = req.body?.attributionUrl ? validHttpsUrl(req.body.attributionUrl) : null;
  if ((req.body?.attributionText && !attributionText) || (req.body?.attributionUrl && !attributionUrl)) {
    return res.status(400).json({ error: "La atribución no es válida" });
  }
  try {
    const [provider] = await db.insert(sportsProvidersTable).values({
      code, name, baseUrl, minPollIntervalSeconds, commercialStatus,
      termsUrl, attributionText, attributionUrl, enabled: false, supportsLive: false,
    }).returning();
    await audit("create_sports_provider", provider.id, req.userId!, "Proveedor creado; permanece desactivado hasta completar revisión y adaptación técnica");
    return res.status(201).json({ data: provider, credentialConfigured: false });
  } catch (error) {
    if (isUniqueViolation(error)) return res.status(409).json({ error: "Ya existe un proveedor con ese código" });
    req.log.error({ err: error }, "Unable to create provider");
    return res.status(500).json({ error: "No se pudo crear el proveedor" });
  }
});

router.patch("/:providerId", async (req, res) => {
  const providerId = validId(req.params.providerId);
  if (!providerId) return res.status(400).json({ error: "ID de proveedor no válido" });
  const updates: Record<string, unknown> = { updatedAt: new Date() };
  const body = req.body ?? {};
  if (body.name !== undefined) {
    const name = cleanText(body.name, 100); if (!name) return res.status(400).json({ error: "Nombre no válido" });
    updates.name = name;
  }
  if (body.baseUrl !== undefined) {
    const url = validHttpsUrl(body.baseUrl); if (!url) return res.status(400).json({ error: "La URL debe ser HTTPS" });
    updates.baseUrl = url;
  }
  if (body.minPollIntervalSeconds !== undefined) {
    const interval = validPoll(body.minPollIntervalSeconds); if (!interval) return res.status(400).json({ error: "Intervalo no válido (15–86400 segundos)" });
    updates.minPollIntervalSeconds = interval;
  }
  if (body.commercialStatus !== undefined) {
    if (!isSelfAssignableCommercialStatus(body.commercialStatus)) {
      return res.status(403).json({ error: "La aprobación comercial requiere una revisión independiente y no puede asignarse desde este endpoint", code: "COMMERCIAL_APPROVAL_REQUIRES_REVIEW" });
    }
    updates.commercialStatus = body.commercialStatus;
  }
  if (body.termsUrl !== undefined) {
    const url = body.termsUrl === null || body.termsUrl === "" ? null : validHttpsUrl(body.termsUrl);
    if (body.termsUrl && !url) return res.status(400).json({ error: "La URL de términos debe ser HTTPS" });
    updates.termsUrl = url;
  }
  if (body.attributionText !== undefined) {
    const text = body.attributionText === null || body.attributionText === "" ? null : cleanText(body.attributionText, 500);
    if (body.attributionText && !text) return res.status(400).json({ error: "Texto de atribución no válido" });
    updates.attributionText = text;
  }
  if (body.attributionUrl !== undefined) {
    const url = body.attributionUrl === null || body.attributionUrl === "" ? null : validHttpsUrl(body.attributionUrl);
    if (body.attributionUrl && !url) return res.status(400).json({ error: "URL de atribución no válida" });
    updates.attributionUrl = url;
  }
  if (body.supportsLive !== undefined) {
    if (typeof body.supportsLive !== "boolean") return res.status(400).json({ error: "supportsLive debe ser booleano" });
    updates.supportsLive = body.supportsLive;
  }
  if (body.enabled !== undefined) {
    if (typeof body.enabled !== "boolean") return res.status(400).json({ error: "enabled debe ser booleano" });
    if (body.enabled) {
      const [provider] = await db.select().from(sportsProvidersTable).where(eq(sportsProvidersTable.id, providerId)).limit(1);
      if (!provider) return res.status(404).json({ error: "Proveedor no encontrado" });
      const status = (updates.commercialStatus ?? provider.commercialStatus) as string;
      const terms = updates.termsUrl === undefined ? provider.termsUrl : updates.termsUrl;
      if (status !== "approved" || !terms) return res.status(409).json({ error: "Para activar el proveedor debes aprobar su uso comercial y registrar los términos HTTPS" });
      return res.status(409).json({ error: "El proveedor no se puede activar hasta que exista un adaptador técnico verificado" });
    }
    updates.enabled = false;
  }
  try {
    const [provider] = await db.update(sportsProvidersTable).set(updates as any)
      .where(eq(sportsProvidersTable.id, providerId)).returning();
    if (!provider) return res.status(404).json({ error: "Proveedor no encontrado" });
    await audit("update_sports_provider", providerId, req.userId!, "Metadatos del proveedor actualizados; credenciales excluidas de la auditoría");
    return res.json({ data: provider });
  } catch (error) {
    req.log.error({ err: error }, "Unable to update provider");
    return res.status(500).json({ error: "No se pudo actualizar el proveedor" });
  }
});

router.put("/:providerId/credential", async (req, res) => {
  const providerId = validId(req.params.providerId);
  const secret = req.body?.secret;
  const authHeaderName = cleanText(req.body?.authHeaderName ?? "Authorization", 80);
  const authPrefix = req.body?.authPrefix === undefined ? "Bearer " : req.body.authPrefix;
  if (!providerId) return res.status(400).json({ error: "ID de proveedor no válido" });
  if (typeof secret !== "string" || secret.length < 8 || Buffer.byteLength(secret, "utf8") > 4096) {
    return res.status(400).json({ error: "La credencial debe tener entre 8 y 4096 bytes" });
  }
  if (!authHeaderName || !/^[A-Za-z0-9-]+$/.test(authHeaderName) || typeof authPrefix !== "string" || authPrefix.length > 80 || /[\r\n]/.test(authPrefix)) {
    return res.status(400).json({ error: "Configuración de autenticación no válida" });
  }
  try {
    const [provider] = await db.select({ id: sportsProvidersTable.id }).from(sportsProvidersTable)
      .where(eq(sportsProvidersTable.id, providerId)).limit(1);
    if (!provider) return res.status(404).json({ error: "Proveedor no encontrado" });
    const encrypted = encryptProviderSecret(secret, providerId);
    await db.insert(sportsProviderSecretsTable).values({
      providerId, ...encrypted, authHeaderName, authPrefix, updatedBy: req.userId!,
    }).onConflictDoUpdate({
      target: sportsProviderSecretsTable.providerId,
      set: { ...encrypted, authHeaderName, authPrefix, updatedBy: req.userId!, updatedAt: new Date() },
    });
    await audit("set_sports_provider_credential", providerId, req.userId!, "Credencial cifrada y guardada; el valor no se registra");
    return res.json({ message: "Credencial guardada", credentialConfigured: true });
  } catch (error) {
    req.log.error({ err: error instanceof Error ? error.message : "UNKNOWN" }, "Unable to save provider credential");
    if (error instanceof Error && error.message === "SPORTS_PROVIDER_ENCRYPTION_KEY_MISSING_OR_INVALID") {
      return res.status(503).json({ error: "Falta configurar la clave maestra de cifrado en el servidor" });
    }
    return res.status(500).json({ error: "No se pudo guardar la credencial" });
  }
});

router.delete("/:providerId/credential", async (req, res) => {
  const providerId = validId(req.params.providerId);
  if (!providerId) return res.status(400).json({ error: "ID de proveedor no válido" });
  try {
    const deleted = await db.delete(sportsProviderSecretsTable)
      .where(eq(sportsProviderSecretsTable.providerId, providerId)).returning({ providerId: sportsProviderSecretsTable.providerId });
    if (!deleted.length) return res.status(404).json({ error: "El proveedor no tiene una credencial guardada" });
    await audit("delete_sports_provider_credential", providerId, req.userId!, "Credencial eliminada; no se registró su contenido");
    return res.json({ message: "Credencial eliminada", credentialConfigured: false });
  } catch (error) {
    req.log.error({ err: error }, "Unable to delete provider credential");
    return res.status(500).json({ error: "No se pudo eliminar la credencial" });
  }
});

/** Backend-only helper for future allowlisted provider adapters. Never expose this through an HTTP response. */
export async function getDecryptedSportsProviderCredential(providerId: number) {
  const [row] = await db.select().from(sportsProviderSecretsTable)
    .where(eq(sportsProviderSecretsTable.providerId, providerId)).limit(1);
  if (!row) return null;
  return {
    secret: decryptProviderSecret({ ...row, providerId: row.providerId }),
    authHeaderName: row.authHeaderName,
    authPrefix: row.authPrefix,
  };
}

export default router;
