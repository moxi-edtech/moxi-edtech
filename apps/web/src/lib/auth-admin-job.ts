import "server-only";
import { resolveInternalOrigin } from "@/lib/internal-origin";

type AdminAction =
  | "createUser"
  | "inviteUserByEmail"
  | "updateUserById"
  | "updateTeacherEmail"
  | "schoolStaffLifecycle"
  | "completeSchoolStaffProvision"
  | "upsertProfile"
  | "upsertEscolaUser"
  | "upsertEscolaAdministrador"
  | "deleteUser"
  | "getUserById"
  | "listUsers"
  | "generateLink"
  | "findUserByEmail"
  | "resolveIdentifierToEmail"
  | "activateStudentAccess"
  | "resetStudentPassword"
  | "seedSuperAdmin"
  | "seedTest";

type AdminRequest = {
  action: AdminAction;
  payload: Record<string, any>;
};

const normalizeToken = (raw?: string | null) =>
  (raw || "").replace(/\\n/g, "").replace(/[\r\n]/g, "").trim();

export async function callAuthAdminJob(req: Request, action: AdminAction, payload: Record<string, any>) {
  const token = normalizeToken(process.env.AUTH_ADMIN_JOB_TOKEN || process.env.CRON_SECRET);
  if (!token) {
    throw new Error("Missing AUTH_ADMIN_JOB_TOKEN or CRON_SECRET");
  }

  // Never send the job token to an origin derived from a forged Host header.
  // Configure INTERNAL_APP_ORIGIN (or NEXT_PUBLIC_APP_URL); otherwise only
  // loopback, the current Vercel deployment or KLASSE_INTERNAL_ORIGINS are trusted.
  const base = resolveInternalOrigin(req.url).replace(/\/$/, "");

  const response = await fetch(`${base}/api/jobs/auth-admin`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-job-token": token,
    },
    body: JSON.stringify({ action, payload } satisfies AdminRequest),
    cache: "no-store",
  });

  const data = await response.json().catch(() => null);
  if (!response.ok || !data?.ok) {
    const errorMessage = data?.error || "Auth admin job failed";
    throw new Error(errorMessage);
  }

  return data.data;
}
