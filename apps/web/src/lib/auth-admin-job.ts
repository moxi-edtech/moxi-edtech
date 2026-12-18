import "server-only";
import { sendAuthAdminJob } from "./auth-admin-transport";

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
export async function callAuthAdminJob(_req: Request, action: AdminAction, payload: Record<string, any>, dispatch?: (request: Request) => Promise<Response>) {
  const token = normalizeToken(process.env.AUTH_ADMIN_JOB_TOKEN || process.env.CRON_SECRET);
  if (!token) {
    throw new Error("Missing AUTH_ADMIN_JOB_TOKEN or CRON_SECRET");
  }

  const body = { action, payload } satisfies AdminRequest;
  if (dispatch) {
    // In-process dispatch never transmits the token to an HTTP destination.
    const response = await dispatch(new Request("http://localhost/api/jobs/auth-admin", {
      method: "POST",
      headers: { "content-type": "application/json", "x-job-token": token },
      body: JSON.stringify(body), cache: "no-store",
    }));
    const data = await response.json().catch(() => null);
    if (!response.ok || !data?.ok) throw new Error(data?.error || "Auth admin job failed");
    return data.data;
  }
  return sendAuthAdminJob({
    AUTH_ADMIN_JOB_ORIGIN: process.env.AUTH_ADMIN_JOB_ORIGIN,
    VERCEL_URL: process.env.VERCEL_URL,
    NODE_ENV: process.env.NODE_ENV,
    PORT: process.env.PORT,
  }, token, body);
}
