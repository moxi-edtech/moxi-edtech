"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { ModalShell } from "@/components/ui/ModalShell";
import { useParams, usePathname } from "next/navigation";
import { 
  Wallet, 
  CalendarClock, 
  Percent, 
  AlertTriangle, 
  Lock 
} from "lucide-react";
import ConfigSystemShell from "@/components/escola/settings/ConfigSystemShell";
import { buildConfigMenuItems } from "../_shared/menuItems";
import { useToast } from "@/components/feedback/FeedbackSystem";
import { buildContextualPortalHref } from "@/lib/navigation";
import type { FamilySuggestion } from "@/lib/aluno/family-suggestions";
import { financeiroPolicyChanges, policyNeedsConfirmation } from "@/lib/config/financeiroPolicyPreview";

// --- TYPES ---
type FinanceiroConfig = {
  dia_vencimento_padrao: number;
  multa_atraso_percent: number;
  juros_diarios_percent: number;
  bloquear_inadimplentes: boolean;
  moeda: string;
  desconto_familiar_2_filhos: number;
  desconto_familiar_3_filhos: number;
};

type FamilyStudent = { id: string; nome: string; nome_completo?: string | null; encarregado_nome?: string | null; encarregado_telefone?: string | null; responsavel_nome?: string | null; responsavel_contato?: string | null; responsavel?: string | null; telefone_responsavel?: string | null };
const guardianName = (student?: FamilyStudent) => [student?.encarregado_nome, student?.responsavel_nome, student?.responsavel].find(value => value?.trim())?.trim() ?? "";
const guardianPhone = (student?: FamilyStudent) => [student?.encarregado_telefone, student?.telefone_responsavel, student?.responsavel_contato].find(value => value?.trim())?.trim() ?? "";
type FamilyGroup = { id: string; nome: string; telefone?: string | null; financeiro_agregados_membros?: Array<{ aluno_id: string; alunos?: FamilyStudent | null }> };


const DEFAULT_CONFIG: FinanceiroConfig = {
  dia_vencimento_padrao: 5,
  multa_atraso_percent: 10, // Comum em Angola
  juros_diarios_percent: 0.5,
  bloquear_inadimplentes: false,
  moeda: "AOA",
  desconto_familiar_2_filhos: 0,
  desconto_familiar_3_filhos: 0,
};

