"use client";

import { useEffect, useState, type MutableRefObject } from "react";
import { useConfirm, useToast } from "@/components/feedback/FeedbackSystem";
import { Button } from "@/components/ui/Button";
import { ModalShell } from "@/components/ui/ModalShell";
import type { FamilySuggestion } from "@/lib/aluno/family-suggestions";
import { financeiroPolicyChanges, policyNeedsConfirmation } from "@/lib/config/financeiroPolicyPreview";

// --- TYPES ---
type FinanceiroConfig = {
  dia_vencimento_padrao: number;
  multa_atraso_percent: number;
  juros_diarios_percent: number;
  bloquear_inadimplentes: boolean;
  aceita_pagamento_parcial: boolean;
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
  aceita_pagamento_parcial: false,
  moeda: "AOA",
  desconto_familiar_2_filhos: 0,
  desconto_familiar_3_filhos: 0,
};

const campoFamilia = "min-h-11 w-full rounded-xl border border-border bg-background px-3 text-sm text-foreground";

/** Multa, juros, bloqueio e desconto de irmãos. Parte de Taxas e propinas. */
export default function DescontosAtrasosClient({ escolaId: escolaParam, closeGuardRef }: { escolaId: string; closeGuardRef?: MutableRefObject<(() => "busy" | "draft" | null) | null> }) {
  const { toast, dismiss, success, error } = useToast();
  const confirm = useConfirm();

  // --- STATE ---
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [loadError, setLoadError] = useState("");
  const [familyError, setFamilyError] = useState("");
  const [reload, setReload] = useState(0);
  const [saved, setSaved] = useState<FinanceiroConfig | null>(null);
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

        if (!json?.ok || !json?.data) throw new Error("Descontos e atrasos indisponíveis.");
        setConfig(json.data); setSaved(json.data);
      } catch (error) {
        if (!cancelled) setLoadError(error instanceof Error ? error.message : "Não foi possível carregar a política.");
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    load();
    setFamilyGroups([]); setFamilyStudents([]); setFamilySuggestions([]); setFamilyConfirmed(false); setFamilyModal(false); setFamilyError("");
    return () => { cancelled = true; };
  }, [escolaParam, reload]);

  useEffect(() => {
    if (!escolaParam) return;
    const controller=new AbortController();
    void loadFamilyGroups(controller.signal).catch(e=>{ if (!controller.signal.aborted) setFamilyError(String(e.message ?? e)); });
    return ()=>controller.abort();
  }, [escolaParam, reload]);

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
      setFamilyFeedback(`${json.alunos_confirmados ?? 1} aluno(s) associado(s). Os pagamentos já registados mantêm-se.`);
      success("Agregado familiar guardado.");
      await loadFamilyGroups().catch(() => setFamilyError("Associação guardada. Não foi possível actualizar a lista; tente carregar novamente."));
    } catch (familyError) {
      error(familyError instanceof Error ? familyError.message : "Não foi possível associar o aluno.");
    } finally {
      setFamilySaving(false);
    }
  };

  const handleFamilyRemove = async (agregadoId: string, alunoId: string) => {
    if (!escolaParam || familySaving) return;
    const accepted = await confirm({ title: "Remover da família", message: "O desconto de irmãos deste aluno será recalculado.", confirmLabel: "Remover", variant: "danger" });
    if (!accepted) return;
    setFamilySaving(true);
    try {
      const response = await fetch(`/api/escola/${escolaParam}/admin/financeiro/agregados-familiares`, {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ confirmado: true, agregado_id: agregadoId, aluno_id: alunoId }),
      });
      const json = await response.json().catch(() => null);
      if (!response.ok || !json?.ok) throw new Error(json?.error || "Falha ao remover aluno.");
      setFamilyFeedback("Aluno removido e desconto recalculado.");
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

  useEffect(() => {
    if (!closeGuardRef) return;
    closeGuardRef.current = () => saving || familySaving ? "busy" : dirty || (familyModal && familyStudentId) ? "draft" : null;
    return () => { closeGuardRef.current = null; };
  }, [closeGuardRef, saving, familySaving, dirty, familyModal, familyStudentId]);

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

    const tid = toast({ variant: "syncing", title: "A guardar…", duration: 0 });

    try {
      await promise;
      dismiss(tid);
      setSaved(config);
      success("Descontos e atrasos guardados.");
    } catch (err) {
      dismiss(tid);
      error(err instanceof Error ? err.message : "Erro ao guardar regras.");
      console.error(err);
    } finally {
      setSaving(false);
    }
  };

  const percentagem = (key: "multa_atraso_percent" | "juros_diarios_percent" | "desconto_familiar_2_filhos" | "desconto_familiar_3_filhos", label: string, nota?: string) => (
    <label className="text-sm font-medium text-foreground">
      {label}
      <span className="relative mt-1.5 block">
        <input
          type="number" min="0" max="100" step="0.01"
          value={config[key]}
          disabled={saving}
          onChange={(e) => setConfig({ ...config, [key]: Number(e.target.value) })}
          className="min-h-11 w-full rounded-xl border border-border bg-background pl-3 pr-8 text-sm focus:border-klasse-gold focus:outline-none focus:ring-4 focus:ring-klasse-gold/20"
        />
        <span aria-hidden="true" className="absolute right-3 top-3 text-sm text-muted-foreground">%</span>
      </span>
      {nota && <span className="mt-1.5 block text-xs font-normal text-muted-foreground">{nota}</span>}
    </label>
  );

  if (loading) return <p role="status" className="py-12 text-center text-sm text-muted-foreground">A carregar…</p>;
  if (loadError) return <div role="alert" className="space-y-3"><p className="text-sm text-destructive">{loadError}</p><Button type="button" variant="outline" onClick={() => setReload((n) => n + 1)}>Tentar novamente</Button></div>;

  return (
        <div className="space-y-5">
          <section aria-labelledby="regras-atraso" className="rounded-xl border border-border bg-card p-6 shadow-sm">
            <h2 id="regras-atraso" className="text-base font-semibold text-foreground">Atrasos</h2>
            <div className="mt-4 grid gap-6 md:grid-cols-2">
              {percentagem("multa_atraso_percent", "Multa por atraso", "Valor geral da escola, cobrado uma vez.")}
              {percentagem("juros_diarios_percent", "Juros por dia", "Somados em cada dia de atraso.")}
            </div>
            <label className="mt-5 flex min-h-11 items-center gap-3 text-sm text-foreground">
              <input type="checkbox" disabled={saving} checked={config.bloquear_inadimplentes} onChange={(e) => setConfig({ ...config, bloquear_inadimplentes: e.target.checked })} />
              Bloquear o portal do aluno após 30 dias de atraso
            </label>
          </section>

          <section aria-labelledby="receber-partes" className="rounded-xl border border-border bg-card p-6 shadow-sm">
            <h2 id="receber-partes" className="text-base font-semibold text-foreground">Recebimentos</h2>
            <label className="mt-4 flex min-h-11 items-center gap-3 text-sm text-foreground">
              <input type="checkbox" disabled={saving} checked={config.aceita_pagamento_parcial} onChange={(e) => setConfig({ ...config, aceita_pagamento_parcial: e.target.checked })} />
              Receber propinas em partes
            </label>
          </section>

          <section aria-labelledby="desconto-irmaos" className="rounded-xl border border-border bg-card p-6 shadow-sm">
            <h2 id="desconto-irmaos" className="text-base font-semibold text-foreground">Desconto para irmãos</h2>
            <div className="mt-4 grid gap-6 md:grid-cols-2">
              {percentagem("desconto_familiar_2_filhos", "2 filhos")}
              {percentagem("desconto_familiar_3_filhos", "3 ou mais filhos")}
            </div>
          </section>

          {policyChanges.length > 0 && (
            <div className="rounded-xl border border-border bg-muted p-4 text-sm" aria-live="polite">
              <p className="font-semibold">O que muda ao guardar</p>
              <ul className="mt-2 space-y-1">
                {policyChanges.map((change) => <li key={change.field}>{change.label}: {change.before} → {change.after}</li>)}
              </ul>
              {policyChanges.some((change) => change.field !== "aceita_pagamento_parcial") && <p className="mt-2 text-xs text-muted-foreground">Pode recalcular propinas por pagar. Os pagamentos já registados mantêm-se.</p>}
              {needsPolicyConfirmation && (
                <label className="mt-3 flex min-h-11 items-start gap-2">
                  <input type="checkbox" className="mt-1" checked={policyConfirmed} onChange={(e) => setPolicyConfirmedSignature(e.target.checked ? policySignature : null)} />
                  <span>Confirmo: esta mudança aumenta encargos ou restringe o acesso.</span>
                </label>
              )}
            </div>
          )}
          <div className="flex justify-end">
            <Button type="button" tone="gold" onClick={() => void handleSave()} disabled={saving || !dirty || !valid || !policyConfirmed}>{saving ? "A guardar…" : "Guardar"}</Button>
          </div>

          <div className="rounded-xl border border-border bg-card p-6 shadow-sm">
            <div className="flex items-start justify-between gap-4">
              <div>
                <h3 className="text-sm font-bold text-foreground">Famílias</h3>
                <p className="mt-1 text-xs text-muted-foreground">Só os irmãos associados aqui recebem o desconto.</p>
              </div>
              <span className="rounded-full bg-muted px-2 py-1 text-xs font-bold text-muted-foreground">{familyGroups.length} {familyGroups.length === 1 ? "família" : "famílias"}</span>
            </div>
            {familyError && <div role="alert" className="mt-3 flex flex-wrap items-center gap-3 text-sm text-red-600"><p>{familyError}</p><button type="button" className="rounded-xl border border-border px-3 py-2 text-sm" onClick={() => void loadFamilyGroups().catch(err => setFamilyError(err instanceof Error ? err.message : "Não foi possível carregar as famílias."))}>Tentar novamente</button></div>}
            <button type="button" disabled={!!familyError || familySaving} onClick={()=>{setFamilyGroupId("");setFamilyStudentId("");setFamilyName("");setFamilyPhone("");setFamilyConfirmed(false);setFamilyQuery("");setFamilySearch("");setFamilySearchBy("aluno");setFamilyCursors([null]);setFamilyModal(true);}} className="mt-4 rounded-xl bg-amber px-4 py-2 text-sm font-semibold text-amber-900 disabled:opacity-50">Associar aluno</button>
            <ModalShell open={familyModal} title="Associar irmãos" onClose={()=>{if(!familySaving)setFamilyModal(false);}} mobileFullscreen>
            <div className="space-y-4">
              <div className="grid grid-cols-1 items-end gap-3 md:grid-cols-[minmax(0,14rem)_minmax(0,1fr)_auto]">
                <label className="text-sm font-medium text-foreground">Pesquisar por<select aria-label="Tipo de pesquisa familiar" value={familySearchBy} onChange={e=>{setFamilySearchBy(e.target.value as typeof familySearchBy);setFamilyQuery("");setFamilySearch("");setFamilyCursors([null]);setFamilyStudentId("");setFamilyConfirmed(false);}} className={`${campoFamilia} mt-1.5`}><option value="aluno">Nome do aluno</option><option value="encarregado">Nome do encarregado</option><option value="telefone">Telefone do encarregado</option></select></label>
                <input aria-label="Pesquisar família" placeholder={familySearchBy === "telefone" ? "Telefone" : "Nome"} value={familyQuery} onChange={e=>setFamilyQuery(e.target.value)} className={`${campoFamilia}`}/>
                <button type="button" className="min-h-11 rounded-xl border border-border px-4 text-sm font-medium" onClick={()=>{setFamilySearch(familyQuery.trim());setFamilyLookupRetry(v=>v+1);setFamilyCursors([null]);setFamilyStudentId("");setFamilyConfirmed(false);}}>Pesquisar</button>
              </div>
              <div>
                <label className="text-sm font-medium text-foreground">Aluno<select aria-label="Aluno" disabled={studentLoading} value={familyStudentId} onChange={(e) => {const student = familyStudents.find(item => item.id === e.target.value);setFamilyStudentId(e.target.value);setFamilyName(guardianName(student));setFamilyPhone(guardianPhone(student));setFamilyConfirmed(false);}} className={`${campoFamilia} mt-1.5`}>
                <option value="">Seleccionar aluno</option>
                {familyStudents.filter((student) => !assignedStudentIds.has(student.id)).map((student) => <option key={student.id} value={student.id}>{student.nome_completo || student.nome}</option>)}
              </select></label>
                {(familyCursors.length > 1 || familyNext) && <div className="mt-2 flex items-center justify-between gap-2">
                  <button type="button" disabled={studentLoading||familyCursors.length===1} onClick={()=>{setFamilyCursors(c=>c.slice(0,-1));setFamilyStudentId("");setFamilyConfirmed(false);}} className="rounded-xl border border-border px-3 py-1 text-xs disabled:opacity-50">Anterior</button>
                  <span className="text-xs text-muted-foreground">{studentLoading?"A carregar…":`Página ${familyCursors.length}`}</span>
                  <button type="button" disabled={studentLoading||!familyNext} onClick={()=>{setFamilyCursors(c=>[...c,familyNext]);setFamilyStudentId("");setFamilyConfirmed(false);}} className="rounded-xl border border-border px-3 py-1 text-xs disabled:opacity-50">Seguinte</button>
                </div>}
                {studentError ? <div role="alert" className="text-xs text-red-600">{studentError} <button type="button" onClick={()=>setFamilyLookupRetry(v=>v+1)} className="font-semibold underline">Tentar novamente</button></div> : !studentLoading && !familyStudents.some(student=>!assignedStudentIds.has(student.id)) ? <p className="text-xs text-muted-foreground">Nenhum aluno disponível nesta página. Altere a pesquisa ou avance.</p> : null}
              </div>
              {familyStudentId && <div className="rounded-xl border border-border p-3 text-sm"><p className="text-xs font-medium text-muted-foreground">Encarregado registado</p><p className="font-semibold">{guardianName(familyStudents.find(student => student.id === familyStudentId)) || "Sem encarregado registado"}</p>{guardianPhone(familyStudents.find(student => student.id === familyStudentId)) && <p className="text-xs text-muted-foreground">{guardianPhone(familyStudents.find(student => student.id === familyStudentId))}</p>}</div>}
              <label className="block text-sm font-medium text-foreground">Família<select aria-label="Família" value={familyGroupId} onChange={(e) => {setFamilyGroupId(e.target.value);setSelectedSiblings([]);setFamilyConfirmed(false);}} className={`${campoFamilia} mt-1.5`}>
                <option value="">Nova família</option>
                {familyGroups.map((group) => <option key={group.id} value={group.id}>{group.nome}</option>)}
              </select></label>
              {!familyGroupId && <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                <label className="text-sm font-medium text-foreground">Nome da família<input value={familyName} onChange={(e) => {setFamilyName(e.target.value);setFamilyConfirmed(false);}} className={`${campoFamilia} mt-1.5`} /></label>
                <label className="text-sm font-medium text-foreground">Telefone (opcional)<input value={familyPhone} onChange={(e) => {setFamilyPhone(e.target.value);setFamilyConfirmed(false);}} className={`${campoFamilia} mt-1.5`} /></label>
              </div>}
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
                    <div><p className="text-sm font-medium">{suggestion.nome}</p><p className="text-xs text-muted-foreground">{suggestion.reason}{group ? " · " + group.nome : " · Sem família"}</p></div>
                    {!group && <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={selectedSiblings.includes(suggestion.aluno_id)} disabled={familySaving} onChange={e=>{setSelectedSiblings(current=>e.target.checked?[...current,suggestion.aluno_id]:current.filter(id=>id!==suggestion.aluno_id));setFamilyConfirmed(false);}} /> Incluir</label>}
                    {group && <button type="button" disabled={familySaving} className="rounded-xl border border-border px-3 py-2 text-xs font-medium" onClick={()=>{setFamilyGroupId(group.id);setSelectedSiblings([]);setFamilyConfirmed(false);}}>Seleccionar família</button>}
                  </div>;
                })}
              </div>
            )}
            <label className="mt-4 flex items-start gap-2 text-sm">
              <input type="checkbox" checked={familyConfirmed} disabled={familySaving || !familyStudentId} onChange={e=>setFamilyConfirmed(e.target.checked)} className="mt-1"/>
              {selectedSiblings.length ? `Confirmo que os ${1 + selectedSiblings.length} alunos são da mesma família.` : "Confirmo que o aluno é desta família."} As propinas podem ser recalculadas.
            </label>
            <div className="mt-4 flex justify-end"><Button type="button" tone="gold" onClick={() => void handleFamilySave()} disabled={familySaving || !familyConfirmed || !familyStudentId || (!familyGroupId && !familyName.trim())}>
              {familySaving ? "A associar…" : "Associar"}
            </Button></div></ModalShell>
            {familyFeedback ? <p className="mt-3 text-xs font-semibold text-emerald-700">{familyFeedback}</p> : null}
            <div className="mt-5 grid gap-3 md:grid-cols-2">
              {familyGroups.map((group) => (
                <div key={group.id} className="rounded-xl border border-border bg-muted p-3">
                  <div className="flex items-center justify-between gap-2">
                    <p className="text-xs font-bold text-foreground">{group.nome}</p>
                    {group.telefone ? <span className="text-xs text-muted-foreground">{group.telefone}</span> : null}
                  </div>
                  <div className="mt-2 space-y-1">
                    {(group.financeiro_agregados_membros ?? []).map((member) => (
                      <div key={member.aluno_id} className="flex items-center justify-between gap-2 text-sm text-foreground/80">
                        <span>{member.alunos?.nome_completo || member.alunos?.nome || "Aluno"}</span>
                        <button type="button" disabled={familySaving} onClick={() => void handleFamilyRemove(group.id, member.aluno_id)} className="font-semibold text-rose-600 hover:text-rose-700">Remover</button>
                      </div>
                    ))}
                    {!group.financeiro_agregados_membros?.length ? <p className="text-xs text-muted-foreground">Sem alunos associados.</p> : null}
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
  );
}
