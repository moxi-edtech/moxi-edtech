import { inngest } from "@/inngest/client";
import { dispatchCrmEmailNotifications } from "@/lib/server/crm-email-worker";

// Existing Inngest scheduler, no additional provider or cron service.
export const crmEmailNotificationWorker = inngest.createFunction(
  {
    id: "crm-email-notifications",
    name: "CRM email notifications",
    concurrency: 1,
    triggers: [{ cron: "*/15 * * * *" }],
  },
  async ({ step }) => {
    // Only counters are persisted in Inngest, no email addresses or content.
    return step.run("dispatch-crm-email-notifications", dispatchCrmEmailNotifications);
  },
);
