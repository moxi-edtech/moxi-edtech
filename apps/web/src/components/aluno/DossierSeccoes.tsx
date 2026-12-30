"use client";

import Link from "next/link";
import { useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import { CheckCircle2, FileText, Wallet, Printer } from "lucide-react";
import { StatusPill } from "@/components/ui/StatusPill";
import { formatDate, formatKwanza, monthName } from "@/lib/formatters";
import { competenceLabel } from "@/lib/financeiro/payment-priority";
import { mensalidadeDueState } from "@/lib/aluno/mensalidade-due";
import type { AlunoNormalizado, DossierMensalidade } from "@/lib/aluno/types";
import type { AlunoServicoFinanceiro } from "@/lib/financeiro/servicosPagamento";
import type { DossierRole } from "@/components/aluno/DossierAcoes";
import type { AcademicDossierYear } from "@/lib/aluno/load-dossier-data";
import { HistoricalDisciplineResultsPanel } from "@/components/aluno/HistoricalDisciplineResultsPanel";
import { DossierHistoricoTimelineSection } from "@/components/aluno/DossierHistoricoTimelineSection";
import { DossierHistoricoTransitadoSection as DossierHistoricoTransitadoSectionClient } from "@/components/aluno/DossierHistoricoTransitadoSection";
import { CurricularSelectionDialog } from "@/components/aluno/CurricularSelectionDialog";
import { StudentRecordFields } from "@/components/secretaria/StudentRecordFields";
import { IntakeContextFields } from "@/components/secretaria/IntakeContextFields";
import { QuickEditField } from "@/components/aluno/QuickEditField";
import { useToast } from "@/components/feedback/FeedbackSystem";
import { PushSettings } from "@/components/aluno/PushSettings";
import { ReverterPagamentoButton } from "@/components/financeiro/ReverterPagamentoButton";
import { StudentReceiptHistory } from "@/components/aluno/StudentReceiptHistory";
import {
  buildContextualPortalHref,
  getEscolaParamFromPath,
} from "@/lib/navigation";

export function DossierPerfilSection({ aluno, canEditNome = false, onNomeChanged, showComplementary = true, canEditCurricular = false, pedagogical = false, privateProjection = false }: { aluno: AlunoNormalizado; canEditNome?: boolean; onNomeChanged?: () => void; showComplementary?: boolean; canEditCurricular?: boolean; pedagogical?: boolean; privateProjection?: boolean }) {
  const router = useRouter();
  const p = aluno.perfil;
  const matricula = aluno.matricula_atual;
  const complementary = showComplementary ? aluno.registo_complementar : undefined;

  const renderValue = (value?: string | null) =>
    value ? (
      <span className="text-sm font-medium text-foreground">{value}</span>
    ) : (
      <span className="text-xs text-muted-foreground italic">Não preenchido</span>
    );

  const nascimento = formatDate(p.data_nascimento);
  // Quem mostra a ficha num balcão relê só a ficha; a página própria refresca-se.
  const aoAlterar = onNomeChanged ?? (() => router.refresh());
  const nascimentoValue = nascimento === "—" ? null : nascimento;
  const turmaValue = matricula?.turma ?? null;
  const anoLetivoValue = matricula?.ano_letivo ?? null;
  const estadoMatricula = matricula?.status ?? null;

  return (
    <div className="space-y-4">
      {!pedagogical && <PushSettings escolaId={aluno.perfil.escola_id} />}
      {showComplementary && aluno.curriculo_matricula && (
        <section className="rounded-xl border border-border bg-card p-4">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-bold text-foreground">Disciplinas da matrícula</h3>
            {canEditCurricular && p.escola_id && matricula?.matricula_id && matricula.is_atual && (
              <CurricularSelectionDialog key={matricula.matricula_id+":"+aluno.curriculo_matricula.revision} selection={aluno.curriculo_matricula} school={p.escola_id} student={aluno.id} enrollment={matricula.matricula_id}
                onSaved={aoAlterar} />
            )}
          </div>
          <div className="divide-y divide-border">
            {aluno.curriculo_matricula.items.map(item => (
              <div key={item.offering_id} className="flex items-center justify-between gap-3 py-2 text-sm">
                <span className="text-foreground">{item.nome}</span>
                <span className="text-xs text-muted-foreground">{item.obrigatoria ? "Obrigatória" : item.selected ? "Optativa · Seleccionada" : "Optativa · Não seleccionada"}</span>
              </div>
            ))}
          </div>
        </section>
      )}
      
      <div className="rounded-2xl border border-border bg-card p-4">
        <p className="text-[10px] font-bold uppercase tracking-widest text-muted-foreground mb-3">
          Identificação
        </p>
        <div className="mb-4">
          <p className="mb-1 text-[10px] font-bold uppercase tracking-widest text-muted-foreground">Nome completo</p>
          {canEditNome ? (
            <QuickEditField
              label="Nome completo"
              value={p.nome}
              fieldName="nome"
              alunoId={aluno.id}
              alwaysVisible
              onSuccess={aoAlterar}
            />
          ) : renderValue(p.nome)}
        </div>
        <div className="grid gap-3 md:grid-cols-3">
          {!pedagogical && <div>
            <p className="text-[10px] font-bold uppercase tracking-widest text-muted-foreground mb-1">BI</p>
            {renderValue(p.bi_numero)}
          </div>}
          <div>
            <p className="text-[10px] font-bold uppercase tracking-widest text-muted-foreground mb-1">Processo</p>
            {renderValue(p.numero_processo)}
          </div>
          {!privateProjection&&<div>
            <p className="text-[10px] font-bold uppercase tracking-widest text-muted-foreground mb-1">Nascimento</p>
            {renderValue(nascimentoValue)}
          </div>}
        </div>
      </div>

      {!privateProjection&&<div className="rounded-2xl border border-border bg-card p-4">
        <p className="text-[10px] font-bold uppercase tracking-widest text-muted-foreground mb-3">
          Contacto
        </p>
        <div className="grid gap-3 md:grid-cols-3">
          <div>
            <p className="text-[10px] font-bold uppercase tracking-widest text-muted-foreground mb-1">Responsável</p>
            {pedagogical ? renderValue(p.responsavel_nome) : <QuickEditField
              label="Nome do Responsável"
              value={p.responsavel_nome}
              fieldName="responsavel"
              alunoId={aluno.id}
            />}
          </div>
          <div>
            <p className="text-[10px] font-bold uppercase tracking-widest text-muted-foreground mb-1">Contacto</p>
            {pedagogical ? renderValue(p.responsavel_tel) : <QuickEditField
              label="Telefone do Responsável"
              value={p.responsavel_tel}
              fieldName="telefone_responsavel"
              alunoId={aluno.id}
              type="tel"
            />}
          </div>
          {!pedagogical && <div>
            <p className="text-[10px] font-bold uppercase tracking-widest text-muted-foreground mb-1">Endereço</p>
            <QuickEditField
              label="Endereço"
              value={p.endereco}
              fieldName="endereco"
              alunoId={aluno.id}
            />
          </div>}
        </div>
      </div>}

      {complementary && (
        <section className="rounded-xl border border-border bg-card p-4">
          <h3 className="mb-3 text-sm font-semibold text-foreground">Dados complementares</h3>
          <StudentRecordFields value={complementary.studentRecord} />
        </section>
      )}
      <div className="rounded-2xl border border-border bg-card p-4">
        <p className="text-[10px] font-bold uppercase tracking-widest text-muted-foreground mb-3">
          Académico
        </p>
        <div className="grid gap-3 md:grid-cols-3">
          <div>
            <p className="text-[10px] font-bold uppercase tracking-widest text-muted-foreground mb-1">Turma</p>
            {renderValue(turmaValue)}
          </div>
          <div>
            <p className="text-[10px] font-bold uppercase tracking-widest text-muted-foreground mb-1">Ano lectivo</p>
            {renderValue(anoLetivoValue)}
          </div>
          <div>
            <p className="text-[10px] font-bold uppercase tracking-widest text-muted-foreground mb-1">Estado matrícula</p>
            {renderValue(estadoMatricula)}
          </div>
        </div>
      </div>
      {complementary?.intake.source && (
        <section className="space-y-3 rounded-xl border border-border bg-card p-4">
          <h3 className="text-sm font-semibold text-foreground">Percurso declarado · {complementary.intake.ano_letivo}</h3>
          {complementary.intake.conflict ? (
            <p className="text-sm text-muted-foreground">Declarações divergentes. Consulte as fontes de origem.</p>
          ) : (
            <>
              <p className="text-xs text-muted-foreground">{complementary.intake.source === "multiplas" ? "Admissão e importação" : complementary.intake.source === "importacao" ? "Importação" : "Admissão"}</p>
              <IntakeContextFields value={complementary.intake.declaration} />
            </>
          )}
        </section>
      )}
    </div>
  );
}

function MensalidadeRow({
  m,
  canReprint,
  canReverse,
  onMissingRecibo,
  onAlterado,
}: {
  m: DossierMensalidade;
  canReprint: boolean;
  canReverse: boolean;
  onMissingRecibo: () => void;
  onAlterado?: () => void;
}) {
  const vencimentoLabel = m.vencimento ? formatDate(m.vencimento) : null;
  const { open, days, overdue } = mensalidadeDueState(m);
  const vencimentoInfo = overdue && days !== null
    ? `${days} ${days === 1 ? "dia" : "dias"} em atraso`
    : open && days === 0 ? "Vence hoje" : null;
  const pagamentoLabel = m.status === "pago" && m.pago_em ? formatDate(m.pago_em) : null;

  return (
      <div className="grid grid-cols-2 items-center gap-x-3 gap-y-2 rounded-xl border border-border px-3 py-2.5 md:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_auto_auto]">
      <div>
        <p className="font-semibold text-foreground capitalize">
          {monthName(m.mes)} {m.ano}
        </p>
        <p className="text-xs text-muted-foreground">
          {pagamentoLabel && pagamentoLabel !== "—" ? `Pago em ${pagamentoLabel}` : vencimentoLabel && vencimentoLabel !== "—" ? `Venc. ${vencimentoLabel}` : "Sem vencimento"}
        </p>
      </div>
      <div className="text-right">
        <p className="font-bold text-foreground">{formatKwanza(m.valor)}</p>
        {open && (
          <p className="text-xs text-rose-600">Saldo pendente: {formatKwanza(m.saldo)}</p>
        )}
      </div>
      <div className="md:justify-self-end md:text-right">
        <StatusPill status={m.status} variant="financeiro" size="xs" />
        {vencimentoInfo && (
          <p className={`mt-1 text-[10px] font-semibold ${overdue ? "text-rose-600" : "text-muted-foreground"}`}>
            {vencimentoInfo}
          </p>
        )}
      </div>
      <div className="flex flex-wrap justify-end gap-2 has-[form]:col-span-full has-[form]:w-full md:justify-self-end">
        {m.status === "pago" ? (
          <button
            type="button"
            disabled={!canReprint}
            title={
              !canReprint
                ? "Permissão restrita: secretaria/financeiro"
                : m.recibo_id
                  ? "Reimprimir recibo"
                  : "Recibo indisponível"
            }
            onClick={() => {
              if (!canReprint) return;
              if (!m.recibo_id) return onMissingRecibo();
              window.open(`/secretaria/documentos/${m.recibo_id}/recibo/print`, "_blank", "noopener,noreferrer");
            }}
            className="group inline-flex min-h-10 items-center gap-2 rounded-xl border border-border bg-card px-3 text-xs font-semibold text-muted-foreground shadow-sm transition-colors hover:text-amber disabled:cursor-not-allowed disabled:opacity-50"
          >
            <Printer className="h-4 w-4 text-muted-foreground transition-colors group-hover:text-amber" />
            Reimprimir
          </button>
        ) : null}
        {canReverse && m.pagamento_reversivel_id ? (
          <ReverterPagamentoButton
            pagamentoId={m.pagamento_reversivel_id}
            label="Reverter"
            compact
            onRevertido={onAlterado}
          />
        ) : null}
      </div>
    </div>
  );
}

/** Serviços já resolvidos não competem com o que ainda precisa de acção. */
const SERVICO_RESOLVIDO = new Set<AlunoServicoFinanceiro["status"]>(["pago", "aprovado", "cancelado"]);

function ServicoRow({ servico }: { servico: AlunoServicoFinanceiro }) {
  const resolvido = SERVICO_RESOLVIDO.has(servico.status);
  return (
    <div className="flex items-start justify-between gap-3 py-2.5">
      <div className="min-w-0">
        <p className="text-sm font-semibold text-foreground">{servico.nome}</p>
        <p className="text-xs text-muted-foreground">{formatDate(servico.data)} · Protocolo: {servico.protocolo}</p>
        {!resolvido && <p className="mt-1 text-xs text-muted-foreground">{servico.mensagem_estado}</p>}
        {!resolvido && <p className="mt-1 text-xs font-medium text-foreground">Próximo passo: {servico.proximo_passo}</p>}
      </div>
      <div className="shrink-0 text-right">
        <p className="text-sm font-bold text-foreground">{formatKwanza(servico.valor)}</p>
        <StatusPill status={servico.estado_label} variant="financeiro" size="xs" />
      </div>
    </div>
  );
}

export function DossierFinanceiroSection({ aluno, role, escolaId, servicos = [], onPagar, onAlterado, recibosRevision = 0 }: {
  aluno: AlunoNormalizado;
  role: DossierRole;
  escolaId: string;
  servicos?: AlunoServicoFinanceiro[];
  /** Só o balcão operacional o fornece; a autorização continua no servidor. */
  onPagar?: () => void;
  onAlterado?: () => void;
  /** Muda quando o servidor confirmou novos pagamentos. */
  recibosRevision?: number;
}) {
  const { error } = useToast();
  const canReprint = role === "secretaria" || role === "admin";
  const canReverse = role === "secretaria";
  const f = aluno.financeiro;
  const atrasado = f.situacao === "inadimplente";
  const vencidas = f.mensalidades.filter((m) => mensalidadeDueState(m).overdue);
  const vencidasIds = new Set(vencidas.map((m) => m.id));
  const restantes = f.mensalidades.filter((m) => !vencidasIds.has(m.id));
  const servicosPendentes = servicos.filter((servico) => !SERVICO_RESOLVIDO.has(servico.status));
  const servicosResolvidos = servicos.filter((servico) => SERVICO_RESOLVIDO.has(servico.status));
  const linha = (m: DossierMensalidade) => (
    <MensalidadeRow
      key={m.id}
      m={m}
      canReprint={canReprint}
      canReverse={canReverse}
      onAlterado={onAlterado}
      onMissingRecibo={() =>
        error("Recibo indisponível", "Não existe documento emitido vinculado para esta mensalidade.")
      }
    />
  );
  return (
    <div className="space-y-3">
      <section aria-label="Resumo financeiro" className="flex flex-wrap items-center gap-x-8 gap-y-3 rounded-xl border border-border bg-card px-4 py-3">
        <div>
          <p className="text-xs text-muted-foreground">Em atraso</p>
          <p className={`text-xl font-bold ${atrasado ? "text-rose-600" : "text-foreground"}`}>{formatKwanza(f.total_em_atraso)}</p>
        </div>
        <div>
          <p className="text-xs text-muted-foreground">Total pago</p>
          <p className="text-xl font-bold text-foreground">{formatKwanza(f.total_pago)}</p>
        </div>
        {onPagar && f.mensalidades_pendentes.length > 0 && (
          <button type="button" onClick={onPagar}
            className="ml-auto inline-flex min-h-11 items-center rounded-xl bg-klasse-gold px-4 text-sm font-bold text-klasse-gold-900 hover:brightness-95 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-klasse-gold/30 max-sm:w-full max-sm:justify-center">
            {atrasado ? "Regularizar em Pagamentos" : "Abrir Pagamentos"}
          </button>
        )}
      </section>

      <section aria-label="Pendências" className="rounded-xl border border-border bg-card p-4">
        <h3 className="text-sm font-semibold text-foreground">
          Pendências{vencidas.length + servicosPendentes.length > 0 ? ` (${vencidas.length + servicosPendentes.length})` : ""}
        </h3>
        {vencidas.length + servicosPendentes.length === 0 ? (
          <p className="mt-2 flex items-center gap-2 text-sm text-muted-foreground">
            {atrasado
              ? "Há um saldo em atraso sem mensalidade identificada. Confirme em Pagamentos."
              : <><CheckCircle2 className="h-4 w-4 shrink-0 text-emerald" aria-hidden="true" /> Sem mensalidades vencidas nem serviços por resolver.</>}
          </p>
        ) : (
          <div className="mt-3 space-y-2">
            {vencidas.map(linha)}
            {servicosPendentes.length > 0 && (
              <div className="divide-y divide-border">
                {servicosPendentes.map((servico) => <ServicoRow key={servico.id} servico={servico} />)}
              </div>
            )}
          </div>
        )}
      </section>

      {canReprint && (
        <StudentReceiptHistory key={escolaId + ":" + aluno.id + ":" + recibosRevision} alunoId={aluno.id} escolaId={escolaId} />
      )}

      {f.mensalidades.length === 0 ? (
        <p className="flex items-center gap-2 rounded-xl border border-border bg-card p-4 text-sm text-muted-foreground">
          <Wallet className="h-4 w-4 shrink-0" aria-hidden="true" /> Sem cobranças de mensalidades.
        </p>
      ) : restantes.length > 0 && (
        <details className="rounded-xl border border-border bg-card p-4">
          <summary className="cursor-pointer text-sm font-semibold text-foreground">
            {vencidas.length > 0 ? "Outras mensalidades" : "Mensalidades"} ({restantes.length})
          </summary>
          <div className="mt-3 space-y-2">{restantes.map(linha)}</div>
        </details>
      )}

      {servicosResolvidos.length > 0 && (
        <details className="rounded-xl border border-border bg-card p-4">
          <summary className="cursor-pointer text-sm font-semibold text-foreground">Serviços e emolumentos ({servicosResolvidos.length})</summary>
          <div className="mt-2 divide-y divide-border">
            {servicosResolvidos.map((servico) => <ServicoRow key={servico.id} servico={servico} />)}
          </div>
        </details>
      )}
      {!!f.competencias_legadas?.length && (
        <details className="rounded-xl border border-border bg-card p-4">
          <summary className="cursor-pointer text-sm font-semibold text-foreground">Registos anteriores ao KLASSE ({f.competencias_legadas.length})</summary>
          <p className="mt-2 text-xs text-muted-foreground">Situação a confirmar pela escola. Não integra o saldo a cobrar.</p>
          <div className="mt-2 divide-y divide-border">
            {f.competencias_legadas.map(mes => <div key={mes} className="flex items-center justify-between gap-2 py-2 text-sm"><span>{competenceLabel(mes)}</span><span className="rounded-full bg-muted px-2 py-1 text-xs text-muted-foreground">Registo legado</span></div>)}
          </div>
        </details>
      )}
    </div>
  );
}

function AcademicYearResults({alunoId,year,escolaId}:{alunoId:string;year:number;escolaId?:string|null}){
  const [open,setOpen]=useState(false);
  return <div className="mt-3"><button type="button" onClick={()=>setOpen(v=>!v)} className="rounded-xl border border-border px-3 py-2 text-sm font-medium text-foreground">{open?"Fechar resultados":"Consultar resultados por disciplina"}</button>{open&&<HistoricalDisciplineResultsPanel alunoId={alunoId} year={year} escolaId={escolaId}/>}</div>;
}

export function DossierHistoricoSection({
  aluno,
  privateProjection=false,
  alunoId,
  role,
  escolaId,
  academicYears,
}: {
  aluno: AlunoNormalizado;
  alunoId: string;
  role: DossierRole;
  escolaId?: string | null;
  academicYears?: AcademicDossierYear[];
  privateProjection?: boolean;
}) {
  if(privateProjection)return <div className="space-y-3">{aluno.historico.map((m,i)=><section key={m.matricula_id??i} className="rounded-xl border border-border bg-card p-4"><p className="text-sm font-semibold">{m.ano_letivo} · {m.turma}</p><p className="mt-1 text-sm text-muted-foreground">{m.classe??"—"} · {m.status}</p></section>)}</div>;
  if(academicYears) return <div className="space-y-3">
    {escolaId&&<Link href={`/escola/${escolaId}/admin/alunos/${alunoId}?tab=historico`} className="inline-flex text-sm font-medium text-klasse-green hover:underline">Consultar todos os anos</Link>}
    {!academicYears.length&&<p className="text-sm text-muted-foreground">Sem percurso académico registado.</p>}
    {academicYears.map(year=><details key={year.ano} className="rounded-xl border border-border bg-card p-4"><summary className="cursor-pointer text-sm font-semibold text-foreground">{year.ano}/{year.ano+1} · {year.resultado??"Resultado não documentado"}</summary><div className="mt-3 grid gap-2 text-sm sm:grid-cols-2"><p>Média oficial: {year.media??"—"}</p><p>Frequência registada: {year.frequencia==null?"—":year.frequencia+"%"}</p></div><AcademicYearResults alunoId={alunoId} year={year.ano} escolaId={escolaId}/></details>)}
  </div>;
  return <DossierHistoricoTimelineSection alunoId={alunoId} role={role} escolaId={escolaId} />;
}

export function DossierHistoricoTransitadoSection({
  alunoId,
  escolaId,
  canEdit = true,
}: {
  alunoId: string;
  escolaId?: string;
  canEdit?: boolean;
}) {
  return <DossierHistoricoTransitadoSectionClient alunoId={alunoId} escolaId={escolaId} canEdit={canEdit} />;
}

export function DossierDocumentosSection({ alunoId }: { alunoId: string }) {
  const pathname = usePathname();
  const escolaParam = getEscolaParamFromPath(pathname);
  const actions = [
    { title: "Declaração", subtitle: "Frequência", tipo: "declaracao_frequencia" },
    { title: "Declaração", subtitle: "Notas", tipo: "declaracao_notas" },
    { title: "Ficha", subtitle: "Aluno", tipo: "ficha_aluno" },
  ];

  return (
    <div className="space-y-3">
      <div className="rounded-2xl border border-border bg-card p-4">
        <p className="text-[10px] font-bold uppercase tracking-widest text-muted-foreground mb-3">Documentos</p>
        <div className="grid gap-3 md:grid-cols-3">
          {actions.map((item) => (
            <Link
              key={item.tipo}
              href={buildContextualPortalHref(
                escolaParam,
                `/secretaria/documentos?alunoId=${alunoId}&tipo=${item.tipo}`,
                pathname
              )}
              className="rounded-2xl border border-border bg-card p-4 text-left transition-all hover:border-klasse-green/30 hover:shadow-sm"
            >
              <div className="mb-3 inline-flex h-10 w-10 items-center justify-center rounded-xl border border-border bg-muted text-muted-foreground">
                <FileText size={18} />
              </div>
              <p className="text-sm font-semibold text-foreground">{item.title}</p>
              <p className="text-xs text-muted-foreground">{item.subtitle}</p>
              <span className="mt-3 inline-block text-xs font-semibold text-klasse-green dark:text-emerald-300 underline">
                Solicitar
              </span>
            </Link>
          ))}
        </div>
      </div>
    </div>
  );
}
