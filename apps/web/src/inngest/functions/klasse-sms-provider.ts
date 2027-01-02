import { inngest } from "../client";
import { supabaseServerRole } from "@/lib/supabaseServerRole";
import { installedSmsProviders } from "@/lib/klasse-connect/sms-providers/registry";
import { smsProviderKey } from "@/lib/klasse-connect/sms-providers/secret";
import { hasSmsProviderWork, runSmsProviderPass } from "@/lib/klasse-connect/sms-providers/executor";

export const SMS_PROVIDER_EVENT = "klasse/sms.provider.requested";
/** Same global switches as the modem queue, plus one for the external route. */
export const smsProviderEnabled = () => process.env.KLASSE_CONNECT_ENABLED === "true"
  && process.env.KLASSE_CONNECT_QUEUE_ENABLED === "true" && process.env.KLASSE_SMS_PROVIDER_ENABLED === "true";

const call = async (args: object) => {
  const { data, error } = await supabaseServerRole<any>().rpc("klasse_sms_provider_worker", args);
  if (error) throw new Error(`SMS_PROVIDER_RPC_${error.code ?? "FAILED"}`);
  return data;
};

/** Called from the existing five-minute cycle. Never delays or fails it, and costs no run when there is nothing to send. */
export async function wakeSmsProvider(): Promise<void> {
  const key = smsProviderKey();
  if (!smsProviderEnabled() || !key) return;
  try {
    if (await hasSmsProviderWork({ key, providers: installedSmsProviders(), call })) await inngest.send({ name: SMS_PROVIDER_EVENT, data: {} });
  } catch { console.warn("[sms-provider] wake skipped"); }
}

export const klasseSmsProvider = inngest.createFunction(
  {
    id: "klasse-sms-provider",
    name: "SMS por fornecedor externo",
    concurrency: 1,
    // A repeated run is safe, but it is the queue that decides what happens next, not a retry.
    retries: 0,
    // No schedule of its own: the existing recovery cycle asks for it when there is work.
    triggers: [{ event: SMS_PROVIDER_EVENT }],
  },
  async () => {
    const key = smsProviderKey();
    if (!smsProviderEnabled() || !key) return { ok: false, skipped: "disabled" };
    return runSmsProviderPass({ key, providers: installedSmsProviders(), call });
  },
);
