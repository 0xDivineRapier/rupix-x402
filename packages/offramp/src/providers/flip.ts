const FLIP_DISBURSEMENT_URL = "https://bigflip.id/api/v2/disbursement";

export interface FlipDisbursementRequest {
  accountNumber: string;
  bankCode: string;
  amount: number; // IDR amount
  remark: string;
  recipientCity?: number;
}

export interface FlipDisbursementResponse {
  id: number;
  status: string;
}

export async function createFlipDisbursement(
  req: FlipDisbursementRequest,
  apiKey: string
): Promise<FlipDisbursementResponse> {
  const body = new URLSearchParams({
    account_number: req.accountNumber,
    bank_code: req.bankCode,
    amount: req.amount.toString(),
    remark: req.remark,
    ...(req.recipientCity !== undefined
      ? { recipient_city: req.recipientCity.toString() }
      : {}),
  });

  const res = await fetch(FLIP_DISBURSEMENT_URL, {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
      Authorization: `Basic ${Buffer.from(`${apiKey}:`).toString("base64")}`,
    },
    body: body.toString(),
  });

  if (!res.ok) {
    const text = await res.text().catch(() => "");
    throw new Error(`Flip disbursement failed (${res.status}): ${text}`);
  }

  const data = (await res.json()) as { id: number; status: string };
  return data;
}
