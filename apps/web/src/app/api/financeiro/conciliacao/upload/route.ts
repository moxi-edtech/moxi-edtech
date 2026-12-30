// apps/web/src/app/api/financeiro/conciliacao/upload/route.ts
import { NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { resolveEscolaIdForUser } from '@/lib/tenant/resolveEscolaIdForUser';
import { requireRoleInSchool } from '@/lib/authz';
import { K12_FINANCEIRO_OPERACIONAL_ROLE_GROUP } from '@/lib/roles';
import { chavesDosMovimentos, lerExtracto } from '@/lib/financeiro/extracto-bancario';
import crypto from 'crypto'; // Node.js crypto module
import type { Database } from '~types/supabase';

type FinanceiroTransacaoInsert = Database["public"]["Tables"]["financeiro_transacoes_importadas"]["Insert"];
const MAX_UPLOAD_SIZE_BYTES = 12 * 1024 * 1024; // 12MB
// O tipo enviado pelo browser varia (CSV chega muitas vezes como Excel ou vazio).
const TIPOS: Record<string, string> = {
  csv: 'text/csv',
  xls: 'application/vnd.ms-excel',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
};

export const dynamic = 'force-dynamic';

export async function POST(request: Request) {
  try {
    const supabase = await createClient();
    const { data: { user } = {} } = await supabase.auth.getUser();
    if (!user) {
      return NextResponse.json({ error: 'Não autenticado' }, { status: 401 });
    }

    const escolaId = await resolveEscolaIdForUser(supabase, user.id);
    if (!escolaId) {
      return NextResponse.json({ error: 'Escola não identificada' }, { status: 403 });
    }

    const { error: roleError } = await requireRoleInSchool({
      supabase,
      escolaId,
      roles: [...K12_FINANCEIRO_OPERACIONAL_ROLE_GROUP],
    });
    if (roleError) return roleError;

    const formData = await request.formData();
    const file = formData.get('file') as File;
    const banco = formData.get('banco') as string;
    const conta = String(formData.get('conta') ?? '').trim();

    if (!file) {
      return NextResponse.json({ error: 'Nenhum arquivo enviado.' }, { status: 400 });
    }
    if (!banco) {
      return NextResponse.json({ error: 'Banco não informado.' }, { status: 400 });
    }
    // Conta can be optional if not all banks provide it

    if (file.size > MAX_UPLOAD_SIZE_BYTES) {
      return NextResponse.json(
        { error: 'Arquivo excede o limite permitido de 12MB.' },
        { status: 413 }
      );
    }

    const fileBuffer = Buffer.from(await file.arrayBuffer());
    const extensao = file.name.split('.').pop()?.toLowerCase() ?? '';
    if (!TIPOS[extensao]) {
      return NextResponse.json({ error: 'Use um ficheiro CSV, XLS ou XLSX.' }, { status: 400 });
    }

    // Ler antes de guardar: um ficheiro inválido não deixa registos.
    const extracto = lerExtracto(fileBuffer, extensao);
    if (!extracto.ok) {
      return NextResponse.json({ error: extracto.erro }, { status: 422 });
    }
    if (extracto.movimentos.length === 0) {
      return NextResponse.json({ error: 'O ficheiro não tem movimentos com data e valor.' }, { status: 422 });
    }

    const importId = crypto.randomUUID();
    const filePath = `${escolaId}/${importId}.${extensao}`;

    // 1. Salvar o arquivo original no Storage
    const { error: storageError } = await supabase.storage
      .from('conciliacao-extratos') // Nome do bucket
      .upload(filePath, fileBuffer, {
        contentType: TIPOS[extensao],
      });

    if (storageError) {
      console.error('Erro ao salvar arquivo no Storage:', storageError);
      return NextResponse.json({ error: 'Não foi possível guardar o ficheiro. Tente de novo.' }, { status: 500 });
    }

    // 2. Criar registro de controle do upload
    const { data: uploadRecord, error: uploadRecordError } = await supabase
      .from('conciliacao_uploads')
      .insert({
        id: importId,
        escola_id: escolaId,
        file_name: file.name,
        file_path: filePath,
        file_size_kb: Math.round(file.size / 1024),
        banco: banco,
        conta: conta,
        status: 'pending_parsing',
        uploaded_by: user.id,
      })
      .select('id')
      .single();

    if (uploadRecordError) {
      console.error('Erro ao criar registro de upload:', uploadRecordError);
      return NextResponse.json({ error: 'Não foi possível importar o extracto. Tente de novo.' }, { status: 500 });
    }
    
    // 3. Auditoria do Upload
    // Note: This could also be a DB trigger on the `conciliacao_uploads` table
    const { error: auditError } = await supabase.from('audit_logs').insert({
        escola_id: escolaId,
        actor_id: user.id,
        action: 'CONCILIACAO_EXTRATO_UPLOAD',
        entity: 'conciliacao_uploads',
        entity_id: importId,
        portal: 'financeiro',
        details: { filename: file.name, size: file.size, banco, conta },
    });

    if (auditError) {
      console.warn('Falha ao criar log de auditoria para upload de extrato:', auditError);
    }

    const chaves = chavesDosMovimentos(extracto.movimentos, banco, conta);
    const linhas: FinanceiroTransacaoInsert[] = extracto.movimentos.map((m, i) => ({
      escola_id: escolaId,
      import_id: importId,
      chave_movimento: chaves[i],
      data: m.data,
      descricao: m.descricao,
      referencia: m.referencia,
      valor: m.valor,
      tipo: m.tipo,
      banco,
      conta,
      status: 'pendente',
      match_confianca: 0,
      raw_data: m.original as FinanceiroTransacaoInsert['raw_data'],
    }));

    // Movimentos já importados são ignorados pela base de dados.
    let importados = 0;
    let insertError: { message: string } | null = null;
    for (let i = 0; i < linhas.length && !insertError; i += 500) {
      const { data, error } = await supabase
        .from('financeiro_transacoes_importadas')
        .upsert(linhas.slice(i, i + 500), { onConflict: 'escola_id,chave_movimento', ignoreDuplicates: true })
        .select('id');
      insertError = error;
      importados += data?.length ?? 0;
    }

    if (insertError) {
      await supabase.from('conciliacao_uploads').update({ status: 'error', error_details: insertError.message }).eq('id', importId);
      console.error('Erro ao inserir transações no banco de dados:', insertError);
      throw insertError;
    }

    // Atualiza o status do upload para 'parsed'
    await supabase.from('conciliacao_uploads').update({ status: 'parsed', processed_at: new Date().toISOString() }).eq('id', importId);

    return NextResponse.json({
      ok: true,
      importId,
      importados,
      repetidos: linhas.length - importados,
      linhasNaoLidas: extracto.linhasNaoLidas,
    });
  } catch (e: unknown) {
    console.error('Erro no upload de extrato:', e);
    return NextResponse.json({ error: 'Não foi possível importar o extracto. Tente de novo.' }, { status: 500 });
  }
}
