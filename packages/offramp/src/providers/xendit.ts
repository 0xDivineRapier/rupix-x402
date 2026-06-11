const XENDIT_DISBURSEMENT_URL = "https://api.xendit.co/disbursements";

export interface XenditDisbursementRequest {
  externalId: string;
  bankCode: string;
  accountHolderName: string;
  accountNumber: string;
  description: string;
  amount: number; // IDR amount
}

export interface XenditDisbursementResponse {
  id: string;
  status: string;
  externalId: string;
}

export async function createXenditDisbursement(
  req: XenditDisbursementRequest,
  apiKey: string
): Promise<XenditDisbursementResponse> {
  const res = await fetch(XENDIT_DISBURSEMENT_URL, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Basic ${Buffer.from(`${apiKey}:`).toString("base64")}`,
    },
    body: JSON.stringify({
      external_id: req.externalId,
      bank_code: req.bankCode,
      account_holder_name: req.accountHolderName,
      account_number: req.accountNumber,
      description: req.description,
      amount: req.amount,
    }),
  });

  if (!res.ok) {
    const body = await res.text().catch(() => "");
    throw new Error(`Xendit disbursement failed (${res.status}): ${body}`);
  }

  const data = (await res.json()) as {
    id: string;
    status: string;
    external_id: string;
  };

  return {
    id: data.id,
    status: data.status,
    externalId: data.external_id,
  };
}
