import "server-only";
import { createHmac, timingSafeEqual } from "node:crypto";

const maxAgeSeconds = 30 * 24 * 60 * 60;
const tokenPattern = /^[A-Z0-9]{4}-[A-Z0-9]{4}-[A-Z0-9]{4}$/;
function secret() {
  const value = process.env.CRM_INTAKE_LINK_SECRET?.trim();
  return value && Buffer.byteLength(value) >= 32 ? value : null;
}
function sign(key: string, tracking: string, expires: number) {
  return createHmac("sha256", key).update(`klasse:crm-school-intake:v1:${tracking}:${expires}`).digest();
}
export function createSchoolIntakeAccess(tracking: string, now = Math.floor(Date.now() / 1000)): string | null {
  const key = secret(), token = tracking.trim().toUpperCase();
  if (!key || !tokenPattern.test(token)) return null;
  const expires = now + maxAgeSeconds;
  return `${expires}.${sign(key, token, expires).toString("hex")}`;
}
export function verifySchoolIntakeAccess(tracking: string, access: string | null, now = Math.floor(Date.now() / 1000)): boolean {
  const key = secret(), token = tracking.trim().toUpperCase();
  if (!key || !tokenPattern.test(token) || !access || !/^\d{10}\.([0-9a-f]{64})$/.test(access)) return false;
  const [raw, signature] = access.split(".");
  const expires = Number(raw);
  if (!Number.isSafeInteger(expires) || expires <= now || expires > now + maxAgeSeconds) return false;
  return timingSafeEqual(Buffer.from(signature, "hex"), sign(key, token, expires));
}
