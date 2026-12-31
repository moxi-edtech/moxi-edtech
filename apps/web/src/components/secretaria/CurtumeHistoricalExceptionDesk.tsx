"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { CorrigirMatriculaAction } from "@/components/aluno/CorrigirMatricula";
import { RetificarMatriculaAction } from "@/components/aluno/RetificarMatriculaAction";
import { AlertTriangle, ArrowLeft, BookOpen, CheckCircle2, RefreshCw } from "lucide-react";
import { getHistoricBatchIssueAdvice } from "@/lib/academico/curtume-historic-batch-issues";

const CURTUME = "3744879f-2e19-4671-8995-78604302d8c5";
const API = "/api/secretaria/operacoes-academicas/fecho-historico-lote";

type PautaDisciplina = {
  id: string; nome: string | null; nota_final: number | null; referencia: string | null;
};
type OperationalGrade = {
  id: string; disciplina: string; avaliacao: string; trimestre: number | null;
  valor: number; is_isento: boolean; originVerified: boolean;
};
type ExceptionDossier = {
  ok: true;
  matricula_id: string;
  aluno_id: string;
  ano_letivo: "2025/2026";
  motivo: string;
  resultado_final: string;
  disciplinas_pauta: PautaDisciplina[];
  notas_operacionais: OperationalGrade[];
  sourceComplete: boolean;
  conferencia_validada: boolean;
  disciplinas_disponiveis_2025: Array<{ id: string; nome: string }>;
  escala_maxima: number | null;
  destino_2026?: {
    matricula_id: string;
    turma_id: string | null;
    ano_letivo_id: string | null;
    ativo: boolean;
    classe_origem: number | null;
    classe_destino: number | null;
    conflito: boolean;
    classe_incompativel: boolean;
    vinculo_divergente: boolean;
  } | null;
  destinos_ativos?: number;
};

type Props = {
  escolaId: string;
  escolaParam: string;
  alunoId: string;
  matriculaId: string;
  returnTo?: string | null;
  embedded?: boolean;
};

