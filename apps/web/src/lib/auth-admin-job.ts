import "server-only";
import { getRequestOrigin } from "@/lib/serverUrl";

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

/** The optional local dispatcher is supplied only by trusted server callers.
 * It executes the same token-checked job, without an HTTP request to this Worker. */
export async function callAuthAdminJob(req: Request, action: AdminAction, payload: Record<string, any>, dispatch?: (request: Request) => Promise<Response>) {
  const token = normalizeToken(process.env.AUTH_ADMIN_JOB_TOKEN || process.env.CRON_SECRET);
  if (!token) {
    throw new Error("Missing AUTH_ADMIN_JOB_TOKEN or CRON_SECRET");
  }

  let origin: string | null = null;
  try {
    origin = new URL(req.url).origin;
  } catch {
    origin = null;
  }
  if (!origin) {
    origin = await getRequestOrigin();
  }
  const base = origin.replace(/\/$/, "");

  const jobRequest = new Request(`${base}/api/jobs/auth-admin`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-job-token": token,
    },
    body: JSON.stringify({ action, payload } satisfies AdminRequest),
    cache: "no-store",
  });
  const response = dispatch ? await dispatch(jobRequest) : await fetch(jobRequest);

  const data = await response.json().catch(() => null);
  if (!response.ok || !data?.ok) {
    const errorMessage = data?.error || "Auth admin job failed";
    throw new Error(errorMessage);
  }

  return data.data;
}
