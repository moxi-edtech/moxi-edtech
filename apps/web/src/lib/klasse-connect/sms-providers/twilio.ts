import type { SmsConnection, SmsProvider } from "./contract";

const ACCOUNT = /^AC[0-9a-f]{32}$/;
const MESSAGE = /^(SM|MM)[0-9a-f]{32}$/;
const SERVICE = /^MG[0-9a-f]{32}$/;
const DELIVERED = new Set(["delivered", "read"]);
const FAILED = new Set(["failed", "undelivered", "canceled"]);

// Fixed origin and no redirects: the key never travels to another host.
function request(fetchImpl: typeof fetch, c: SmsConnection, path: string, form?: Record<string, string>) {
  return fetchImpl(`https://api.twilio.com/2010-04-01/Accounts/${c.account}${path}`, {
    method: form ? "POST" : "GET",
    headers: {
      Authorization: "Basic " + Buffer.from(`${c.account}:${c.secret}`).toString("base64"),
      Accept: "application/json",
      ...(form ? { "Content-Type": "application/x-www-form-urlencoded" } : {}),
    },
    body: form ? new URLSearchParams(form).toString() : undefined,
    cache: "no-store",
    redirect: "error",
    signal: AbortSignal.timeout(8000),
  });
}

export function createTwilioProvider(fetchImpl: typeof fetch = fetch): SmsProvider {
  return {
    code: "twilio",
    label: "Twilio",
    accountLabel: "Conta (Account SID)",
    secretLabel: "Chave (Auth Token)",
    validAccount: (value) => ACCOUNT.test(value),
    validSecret: (value) => /^[0-9a-f]{32}$/.test(value),
    validSender: (value) => /^\+[1-9][0-9]{6,14}$/.test(value) || SERVICE.test(value) || (/^[A-Za-z0-9 ]{1,11}$/.test(value) && /[A-Za-z]/.test(value)),
    async check(c) {
      try {
        const response = await request(fetchImpl, c, ".json");
        if ([401, 403, 404].includes(response.status)) return "refused";
        if (!response.ok) return "unavailable";
        const data = await response.json();
        return data?.sid !== c.account ? "unavailable" : data.status === "active" ? "ok" : "refused";
      } catch { return "unavailable"; }
    },
    async send(c, message) {
      try {
        const response = await request(fetchImpl, c, "/Messages.json", {
          To: message.destination, Body: message.body,
          ...(SERVICE.test(c.sender) ? { MessagingServiceSid: c.sender } : { From: c.sender }),
        });
        // A 4xx is the provider's own answer that nothing was created; 408 is not an answer.
        if (response.status >= 400 && response.status < 500 && response.status !== 408)
          return { kind: "not_sent", refused: response.status === 401 || response.status === 403 };
        if (!response.ok) return { kind: "uncertain" };
        const data = await response.json();
        return typeof data?.sid === "string" && MESSAGE.test(data.sid) ? { kind: "accepted", message: data.sid } : { kind: "uncertain" };
      } catch { return { kind: "uncertain" }; }
    },
    async find(c, message) {
      const started = Date.parse(message.startedAt);
      if (!Number.isFinite(started)) return null;
      const query = new URLSearchParams({ To: message.destination, "DateSent>": new Date(started - 86_400_000).toISOString().slice(0, 10), PageSize: "100" });
      const response = await request(fetchImpl, c, `/Messages.json?${query}`).catch(() => null);
      if (!response?.ok) return null;
      const data = await response.json().catch(() => null);
      if (!Array.isArray(data?.messages) || data.next_page_uri) return null;
      const matches = data.messages.filter((item: Record<string, unknown>) => {
        const created = Date.parse(String(item?.date_created));
        return item?.body === message.body && item.to === message.destination && item.direction === "outbound-api"
          && created >= started - 5_000 && created <= started + 60_000;
      });
      return matches.length === 1 && MESSAGE.test(matches[0].sid) ? matches[0].sid : null;
    },
    async delivery(c, message) {
      if (!MESSAGE.test(message)) return null;
      const response = await request(fetchImpl, c, `/Messages/${message}.json`).catch(() => null);
      if (!response?.ok) return null;
      const data = await response.json().catch(() => null);
      if (data?.sid !== message) return null;
      // Twilio reports the charge as a negative amount, only after it is final.
      const cost = /^-?\d{1,6}(\.\d{1,6})?$/.test(String(data.price)) ? String(data.price).replace("-", "") : undefined;
      const currency = /^[A-Za-z]{3}$/.test(String(data.price_unit)) ? String(data.price_unit).toUpperCase() : undefined;
      return {
        state: DELIVERED.has(data.status) ? "delivered" : FAILED.has(data.status) ? "failed" : "pending",
        ...(cost && currency ? { cost, currency } : {}),
      };
    },
  };
}