export function CurtumeHistoricalExceptionDesk({
  escolaId, escolaParam, alunoId, matriculaId, returnTo, embedded = false,
}: Props) {
  const [dossier, setDossier] = useState<ExceptionDossier | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [revision, setRevision] = useState(0);
  const [referencia, setReferencia] = useState("");
  const [motivo, setMotivo] = useState("");
  const [confirmed, setConfirmed] = useState(false);
  const [saving, setSaving] = useState(false);
  const [signed, setSigned] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [pautaReferencia, setPautaReferencia] = useState("");
  const [pautaFolha, setPautaFolha] = useState("");
  const [pautaNotas, setPautaNotas] = useState<Record<string, string>>({});
  const [pautaConferida, setPautaConferida] = useState(false);
  const [pautaSaving, setPautaSaving] = useState(false);
  const [originReference, setOriginReference] = useState("");
  const [originReason, setOriginReason] = useState("");
  const [originConfirmed, setOriginConfirmed] = useState(false);
  const [originSaving, setOriginSaving] = useState(false);

  const supported = escolaId === CURTUME && /^[0-9a-f-]{36}$/i.test(matriculaId) &&
    /^[0-9a-f-]{36}$/i.test(alunoId);

  useEffect(() => {
    if (!supported) { setDossier(null); setError(null); setLoading(false); return; }
    const controller = new AbortController();
    setDossier(null); setLoading(true); setError(null);
    const params = new URLSearchParams({ matricula_id: matriculaId, aluno_id: alunoId });
    void fetch(API + "?" + params.toString(), { cache: "no-store", signal: controller.signal })
      .then(async (response) => {
        const value = await response.json();
        if (!response.ok || value.ok !== true)
          throw Error(value.error ?? "Não foi possível conferir a pendência.");
        if (value.matricula_id !== matriculaId || value.aluno_id !== alunoId ||
            value.ano_letivo !== "2025/2026")
          throw Error("A matrícula devolvida não corresponde ao aluno selecionado.");
        if (!controller.signal.aborted) setDossier(value as ExceptionDossier);
      })
      .catch((cause) => {
        if (!controller.signal.aborted)
          setError(cause instanceof Error ? cause.message : "Falha ao consultar.");
      })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [alunoId, escolaId, matriculaId, revision, supported]);

  async function confirmarPauta() {
    if (!dossier || !dossier.sourceComplete || !dossier.notas_operacionais.length ||
        !dossier.disciplinas_pauta.length || !confirmed || saving ||
        referencia.trim().length < 8 || motivo.trim().length < 12) return;
    setSaving(true); setError(null); setNotice(null);
    try {
      const response = await fetch(API, {
        method: "POST", cache: "no-store",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          acao: "conferir_notas_2025",
          matricula_id: matriculaId,
          aluno_id: alunoId,
          referencia: referencia.trim(),
          motivo: motivo.trim(),
          confirmacao: "CONFIRMO_PAUTA_2025",
        }),
      });
      const result = await response.json();
      if (!response.ok || result.ok !== true || result.matricula_id !== matriculaId ||
          result.conferencia_validada !== true)
        throw Error(result.error ?? "Não foi possível confirmar a pauta.");
      setSigned(true);
      setNotice("Conferência auditada. As notas foram preservadas. Volte ao fecho em lote.");
      setRevision((value) => value + 1);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Falha ao confirmar a pauta.");
    } finally { setSaving(false); }
  }

  async function guardarPautaFisica() {
    if (!dossier || !dossier.sourceComplete || dossier.disciplinas_pauta.length ||
        dossier.notas_operacionais.length || pautaSaving || !pautaConferida ||
        !dossier.escala_maxima || pautaReferencia.trim().length < 8 ||
        pautaFolha.trim().length < 2) return;
    const notas = dossier.disciplinas_disponiveis_2025
      .filter((item) => (pautaNotas[item.id] ?? "").trim() !== "")
      .map((item) => ({ disciplina_id: item.id, valor: Number(pautaNotas[item.id]) }));
    if (!notas.length || notas.some(({ valor }) =>
      !Number.isFinite(valor) || valor < 0 || valor > dossier.escala_maxima! ||
      Math.abs(valor * 100 - Math.round(valor * 100)) > 1e-7)) {
      setError("Confira as classificações e a escala antes de guardar.");
      return;
    }
    setPautaSaving(true); setError(null); setNotice(null);
    try {
      const response = await fetch(API, {
        method: "POST", cache: "no-store",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          acao: "transcrever_pauta_2025",
          matricula_id: matriculaId, aluno_id: alunoId,
          referencia: pautaReferencia.trim(), folha: pautaFolha.trim(),
          notas, todas_disciplinas: true,
          confirmacao: "CONFIRMO_PAUTA_2025",
        }),
      });
      const output = await response.json();
      if (!response.ok || output?.ok !== true ||
          output.matricula_id !== matriculaId ||
          output.disciplinas_registadas !== notas.length)
        throw Error(output.error ?? "Não foi possível registar a pauta.");
      setNotice("Pauta registada e auditada. Volte ao fecho em lote.");
      setRevision((value) => value + 1);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "A pauta não foi guardada.");
    } finally { setPautaSaving(false); }
  }

  async function regularizarOrigem() {
    if (!dossier || dossier.sourceComplete || originSaving || !originConfirmed ||
        originReference.trim().length < 8 || originReason.trim().length < 12) return;
    setOriginSaving(true); setError(null); setNotice(null);
    try {
      const response = await fetch(API, {
        method: "POST", cache: "no-store",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          acao: "regularizar_origem_2025",
          matricula_id: matriculaId, aluno_id: alunoId,
          referencia: originReference.trim(), motivo: originReason.trim(),
          confirmacao: "CONFIRMO_ORIGEM_2025",
        }),
      });
      const output = await response.json();
      if (!response.ok || output.ok !== true ||
          output.matricula_id !== matriculaId || output.origem_regularizada !== true)
        throw Error(output.error ?? "Não foi possível regularizar a matrícula de origem.");
      setNotice("Vínculo de origem regularizado e auditado. Reanalise os históricos ainda abertos.");
      setRevision((value) => value + 1);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Não foi possível regularizar a origem.");
    } finally { setOriginSaving(false); }
  }

  if (!supported) return null;

  const backHref = returnTo && returnTo.startsWith("/") && !returnTo.startsWith("//")
    ? returnTo
    : `/escola/${encodeURIComponent(escolaParam)}/operacoes/academico`;
  const reconciliationHref =
    `/escola/${encodeURIComponent(escolaParam)}/operacoes/academico/reconciliacao-historica?` +
    new URLSearchParams({ tipo: "historicos", ano: "2025", matricula_id: matriculaId }).toString();
  const advice = dossier ? getHistoricBatchIssueAdvice(dossier.motivo) : null;
  const hasOperational = Boolean(dossier?.notas_operacionais.length);
  const missingDocument = dossier?.motivo === "SEM_NOTAS_HISTORICAS";
  const wrongSource = dossier?.motivo === "ORIGEM_HISTORICA_INCOMPATIVEL";

  return (
    <section aria-label="Resolver pendência de 2025/2026"
      className="mb-4 rounded-xl border border-border bg-card p-4 text-sm shadow-sm">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="text-xs font-medium text-muted-foreground">CURTUME · 2025/2026</p>
          <h2 className="mt-1 font-semibold text-emerald">Pendência académica do ano anterior</h2>
          {loading && <p role="status" className="mt-2 text-muted-foreground">A verificar a matrícula…</p>}
          {error && <p role="alert" className="mt-2 text-red-700">{error}</p>}
          {advice && <div className="mt-2 space-y-1">
            <p className="font-semibold text-foreground">{advice.title}</p>
            <p className="text-xs text-muted-foreground">{advice.nextStep}</p>
          </div>}
        </div>
        <button type="button" onClick={() => setRevision((value) => value + 1)}
          disabled={loading} aria-label="Atualizar pendência"
          className="inline-flex items-center gap-2 rounded-xl border border-border px-3 py-2 text-xs font-semibold disabled:opacity-50">
          <RefreshCw className="h-4 w-4" /> Atualizar
        </button>
      </div>
      {dossier && (
        <div className="mt-4 space-y-3">
          {dossier.destino_2026?.conflito && (
            <section aria-label="Corrigir classe de destino" className="space-y-3 rounded-xl border border-amber-300 p-3">
              <h3 className="font-semibold text-foreground">Classe de 2026/2027 incompatível</h3>
              <p className="text-xs text-muted-foreground">
                Resultado da pauta: {dossier.resultado_final}.
                Origem: {dossier.destino_2026.classe_origem ?? "—"}ª classe.
                Destino atual: {dossier.destino_2026.classe_destino ?? "—"}ª classe.
                Confira a matrícula de destino antes de fechar o histórico do ano anterior.
              </p>
              {dossier.destino_2026.vinculo_divergente && (
                <p role="alert" className="text-xs text-amber-700">
                  O vínculo entre as matrículas de origem e destino também diverge;
                  não pode ser corrigido automaticamente pela alteração de turma.
                </p>
              )}
              {dossier.destino_2026.classe_incompativel &&
                dossier.destino_2026.ativo && dossier.destino_2026.turma_id &&
                dossier.destino_2026.ano_letivo_id && (
                <CorrigirMatriculaAction schoolId={escolaId} studentId={alunoId} yearId={dossier.destino_2026.ano_letivo_id}
                  onChanged={() => setRevision((value) => value + 1)} fallback={
                <RetificarMatriculaAction
                  matriculaId={dossier.destino_2026.matricula_id}
                  turmaId={dossier.destino_2026.turma_id}
                  anoLetivo={2026}
                  anoLetivoId={dossier.destino_2026.ano_letivo_id}
                  canRectifyClass={true}
                  onChanged={() => setRevision((value) => value + 1)}
                />}/>
              )}
            </section>
          )}
          {(dossier.destinos_ativos ?? 0) > 1 && (
            <p role="alert" className="rounded-xl border border-amber-300 p-3 text-xs">
              Existem várias matrículas de destino. A Direção precisa identificar a matrícula correta
              antes de uma retificação; nenhuma será escolhida automaticamente.
            </p>
          )}
          {hasOperational ? (
            <div className="grid gap-3 lg:grid-cols-2">
              <div className="rounded-xl border border-border p-3">
                <h3 className="font-semibold text-foreground">Pauta oficial · notas finais</h3>
                <ul className="mt-2 space-y-1.5 text-xs">
                  {dossier.disciplinas_pauta.map((item) => (
                    <li key={item.id} className="flex justify-between gap-2">
                      <span>{item.nome ?? "Disciplina da pauta"}</span>
                      <span className="font-mono tabular-nums">{item.nota_final ?? "—"}</span>
                    </li>
                  ))}
                </ul>
              </div>
              <div className="rounded-xl border border-border p-3">
                <h3 className="font-semibold text-foreground">Avaliações operacionais preservadas</h3>
                <ul className="mt-2 space-y-1.5 text-xs">
                  {dossier.notas_operacionais.map((item) => (
                    <li key={item.id} className="flex justify-between gap-2">
                      <span>
                        {item.disciplina} · {item.avaliacao}
                        {item.trimestre ? ` · ${item.trimestre}º trimestre` : ""}
                        {!item.originVerified && <span className="text-amber-700"> · vínculo a rever</span>}
                      </span>
                      <span className="font-mono tabular-nums">{item.is_isento ? "Isento" : item.valor}</span>
                    </li>
                  ))}
                </ul>
                <p className="mt-2 text-xs text-muted-foreground">
                  Avaliações individuais não equivalem automaticamente à média final da pauta.
                  A reconciliação exige decisão auditada, sem eliminar notas.
                </p>
              </div>
            </div>
          ) : null}
          {hasOperational && dossier.sourceComplete && dossier.disciplinas_pauta.length > 0 && (
            <div className="rounded-xl border border-border p-3">
              {dossier.conferencia_validada || signed ? (
                <p role="status" className="flex items-center gap-2 text-sm font-semibold text-emerald">
                  <CheckCircle2 className="h-4 w-4" />
                  Pauta de 2025/2026 conferida pela Direção. As notas originais continuam preservadas.
                </p>
              ) : (
                <div className="space-y-3">
                  <h3 className="font-semibold text-foreground">Conferir notas e ratificar a pauta</h3>
                  <div className="grid gap-3 sm:grid-cols-2">
                    <label className="block text-xs font-semibold">
                      Referência da pauta física
                      <input value={referencia} onChange={(event) => setReferencia(event.target.value)}
                        maxLength={180} placeholder="Ex.: Pauta assinada, folha 12"
                        className="mt-1 w-full rounded-xl border border-border bg-background px-3 py-2 text-sm" />
                    </label>
                    <label className="block text-xs font-semibold">
                      Motivo da conferência
                      <input value={motivo} onChange={(event) => setMotivo(event.target.value)}
                        maxLength={500} placeholder="Ex.: Notas conferidas pela Direção"
                        className="mt-1 w-full rounded-xl border border-border bg-background px-3 py-2 text-sm" />
                    </label>
                  </div>
                  <label className="flex items-start gap-2 text-xs">
                    <input type="checkbox" checked={confirmed}
                      onChange={(event) => setConfirmed(event.target.checked)}
                      className="mt-0.5 accent-amber" />
                    Conferi ambas as fontes. Para o histórico de 2025/2026, a pauta oficial
                    prevalece; os lançamentos operacionais permanecem preservados.
                  </label>
                  <button type="button" onClick={() => void confirmarPauta()}
                    disabled={saving || loading || !confirmed ||
                      referencia.trim().length < 8 || motivo.trim().length < 12}
                    className="inline-flex min-h-10 items-center gap-2 rounded-xl bg-amber px-4 py-2 font-semibold text-white disabled:opacity-50">
                    <CheckCircle2 className="h-4 w-4" />
                    {saving ? "A confirmar…" : "Confirmar pauta de 2025/2026"}
                  </button>
                </div>
              )}
            </div>
          )}
          {notice && <p role="status" className="text-xs font-medium text-emerald">{notice}</p>}
          {missingDocument && dossier.sourceComplete &&
            dossier.disciplinas_pauta.length === 0 &&
            dossier.notas_operacionais.length === 0 &&
            dossier.disciplinas_disponiveis_2025.length > 0 &&
            dossier.escala_maxima && (
            <div className="space-y-3 rounded-xl border border-border p-3">
              <h3 className="font-semibold text-foreground">Transcrever pauta física de 2025/2026</h3>
              <p className="text-xs text-muted-foreground">
                Insira a nota final apenas nas disciplinas que constam da pauta real deste aluno.
                Confirme que nenhuma disciplina da pauta ficou de fora.
              </p>
              <div className="grid gap-2 sm:grid-cols-2">
                {dossier.disciplinas_disponiveis_2025.map((item) => (
                  <label key={item.id} className="flex items-center justify-between gap-3 rounded-xl border border-border p-2 text-xs">
                    <span className="font-medium">{item.nome}</span>
                    <input type="number" min={0} max={dossier.escala_maxima ?? 20}
                      step="0.01" inputMode="decimal" placeholder={"— / " + dossier.escala_maxima}
                      value={pautaNotas[item.id] ?? ""}
                      onChange={(event) => setPautaNotas((current) => ({
                        ...current, [item.id]: event.target.value,
                      }))}
                      className="w-20 rounded-xl border border-border bg-background p-2 text-right text-xs tabular-nums" />
                  </label>
                ))}
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                <label className="block text-xs font-semibold">Referência da pauta física
                  <input type="text" maxLength={180} value={pautaReferencia}
                    onChange={(event) => setPautaReferencia(event.target.value)}
                    placeholder="Ex.: Pauta assinada, 2025/2026"
                    className="mt-1 w-full rounded-xl border border-border bg-background px-3 py-2 text-sm"/>
                </label>
                <label className="block text-xs font-semibold">Folha ou linha do aluno
                  <input type="text" maxLength={80} value={pautaFolha}
                    onChange={(event) => setPautaFolha(event.target.value)}
                    placeholder="Ex.: Folha 2, linha 14"
                    className="mt-1 w-full rounded-xl border border-border bg-background px-3 py-2 text-sm"/>
                </label>
              </div>
              <label className="flex items-start gap-2 text-xs">
                <input type="checkbox" className="mt-0.5 accent-amber"
                  checked={pautaConferida} onChange={(event) => setPautaConferida(event.target.checked)}/>
                Transcrevi todas as disciplinas e notas finais que constam da pauta física deste aluno.
              </label>
              <button type="button" onClick={() => void guardarPautaFisica()}
                disabled={pautaSaving || loading || !pautaConferida ||
                  pautaReferencia.trim().length < 8 || pautaFolha.trim().length < 2 ||
                  !Object.values(pautaNotas).some((value) => value.trim() !== "")}
                className="inline-flex min-h-10 items-center gap-2 rounded-xl bg-amber px-4 py-2 font-semibold text-white disabled:opacity-50">
                <BookOpen className="h-4 w-4"/>
                {pautaSaving ? "A guardar…" : "Guardar notas de 2025/2026"}
              </button>
            </div>
          )}
          {missingDocument && (
            <p role="status" className="text-xs text-amber-700">
              Não há classificações históricas associadas a esta matrícula. Registe apenas notas
              comprovadas pela pauta física de 2025/2026; não utilize as notas do ano atual.
            </p>
          )}
          {wrongSource && !dossier.sourceComplete && (
            <div className="space-y-3 rounded-xl border border-border p-3">
              <h3 className="font-semibold text-foreground">Regularizar matrícula de origem · 2025/2026</h3>
              <p className="text-xs text-muted-foreground">
                Utilize apenas a pauta ou ata escolar confirmada. A operação existente
                ratifica o vínculo histórico e guarda a auditoria, sem modificar classificações.
              </p>
              <div className="grid gap-3 sm:grid-cols-2">
                <label className="text-xs font-semibold">
                  Referência do documento
                  <input value={originReference} maxLength={180}
                    onChange={(event) => setOriginReference(event.target.value)}
                    placeholder="Ex.: Ata escolar de 2025/2026"
                    className="mt-1 w-full rounded-xl border border-border bg-background p-2 text-sm" />
                </label>
                <label className="text-xs font-semibold">
                  Motivo da correção
                  <input value={originReason} maxLength={500}
                    onChange={(event) => setOriginReason(event.target.value)}
                    placeholder="Ex.: Vínculo de origem comprovado pela pauta"
                    className="mt-1 w-full rounded-xl border border-border bg-background p-2 text-sm" />
                </label>
              </div>
              <label className="flex items-start gap-2 text-xs">
                <input type="checkbox" checked={originConfirmed}
                  onChange={(event) => setOriginConfirmed(event.target.checked)}
                  className="mt-0.5 accent-amber" />
                Conferi o ano, a turma de origem, a matrícula e o documento da escola.
              </label>
              <button type="button" onClick={() => void regularizarOrigem()}
                disabled={originSaving || loading || !originConfirmed ||
                  originReference.trim().length < 8 || originReason.trim().length < 12}
                className="inline-flex min-h-10 items-center gap-2 rounded-xl bg-amber px-4 py-2 font-semibold text-white disabled:opacity-50">
                <CheckCircle2 className="h-4 w-4" />
                {originSaving ? "A regularizar…" : "Regularizar origem documentada"}
              </button>
            </div>
          )}
          {wrongSource && dossier.sourceComplete && (
            <p role="status" className="text-xs text-emerald">
              Origem já regularizada. Execute a reanálise para atualizar o motivo e concluir as etapas restantes.
            </p>
          )}
          {!embedded && <div className="flex flex-wrap items-center gap-2 border-t border-border pt-3">
            <Link href={reconciliationHref}
              className="inline-flex min-h-10 items-center gap-2 rounded-xl bg-amber px-4 py-2 font-semibold text-white hover:brightness-95">
              <BookOpen className="h-4 w-4" />
              {hasOperational ? "Rever notas e decisão" :
                missingDocument ? "Rever pauta de 2025/2026" :
                  wrongSource ? "Rever matrícula de origem" : "Rever resultado e fechar"}
            </Link>
            <Link href={backHref}
              className="inline-flex min-h-10 items-center gap-2 rounded-xl border border-border px-4 py-2 text-xs font-semibold hover:bg-muted">
              <ArrowLeft className="h-4 w-4" /> Voltar ao fecho em lote
            </Link>
          </div>}
          <p className="flex items-start gap-2 text-xs text-muted-foreground">
            {hasOperational || missingDocument || wrongSource
              ? <AlertTriangle className="h-4 w-4 shrink-0 text-amber-700" />
              : <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald" />}
            Depois de corrigir os dados autorizados, reanalise apenas os históricos ainda abertos.
            Este painel preserva notas existentes e não decide o resultado do aluno automaticamente.
          </p>
        </div>
      )}
    </section>
  );
}
