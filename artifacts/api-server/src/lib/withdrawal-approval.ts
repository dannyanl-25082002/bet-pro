export interface WithdrawalApprovalRequirementInput {
  action: string;
  persistedRequirement: boolean;
  firstApproverId: number | null;
  amount: number;
  threshold: number;
}

/** Once the first approval is recorded, later threshold changes cannot waive the second approval. */
export function requiresSecondWithdrawalApproval(input: WithdrawalApprovalRequirementInput): boolean {
  if (input.action !== "completed") return false;
  return input.persistedRequirement || input.firstApproverId !== null ||
    (Number.isFinite(input.threshold) && input.threshold > 0 && input.amount >= input.threshold);
}
