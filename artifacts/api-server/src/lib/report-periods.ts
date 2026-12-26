/** Periodos de los reportes (en UTC, igual que las marcas de tiempo de la base de datos). */
export type Period = "daily" | "monthly" | "yearly";

export function isPeriod(value: unknown): value is Period {
  return value === "daily" || value === "monthly" || value === "yearly";
}

const pad = (n: number) => String(n).padStart(2, "0");

/** Rango [start, end) y etiqueta del periodo que contiene `target`. */
export function periodRange(period: Period, target: Date): { start: Date; end: Date; label: string } {
  const y = target.getUTCFullYear();
  const m = target.getUTCMonth();
  if (period === "daily") {
    const start = new Date(Date.UTC(y, m, target.getUTCDate()));
    return { start, end: new Date(Date.UTC(y, m, target.getUTCDate() + 1)), label: start.toISOString().slice(0, 10) };
  }
  if (period === "monthly") {
    return { start: new Date(Date.UTC(y, m, 1)), end: new Date(Date.UTC(y, m + 1, 1)), label: `${y}-${pad(m + 1)}` };
  }
  return { start: new Date(Date.UTC(y, 0, 1)), end: new Date(Date.UTC(y + 1, 0, 1)), label: String(y) };
}

/** Intervalos para la serie financiera: 30 días, 12 meses o 5 años terminando en `now`. */
export function financeBuckets(period: Period, now: Date): { unit: "day" | "month" | "year"; format: string; from: Date; labels: string[] } {
  const y = now.getUTCFullYear();
  const m = now.getUTCMonth();
  const d = now.getUTCDate();
  if (period === "daily") {
    const labels = Array.from({ length: 30 }, (_, i) => new Date(Date.UTC(y, m, d - (29 - i))).toISOString().slice(0, 10));
    return { unit: "day", format: "YYYY-MM-DD", from: new Date(Date.UTC(y, m, d - 29)), labels };
  }
  if (period === "monthly") {
    const labels = Array.from({ length: 12 }, (_, i) => {
      const date = new Date(Date.UTC(y, m - (11 - i), 1));
      return `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}`;
    });
    return { unit: "month", format: "YYYY-MM", from: new Date(Date.UTC(y, m - 11, 1)), labels };
  }
  const labels = Array.from({ length: 5 }, (_, i) => String(y - 4 + i));
  return { unit: "year", format: "YYYY", from: new Date(Date.UTC(y - 4, 0, 1)), labels };
}
