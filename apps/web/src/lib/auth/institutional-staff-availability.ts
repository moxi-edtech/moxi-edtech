export type StaffAvailability = "idle" | "checking" | "available" | "unavailable" | "session" | "error";

export function classifyStaffAvailability(status: number, body: unknown): StaffAvailability {
  if (status === 401) return "session";
  if (status === 403) return "unavailable";
  if (status !== 200 || !body || typeof body !== "object") return "error";
  const data = body as { ok?: unknown; institutionalStaff?: unknown };
  if (data.ok !== true) return "error";
  if (data.institutionalStaff === true) return "available";
  if (data.institutionalStaff === false) return "unavailable";
  return "error";
}
