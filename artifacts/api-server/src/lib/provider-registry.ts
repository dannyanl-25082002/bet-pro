import type { SportCode } from "./sports-provider";

export type ProviderUseStatus = "eligible" | "needs_review" | "not_permitted";

export interface SportsProviderCandidate {
  code: string;
  name: string;
  baseUrl: string;
  termsUrl: string;
  freeTier: string;
  supportedSports: readonly SportCode[];
  attributionRequired: boolean;
  requiresCredential: boolean;
  bettingUseStatus: ProviderUseStatus;
  limitations: readonly string[];
  reason: string;
}

export const SPORTS_PROVIDER_CANDIDATES: readonly SportsProviderCandidate[] = [
  {
    code: "sportscore",
    name: "SportScore",
    baseUrl: "https://sportscore.com",
    termsUrl: "https://sportscore.com/developers/terms/",
    freeTier: "~10,000 solicitudes/24 h por IP; caché del proveedor de 60 s",
    supportedSports: ["football", "basketball", "tennis"],
    attributionRequired: true,
    requiresCredential: false,
    bettingUseStatus: "eligible",
    limitations: [
      "No cubre béisbol, voleibol ni MMA/boxeo",
      "Exige atribución visible en cada superficie que muestre sus datos",
      "Prohíbe el uso que facilite apuestas ilegales y no garantiza exactitud para decisiones financieras",
    ],
    reason: "El usuario declara contar con autorización para operar en Cuba. Los términos permiten monetizar aplicaciones con atribución y prohíben el juego ilegal; no usar como única fuente para decisiones financieras. La autorización local no sustituye la revisión de licencias de datos ni verificación independiente de resultados.",
  },
  {
    code: "realtime-sports-api",
    name: "Realtime Sports API",
    baseUrl: "https://www.realtimesportsapi.com/api/v1",
    termsUrl: "https://www.realtimesportsapi.com/faq",
    freeTier: "1,000 llamadas en los primeros 30 días; después 125 al mes",
    supportedSports: ["football", "basketball", "baseball", "combat"],
    attributionRequired: false,
    requiresCredential: true,
    bettingUseStatus: "not_permitted",
    limitations: [
      "No cubre tenis ni voleibol",
      "El proveedor indica expresamente que los datos no deben usarse para decisiones de apuestas",
      "Los marcadores en vivo pueden llegar con 20–30 s de retraso",
    ],
    reason: "No integrar en el flujo de apuestas ni de liquidación mientras se mantenga esa restricción contractual.",
  },
  {
    code: "api-sports",
    name: "API-Sports",
    baseUrl: "https://api-sports.io",
    termsUrl: "https://www.api-football.com/terms",
    freeTier: "100 solicitudes diarias por API, según el plan gratuito publicado",
    supportedSports: ["football", "basketball", "baseball", "volleyball", "combat"],
    attributionRequired: false,
    requiresCredential: true,
    bettingUseStatus: "needs_review",
    limitations: [
      "No cubre tenis en el catálogo consultado",
      "Los términos no conceden licencia de publicación de datos a las aplicaciones del cliente",
      "El uso en plataformas de apuestas puede requerir licencias adicionales de los titulares de derechos",
    ],
    reason: "Requiere autorización/licencia escrita aplicable a BetPro y a cada competición antes de activarlo.",
  },
] as const;

export interface ProviderReadinessReview {
  commercialApproved: boolean;
  bettingUseApproved: boolean;
  jurisdictionApproved: boolean;
  adapterVerified: boolean;
  credentialConfigured: boolean;
}

/** Fail closed: a provider is never usable in BetPro wagering flows on commercial approval alone. */
export function evaluateProviderReadiness(
  candidate: SportsProviderCandidate,
  review: ProviderReadinessReview,
): { ready: boolean; blockers: string[] } {
  const blockers: string[] = [];
  if (candidate.bettingUseStatus === "not_permitted") {
    blockers.push("El proveedor no permite usar sus datos para decisiones de apuestas.");
  } else if (!review.bettingUseApproved) {
    blockers.push("Falta autorización expresa para uso en una plataforma de apuestas.");
  }
  if (!review.commercialApproved) blockers.push("Falta aprobación de uso comercial.");
  if (!review.jurisdictionApproved) blockers.push("Falta revisión de la jurisdicción de operación.");
  if (!review.adapterVerified) blockers.push("El adaptador técnico no está verificado.");
  if (candidate.requiresCredential && !review.credentialConfigured) blockers.push("Falta configurar la credencial del proveedor.");
  return { ready: blockers.length === 0, blockers };
}
