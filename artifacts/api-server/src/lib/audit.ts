import { db, auditLogTable } from "@workspace/db";
import { logger } from "./logger";

export interface AuditEntry {
  action: string;
  entityType: string;
  entityId?: number;
  performedBy: number;
  details?: string;
}

/** Escritura estricta: debe ejecutarse con el mismo executor/transacción que la mutación. */
export async function writeAudit(tx: any, params: AuditEntry): Promise<void> {
  await tx.insert(auditLogTable).values({
    action: params.action,
    entityType: params.entityType,
    entityId: params.entityId,
    performedBy: params.performedBy,
    details: params.details || "",
  });
}

/** Compatibilidad temporal para telemetría no crítica. No usar en mutaciones administrativas o financieras. */
export async function logAudit(params: AuditEntry): Promise<void> {
  try {
    await writeAudit(db, params);
  } catch (err) {
    logger.error({ err, audit: params }, "No se pudo guardar el registro de auditoría");
  }
}