export default function FinanceiroConfiguracoesPage() {
  const params = useParams() as { id?: string };
  const escolaId = params?.id;
  const escolaParam = escolaId;
  const baseRaw = "/admin/configuracoes";
  const pathname = usePathname();
  const base = buildContextualPortalHref(escolaParam, baseRaw, pathname);
  const { toast, dismiss, success, error } = useToast();
  
  const menuItems = buildConfigMenuItems(base);

  // --- STATE ---
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [loadError, setLoadError] = useState("");
  const [familyError, setFamilyError] = useState("");
  const [reload, setReload] = useState(0);
  const [saved, setSaved] = useState<FinanceiroConfig | null>(null);
  const [tab, setTab] = useState<"cobranca" | "descontos" | "atrasos">("cobranca");
  const [familyModal, setFamilyModal] = useState(false);
  const [config, setConfig] = useState<FinanceiroConfig>(DEFAULT_CONFIG);
  const [policyConfirmedSignature, setPolicyConfirmedSignature] = useState<string | null>(null);
  const dirty = saved !== null && JSON.stringify(saved) !== JSON.stringify(config);
  const valid = [config.multa_atraso_percent, config.juros_diarios_percent, config.desconto_familiar_2_filhos, config.desconto_familiar_3_filhos].every(n=>Number.isFinite(n)&&n>=0&&n<=100);
  const policyChanges = saved ? financeiroPolicyChanges(saved, config) : [];
  const policySignature = JSON.stringify(policyChanges);
  const needsPolicyConfirmation = policyNeedsConfirmation(policyChanges);
  const policyConfirmed = !needsPolicyConfirmation || policyConfirmedSignature === policySignature;
  const [familyGroups, setFamilyGroups] = useState<FamilyGroup[]>([]);
  const [familyStudents, setFamilyStudents] = useState<FamilyStudent[]>([]);
  const [familySuggestions, setFamilySuggestions] = useState<Array<FamilySuggestion & {nome:string}>>([]);
  const [familyQuery, setFamilyQuery] = useState("");
  const [familySearch, setFamilySearch] = useState("");
  const [familySearchBy, setFamilySearchBy] = useState<"aluno" | "encarregado" | "telefone">("aluno");
  const [familyLookupRetry, setFamilyLookupRetry] = useState(0);
  const [suggestionError, setSuggestionError] = useState("");
  const [familyCursors, setFamilyCursors] = useState<Array<string|null>>([null]);
  const [familyNext, setFamilyNext] = useState<string|null>(null);
  const [studentLoading, setStudentLoading] = useState(false);
  const [suggestionLoading, setSuggestionLoading] = useState(false);
  const [studentError, setStudentError] = useState("");
  const [familyConfirmed, setFamilyConfirmed] = useState(false);
  const [familyName, setFamilyName] = useState("");
  const [familyPhone, setFamilyPhone] = useState("");
  const [familyGroupId, setFamilyGroupId] = useState("");
  const [familyStudentId, setFamilyStudentId] = useState("");
  const [selectedSiblings, setSelectedSiblings] = useState<string[]>([]);
  const [familySaving, setFamilySaving] = useState(false);
  const [familyFeedback, setFamilyFeedback] = useState<string | null>(null);

  const loadFamilyGroups = async (signal?: AbortSignal) => {
    if (!escolaParam) return;
    const response = await fetch(`/api/escola/${escolaParam}/admin/financeiro/agregados-familiares?view=groups`, { cache: "no-store", signal });
    const json = await response.json().catch(() => null);
    if (!response.ok || !json?.ok) throw new Error(json?.error || "Não foi possível carregar as famílias.");
    if (signal?.aborted) return;
    setFamilyGroups(json.agregados ?? []);

    setFamilyError("");
  };

  // --- FETCH ---
  useEffect(() => {
    let cancelled = false;
    async function load() {
      if (!escolaParam) return;
      setLoading(true); setLoadError(""); setSaved(null);
      try {
        const res = await fetch(`/api/escola/${escolaParam}/admin/configuracoes/financeiro`, {
          cache: "no-store",
        });
        const json = await res.json().catch(() => null);
        
        if (cancelled) return;

        if (!res.ok) {
          throw new Error(json?.error || "Falha ao carregar financeiro");
        }

        if (!json?.ok || !json?.data) throw new Error("Política financeira indisponível.");
        setConfig(json.data); setSaved(json.data);
      } catch (error) {
        if (!cancelled) setLoadError(error instanceof Error ? error.message : "Não foi possível carregar a política.");
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    load();
    setFamilyGroups([]); setFamilyStudents([]); setFamilySuggestions([]); setFamilyConfirmed(false); setFamilyModal(false); setFamilyError("");
    // The directory is loaded only when the discounts tab is opened.
    return () => { cancelled = true; };
  }, [escolaParam, reload]);

  useEffect(() => {
    if (tab !== "descontos" || !escolaParam) return;
    const controller=new AbortController();
    void loadFamilyGroups(controller.signal).catch(e=>{ if (!controller.signal.aborted) setFamilyError(String(e.message ?? e)); });
    return ()=>controller.abort();
  }, [tab, escolaParam, reload]);

  useEffect(() => {
    if (!familyModal || !escolaParam) return;
    const controller=new AbortController();
    setStudentLoading(true); setStudentError(""); setFamilyStudents([]); setFamilyNext(null);
    const query=new URLSearchParams({view:"students",q:familySearch,search_by:familySearchBy});
    const cursor=familyCursors[familyCursors.length-1];
    if(cursor) query.set("cursor",cursor);
    fetch(`/api/escola/${escolaParam}/admin/financeiro/agregados-familiares?${query}`, {cache:"no-store",signal:controller.signal})
      .then(async response=>{const data=await response.json();if(!response.ok||!data.ok) throw new Error(data.error||"Falha ao pesquisar alunos");return data;})
      .then(data=>{if(!controller.signal.aborted){setFamilyStudents(data.alunos??[]);setFamilyNext(data.next_cursor??null);}})
      .catch(e=>{if(!controller.signal.aborted)setStudentError(e.message||"Falha ao pesquisar alunos");})
      .finally(()=>{if(!controller.signal.aborted)setStudentLoading(false);});
    return ()=>controller.abort();
  },[familyModal,escolaParam,familySearch,familyCursors,familySearchBy,familyLookupRetry]);

  useEffect(() => {
    setFamilySuggestions([]);setSelectedSiblings([]);setFamilyConfirmed(false);setSuggestionLoading(false);setSuggestionError("");
    if(!familyModal||!escolaParam||!familyStudentId)return;
    const controller=new AbortController();
    setSuggestionLoading(true);
    fetch(`/api/escola/${escolaParam}/admin/financeiro/agregados-familiares?view=suggestions&aluno_id=${encodeURIComponent(familyStudentId)}`,{cache:"no-store",signal:controller.signal})
      .then(async response=>{const data=await response.json();if(!response.ok||!data.ok)throw new Error(data.error||"Falha ao pesquisar possíveis irmãos");return data;})
      .then(data=>{if(!controller.signal.aborted)setFamilySuggestions(data.sugestoes??[]);})
      .catch(e=>{if(!controller.signal.aborted)setSuggestionError(e.message||"Falha ao pesquisar possíveis irmãos");})
      .finally(()=>{if(!controller.signal.aborted)setSuggestionLoading(false);});
    return ()=>controller.abort();
  },[familyModal,escolaParam,familyStudentId]);

  const handleFamilySave = async () => {
    if (!escolaParam || !familyStudentId || !familyConfirmed || familySaving || (!familyGroupId && !familyName.trim())) return;
    setFamilySaving(true);
    try {
      const response = await fetch(`/api/escola/${escolaParam}/admin/financeiro/agregados-familiares`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ confirmado: familyConfirmed, agregado_id: familyGroupId || undefined, alunos_ids: [familyStudentId, ...selectedSiblings], nome: familyGroupId ? undefined : familyName.trim(), telefone: familyPhone || null }),
      });
      const json = await response.json().catch(() => null);
      if (!response.ok || !json?.ok) throw new Error(json?.error || "Falha ao associar aluno.");
      setFamilyName("");
      setFamilyPhone("");
      setFamilyStudentId("");
      setFamilyConfirmed(false);
      setFamilyModal(false);
      setFamilyFeedback(`${json.alunos_confirmados ?? 1} aluno(s) associado(s). O motor financeiro preserva os documentos e pagamentos já registados.`);
      success("Agregado familiar guardado.");
      await loadFamilyGroups().catch(() => setFamilyError("Associação guardada. Não foi possível actualizar a lista; tente carregar novamente."));
    } catch (familyError) {
      error(familyError instanceof Error ? familyError.message : "Não foi possível associar o aluno.");
    } finally {
      setFamilySaving(false);
    }
  };

  const handleFamilyRemove = async (agregadoId: string, alunoId: string) => {
    if (!escolaParam) return;
    setFamilySaving(true);
    try {
      const response = await fetch(`/api/escola/${escolaParam}/admin/financeiro/agregados-familiares`, {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ confirmado: true, agregado_id: agregadoId, aluno_id: alunoId }),
      });
      const json = await response.json().catch(() => null);
      if (!response.ok || !json?.ok) throw new Error(json?.error || "Falha ao remover aluno.");
      setFamilyFeedback("Aluno removido; a política foi recalculada.");
      await loadFamilyGroups().catch(() => setFamilyError("Remoção guardada. Não foi possível actualizar a lista; tente carregar novamente."));
    } catch (familyError) {
      error(familyError instanceof Error ? familyError.message : "Não foi possível remover o aluno.");
    } finally {
      setFamilySaving(false);
    }
  };

  const assignedStudentIds = new Set(
    familyGroups.flatMap((group) => (group.financeiro_agregados_membros ?? []).map((member) => member.aluno_id))
  );

  // --- HANDLERS ---
  const handleSave = async () => {
    if (!escolaParam || !saved || !dirty || !valid || saving || loadError || !policyConfirmed) return;
    setSaving(true);
    
    const promise = fetch(`/api/escola/${escolaParam}/admin/configuracoes/financeiro`, {
      method: "POST", // Ou PUT/PATCH dependendo da sua API
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(config),
    }).then(async (res) => {
      const json = await res.json().catch(() => null);
      if (!res.ok || !json?.ok) {
        const detail = json?.error || (res.status === 404
          ? "Endpoint financeiro indisponível."
          : "Falha ao salvar");
        throw new Error(detail);
      }
      
      // Commit do setup step
      const commitRes = await fetch(`/api/escola/${escolaParam}/admin/setup/commit`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Idempotency-Key": crypto.randomUUID(),
        },
        body: JSON.stringify({ changes: { financeiro: true } }),
      });
      const commitJson = await commitRes.json().catch(() => ({}));
      if (!commitRes.ok || commitJson?.ok === false) {
        throw new Error(commitJson?.error || "Falha ao publicar configurações.");
      }
    });

    const tid = toast({ variant: "syncing", title: "Aplicando regras financeiras...", duration: 0 });

    try {
      await promise;
      dismiss(tid);
      setSaved(config);
      success("Política financeira actualizada.");
    } catch (err) {
      dismiss(tid);
      error(err instanceof Error ? err.message : "Erro ao guardar regras.");
      console.error(err);
    } finally {
      setSaving(false);
    }
  };

  return (
    <ConfigSystemShell
      escolaId={escolaParam ?? ""}
      title="Política financeira"
      subtitle="Defina quando cobrar, os descontos para famílias e como tratar atrasos."
      menuItems={menuItems}
      showInternalMenu={false} compact
      embedded
      backHref={base}
      onSave={handleSave}
      customSaveLabel={saving ? "A guardar…" : "Guardar política"}
      saveDisabled={saving || loading || !!loadError || !dirty || !valid || !policyConfirmed}
    >
      {loading ? (
         <div className="py-12 text-center text-sm text-muted-foreground">Carregando dados financeiros...</div>
      ) : loadError ? (<div role="alert" className="space-y-3"><p className="text-red-600">{loadError}</p><button type="button" onClick={()=>setReload(n=>n+1)} className="rounded-xl border border-border px-4 py-2 text-sm">Tentar novamente</button></div>) : (
        <div className="space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-2"><span className="text-xs text-muted-foreground">{dirty ? "Alterações por guardar" : "Política guardada"}</span><Link className="rounded-xl border border-border px-3 py-2 text-sm font-medium" href={buildContextualPortalHref(escolaParam, "/financeiro/tabelas-mensalidade", pathname)}>Ver propinas e preços</Link></div>
          {policyChanges.length > 0 && (
            <div className="rounded-xl border border-border bg-muted p-4 text-sm" aria-live="polite">
              <p className="font-semibold">O que muda ao guardar</p>
              <ul className="mt-2 space-y-1">
                {policyChanges.map((change) => (
                  <li key={change.field}>{change.label}: {change.before} → {change.after}</li>
                ))}
              </ul>
              <p className="mt-2 text-xs text-muted-foreground">Guardar a política pode recalcular mensalidades elegíveis. Documentos e pagamentos já registados são preservados.</p>
              {needsPolicyConfirmation && (
                <label className="mt-3 flex min-h-11 items-start gap-2 text-sm">
                  <input type="checkbox" className="mt-1" checked={policyConfirmed} onChange={(e) => setPolicyConfirmedSignature(e.target.checked ? policySignature : null)} />
                  <span>Confirmo esta alteração, mesmo aumentando encargos ou restringindo o acesso de alunos em atraso.</span>
                </label>
              )}
            </div>
          )}
          <nav aria-label="Política financeira" className="flex flex-wrap gap-2 border-b border-border pb-3">{([{id:"cobranca",label:"Cobrança"},{id:"descontos",label:"Descontos e famílias"},{id:"atrasos",label:"Atrasos e acesso"}] as const).map(t=><button key={t.id} type="button" aria-pressed={tab===t.id} onClick={()=>setTab(t.id)} className={tab===t.id?"rounded-xl border border-klasse-gold/40 bg-klasse-gold/10 px-3 py-2 text-sm font-semibold":"rounded-xl border border-border px-3 py-2 text-sm"}>{t.label}</button>)}</nav>
          {tab==="cobranca" && <>
          
          {/* CARD 1: REGRAS GERAIS */}
          <div className="rounded-xl border border-border bg-card p-6 shadow-sm">
            <div className="flex items-center gap-2 mb-6 border-b border-border pb-4">
              <div className="rounded-xl bg-emerald-100 p-2 text-emerald-700">
                <Wallet className="h-5 w-5" />
              </div>
              <div>
                <h3 className="text-sm font-bold text-foreground">Regras de Cobrança</h3>
                <p className="text-xs text-muted-foreground">Valores padrão da escola; uma regra específica de classe pode ter condições próprias.</p>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
              
              <div className="space-y-2">
                <p className="flex items-center gap-1.5 text-xs font-semibold"><CalendarClock className="h-3.5 w-3.5 text-muted-foreground"/> Vencimento das propinas</p>
                <Link href={buildContextualPortalHref(escolaParam,"/financeiro/tabelas-mensalidade?tab=cobranca",pathname)} className="inline-flex min-h-11 items-center rounded-xl border border-border px-3 text-sm font-medium">Definir vencimento</Link>
                <p className="text-xs text-muted-foreground">Comum a toda a escola ou por classe.</p>
              </div>

              {/* Multa Fixa */}
              <div>
                <label className="mb-1.5 flex items-center gap-1.5 text-xs font-semibold text-foreground">
                  <AlertTriangle className="h-3.5 w-3.5 text-muted-foreground" />
                  Multa por Atraso (%)
                </label>
                <div className="relative">
                  <input
                    type="number" min="0" max="100" step="0.01"
                    value={config.multa_atraso_percent}
                    onChange={(e) => setConfig({ ...config, multa_atraso_percent: Number(e.target.value) })}
                    className="w-full rounded-xl border-border pl-3 pr-8 text-sm font-semibold text-foreground focus:border-klasse-gold focus:ring-4 focus:ring-klasse-gold/20"
                  />
                  <span className="absolute right-3 top-2.5 text-xs font-bold text-muted-foreground">%</span>
                </div>
                <p className="mt-1.5 text-[10px] text-muted-foreground">
                  Aplicada uma única vez após o vencimento.
                </p>
              </div>

              {/* Juros Diários */}
              <div>
                <label className="mb-1.5 flex items-center gap-1.5 text-xs font-semibold text-foreground">
                  <Percent className="h-3.5 w-3.5 text-muted-foreground" />
                  Juros Diários (Mora)
                </label>
                <div className="relative">
                  <input
                    type="number"
                    step="0.01" min="0" max="100"
                    value={config.juros_diarios_percent}
                    onChange={(e) => setConfig({ ...config, juros_diarios_percent: Number(e.target.value) })}
                    className="w-full rounded-xl border-border pl-3 pr-8 text-sm font-semibold text-foreground focus:border-klasse-gold focus:ring-4 focus:ring-klasse-gold/20"
                  />
                  <span className="absolute right-3 top-2.5 text-xs font-bold text-muted-foreground">%</span>
                </div>
                <p className="mt-1.5 text-[10px] text-muted-foreground">
                  Acumulado a cada dia de atraso.
                </p>
              </div>
            </div>
          </div>

          <div className="rounded-xl border border-border bg-muted p-4 text-sm"><p className="font-semibold">Resumo da cobrança</p><p className="mt-1">Multa: {config.multa_atraso_percent}% · Juros diários: {config.juros_diarios_percent}%</p><p className="mt-2 text-xs text-muted-foreground">Zero desactiva a respectiva taxa. Os valores específicos continuam na área Propinas e preços.</p></div></>}
          {tab==="descontos" && <>
          <div className="rounded-xl border border-emerald-100 bg-emerald-50/30 p-6">
            <div className="flex items-start gap-4">
              <div className="rounded-full bg-emerald-100 p-2 text-emerald-700">
                <Wallet className="h-5 w-5" />
              </div>
              <div className="flex-1">
                <h3 className="text-sm font-bold text-foreground">Benefício para irmãos</h3>
                <p className="mt-1 text-xs text-foreground/80">
                  Aplica o benefício aos alunos associados explicitamente à mesma família. O telefone não activa descontos sozinho.
                </p>
                <div className="mt-4 grid grid-cols-1 gap-4 md:grid-cols-2">
                  {[2, 3].map((minimum) => {
                    const key = minimum === 2 ? "desconto_familiar_2_filhos" : "desconto_familiar_3_filhos";
                    return (
                      <label key={key} className="text-xs font-semibold text-foreground">
                        {minimum === 2 ? "2 filhos" : "3 ou mais filhos"}
                        <div className="relative mt-1.5">
                          <input
                            type="number"
                            min="0"
                            max="100"
                            step="0.5"
                            value={config[key]}
                            onChange={(e) => setConfig({ ...config, [key]: Number(e.target.value) })}
                            className="w-full rounded-xl border-border bg-card pl-3 pr-8 text-sm font-semibold text-foreground focus:border-ring focus:ring-ring"
                          />
                          <span className="absolute right-3 top-2.5 text-xs font-bold text-muted-foreground">%</span>
                        </div>
                      </label>
                    );
                  })}
                </div>
                <p className="mt-3 text-[10px] text-muted-foreground">Zero desactiva o benefício da faixa. Guardar a política pode recalcular mensalidades elegíveis.</p>
              </div>
            </div>
          </div>

          <div className="rounded-xl border border-border bg-card p-6 shadow-sm">
            <div className="flex items-start justify-between gap-4">
              <div>
                <h3 className="text-sm font-bold text-foreground">Agregados familiares</h3>
                <p className="mt-1 text-xs text-muted-foreground">Associe explicitamente irmãos. O telefone serve apenas como referência e não ativa descontos sozinho.</p>
              </div>
              <span className="rounded-full bg-muted px-2 py-1 text-[10px] font-bold text-muted-foreground">{familyGroups.length} agregado(s)</span>
            </div>
            {familyError && <div role="alert" className="mt-3 flex flex-wrap items-center gap-3 text-sm text-red-600"><p>{familyError}</p><button type="button" className="rounded-xl border border-border px-3 py-2 text-sm" onClick={() => void loadFamilyGroups().catch(err => setFamilyError(err instanceof Error ? err.message : "Não foi possível carregar as famílias."))}>Tentar novamente</button></div>}
            <button type="button" disabled={!!familyError || familySaving} onClick={()=>{setFamilyGroupId("");setFamilyStudentId("");setFamilyName("");setFamilyPhone("");setFamilyConfirmed(false);setFamilyQuery("");setFamilySearch("");setFamilySearchBy("aluno");setFamilyCursors([null]);setFamilyModal(true);}} className="mt-4 rounded-xl bg-amber px-4 py-2 text-sm font-semibold text-amber-900 disabled:opacity-50">Associar aluno</button>
            <ModalShell open={familyModal} title="Constituir agregado familiar" onClose={()=>{if(!familySaving)setFamilyModal(false);}} mobileFullscreen>
            <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
              <select aria-label="Família" value={familyGroupId} onChange={(e) => {setFamilyGroupId(e.target.value);setSelectedSiblings([]);setFamilyConfirmed(false);}} className="rounded-xl border-border text-sm">
                <option value="">Novo agregado familiar</option>
                {familyGroups.map((group) => <option key={group.id} value={group.id}>{group.nome}</option>)}
              </select>
              <div className="space-y-2">
                <label className="block text-xs font-medium text-muted-foreground">Pesquisar por<select aria-label="Tipo de pesquisa familiar" value={familySearchBy} onChange={e=>{setFamilySearchBy(e.target.value as typeof familySearchBy);setFamilyQuery("");setFamilySearch("");setFamilyCursors([null]);setFamilyStudentId("");setFamilyConfirmed(false);}} className="mt-1 w-full rounded-xl border-border text-sm"><option value="aluno">Nome do aluno</option><option value="encarregado">Nome do encarregado</option><option value="telefone">Telefone do encarregado</option></select></label>
                <div className="flex gap-2">
                  <input aria-label="Pesquisar família" placeholder={familySearchBy === "telefone" ? "Telefone" : "Nome"} value={familyQuery} onChange={e=>setFamilyQuery(e.target.value)} className="min-w-0 flex-1 rounded-xl border-border text-sm"/>
                  <button type="button" className="rounded-xl border border-border px-3 py-2 text-sm" onClick={()=>{setFamilySearch(familyQuery.trim());setFamilyLookupRetry(v=>v+1);setFamilyCursors([null]);setFamilyStudentId("");setFamilyConfirmed(false);}}>Pesquisar</button>
                </div>
                <select aria-label="Aluno" disabled={studentLoading} value={familyStudentId} onChange={(e) => {const student = familyStudents.find(item => item.id === e.target.value);setFamilyStudentId(e.target.value);setFamilyName(guardianName(student));setFamilyPhone(guardianPhone(student));setFamilyConfirmed(false);}} className="rounded-xl border-border text-sm">
                <option value="">Selecionar aluno</option>
                {familyStudents.filter((student) => !assignedStudentIds.has(student.id)).map((student) => <option key={student.id} value={student.id}>{student.nome_completo || student.nome}</option>)}
              </select>
                <div className="flex items-center justify-between gap-2">
                  <button type="button" disabled={studentLoading||familyCursors.length===1} onClick={()=>{setFamilyCursors(c=>c.slice(0,-1));setFamilyStudentId("");setFamilyConfirmed(false);}} className="rounded-xl border border-border px-3 py-1 text-xs disabled:opacity-50">Anterior</button>
                  <span className="text-xs text-muted-foreground">{studentLoading?"A carregar…":`Página ${familyCursors.length}`}</span>
                  <button type="button" disabled={studentLoading||!familyNext} onClick={()=>{setFamilyCursors(c=>[...c,familyNext]);setFamilyStudentId("");setFamilyConfirmed(false);}} className="rounded-xl border border-border px-3 py-1 text-xs disabled:opacity-50">Seguinte</button>
                </div>
                {studentError ? <div role="alert" className="text-xs text-red-600">{studentError} <button type="button" onClick={()=>setFamilyLookupRetry(v=>v+1)} className="font-semibold underline">Tentar novamente</button></div> : !studentLoading && !familyStudents.some(student=>!assignedStudentIds.has(student.id)) ? <p className="text-xs text-muted-foreground">Nenhum aluno disponível nesta página. Altere a pesquisa ou avance.</p> : null}
              </div>
              {familyStudentId && <div className="rounded-xl border border-border p-3 text-sm"><p className="text-xs font-medium text-muted-foreground">Encarregado registado</p><p className="font-semibold">{guardianName(familyStudents.find(student => student.id === familyStudentId)) || "Sem encarregado registado"}</p>{guardianPhone(familyStudents.find(student => student.id === familyStudentId)) && <p className="text-xs text-muted-foreground">{guardianPhone(familyStudents.find(student => student.id === familyStudentId))}</p>}</div>}
               {!familyGroupId && <input value={familyName} onChange={(e) => {setFamilyName(e.target.value);setFamilyConfirmed(false);}} placeholder="Nome do encarregado / família" className="rounded-xl border-border text-sm" />}
              {!familyGroupId && <input value={familyPhone} onChange={(e) => {setFamilyPhone(e.target.value);setFamilyConfirmed(false);}} placeholder="Telefone de referência (opcional)" className="rounded-xl border-border text-sm" />}
            </div>
            {suggestionError && <p role="alert" className="mt-3 text-xs text-amber-700">{suggestionError} Pode confirmar o vínculo manualmente.</p>}
            {suggestionLoading && <p className="mt-3 text-xs text-muted-foreground">A procurar possíveis irmãos…</p>}
            {familyStudentId && familySuggestions.length > 0 && (
              <div className="mt-4 space-y-2 rounded-xl border border-border p-3">
                <h4 className="text-sm font-semibold text-klasse-green">Possíveis irmãos</h4>
                <p className="text-xs text-muted-foreground">Confira o parentesco antes de associar.</p>
                {familySuggestions.map(suggestion => {
                  const group = familyGroups.find(item => item.financeiro_agregados_membros?.some(member => member.aluno_id === suggestion.aluno_id));
                  return <div key={suggestion.aluno_id} className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-2">
                    <div><p className="text-sm font-medium">{suggestion.nome}</p><p className="text-xs text-muted-foreground">{suggestion.reason}{group ? " · " + group.nome : " · Sem agregado"}</p></div>
                    {!group && <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={selectedSiblings.includes(suggestion.aluno_id)} disabled={familySaving} onChange={e=>{setSelectedSiblings(current=>e.target.checked?[...current,suggestion.aluno_id]:current.filter(id=>id!==suggestion.aluno_id));setFamilyConfirmed(false);}} /> Incluir</label>}
                    {group && <button type="button" disabled={familySaving} className="rounded-xl border border-border px-3 py-2 text-xs font-medium" onClick={()=>{setFamilyGroupId(group.id);setSelectedSiblings([]);setFamilyConfirmed(false);}}>Seleccionar família</button>}
                  </div>;
                })}
              </div>
            )}
            <label className="mt-4 flex items-start gap-2 text-sm">
              <input type="checkbox" checked={familyConfirmed} disabled={familySaving || !familyStudentId} onChange={e=>setFamilyConfirmed(e.target.checked)} className="mt-1"/>
              Confirmo que os {1+selectedSiblings.length} aluno(s) seleccionados pertencem a esta família. A associação poderá recalcular as propinas.
            </label>
            <button type="button" onClick={() => void handleFamilySave()} disabled={familySaving || !familyConfirmed || !familyStudentId || (!familyGroupId && !familyName.trim())} className="mt-4 rounded-xl bg-amber px-4 py-2 text-xs font-bold text-amber-900 disabled:opacity-50">
              {familySaving ? "A associar..." : "Confirmar agregado familiar"}
            </button></ModalShell>
            {familyFeedback ? <p className="mt-3 text-xs font-semibold text-emerald-700">{familyFeedback}</p> : null}
            <div className="mt-5 grid gap-3 md:grid-cols-2">
              {familyGroups.map((group) => (
                <div key={group.id} className="rounded-xl border border-border bg-muted p-3">
                  <div className="flex items-center justify-between gap-2">
                    <p className="text-xs font-bold text-foreground">{group.nome}</p>
                    {group.telefone ? <span className="text-[10px] text-muted-foreground">{group.telefone}</span> : null}
                  </div>
                  <div className="mt-2 space-y-1">
                    {(group.financeiro_agregados_membros ?? []).map((member) => (
                      <div key={member.aluno_id} className="flex items-center justify-between gap-2 text-[11px] text-foreground/80">
                        <span>{member.alunos?.nome_completo || member.alunos?.nome || "Aluno"}</span>
                        <button type="button" disabled={familySaving} onClick={() => {if(window.confirm("Remover este aluno da família e recalcular o benefício?")) void handleFamilyRemove(group.id, member.aluno_id);}} className="font-semibold text-rose-600 hover:text-rose-700">Remover</button>
                      </div>
                    ))}
                    {!group.financeiro_agregados_membros?.length ? <p className="text-[10px] text-muted-foreground">Sem alunos associados.</p> : null}
                  </div>
                </div>
              ))}
            </div>
          </div>

          </>}
          {tab==="atrasos" && <>
          <div className="rounded-xl border border-red-100 bg-red-50/30 p-6">
            <div className="flex items-start gap-4">
              <div className="rounded-full bg-red-100 p-2 text-red-600">
                <Lock className="h-5 w-5" />
              </div>
              <div className="flex-1">
                <div className="flex items-center justify-between">
                  <h3 className="text-sm font-bold text-foreground">Restrição Automática</h3>
                  
                  {/* Toggle Switch */}
                  <label className="relative inline-flex cursor-pointer items-center">
                    <input 
                      type="checkbox" aria-label="Restringir acesso por atraso superior a 30 dias"
                      className="peer sr-only"
                      checked={config.bloquear_inadimplentes}
                      onChange={(e) => setConfig({ ...config, bloquear_inadimplentes: e.target.checked })}
                    />
                    <div className="peer h-6 w-11 rounded-full bg-border after:absolute after:left-[2px] after:top-[2px] after:h-5 after:w-5 after:rounded-full after:border after:border-border after:bg-background after:transition-all after:content-[''] peer-checked:bg-red-600 peer-checked:after:translate-x-full peer-checked:after:border-border peer-focus:outline-none peer-focus:ring-2 peer-focus:ring-ring"></div>
                  </label>
                </div>
                
                <p className="mt-1 text-xs text-foreground/80">
                  Se ativado, alunos com mensalidades vencidas há mais de 30 dias terão o acesso ao Portal do Aluno bloqueado automaticamente.
                </p>
                {config.bloquear_inadimplentes && (
                  <div className="mt-3 inline-flex items-center gap-2 rounded-xl bg-red-100 px-3 py-1.5 text-xs font-medium text-red-800">
                    <AlertTriangle className="h-3 w-3" />
                    Restrição de acesso activada.
                  </div>
                )}
              </div>
            </div>
          </div>

          </>}

        </div>
      )}
    </ConfigSystemShell>
  );
}
