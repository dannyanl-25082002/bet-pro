/** Parámetros de paginación seguros a partir de la query string. */
export function parsePaging(query: Record<string, unknown>, options: { defaultLimit?: number; maxLimit?: number } = {}) {
  const { defaultLimit = 20, maxLimit = 100 } = options;
  const page = Math.max(1, Number.parseInt(String(query.page ?? ""), 10) || 1);
  const limit = Math.min(maxLimit, Math.max(1, Number.parseInt(String(query.limit ?? ""), 10) || defaultLimit));
  return { page, limit, offset: (page - 1) * limit };
}

/** Escapa %, _ y \ para usar texto del usuario dentro de un LIKE/ILIKE. */
export function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, char => `\\${char}`);
}
