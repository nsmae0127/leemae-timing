let pendingClaimId: string | undefined;
export function setIosAdClaimId(claimId: string) { pendingClaimId = claimId; }
export function consumeIosAdClaimId() {
  const value = pendingClaimId;
  pendingClaimId = undefined;
  return value;
}
