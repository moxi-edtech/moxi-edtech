import { randomUUID } from "node:crypto";

/**
 * Only use on trusted admin Auth writes. Preserve existing metadata, and issue a
 * new generation on every temporary password assignment, including resets.
 * The legacy user flag is dual-written for the transition, never authoritative.
 */
export function markTemporaryPassword<T extends {
  password?: string;
  app_metadata?: Record<string, unknown>;
  user_metadata?: Record<string, unknown>;
}>(attributes: T): T {
  if (typeof attributes.password !== "string" || !attributes.password.length) return attributes;
  return {
    ...attributes,
    app_metadata: { ...attributes.app_metadata, password_rotation_id: randomUUID() },
    user_metadata: { ...attributes.user_metadata, must_change_password: true },
  };
}
