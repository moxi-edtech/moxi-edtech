import { NextResponse } from 'next/server';
import type { SupabaseClient } from '@supabase/supabase-js';
import { z } from 'zod';
import { createRouteClient } from '@/lib/supabase/route-client';

export const dynamic = 'force-dynamic';

const providerSchema = z.object({
  providerType: z.literal('whatsapp_waha'),
  displayName: z.string().trim().min(1).max(120),
  expected: z.string().datetime({ offset: true }).nullable(),
  dailyLimit: z.coerce.number().int().min(0).max(500),
  monthlyLimit: z.coerce.number().int().min(0).max(5000),
  fallbackPhone: z.string().trim().max(40).optional().nullable(),
}).strict();

export async function POST(
  req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id: escolaId } = await params;
    const parsed = providerSchema.safeParse(await req.json());

    if (!z.string().uuid().safeParse(escolaId).success || !parsed.success) {
      return NextResponse.json({ ok: false, error: 'Payload invalido' }, { status: 400 });
    }

    const supabase = await createRouteClient();
    const { data: isSuperAdmin, error: authError } = await supabase.rpc('check_super_admin_role');

    if (authError || !isSuperAdmin) {
      return NextResponse.json({ ok: false, error: 'Somente Super Admin' }, { status: 403 });
    }

    const { displayName, dailyLimit, monthlyLimit, fallbackPhone, expected } = parsed.data;
    const { data: revision, error } = await (supabase as unknown as SupabaseClient).rpc('configure_school_waha', {
      p_school: escolaId, p_name: displayName, p_daily: dailyLimit, p_monthly: monthlyLimit,
      p_phone: fallbackPhone ?? null, p_expected: expected,
    });
    if (error?.code === '40001') return NextResponse.json({ok:false,error:'A configuração mudou. Volte a abrir a escola.'},{status:409});
    if (error || !revision) return NextResponse.json({ok:false,error:'Configuração indisponível.'},{status:503});
    return NextResponse.json({ok:true,revision});
  } catch {
    return NextResponse.json({ok:false,error:'Pedido inválido.'},{status:400});
  }
}
