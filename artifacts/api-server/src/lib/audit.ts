import { db } from "@workspace/db";
import { auditLogTable } from "@workspace/db";
import { logger } from "./logger";

/** No bloquea la operación principal, pero un fallo de auditoría nunca pasa desapercibido: se registra como error. */
export async function logAudit(params: {
  action: string;
  entityType: string;
  entityId?: number;
  performedBy: number;
  details?: string;
}) {
  try {
    await db.insert(auditLogTable).values({
      action: params.action,
      entityType: params.entityType,
      entityId: params.entityId,
      performedBy: params.performedBy,
      details: params.details || "",
    });
  } catch (err) {
    logger.error({ err, audit: params }, "No se pudo guardar el registro de auditoría");
  }
}
