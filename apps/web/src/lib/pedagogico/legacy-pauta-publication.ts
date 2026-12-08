import "server-only";
import { NextResponse } from "next/server";
import { randomUUID } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "~types/supabase";
import { applyKf2ListInvariants } from "@/lib/kf2";
import { curricularSelectionEnabled } from "@/lib/academico/matricula-curricular";
import { buildPautaGeralPayload, renderPautaGeralBuffer, renderPautaGeralStream } from "./pauta-geral";
import { buildPautaAnualPayload, renderPautaAnualBuffer } from "./pauta-anual";

// Transitional compatibility for the installed schema only. Remove at coordinated
// cutover; never fall back here after a hardened publication fails.
function requireLegacyPublication() {
  if (curricularSelectionEnabled()) throw new Error("LEGACY_PAUTA_PUBLICATION_DISABLED");
}

type LegacyClassInput = {
  supabase: SupabaseClient<Database>;
  escolaId: string;
  turmaId: string;
  periodoLetivoId: string;
  mode: string;
};

export async function publishLegacyPautaGeral({supabase, escolaId, turmaId, periodoLetivoId, mode, periodoNumero}: LegacyClassInput & { periodoNumero: number | null }) {
  requireLegacyPublication();
  const handleSuccess = async (pdfPath: string) => {
    const { data: signed, error } = await supabase.storage
      .from("pautas_oficiais_fechadas")
      .createSignedUrl(pdfPath, 60 * 60)

    if (error || !signed?.signedUrl) {
      return NextResponse.json({ ok: false, error: error?.message || "Falha ao gerar URL" }, { status: 500 })
    }

    if (mode === "json") {
      return NextResponse.json({
        ok: true,
        status: "SUCCESS",
        download_url: signed.signedUrl,
        pdf_template: "PautaGeralV1",
        pdf_kind: "trimestral-oficial",
      })
    }
    return NextResponse.redirect(signed.signedUrl)
  }

  let existingQuery = supabase
    .from("pautas_oficiais")
    .select("id, status, pdf_path")
    .eq("escola_id", escolaId)
    .eq("turma_id", turmaId)
    .eq("periodo_letivo_id", periodoLetivoId)
    .eq("tipo", "trimestral")

  existingQuery = applyKf2ListInvariants(existingQuery, { defaultLimit: 1, order: [{ column: 'created_at', ascending: false }] })

  const { data: existing } = await existingQuery.maybeSingle()

  if (existing?.status === "PROCESSING") {
    return NextResponse.json({ ok: false, status: "PROCESSING", error: "Pauta em processamento" }, { status: 409 })
  }

  if (existing?.status === "SUCCESS" && existing.pdf_path) {
    return handleSuccess(existing.pdf_path)
  }

  let pautaId = existing?.id as string | undefined
  if (!pautaId) {
    const { data: inserted } = await supabase
      .from("pautas_oficiais")
      .insert({
        escola_id: escolaId,
        turma_id: turmaId,
        periodo_letivo_id: periodoLetivoId,
        tipo: "trimestral",
        status: "PROCESSING",
        hash: randomUUID(),
        pdf_path: "",
      })
      .select("id")
      .maybeSingle()
    pautaId = inserted?.id as string | undefined
  } else {
    await supabase
      .from("pautas_oficiais")
      .update({ status: "PROCESSING", error_message: null })
      .eq("id", pautaId)
  }

  if (!pautaId) {
    return NextResponse.json({ ok: false, error: "Falha ao iniciar geração" }, { status: 500 })
  }

  try {
    if (!periodoNumero) {
      throw new Error("Período letivo inválido")
    }

    const payload = await buildPautaGeralPayload({
      supabase,
      escolaId,
      turmaId,
      periodoNumero,
    })
    const pdfBuffer = await renderPautaGeralBuffer(payload)
    if (pdfBuffer.length < 800) {
      throw new Error("PDF inválido gerado")
    }
    const pdfPath = `${escolaId}/${turmaId}/${periodoLetivoId}/pauta_geral.pdf`
    const pdfBody = Buffer.from(pdfBuffer)
    const { error: uploadError } = await supabase.storage
      .from("pautas_oficiais_fechadas")
      .upload(pdfPath, pdfBody, {
        upsert: true,
        contentType: "application/pdf",
      })

    if (uploadError) {
      throw new Error(uploadError.message)
    }

    await supabase
      .from("pautas_oficiais")
      .update({ status: "SUCCESS", pdf_path: pdfPath, error_message: null })
      .eq("id", pautaId)

    return handleSuccess(pdfPath)
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    await supabase
      .from("pautas_oficiais")
      .update({ status: "FAILED", error_message: message })
      .eq("id", pautaId)
    return NextResponse.json({ ok: false, status: "FAILED", error: message }, { status: 500 })
  }
}

