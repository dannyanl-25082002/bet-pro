/** Commercial states that an ordinary provider-management request may assign.
 * Approval is deliberately excluded: it must be granted only by a separate verified review workflow.
 */
export function isSelfAssignableCommercialStatus(value: unknown): value is "unverified" | "restricted" | "rejected" {
  return value === "unverified" || value === "restricted" || value === "rejected";
}
