/** Validación de entradas de la API (sin dependencias de base de datos). */
import type { NextFunction, Request, Response } from "express";

const MAX_INT = 2_147_483_647; // límite de las columnas integer/serial de Postgres

/** Entero positivo (número o texto de dígitos) dentro del rango de Postgres; null si no es válido. */
export function parseId(value: unknown): number | null {
  const n = typeof value === "number" ? value : typeof value === "string" && /^\d{1,10}$/.test(value.trim()) ? Number(value.trim()) : Number.NaN;
  return Number.isInteger(n) && n >= 1 && n <= MAX_INT ? n : null;
}

/** Texto recortado con longitud entre min y max; null si no es texto o no cumple. */
export function cleanString(value: unknown, min: number, max: number): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed.length >= min && trimmed.length <= max ? trimmed : null;
}

/** Cuota válida: entre 1.01 y 1000, con como máximo 2 decimales. */
export function parseOdds(value: unknown): number | null {
  const n = typeof value === "number" ? value : typeof value === "string" && /^\d+(\.\d{1,2})?$/.test(value.trim()) ? Number(value.trim()) : Number.NaN;
  if (!Number.isFinite(n) || n < 1.01 || n > 1000) return null;
  return Math.abs(n * 100 - Math.round(n * 100)) > 1e-6 ? null : Math.round(n * 100) / 100;
}

/** URL http(s) opcional (para logos). Devuelve undefined si no se envió, null si es inválida. */
export function parseOptionalUrl(value: unknown): string | null | undefined {
  if (value === undefined) return undefined;
  if (value === null || value === "") return undefined;
  const text = cleanString(value, 1, 500);
  return text && /^https?:\/\/[^\s]+$/i.test(text) ? text : null;
}

/** Middleware de router.param: rechaza ids no numéricos con 400 en vez de provocar un error de base de datos. */
export function validateIdParam(_req: Request, res: Response, next: NextFunction, value: string): void {
  if (parseId(value) === null) {
    res.status(400).json({ error: "ID no válido" });
    return;
  }
  next();
}
