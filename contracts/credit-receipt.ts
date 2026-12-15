/** A receipt is returned from an owned ledger entry, never inferred from a quote. */
export interface CreditReceipt {
  id: string;
  credits: number;
  status: "reserved" | "settled" | "released";
}

export function readCreditReceipt(value: unknown): CreditReceipt | undefined {
  if (!value || typeof value !== "object") return;
  const row = value as Partial<CreditReceipt>;
  if (
    typeof row.id !== "string" ||
    !row.id.trim() ||
    row.id.length > 120 ||
    !Number.isSafeInteger(row.credits) ||
    Number(row.credits) < 0 ||
    typeof row.status !== "string" ||
    !["reserved", "settled", "released"].includes(row.status)
  )
    return;
  return {
    id: row.id,
    credits: row.status === "settled" ? Number(row.credits) : 0,
    status: row.status!,
  };
}

export function mergeCreditReceipt(
  receipts: CreditReceipt[] = [],
  receipt: CreditReceipt
) {
  return [...receipts.filter(item => item.id !== receipt.id), receipt];
}

export function creditReceiptSummary(receipts: CreditReceipt[] = []) {
  const latest = new Map(receipts.map(receipt => [receipt.id, receipt]));
  let credits = 0;
  let reserved = false;
  for (const receipt of latest.values()) {
    if (receipt.status === "settled") credits += receipt.credits;
    if (receipt.status === "reserved") reserved = true;
  }
  return { credits, reserved };
}

export function creditReceiptTotal(receipts: CreditReceipt[] = []) {
  return creditReceiptSummary(receipts).credits;
}
