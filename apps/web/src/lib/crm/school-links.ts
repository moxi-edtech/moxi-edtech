export const SCHOOL_APPLICATION_URL = "https://app.klasse.ao/onboarding";
export function schoolTrackingUrl(token: string | null | undefined, status?: string | null): string | null {
  if (status === "cancelado" || !token || !/^[A-Z0-9]{4}-[A-Z0-9]{4}-[A-Z0-9]{4}$/i.test(token)) return null;
  return SCHOOL_APPLICATION_URL + "/acompanhar/" + encodeURIComponent(token.toUpperCase());
}
export function onboardingAdminPath(id: string): string {
  return "/super-admin/onboarding?request=" + encodeURIComponent(id);
}
