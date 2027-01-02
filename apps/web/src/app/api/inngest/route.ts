import { serve } from "inngest/next"
import { inngest } from "@/inngest/client"
import { pautasLote } from "@/inngest/functions/pautas-lote"
import { fechamentoAcademicoRun } from "@/inngest/functions/fechamento-academico-run"
import { fiscalSaftExport } from "@/inngest/functions/fiscal-saft-export"
import { fiscalFinanceiroReprocess } from "@/inngest/functions/fiscal-financeiro-reprocess"
import { fiscalProviderSandbox } from "@/inngest/functions/fiscal-provider-sandbox"
import { pushNotificationWorker } from "@/inngest/functions/push-notifications"
import { crmEmailNotificationWorker } from "@/inngest/functions/crm-email-notifications"
import { adminRecalcAllAggregates } from "@/inngest/functions/admin-recalc-all-aggregates"
import { schoolWelcomeWorker } from "@/inngest/functions/school-welcome"
import { whatsappOutboxWorker } from "@/inngest/functions/whatsapp-outbox"
import { klasseSmsProvider, smsProviderEnabled } from "@/inngest/functions/klasse-sms-provider"

if (process.env.NODE_ENV !== "production" && !process.env.INNGEST_SIGNING_KEY) {
  process.env.INNGEST_DEV = "1"
}

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

const functions = [
  pautasLote, 
  fechamentoAcademicoRun, 
  fiscalSaftExport, 
  fiscalFinanceiroReprocess,
  fiscalProviderSandbox,
  pushNotificationWorker,
  crmEmailNotificationWorker,
  adminRecalcAllAggregates,
  schoolWelcomeWorker,
  whatsappOutboxWorker,
  // Not registered until the external SMS route is switched on.
  ...(smsProviderEnabled() ? [klasseSmsProvider] : []),
]

export const { GET, POST, PUT } = serve({
  client: inngest,
  functions,
})