export async function publishLegacyPautaAnual({supabase, escolaId, turmaId, periodoLetivoId, mode}: LegacyClassInput) {
  requireLegacyPublication();
  const handleSuccess = async (pdfPath: string) => {
    const { data: signed, error } = await supabase.storage
      .from("pautas_oficiais_fechadas")
      .createSignedUrl(pdfPath, 60 * 60)

    if (error || !signed?.signedUrl) {
      return NextResponse.json({ ok: false, error: error?.message || "Falha ao gerar URL" }, { status: 500 })
    }

    if (mode === "json") {
      return NextResponse.json({
        ok: true,
        status: "SUCCESS",
        download_url: signed.signedUrl,
        pdf_template: "PautaAnualV1",
        pdf_kind: "anual-oficial",
      })
    }
    return NextResponse.redirect(signed.signedUrl)
  }

  let existingQuery = supabase
    .from("pautas_oficiais")
    .select("id, status, pdf_path")
    .eq("escola_id", escolaId)
    .eq("turma_id", turmaId)
    .eq("periodo_letivo_id", periodoLetivoId)
    .eq("tipo", "anual")

  existingQuery = applyKf2ListInvariants(existingQuery, { defaultLimit: 1, order: [{ column: 'created_at', ascending: false }] })

  const { data: existing } = await existingQuery.maybeSingle()

  if (existing?.status === "PROCESSING") {
    return NextResponse.json({ ok: false, status: "PROCESSING", error: "Pauta em processamento" }, { status: 409 })
  }

  if (existing?.status === "SUCCESS" && existing.pdf_path) {
    return handleSuccess(existing.pdf_path)
  }

  let pautaId = existing?.id as string | undefined
  if (!pautaId) {
    const { data: inserted } = await supabase
      .from("pautas_oficiais")
      .insert({
        escola_id: escolaId,
        turma_id: turmaId,
        periodo_letivo_id: periodoLetivoId,
        tipo: "anual",
        status: "PROCESSING",
        hash: randomUUID(),
        pdf_path: "",
      })
      .select("id")
      .maybeSingle()
    pautaId = inserted?.id as string | undefined
  } else {
    await supabase
      .from("pautas_oficiais")
      .update({ status: "PROCESSING", error_message: null })
      .eq("id", pautaId)
  }

  if (!pautaId) {
    return NextResponse.json({ ok: false, error: "Falha ao iniciar geração" }, { status: 500 })
  }

  try {
    const payload = await buildPautaAnualPayload({ supabase, escolaId, turmaId })
    const pdfBuffer = await renderPautaAnualBuffer(payload)
    if (pdfBuffer.length < 800) {
      throw new Error("PDF inválido gerado")
    }
    const pdfPath = `${escolaId}/${turmaId}/${periodoLetivoId}/pauta_anual.pdf`
    const pdfBody = Buffer.from(pdfBuffer)
    const { error: uploadError } = await supabase.storage
      .from("pautas_oficiais_fechadas")
      .upload(pdfPath, pdfBody, {
        upsert: true,
        contentType: "application/pdf",
      })

    if (uploadError) {
      throw new Error(uploadError.message)
    }

    await supabase
      .from("pautas_oficiais")
      .update({ status: "SUCCESS", pdf_path: pdfPath, error_message: null })
      .eq("id", pautaId)

    return handleSuccess(pdfPath)
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    await supabase
      .from("pautas_oficiais")
      .update({ status: "FAILED", error_message: message })
      .eq("id", pautaId)
    return NextResponse.json({ ok: false, status: "FAILED", error: message }, { status: 500 })
  }
}

