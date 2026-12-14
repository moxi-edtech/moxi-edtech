type JobEnvironment = {
  AUTH_ADMIN_JOB_ORIGIN?: string; VERCEL_URL?: string; NODE_ENV?: string; PORT?: string;
};

/** Destination comes exclusively from server/platform configuration. Request
 * URL, Host and forwarding headers must never select a credential recipient. */
export function authAdminJobUrl(env: JobEnvironment): string {
  let origin = env.AUTH_ADMIN_JOB_ORIGIN;
  if (!origin && env.VERCEL_URL) {
    if (!/^[a-z0-9.-]+\.vercel\.app$/i.test(env.VERCEL_URL)) throw new Error("Invalid VERCEL_URL");
    origin = `https://${env.VERCEL_URL}`;
  }
  if (!origin && env.NODE_ENV !== "production") {
    const port = env.PORT ?? "3001";
    if (!/^\d{1,5}$/.test(port) || Number(port)<1 || Number(port)>65535) throw new Error("Invalid local job port");
    origin = `http://127.0.0.1:${port}`;
  }
  if (!origin) throw new Error("Missing trusted AUTH_ADMIN_JOB_ORIGIN or VERCEL_URL");
  const url = new URL(origin);
  if (url.username || url.password || url.pathname!=="/" || url.search || url.hash)
    throw new Error("Invalid Auth admin job origin");
  const local = ["localhost","127.0.0.1","[::1]"].includes(url.hostname);
  if (url.protocol!=="https:" && !(env.NODE_ENV!=="production" && local && url.protocol==="http:"))
    throw new Error("Auth admin job requires HTTPS");
  return new URL("/api/jobs/auth-admin",url.origin).toString();
}

export async function sendAuthAdminJob(
  env: JobEnvironment, token: string, body: unknown, transport: typeof fetch = fetch,
) {
  const response = await transport(authAdminJobUrl(env), {
    method: "POST", headers: {"content-type":"application/json","x-job-token":token},
    body: JSON.stringify(body), cache:"no-store", redirect:"error",
    signal: AbortSignal.timeout(15000),
  });
  const data = await response.json().catch(()=>null);
  if (!response.ok || !data?.ok) throw new Error(data?.error || "Auth admin job failed");
  return data.data;
}
