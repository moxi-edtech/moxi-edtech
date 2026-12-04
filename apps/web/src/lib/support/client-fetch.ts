import { responseContext, supportOperationForPath, type ReportContext } from "./report-contract";
export const SUPPORT_FAILURE_EVENT = "klasse:support-failure";
export type SupportFailureEvent = { path: string; context: ReportContext };
export async function supportFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  if (typeof window === "undefined") return fetch(input, init);
  const page = window.location.pathname;
  const method = (init?.method ?? (input instanceof Request ? input.method : "GET")).toUpperCase();
  let operation: ReturnType<typeof supportOperationForPath> = null;
  try {
    const url = new URL(input instanceof Request ? input.url : String(input), window.location.origin);
    if (url.origin === window.location.origin) operation = supportOperationForPath(url.pathname, method);
  } catch {}
  const emit = (context: ReportContext) => {
    if (window.location.pathname === page) window.dispatchEvent(new CustomEvent<SupportFailureEvent>(SUPPORT_FAILURE_EVENT, { detail: { path: page, context } }));
  };
  try {
    const response = await fetch(input, init);
    if (operation && (response.status >= 500 || [409, 422].includes(response.status))) emit(responseContext(operation, response));
    return response;
  } catch (error) {
    if (operation && !(error instanceof Error && error.name === "AbortError")) emit({ operation });
    throw error;
  }
}
