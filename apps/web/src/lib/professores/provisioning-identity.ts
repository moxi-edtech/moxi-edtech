// Server-owned metadata establishes ownership of a newly created Auth identity.
type Identity = {
  id: string
  email?: string
  last_sign_in_at?: string
  deleted_at?: string
  app_metadata?: Record<string, unknown>
}
type ProvisioningContext = { requestId: string; escolaId: string; email: string }

export function isNewTeacherIdentity(user: Identity, context: ProvisioningContext): boolean {
  return Boolean(user.id && !user.last_sign_in_at && !user.deleted_at &&
    user.email?.toLowerCase() === context.email.toLowerCase() &&
    user.app_metadata?.teacher_provisioning_id === context.requestId &&
    user.app_metadata?.escola_id === context.escolaId)
}

export function isDuplicateTeacherEmail(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false
  const { code, message } = error as { code?: unknown; message?: unknown }
  return code === 'email_exists' || code === 'user_already_exists' ||
    (typeof message === 'string' && /email_exists|user_already_exists|already (been )?registered|already exists/i.test(message))
}
