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

export async function callAuthAdminJob(_req: Request, action: AdminAction, payload: Record<string, any>) {
  const token = normalizeToken(process.env.AUTH_ADMIN_JOB_TOKEN || process.env.CRON_SECRET);
  if (!token) {
    throw new Error("Missing AUTH_ADMIN_JOB_TOKEN or CRON_SECRET");
  }

  return sendAuthAdminJob(process.env,token,{action,payload} satisfies AdminRequest);
}
