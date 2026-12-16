type PaymentResult =
  | { kind: "accepted"; payload: Record<string, unknown> }
  | { kind: "rejected"; status: number }
  | { kind: "uncertain" };

export async function processRematriculaPayment(
  processPayment: (request: Request) => Promise<Response>,
  request: Request,
  idempotencyKey: string,
  payment: Record<string, unknown>,
): Promise<PaymentResult> {
  const url = new URL("/api/secretaria/pagamentos/processar", request.url);
  const headers = new Headers({ "Content-Type": "application/json", "Idempotency-Key": idempotencyKey });
  const cookie = request.headers.get("cookie");
  if (cookie) headers.set("cookie", cookie);
  try {
    // Call the canonical handler in-process. The Worker must not call its own
    // public hostname to carry out a financial operation.
    const response = await processPayment(new Request(url, {
      method: "POST", headers, body: JSON.stringify(payment),
    }));
    const payload = await response.json().catch(() => null);
    if (response.ok && payload?.ok === true && typeof payload?.data?.id === "string" && payload.data.id) {
      return { kind: "accepted", payload };
    }
    // A malformed response, 409, transport failure, or uncertain SQL/RPC
    // failure is not evidence that it is safe to open another checkout.
    if (payload?.ok === false && (
      [401, 403, 404, 422].includes(response.status) ||
      (response.status === 400 && (typeof payload.field === "string" ||
        /^(22|23|P0001)/.test(String(payload.pg?.code ?? ""))))
    )) {
      return { kind: "rejected", status: response.status };
    }
    return { kind: "uncertain" };
  } catch {
    return { kind: "uncertain" };
  }
}
