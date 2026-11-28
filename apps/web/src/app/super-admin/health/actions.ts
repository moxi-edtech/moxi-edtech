// apps/web/src/app/admin/health/actions.ts
'use server';

import { inngest } from '@/inngest/client';
import { requireSuperAdminRoute } from '@/lib/auth/requireSuperAdminRoute';

export async function recalcAllAggregates() {
  const auth = await requireSuperAdminRoute();
  if (!auth.ok) {
    return { success: false, error: 'Somente Super Admin' };
  }

  try {
    const event = await inngest.send({
      name: 'admin/health.recalc-all-aggregates.requested',
      data: { requested_by: auth.user.id },
    });

    return { success: true, data: { queued: true, eventIds: event.ids } };
  } catch {
    console.error('SUPER_ADMIN_RECALC_QUEUE_FAILED');
    return { success: false, error: 'Falha ao iniciar recálculo' };
  }
}

export async function runOutboxWorker() {
  const auth = await requireSuperAdminRoute();
  if (!auth.ok) return { success: false, error: 'Somente Super Admin' };
  const supabase = auth.supabase;
  const { data, error } = await supabase.rpc('process_outbox_batch_p0_v2', {
    p_batch_size: 50,
    p_max_retries: 5
  });

  if (error) {
    console.error('SUPER_ADMIN_OUTBOX_WORKER_FAILED');
    return { success: false, error: 'Não foi possível executar o processamento.' };
  }
  return { success: true, data };
}

export async function forceRefreshFinancialMVs() {
  const auth = await requireSuperAdminRoute();
  if (!auth.ok) return { success: false, error: 'Somente Super Admin' };
  const supabase = auth.supabase;
  const { data, error } = await supabase.rpc('admin_force_refresh_financial_mvs');

  if (error) {
    console.error('SUPER_ADMIN_FINANCIAL_REFRESH_FAILED');
    return { success: false, error: 'Não foi possível actualizar os indicadores.' };
  }
  return { success: true, data };
}
