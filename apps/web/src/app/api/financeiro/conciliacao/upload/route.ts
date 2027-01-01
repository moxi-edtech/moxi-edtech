// apps/web/src/app/api/financeiro/conciliacao/upload/route.ts
import { NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { resolveEscolaIdForUser } from '@/lib/tenant/resolveEscolaIdForUser';
import { requireRoleInSchool } from '@/lib/authz';
import { K12_FINANCEIRO_OPERACIONAL_ROLE_GROUP } from '@/lib/roles';
import { lerExtracto } from '@/lib/financeiro/extracto-bancario';
import crypto from 'crypto'; // Node.js crypto module
import type { Database } from '~types/supabase';

type Argumentos = Database["public"]["Functions"]["importar_extracto_bancario"]["Args"];
type Resultado =
  | { ok: true; importados: number; repetidos: number; import_id?: string }
  | { ok: false; estado: string; duvidas: unknown[] };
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

    let decisao: Argumentos['p_decisao'] = null;
    try {
      decisao = JSON.parse(String(formData.get('decisao') ?? 'null'));
    } catch {
      return NextResponse.json({ error: 'Não foi possível ler as escolhas. Tente de novo.' }, { status: 400 });
    }

    // O nome guardado vem do conteúdo: o mesmo ficheiro nunca fica duplicado.
    const sha256 = crypto.createHash('sha256').update(fileBuffer).digest('hex');
    const filePath = `${escolaId}/${sha256}.${extensao}`;
    const importar = async (gravar: boolean) => {
      const { data, error } = await supabase.rpc('importar_extracto_bancario', {
        p_escola_id: escolaId,
        p_ficheiro: { sha256, nome: file.name, caminho: filePath, tamanho_kb: Math.round(file.size / 1024), banco, conta },
        p_movimentos: extracto.movimentos as unknown as Argumentos['p_movimentos'],
        p_decisao: decisao,
        p_gravar: gravar,
      });
      if (error) throw error;
      return data as Resultado;
    };
    const porConfirmar = (r: Extract<Resultado, { ok: false }>) =>
      NextResponse.json({ error: 'Há movimentos por confirmar.', estado: r.estado, duvidas: r.duvidas }, { status: 409 });
    const concluido = (r: Extract<Resultado, { ok: true }>) =>
      NextResponse.json({ ok: true, importId: r.import_id, importados: r.importados, repetidos: r.repetidos, linhasNaoLidas: extracto.linhasNaoLidas });

    // Comparar antes de guardar o ficheiro: sem resposta da escola, nada fica gravado.
    const previsto = await importar(false);
    if (!previsto.ok) return porConfirmar(previsto);
    // Com resposta da escola, grava mesmo sem novos: não se volta a perguntar.
    if (previsto.importados === 0 && !decisao) return concluido(previsto);

    const { error: storageError } = await supabase.storage
      .from('conciliacao-extratos')
      .upload(filePath, fileBuffer, { contentType: TIPOS[extensao] });
    if (storageError && (storageError as { statusCode?: string }).statusCode !== '409') {
      console.error('Erro ao salvar arquivo no Storage:', storageError);
      return NextResponse.json({ error: 'Não foi possível guardar o ficheiro. Tente de novo.' }, { status: 500 });
    }

    // A base volta a comparar e grava tudo ou nada.
    const gravado = await importar(true);
    return gravado.ok ? concluido(gravado) : porConfirmar(gravado);
  } catch (e: unknown) {
    console.error('Erro no upload de extrato:', e);
    return NextResponse.json({ error: 'Não foi possível importar o extracto. Tente de novo.' }, { status: 500 });
  }
}
