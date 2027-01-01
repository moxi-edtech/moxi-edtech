import { inngest } from "../client";
import { supabaseServerRole } from "@/lib/supabaseServerRole";
import { installedSmsProviders } from "@/lib/klasse-connect/sms-providers/registry";
import { smsProviderKey } from "@/lib/klasse-connect/sms-providers/secret";
import { runSmsProviderPass } from "@/lib/klasse-connect/sms-providers/executor";

export const SMS_PROVIDER_EVENT = "klasse/sms.provider.requested";
/** Same global switches as the modem queue, plus one for the external route. */
export const smsProviderEnabled = () => process.env.KLASSE_CONNECT_ENABLED === "true"
  && process.env.KLASSE_CONNECT_QUEUE_ENABLED === "true" && process.env.KLASSE_SMS_PROVIDER_ENABLED === "true";

export const klasseSmsProvider = inngest.createFunction(
  {
    id: "klasse-sms-provider",
    name: "SMS por fornecedor externo",
    concurrency: 1,
    // A repeated run is safe, but it is the queue that decides what happens next, not a retry.
    retries: 0,
    triggers: [{ event: SMS_PROVIDER_EVENT }, { cron: "*/5 * * * *" }],
  },
  async () => {
    const key = smsProviderKey();
    if (!smsProviderEnabled() || !key) return { ok: false, skipped: "disabled" };
    const db = supabaseServerRole<any>();
    return runSmsProviderPass({
      key,
      providers: installedSmsProviders(),
      call: async (args) => {
        const { data, error } = await db.rpc("klasse_sms_provider_worker", args);
        if (error) throw new Error(`SMS_PROVIDER_RPC_${error.code ?? "FAILED"}`);
        return data;
      },
    });
  },
);
