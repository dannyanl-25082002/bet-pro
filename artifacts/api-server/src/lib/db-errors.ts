/** Traduce errores de Postgres frecuentes a respuestas claras en lugar de un 500 genérico. */
export type DbOperation = "write" | "delete";

function codeOf(err: unknown): string | undefined {
  const e = err as { code?: string; cause?: { code?: string } } | null;
  return e?.code ?? e?.cause?.code;
}

export function describeDbError(err: unknown, operation: DbOperation = "write"): { status: number; error: string } | null {
  switch (codeOf(err)) {
    case "23503":
      return operation === "delete"
        ? { status: 409, error: "No se puede eliminar: tiene datos asociados" }
        : { status: 400, error: "Hace referencia a un registro que no existe" };
    case "23505":
      return { status: 409, error: "Ya existe un registro con esos datos" };
    case "23514":
    case "22003":
      return { status: 400, error: "Un valor está fuera del rango permitido" };
    case "22P02":
    case "22007":
    case "22008":
      return { status: 400, error: "Alguno de los valores enviados no tiene un formato válido" };
    default:
      return null;
  }
}
