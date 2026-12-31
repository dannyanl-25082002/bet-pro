/** Build trusted metadata for an automated provider incident. Provider payloads must not override the actor identity. */
export function buildSystemProviderIncidentMetadata(
  incident: Record<string, unknown>,
): Record<string, unknown> {
  return { ...incident, provider: "SportScore", actorType: "system" };
}
