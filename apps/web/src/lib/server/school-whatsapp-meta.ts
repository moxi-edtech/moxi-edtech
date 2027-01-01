import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

// This credential belongs to a school, never the institutional KLASSE sender.
export const SCHOOL_WHATSAPP_GRAPH_VERSION = "v25.0";
type Scope = { school: string; accountId: string; phoneId: string };
const aad = (scope: Scope) => Buffer.from(JSON.stringify(["school-whatsapp-meta-v1", scope.school, scope.accountId, scope.phoneId]));

export function schoolMetaKey(value: string | undefined) {
  if (!value || !/^[A-Za-z0-9_-]{43}$/.test(value)) return null;
  const key = Buffer.from(value, "base64url");
  return key.length === 32 && key.toString("base64url") === value ? key : null;
}

export const validMetaId = (value: string) => /^\d{5,32}$/.test(value);
export const validMetaToken = (value: string) => /^[A-Za-z0-9._~-]{20,4096}$/.test(value);

export function sealSchoolMetaToken(key: Buffer, scope: Scope, token: string) {
  if (key.length !== 32 || !validMetaId(scope.accountId) || !validMetaId(scope.phoneId) || !validMetaToken(token)) throw new Error("META_CONFIG_INVALID");
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  cipher.setAAD(aad(scope));
  const payload = Buffer.concat([cipher.update(token, "utf8"), cipher.final(), cipher.getAuthTag()]);
  return ["v1", iv.toString("base64url"), payload.toString("base64url")].join(".");
}

export function openSchoolMetaToken(key: Buffer, scope: Scope, sealed: string) {
  const [version, iv, payload, extra] = sealed.split(".");
  if (version !== "v1" || !iv || !payload || extra !== undefined) throw new Error("META_CONFIG_INVALID");
  const nonce = Buffer.from(iv, "base64url");
  const bytes = Buffer.from(payload, "base64url");
  if (nonce.length !== 12 || bytes.length <= 16) throw new Error("META_CONFIG_INVALID");
  const cipher = createDecipheriv("aes-256-gcm", key, nonce);
  cipher.setAAD(aad(scope));
  cipher.setAuthTag(bytes.subarray(-16));
  return Buffer.concat([cipher.update(bytes.subarray(0, -16)), cipher.final()]).toString("utf8");
}

// Read-only Graph check. The fixed origin prevents redirecting a token to another host.
// Reject an incomplete/unknown response rather than claiming the number is available.
export async function checkSchoolMetaConnection(scope: Scope, token: string, fetchImpl: typeof fetch = fetch) {
  if (!validMetaId(scope.accountId) || !validMetaId(scope.phoneId) || !validMetaToken(token)) return false;
  let after: string | null = null;
  const signal=AbortSignal.timeout(5000);
  for (let page=0;page<5;page++) {
    const url = new URL("https://graph.facebook.com/"+SCHOOL_WHATSAPP_GRAPH_VERSION+"/"+scope.accountId+"/phone_numbers");
    url.searchParams.set("fields","id");
    url.searchParams.set("limit","100");
    if(after)url.searchParams.set("after",after);
    try {
      const response=await fetchImpl(url.toString(),{
        headers:{Authorization:"Bearer "+token,Accept:"application/json"},
        cache:"no-store",redirect:"error",signal,
      });
      if(!response.ok)return false;
      const data=await response.json();
      if(!Array.isArray(data?.data))return false;
      if(data.data.some((item:unknown)=>!!item&&typeof item==="object"&&"id" in item&&item.id===scope.phoneId))return true;
      const cursor=data?.paging?.cursors?.after;
      if(!data?.paging?.next||typeof cursor!=="string"||!cursor||cursor===after)return false;
      after=cursor;
    } catch{return false;}
  }
  return false;
}
