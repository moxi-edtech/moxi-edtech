"use client";

import { 
  Banknote, 
  CreditCard, 
  CalendarDays, 
  ShieldCheck,
  Info
} from "lucide-react";
import { useState } from "react";
import { type AcademicStepFinancialProps } from "./academicSetupTypes";
import DueDaySelect from "@/components/financeiro/DueDaySelect";
import {
  buildDueImpact,
  dueSelectionProblems,
} from "@/lib/financeiro/onboarding-due";
import { POR_COMECAR } from "@/lib/financeiro/inicio-cobranca";
import { nomeDoMes } from "@/lib/financeiro/propinas-mes";

export default function AcademicStepFinancial({
  valorMatricula,
  onValorMatriculaChange,
  valorMensalidade,
  onValorMensalidadeChange,
  dueMode,
  onDueModeChange,
  commonDueDay,
  onCommonDueDayChange,
  specificDueDays: specificDays,
  onSpecificDueDayChange,
  onApplyDueDayToAllScopes,
  existingDue,
  generalDueDay,
  onGeneralDueDayChange,
  inicioCobranca,
  onInicioCobrancaChange,
  mesesDeCobranca,
  inicioDefinido,
  pricingRules,
  onPricingRuleChange,
  onApplyDefaultsToAll,
  isLoading
}: AcademicStepFinancialProps) {
  
  const inputClass = "w-full rounded-xl border border-border px-4 py-2.5 text-sm font-bold text-foreground outline-none transition-all focus:border-klasse-gold focus:ring-1 focus:ring-klasse-gold placeholder:text-muted-foreground";
  const labelClass = "mb-2 block text-[10px] font-bold uppercase tracking-wider text-muted-foreground";
  const [bulkDay, setBulkDay] = useState<number | null>(null);
  const selection = { mode: dueMode, commonDay: commonDueDay, specificDays };
  const problems = dueSelectionProblems(pricingRules, selection);
  const impact = buildDueImpact(pricingRules, selection, existingDue);
  const existingCommonDay = existingDue.status === "loaded" ? existingDue.commonDay : null;

  return (
    <div className="space-y-8 animate-in fade-in slide-in-from-bottom-4 duration-500 font-sans">
      
      {/* 1. INTRODUÇÃO FINANCEIRA */}
      <div className="flex items-start gap-4 rounded-xl border border-blue-200 bg-blue-50 p-5">
        <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-blue-100 text-blue-600">
          <Info className="h-5 w-5" />
        </div>
        <div className="flex-1">
          <h3 className="text-sm font-bold text-blue-900">
            Definição de Preçário Base
          </h3>
          <p className="mt-1 text-xs leading-relaxed text-blue-800">
            Defina um preço base e confirme explicitamente cada combinação de curso e classe. <br />
            O setup vai gravar uma tabela global e, quando necessário, valores específicos por curso/classe.
          </p>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-6 md:grid-cols-2">
        
        {/* 2. VALOR DA MATRÍCULA */}
        <div className="rounded-2xl border border-border bg-card p-6 shadow-sm">
          <div className="mb-4 flex items-center gap-2">
            <div className="rounded-lg bg-muted p-2 text-muted-foreground">
              <CreditCard className="h-5 w-5" />
            </div>
            <h3 className="text-sm font-bold text-foreground">Inscrição / Matrícula</h3>
          </div>
          
          <div>
            <label className={labelClass}>Valor Padrão (Kz)</label>
            <div className="relative">
              <input
                type="number"
                value={valorMatricula}
                onChange={(e) => onValorMatriculaChange(Number(e.target.value))}
                className={inputClass}
                placeholder="Ex: 5000"
              />
              <span className="absolute right-4 top-2.5 text-xs font-bold text-muted-foreground">Kz</span>
            </div>
            <p className="mt-2 text-[10px] text-muted-foreground italic">
              Valor cobrado no ato da confirmação ou matrícula inicial.
            </p>
          </div>
        </div>

        {/* 3. MENSALIDADE PADRÃO */}
        <div className="rounded-2xl border border-border bg-card p-6 shadow-sm">
          <div className="mb-4 flex items-center gap-2">
            <div className="rounded-lg bg-muted p-2 text-muted-foreground">
              <Banknote className="h-5 w-5" />
            </div>
            <h3 className="text-sm font-bold text-foreground">Propina / Mensalidade</h3>
          </div>
          
          <div>
            <label className={labelClass}>Valor Mensal (Kz)</label>
            <div className="relative">
              <input
                type="number"
                value={valorMensalidade}
                onChange={(e) => onValorMensalidadeChange(Number(e.target.value))}
                className={inputClass}
                placeholder="Ex: 15000"
              />
              <span className="absolute right-4 top-2.5 text-xs font-bold text-muted-foreground">Kz</span>
            </div>
            <p className="mt-2 text-[10px] text-muted-foreground italic">
              Valor que servirá de base para os 10 meses do ano letivo.
            </p>
          </div>
        </div>

      </div>

      <div className="rounded-2xl border border-border bg-card p-6 shadow-sm">
        <div className="mb-6 flex items-start justify-between gap-4 border-b border-border pb-4">
          <div>
            <h3 className="text-sm font-bold text-foreground">Preçário por Curso e Classe</h3>
            <p className="mt-1 text-xs text-muted-foreground">
              Revise cada combinação da matriz académica para evitar preços ambíguos.
            </p>
          </div>
          <button
            type="button"
            onClick={onApplyDefaultsToAll}
            disabled={isLoading || pricingRules.length === 0}
            className="rounded-xl border border-border px-3 py-2 text-xs font-bold text-foreground transition hover:bg-muted disabled:opacity-50"
          >
            Aplicar preço base a todas
          </button>
        </div>

        {pricingRules.length === 0 ? (
          <div className="rounded-xl border border-dashed border-border bg-muted px-4 py-6 text-center text-sm text-muted-foreground">
            Defina primeiro a matriz académica para gerar linhas de preço por curso e classe.
          </div>
        ) : (
          <div className="space-y-3">
            {pricingRules.map((rule) => (
              <div
                key={rule.id}
                className="grid grid-cols-1 gap-4 rounded-xl border border-border bg-muted/70 p-4 md:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)_minmax(0,1fr)]"
              >
                <div>
                  <p className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">Destino</p>
                  <p className="mt-1 text-sm font-bold text-foreground">{rule.classeNome}</p>
                  <p className="text-xs text-muted-foreground">{rule.cursoNome}</p>
                </div>

                <div>
                  <label className={labelClass}>Matrícula (Kz)</label>
                  <input
                    type="number"
                    value={rule.valorMatricula}
                    onChange={(e) => onPricingRuleChange(rule.id, "valorMatricula", Number(e.target.value))}
                    className={inputClass}
                    placeholder="0"
                  />
                </div>

                <div>
                  <label className={labelClass}>Mensalidade (Kz)</label>
                  <input
                    type="number"
                    value={rule.valorMensalidade}
                    onChange={(e) => onPricingRuleChange(rule.id, "valorMensalidade", Number(e.target.value))}
                    className={inputClass}
                    placeholder="0"
                  />
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* INÍCIO DAS COBRANÇAS */}
      <div className="rounded-2xl border border-border bg-card p-6 shadow-sm">
        <div className="mb-4 flex items-center gap-2">
          <div className="rounded-lg bg-muted p-2 text-muted-foreground">
            <CalendarDays className="h-5 w-5" />
          </div>
          <h3 className="text-sm font-bold text-foreground">Início das cobranças</h3>
        </div>
        {inicioDefinido ? (
          <p className="text-sm text-foreground">{inicioDefinido === POR_COMECAR ? "A escola ainda não começou a cobrar propinas." : `A escola cobra propinas a partir de ${nomeDoMes(inicioDefinido)}.`}</p>
        ) : (
          <label className={labelClass}>Quando começa a cobrar propinas?
            <select value={inicioCobranca} onChange={(event) => onInicioCobrancaChange(event.target.value)} className={`${inputClass} mt-2 block bg-background normal-case tracking-normal md:max-w-sm`}>
              <option value={POR_COMECAR}>Ainda não começou</option>
              {mesesDeCobranca.map((mes) => <option key={mes} value={mes}>{nomeDoMes(mes)}</option>)}
            </select>
          </label>
        )}
      </div>

      {/* 4. CONFIGURAÇÃO DE PAGAMENTO */}
      <div className="rounded-2xl border border-border bg-card p-6 shadow-sm">
        <div className="mb-6 flex items-center gap-2 border-b border-border pb-4">
          <div className="rounded-lg bg-muted p-2 text-muted-foreground">
            <CalendarDays className="h-5 w-5" />
          </div>
          <div>
            <h3 className="text-sm font-bold text-foreground">Vencimento da propina</h3>
            <p className="text-xs text-muted-foreground">Escolha como o dia de vencimento fica registado. Sem escolha, não avançamos.</p>
          </div>
        </div>

        {existingDue.status === "loading" && (
          <p role="status" className="mb-4 rounded-xl border border-border bg-muted px-4 py-3 text-xs leading-relaxed text-muted-foreground">
            A verificar o vencimento actual desta escola…
          </p>
        )}
        {existingDue.status === "unavailable" && (
          <p role="status" className="mb-4 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs leading-relaxed text-amber-900">
            Não foi possível verificar o vencimento actual desta escola. Volte ao passo anterior e regresse para verificar antes de concluir.
          </p>
        )}
        {existingCommonDay != null && (
          <p role="status" className="mb-4 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs leading-relaxed text-amber-900">
            Esta escola já tem vencimento comum no dia {existingCommonDay} neste ano lectivo. Pode mantê-lo, ou escolher outro dia comum — nesse caso pedimos confirmação antes de substituir.
          </p>
        )}

        <fieldset className="space-y-3">
          <legend className={labelClass}>Como vence a propina?</legend>
          <label className="flex min-h-11 cursor-pointer items-start gap-3 rounded-xl border border-border px-4 py-3 text-sm text-foreground has-[:checked]:border-klasse-gold has-[:focus-visible]:ring-1 has-[:focus-visible]:ring-klasse-gold">
            <input
              type="radio"
              name="onboarding-due-mode"
              value="common"
              checked={dueMode === "common"}
              onChange={() => onDueModeChange("common")}
              className="mt-0.5 h-4 w-4 shrink-0"
            />
            <span>
              <strong className="block text-sm">Vencimento comum</strong>
              <span className="mt-0.5 block text-xs leading-relaxed text-muted-foreground">
                O mesmo dia para todas as classes neste ano lectivo. Fica registado como política da escola; novas regras herdam este dia.
              </span>
            </span>
          </label>
          <label className="flex min-h-11 cursor-pointer items-start gap-3 rounded-xl border border-border px-4 py-3 text-sm text-foreground has-[:checked]:border-klasse-gold has-[:focus-visible]:ring-1 has-[:focus-visible]:ring-klasse-gold">
            <input
              type="radio"
              name="onboarding-due-mode"
              value="specific"
              checked={dueMode === "specific"}
              onChange={() => onDueModeChange("specific")}
              className="mt-0.5 h-4 w-4 shrink-0"
            />
            <span>
              <strong className="block text-sm">Vencimento próprio por classe ou curso</strong>
              <span className="mt-0.5 block text-xs leading-relaxed text-muted-foreground">
                Defina o dia de cada classe e curso abaixo. Nenhum dia é assumido por si: cada classe ou curso precisa da sua escolha.
              </span>
            </span>
          </label>
        </fieldset>

        {dueMode === "common" && (
          <div className="mt-5 max-w-xs">
            <DueDaySelect
              id="onboarding-dia-vencimento-comum"
              label="Dia de vencimento mensal"
              value={commonDueDay}
              onChange={onCommonDueDayChange}
              help="Este dia fica guardado nas tabelas de propina e é usado como vencimento quando as mensalidades forem geradas no Financeiro."
              error={problems.find((problem) => problem.scopeId === null)?.message ?? null}
            />
          </div>
        )}

        {dueMode === "specific" && (
          <div className="mt-5 space-y-4">
            <DueDaySelect id="onboarding-dia-regra-geral" label="Vencimento do preço base da escola" value={generalDueDay} onChange={onGeneralDueDayChange}
              help={existingDue.status==="loaded" && existingDue.generalDay ? `Dia actual: ${existingDue.generalDay}. Escolha o dia da regra geral; cada classe mantém a sua escolha própria.` : "Escolha o dia da regra geral, para classes sem preço próprio."}/>
            {pricingRules.length === 0 ? (
              <p className="rounded-xl border border-dashed border-border bg-muted px-4 py-6 text-center text-sm text-muted-foreground">
                Defina primeiro a matriz académica para escolher o vencimento de cada classe e curso.
              </p>
            ) : (
              <>
                <fieldset className="space-y-3">
                  <legend className={labelClass}>Dia de vencimento de cada classe e curso</legend>
                  {pricingRules.map((rule, index) => (
                    <div
                      key={rule.id}
                      className="grid grid-cols-1 items-end gap-3 rounded-xl border border-border bg-muted/70 p-4 sm:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]"
                    >
                      <div>
                        <p className="text-sm font-bold text-foreground">{rule.classeNome}</p>
                        <p className="text-xs text-muted-foreground">{rule.cursoNome}</p>
                      </div>
                      <DueDaySelect
                        id={`onboarding-dia-vencimento-${index}`}
                        label={`Vencimento — ${rule.classeNome} (${rule.cursoNome})`}
                        value={specificDays[rule.id] ?? null}
                        onChange={(day) => onSpecificDueDayChange(rule.id, day)}
                        error={problems.find((problem) => problem.scopeId === rule.id)?.message ?? null}
                      />
                    </div>
                  ))}
                </fieldset>

                <div className="grid grid-cols-1 items-end gap-3 rounded-xl border border-border p-4 sm:grid-cols-[minmax(0,1fr)_auto]">
                  <DueDaySelect
                    id="onboarding-dia-vencimento-todas"
                    label="Aplicar o mesmo dia a todas as classes e cursos"
                    value={bulkDay}
                    onChange={setBulkDay}
                    help="Só é aplicado quando carregar no botão; pode ajustar cada classe ou curso depois."
                  />
                  <button
                    type="button"
                    disabled={bulkDay === null || isLoading}
                    onClick={() => bulkDay !== null && onApplyDueDayToAllScopes(bulkDay)}
                    className="min-h-11 rounded-xl border border-border px-4 py-2.5 text-sm font-bold text-foreground transition hover:bg-muted focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-klasse-gold/30 disabled:opacity-50"
                  >
                    Aplicar a todas
                  </button>
                </div>

              </>
            )}
          </div>
        )}

        {dueMode !== null && impact.status === "loaded" && impact.lines.length > 0 && (
          <section aria-label="Impacto no vencimento actual" className="mt-6 rounded-xl border border-border bg-muted/50 p-4">
            <h4 className="text-sm font-bold text-foreground">O que muda no vencimento actual</h4>
            {impact.commonPolicyReplaced && (
              <p className="mt-2 text-xs leading-relaxed text-amber-900">
                {impact.commonPolicyReplaced.newDay !== null
                  ? `O vencimento comum actual (dia ${impact.commonPolicyReplaced.currentDay}) será substituído pelo dia ${impact.commonPolicyReplaced.newDay}.`
                  : `O vencimento comum actual (dia ${impact.commonPolicyReplaced.currentDay}) deixaria de se aplicar a todas as classes.`}
              </p>
            )}
            <ul className="mt-3 space-y-1.5 text-xs leading-relaxed text-foreground/80">
              {impact.lines.map((line) => (
                <li key={line.scopeId}>
                  <strong>{line.label}:</strong>{" "}
                  {line.currentDay === null
                    ? "sem vencimento actual conhecido"
                    : `dia ${line.currentDay}`}{" "}
                  → {line.newDay === null ? "dia por definir" : `dia ${line.newDay}`}
                  {line.changes ? " (muda)" : ""}
                </li>
              ))}
            </ul>
            <p className="mt-3 text-xs leading-relaxed text-muted-foreground">
              {impact.requiresConfirmation
                ? "Antes de concluir, pedimos a sua confirmação desta substituição. Cancelar não altera o que está guardado."
                : "Nenhum vencimento actual muda com esta escolha."}
            </p>
          </section>
        )}
      </div>

      {/* 5. SEGURANÇA */}
      <div className="flex items-center gap-3 rounded-xl bg-muted/50 p-4">
        <ShieldCheck className="h-4 w-4 text-muted-foreground" />
        <p className="text-[10px] font-medium text-muted-foreground uppercase tracking-wider">
          Estes dados alimentam as cobranças e os recibos da escola.
        </p>
      </div>

    </div>
  );
}
