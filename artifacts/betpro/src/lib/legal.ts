/**
 * Datos de los documentos legales. Los textos de las páginas /terms, /privacy y /responsible-gaming
 * describen cómo funciona la plataforma, pero son un documento base: el operador debe revisarlos con
 * asesoría legal para su jurisdicción antes de abrir al público.
 */
export const OPERATOR_NAME = "BetPro";
export const MIN_AGE = 18;
export const LEGAL_LAST_UPDATED = "6 de noviembre de 2026";
// Defínelo con VITE_CONTACT_EMAIL; si no hay, los textos remiten al soporte dentro de la aplicación.
export const CONTACT_EMAIL: string = (import.meta.env.VITE_CONTACT_EMAIL as string | undefined) ?? "";
