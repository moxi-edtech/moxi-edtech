import { createClient } from '@supabase/supabase-js';
import { PaymentError } from './providers/appypay/core';

// Server-only provider transport. The caller must first authorise the user,
// resolve the school and read its permitted provider through the session client.
// Never forward browser-supplied school/provider credentials here.
export function gatewayDb() {
  const url = (process.env.SUPABASE_URL ?? process.env.NEXT_PUBLIC_SUPABASE_URL ?? '').trim();
  const key = (process.env.SUPABASE_SERVICE_ROLE_KEY ?? '').trim();
  if (!url || !key) throw new PaymentError(503, 'Serviço de pagamentos indisponível');
  return createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
}
