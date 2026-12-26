/**
 * Una autoexclusión activa no se puede levantar ni acortar: solo ampliar.
 * Es la protección básica de juego responsable (si se pudiera quitar al instante, no serviría de nada).
 * Devuelve un mensaje de error, o null si el cambio está permitido.
 */
export function checkSelfExclusionChange(current: Date | null | undefined, requested: Date | null, now: Date = new Date()): string | null {
  if (!current || current.getTime() <= now.getTime()) return null;
  if (requested === null) return "No puedes levantar una autoexclusión activa. Termina en la fecha indicada.";
  if (requested.getTime() < current.getTime()) return "No puedes acortar una autoexclusión activa; solo ampliarla.";
  return null;
}
