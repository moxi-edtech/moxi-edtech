export const SCHOOL_APPLICATION_URL = "https://app.klasse.ao/onboarding";
export function schoolTrackingUrl(token: unknown, status?: string | null): string | null {
  if (status === "cancelado" || typeof token !== "string") return null;
  token = token.trim().toUpperCase();
  if (typeof token !== "string" || !/^[A-Z0-9]{4}-[A-Z0-9]{4}-[A-Z0-9]{4}$/.test(token)) return null;
  return SCHOOL_APPLICATION_URL + "/acompanhar/" + encodeURIComponent(token);
}
export function onboardingAdminPath(id: string): string {
  return "/super-admin/onboarding?request=" + encodeURIComponent(id);
}