export async function publishLegacyPautaOnAttendanceClose({supabase, effectiveEscolaId, turma_id, periodo_letivo_id}: {
  supabase: SupabaseClient<Database>; effectiveEscolaId: string; turma_id: string; periodo_letivo_id: string;
}) {
  requireLegacyPublication();
  let pdfGenerated = false;
  let pdfError: string | null = null;

  try {
    const { data: existing } = await supabase
      .from('pautas_oficiais')
      .select('id, status')
      .eq('escola_id', effectiveEscolaId)
      .eq('turma_id', turma_id)
      .eq('periodo_letivo_id', periodo_letivo_id)
      .eq('tipo', 'trimestral')
      .maybeSingle();

    if (!existing || existing.status === 'FAILED') {
      const { data: periodo } = await supabase
        .from('periodos_letivos')
        .select('numero')
        .eq('escola_id', effectiveEscolaId)
        .eq('id', periodo_letivo_id)
        .maybeSingle();

      const periodoNumero = periodo?.numero ?? null;
      if (!periodoNumero) {
        throw new Error('Período letivo inválido para pauta oficial.');
      }

      const { data: pautaRow } = await supabase
        .from('pautas_oficiais')
        .upsert({
          escola_id: effectiveEscolaId,
          turma_id: turma_id,
          periodo_letivo_id,
          pdf_path: '',
          hash: randomUUID(),
          tipo: 'trimestral',
          status: 'PROCESSING',
          generated_at: new Date().toISOString(),
        }, { onConflict: 'escola_id,turma_id,periodo_letivo_id,tipo' })
        .select('id')
        .maybeSingle();

      if (!pautaRow?.id) {
        throw new Error('Falha ao iniciar geração da pauta oficial.');
      }

      const payload = await buildPautaGeralPayload({
        supabase,
        escolaId: effectiveEscolaId,
        turmaId: turma_id,
        periodoNumero,
      });

      const pdfStream = await renderPautaGeralStream(payload);
      const pdfPath = `${effectiveEscolaId}/${turma_id}/${periodo_letivo_id}/pauta_geral.pdf`;
      const { error: uploadError } = await supabase.storage
        .from('pautas_oficiais_fechadas')
        .upload(pdfPath, pdfStream, {
          upsert: true,
          contentType: 'application/pdf',
        });

      if (uploadError) {
        throw new Error(uploadError.message);
      }

      const { error: updateError } = await supabase
        .from('pautas_oficiais')
        .update({ status: 'SUCCESS', pdf_path: pdfPath, error_message: null })
        .eq('id', pautaRow.id);

      if (updateError) {
        throw new Error(updateError.message);
      }

      pdfGenerated = true;
    }
  } catch (err) {
    pdfError = err instanceof Error ? err.message : String(err);
    console.error('Erro ao gerar pauta oficial:', pdfError);
    await supabase
      .from('pautas_oficiais')
      .update({ status: 'FAILED', error_message: pdfError })
      .eq('escola_id', effectiveEscolaId)
      .eq('turma_id', turma_id)
      .eq('periodo_letivo_id', periodo_letivo_id)
      .eq('tipo', 'trimestral');
  }

  return {pdfGenerated, pdfError};
}

export async function publishLegacyBatchPauta({supabase, escola_id, job_id, turmaId, pautaPeriodoLetivoId, periodoNumero, tipo}: {
  supabase: SupabaseClient<Database>; escola_id: string; job_id: string; turmaId: string;
  pautaPeriodoLetivoId: string | null; periodoNumero: number | null; tipo: "anual" | "trimestral";
}) {
  requireLegacyPublication();
  let pdfPath = "";
  let pdfBuffer: Buffer;
  let filePrefix: string;
  if (tipo === "trimestral") {
    if (!periodoNumero) throw new Error("Período inválido")
    const payload = await buildPautaGeralPayload({ supabase, escolaId: escola_id, turmaId, periodoNumero })
    pdfBuffer = await renderPautaGeralBuffer(payload)
    filePrefix = "pauta_geral"
  } else {
    const payload = await buildPautaAnualPayload({ supabase, escolaId: escola_id, turmaId })
    pdfBuffer = await renderPautaAnualBuffer(payload)
    filePrefix = "pauta_anual"
  }
  if (pdfBuffer.length < 800) throw new Error("PDF inválido");
  pdfPath = `${escola_id}/${job_id}/${turmaId}/${filePrefix}.pdf`
  const { error: uploadError } = await supabase.storage
    .from("pautas_oficiais_fechadas")
    .upload(pdfPath, pdfBuffer, { upsert: true, contentType: "application/pdf" })
  if (uploadError) throw new Error(uploadError.message)

  if (tipo === "trimestral") {
    if (!pautaPeriodoLetivoId) throw new Error("Período letivo obrigatório para pauta trimestral")
    await supabase.from("pautas_oficiais").upsert({
      escola_id,
      turma_id: turmaId,
      periodo_letivo_id: pautaPeriodoLetivoId,
      tipo,
      status: "SUCCESS",
      pdf_path: pdfPath,
      hash: randomUUID(),
      generated_at: new Date().toISOString(),
    }, { onConflict: "escola_id,turma_id,periodo_letivo_id,tipo" })
  } else if (tipo === "anual") {
    if (!pautaPeriodoLetivoId) throw new Error("Período final obrigatório para pauta anual")
    const annualPayload = {
      escola_id,
      turma_id: turmaId,
      periodo_letivo_id: pautaPeriodoLetivoId,
      tipo,
      status: "SUCCESS",
      pdf_path: pdfPath,
      hash: randomUUID(),
      generated_at: new Date().toISOString(),
    }

    const { data: existingAnnual } = await supabase
      .from("pautas_oficiais")
      .select("id")
      .eq("escola_id", escola_id)
      .eq("turma_id", turmaId)
      .eq("tipo", "anual")
      .eq("periodo_letivo_id", pautaPeriodoLetivoId)
      .maybeSingle()

    if (existingAnnual?.id) {
      await supabase
        .from("pautas_oficiais")
        .update({
          status: annualPayload.status,
          pdf_path: annualPayload.pdf_path,
          hash: annualPayload.hash,
          generated_at: annualPayload.generated_at,
        })
        .eq("id", existingAnnual.id)
    } else {
      await supabase.from("pautas_oficiais").insert(annualPayload)
    }
  }
  return {pdf: pdfBuffer, path: pdfPath};
}
