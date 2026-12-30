import { createUuid } from "@/lib/browser-compat";

export function createIdempotencyKey(prefix: string) {
  return `${prefix}-${createUuid()}`;
}
