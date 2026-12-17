"use client";
import { PORTAL_PAGE_INSET } from "@/lib/layout/portal-page";

import { use, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { ArrowLeft, Save, RefreshCw, Calendar, Lock, AlertTriangle, CheckCircle2, Plus, Trash2 } from "lucide-react";
import { CalendarSettingsSkeleton } from "@/components/escola/settings/SettingsLoadingSkeletons";
import { format, parseISO } from "date-fns";
import { useToast, useConfirm } from "@/components/feedback/FeedbackSystem";
import { useEscolaId } from "@/hooks/useEscolaId";
import { fetchPeriodosLetivos } from "@/lib/periodosLetivosClient";
import { ACADEMIC_WORKSPACE_ROUTES as academicRoutes } from "@/lib/academico/academic-workspace-routes";
import { buildContextualPortalHref } from "@/lib/navigation";
import { createClient } from "@/lib/supabaseClient";
import { CalendarDeadlineField } from "@/components/escola/settings/CalendarDeadlineField";
import { CalendarDeadlineConflict, saveCalendarDeadlines } from "@/lib/academico/calendar-deadline-client";
import { ModalShell } from "@/components/ui/ModalShell";
import type { Database } from "~types/supabase";

// --- TYPES ---
type Periodo = {
  id: string;
  ano_letivo_id: string;
  tipo: string;
  numero: number;
  data_inicio: string;
  data_fim: string;
  trava_notas_em?: string | null;
  peso?: number | null;
  offering_id: string | null;
  updated_at: string | null;
};

type EventoTipo = Database['public']['Enums']['tipo_evento_calendario'];

type EventoCalendario = {
  id: string;
  tipo: EventoTipo;
  nome: string;
  data_inicio: string;
  data_fim: string;
  cor_hex?: string | null;
  source_template_id?: string | null;
};

type Props = {
  params: Promise<{ id: string }>;
};

export default function CalendarioConfigPage({ params, academicOnly = false }: Props & { academicOnly?: boolean }) {
  const { id: escolaIdFromParams } = use(params);
  const { escolaId: resolvedSchoolId, escolaSlug } = useEscolaId();
  const escolaUuid = academicOnly ? escolaIdFromParams : resolvedSchoolId;
  const escolaParam = academicOnly ? escolaIdFromParams : escolaSlug || escolaIdFromParams;
  const pathname = usePathname();
  const requestedYear = useSearchParams()?.get("ano_letivo_id") ?? null;
  const base = buildContextualPortalHref(escolaParam, academicOnly ? "/operacoes/configuracoes" : "/admin/configuracoes", pathname);
  const agenda = buildContextualPortalHref(escolaParam, academicRoutes.agenda, pathname);
  const { toast, dismiss, success, error } = useToast();
  const confirm = useConfirm();
  const supabase = useMemo(() => createClient(), []);

  // --- STATE ---
  const [activeTab, setActiveTab] = useState<'trimestres' | 'eventos'>('trimestres');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [conflicted,setConflicted]=useState(false);
  const savingRef=useRef(false);
  const eventRequestRef=useRef<{fingerprint:string;id:string}|null>(null);
  const [periodos, setPeriodos] = useState<Periodo[]>([]);
  const [eventos, setEventos] = useState<EventoCalendario[]>([]);
  const [anoLetivo, setAnoLetivo] = useState<{ id: string; ano: number; ativo: boolean; data_inicio: string; data_fim: string } | null>(null);
  const [originalPeriodos, setOriginalPeriodos] = useState<Periodo[]>([]);
  const requestId = useRef(0);
  const hasDeadlineChanges = periodos.some(p => (p.trava_notas_em ?? null) !== (originalPeriodos.find(o => o.id === p.id)?.trava_notas_em ?? null));
  
  // Modal State
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [newEvent, setNewEvent] = useState({
    nome: "",
    tipo: "FERIADO" as EventoTipo,
    data_inicio: "",
    data_fim: "",
  });

  // --- FETCH ---
  const loadData = async () => {
    if (!escolaUuid) return;
    const request = ++requestId.current;
    setLoading(true);
    setConflicted(false);
    setAnoLetivo(null);
    setPeriodos([]);
    setOriginalPeriodos([]);
    setEventos([]);
    setIsModalOpen(false);
    try {
      const years = supabase.from("anos_letivos").select("id,ano,ativo,data_inicio,data_fim").eq("escola_id", escolaUuid);
      const { data: activeYear, error: yearError } = await (requestedYear ? years.eq("id", requestedYear) : years.eq("ativo", true)).maybeSingle();
      if (yearError) throw yearError;
      if (!activeYear) throw new Error("Não existe um ano lectivo activo.");
      const [json, events] = await Promise.all([
        fetchPeriodosLetivos(escolaParam, activeYear.id),
        supabase.from("calendario_eventos").select("id,tipo,nome,data_inicio,data_fim,cor_hex,source_template_id")
          .eq("escola_id", escolaUuid).eq("ano_letivo_id", activeYear.id)
          .order("data_inicio", { ascending: true }).order("id", { ascending: true }),
      ]);
      if (request !== requestId.current) return;
      if (json.error || !Array.isArray(json.periodos) || json.ano_letivo?.id !== activeYear.id || events.error)
        throw new Error(json.error ?? events.error?.message ?? "O ano lectivo mudou. Actualize a página.");
      const current = json.periodos as Periodo[];
      setAnoLetivo(activeYear);
      setPeriodos(current);
      setOriginalPeriodos(current);
      setEventos((events.data as EventoCalendario[]) || []);
    } catch (e) {
      if (request === requestId.current) error(e instanceof Error ? e.message : "Erro ao carregar o calendário.");
    } finally {
      if (request === requestId.current) setLoading(false);
    }
  };

  useEffect(() => {
    if (escolaUuid) void loadData();
    return () => { requestId.current++; };
  }, [escolaUuid, escolaParam, requestedYear]);

  // The academic lifecycle owns creation, official calendar application and activation.
  const handleSave = async () => {
    if (!anoLetivo?.ativo || !hasDeadlineChanges || savingRef.current || loading || conflicted) return;
    savingRef.current=true;
    setSaving(true);
    const tid = toast({ variant: "syncing", title: "A guardar alterações...", duration: 0 });
    try {
      if (!anoLetivo) throw new Error("Selecione um ano letivo antes de guardar.");
      const edits=periodos.flatMap(periodo=>{
        const original=originalPeriodos.find(o=>o.id===periodo.id);
        if(!original||(periodo.trava_notas_em??null)===(original.trava_notas_em??null))return [];
        return [{id:periodo.id,ano_letivo_id:anoLetivo.id,tipo:periodo.tipo,numero:periodo.numero,
          data_inicio:periodo.data_inicio,data_fim:periodo.data_fim,peso:periodo.peso??null,
          offering_id:original.offering_id??null,expected_updated_at:original.updated_at??null,trava_notas_em:periodo.trava_notas_em??null}];
      });
      await saveCalendarDeadlines(escolaParam, anoLetivo, edits, "Ajuste manual no calendário escolar");
      success("Configurações guardadas.");
      await loadData();
    } catch (err) {
      if(err instanceof CalendarDeadlineConflict)setConflicted(true);
      error(err instanceof Error ? err.message : "Erro ao guardar.");
    } finally {
      dismiss(tid);
      savingRef.current=false;
      setSaving(false);
    }
  };

  const handleCreateEvent = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!anoLetivo?.id || !anoLetivo.ativo || !escolaUuid || loading || saving || savingRef.current || conflicted) return;
    if ((academicOnly || anoLetivo.ano >= 2026) &&
        !["FERIADO", "EVENTO_ESCOLA"].includes(newEvent.tipo)) {
      error("Provas, exames e pausas oficiais são definidos pelo calendário do MED.");
      return;
    }

    savingRef.current=true;
    setSaving(true);
    const request=requestId.current;
    try {
      const fingerprint=JSON.stringify([escolaUuid,anoLetivo.id,newEvent]);
      if(eventRequestRef.current?.fingerprint!==fingerprint)eventRequestRef.current={fingerprint,id:crypto.randomUUID()};
      const result = academicOnly ? await fetch(`/api/escola/${encodeURIComponent(escolaParam)}/admin/calendario/eventos`, {
        method:"POST",headers:{"Content-Type":"application/json"},cache:"no-store",
        body:JSON.stringify({ano_letivo_id:anoLetivo.id,action:"create",event:{id:eventRequestRef.current.id,
          nome:newEvent.nome,tipo:newEvent.tipo,data_inicio:newEvent.data_inicio,data_fim:newEvent.data_fim||newEvent.data_inicio},
          motivo:"Criação de evento no calendário escolar"}),
      }).then(async response=>{const json=await response.json().catch(()=>null);
        if(!response.ok||json?.ok!==true){setConflicted(true);throw new Error(json?.error??"Actualize o calendário para verificar se o evento foi guardado.");}
        return {data:json.event,error:null};}) : await supabase
        .from('calendario_eventos')
        .insert({
          escola_id: escolaUuid,
          ano_letivo_id: anoLetivo.id,
          nome: newEvent.nome,
          tipo: newEvent.tipo,
          data_inicio: newEvent.data_inicio,
          data_fim: newEvent.data_fim || newEvent.data_inicio,
        })
        .select()
        .single();
      const {data,error:err}=result;
      if (err) throw err;
      if(request!==requestId.current)return;
      eventRequestRef.current=null;
      setEventos(prev => [...prev.filter(event=>event.id!==data.id), data as EventoCalendario].sort((a, b) => a.data_inicio.localeCompare(b.data_inicio)));
      setIsModalOpen(false);
      setNewEvent({ nome: "", tipo: "FERIADO", data_inicio: "", data_fim: "" });
      success("Evento criado com sucesso.");
    } catch (err: any) {
      if(academicOnly)setConflicted(true);
      if(request===requestId.current)error(err.message);
    } finally {
      savingRef.current=false;
      setSaving(false);
    }
  };

  const removeEvento = async (id: string) => {
    if (!anoLetivo?.ativo || !escolaUuid || loading || saving || savingRef.current || conflicted) return;
    const selected = eventos.find((event) => event.id === id);
    if (anoLetivo?.ano && anoLetivo.ano >= 2026 && selected?.source_template_id) {
      error("Este evento pertence ao calendário oficial e não pode ser removido.");
      return;
    }
    const request = requestId.current;
    const ok = await confirm({
      title: "Remover evento",
      message: "Tem certeza que deseja remover este evento do calendário?",
      confirmLabel: "Remover",
      variant: "danger",
    });
    if (!ok || request !== requestId.current || !selected || savingRef.current) return;
    savingRef.current=true;
    setSaving(true);
    try {
      const result = academicOnly ? await fetch(`/api/escola/${encodeURIComponent(escolaParam)}/admin/calendario/eventos`, {
        method:"POST",headers:{"Content-Type":"application/json"},cache:"no-store",
        body:JSON.stringify({ano_letivo_id:anoLetivo.id,action:"delete",event:{id:selected.id,nome:selected.nome,
          tipo:selected.tipo,data_inicio:selected.data_inicio,data_fim:selected.data_fim},motivo:"Remoção de evento do calendário escolar"}),
      }).then(async response=>{const json=await response.json().catch(()=>null);
        if(!response.ok||json?.ok!==true){setConflicted(true);throw new Error(json?.error??"Actualize o calendário para verificar a remoção.");}
        return {error:null};}) : await supabase
        .from('calendario_eventos')
        .delete()
        .eq('id', id).eq('escola_id', escolaUuid).eq('ano_letivo_id', anoLetivo.id).select('id').single();
      const {error:err}=result;
      if (err) throw err;

      if(request!==requestId.current)return;
      setEventos(prev => prev.filter(e => e.id !== id));
      success("Evento removido.");
    } catch (err: any) {
      if(academicOnly)setConflicted(true);
      if(request===requestId.current)error(err.message);
    } finally {savingRef.current=false;setSaving(false);}
  };

  const pesoTotal = useMemo(() => periodos.reduce((sum, p) => sum + (Number(p.peso) || 0), 0), [periodos]);
  const isPesoValido = pesoTotal === 100;

  return (
    <div className="min-h-screen bg-muted text-left">
      <div className={`${PORTAL_PAGE_INSET} space-y-8`}>
        
        {/* HEADER */}
        <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <Link href={base} className="group inline-flex items-center gap-1 text-xs font-semibold uppercase tracking-wider text-muted-foreground hover:text-foreground transition-colors">
              <ArrowLeft className="h-3 w-3 transition-transform group-hover:-translate-x-1" />
              Voltar às configurações
            </Link>
            <h1 className="mt-2 text-2xl font-bold tracking-tight text-foreground">Calendário e prazos</h1>
            <Link href={agenda + (requestedYear ? "?ano_letivo_id=" + encodeURIComponent(requestedYear) : "")} className="mt-1 inline-flex items-center gap-2 text-sm font-semibold text-muted-foreground hover:underline"><Calendar className="h-4 w-4" /> Abrir agenda escolar</Link>
          </div>

          {activeTab === "trimestres" && <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={handleSave}
              disabled={loading || saving || conflicted || !anoLetivo?.ativo || !hasDeadlineChanges}
              className="inline-flex items-center gap-2 rounded-xl bg-klasse-gold px-6 py-2.5 text-sm font-bold text-klasse-gold-900 shadow-sm transition-all hover:brightness-95 disabled:opacity-70"
            >
              {saving ? <RefreshCw className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
              {saving ? "A guardar..." : "Guardar prazos de lançamento de notas"}
            </button>
          </div>}
        </div>

        {/* ACTIVE YEAR & TABS */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-border">
          <div className="flex">
            <button 
              onClick={() => setActiveTab('trimestres')}
              className={`px-6 py-3 text-sm font-medium transition-colors border-b-2 ${activeTab === 'trimestres' ? 'border-amber text-amber' : 'border-transparent text-muted-foreground hover:text-foreground'}`}
            >
              Trimestres e prazos
            </button>
            <button 
              onClick={() => setActiveTab('eventos')}
              className={`px-6 py-3 text-sm font-medium transition-colors border-b-2 ${activeTab === 'eventos' ? 'border-amber text-amber' : 'border-transparent text-muted-foreground hover:text-foreground'}`}
            >
              Eventos escolares
            </button>
          </div>

          <div className="pb-2 sm:pb-0 sm:pr-2 text-sm">
            {anoLetivo && <span className="font-semibold text-foreground">
              Ano lectivo {anoLetivo.ano}/{anoLetivo.ano + 1} · {anoLetivo.ativo ? "Activo" : "Consulta"}
            </span>}
          </div>
        </div>

        <section className="rounded-xl border border-border bg-card p-4">
          <p className="flex items-center gap-2 text-sm font-semibold text-foreground"><Lock className="h-4 w-4" /> Calendário oficial</p>
          <p className="mt-1 text-xs text-muted-foreground">Datas oficiais fixas. Prazos de notas e eventos da escola editáveis no ano activo.</p>
        </section>

        {conflicted && <div role="alert" className="flex flex-wrap items-center gap-3 rounded-xl border border-border bg-card p-4"><p className="text-sm">O calendário foi alterado. Actualize para consultar os prazos actuais.</p><button type="button" className="rounded-xl border border-border px-3 py-2 text-sm" onClick={()=>void loadData()}>Actualizar calendário</button></div>}
        {loading ? (
          <CalendarSettingsSkeleton tab={activeTab} />
        ) : (
          <div className="space-y-6">
            
            {activeTab === 'trimestres' && (
              <div className="space-y-6">
                {/* DATAS MACRO DO ANO */}
                <div className="rounded-xl border border-border bg-card p-6 shadow-sm">
                  <h3 className="text-sm font-bold text-foreground mb-4 flex items-center gap-2">
                    <Calendar className="h-4 w-4 text-amber" />
                    Duração do ano lectivo
                  </h3>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-6 text-left">
                    <div>
                      <label className="text-[10px] font-bold text-muted-foreground uppercase mb-1 block text-left">Início Oficial</label>
                      <p className="text-sm font-semibold text-foreground">{(anoLetivo?.data_inicio || "") ? format(parseISO(anoLetivo?.data_inicio || ""), "dd/MM/yyyy") : "—"}</p>
                    </div>
                    <div>
                      <label className="text-[10px] font-bold text-muted-foreground uppercase mb-1 block text-left">Término Oficial</label>
                      <p className="text-sm font-semibold text-foreground">{(anoLetivo?.data_fim || "") ? format(parseISO(anoLetivo?.data_fim || ""), "dd/MM/yyyy") : "—"}</p>
                    </div>
                  </div>
                </div>

                {/* LISTA DE TRIMESTRES */}
                <div className="rounded-xl border border-border bg-card shadow-sm overflow-hidden">
                  <div className="bg-muted/50 px-6 py-4 flex justify-between items-center border-b border-border">
                    <div className="flex items-center gap-3">
                      <h3 className="text-sm font-semibold text-foreground">
                        Trimestres oficiais
                      </h3>
                      {anoLetivo?.ativo ? (
                        <span className="flex items-center gap-1 text-[10px] bg-green-100 text-green-700 px-2 py-0.5 rounded-full font-bold uppercase tracking-wider">
                          <CheckCircle2 className="h-3 w-3" /> Ativo
                        </span>
                      ) : (
                        <span className="text-xs text-muted-foreground">Consulta</span>
                      )}
                    </div>
                    <div className={`flex items-center gap-2 rounded-full px-3 py-1 text-xs font-medium border ${isPesoValido ? "border-green-200 bg-green-50 text-green-700" : "border-amber-200 bg-amber-50 text-amber-700"}`}>
                      {isPesoValido ? <CheckCircle2 className="h-3 w-3" /> : <AlertTriangle className="h-3 w-3" />}
                      <span>Peso Total: {pesoTotal}%</span>
                    </div>
                  </div>
                  <div className="divide-y divide-border text-left">
                    {periodos.length === 0 ? (
                      <div className="px-6 py-10 text-center text-muted-foreground italic text-sm">
                        Nenhum trimestre configurado para este ano.
                      </div>
                    ) : periodos.map((p) => (
                      <div key={p.id} className="grid grid-cols-1 md:grid-cols-12 gap-6 px-6 py-6 items-end hover:bg-muted/50 transition-colors text-left">
                        <div className="md:col-span-2">
                          <div className="flex items-center gap-3">
                            <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-muted text-sm font-bold text-muted-foreground">{p.numero}º</span>
                            <p className="font-bold text-foreground">{p.tipo}</p>
                          </div>
                        </div>
                        
                        <div className="md:col-span-2">
                          <label className="text-[10px] font-bold text-muted-foreground uppercase mb-1 block">Início</label>
                          <p className="text-sm font-semibold text-foreground">{(p.data_inicio) ? format(parseISO(p.data_inicio), "dd/MM/yyyy") : "—"}</p>
                        </div>

                        <div className="md:col-span-2">
                          <label className="text-[10px] font-bold text-muted-foreground uppercase mb-1 block">Fim</label>
                          <p className="text-sm font-semibold text-foreground">{(p.data_fim) ? format(parseISO(p.data_fim), "dd/MM/yyyy") : "—"}</p>
                        </div>

                        <div className="md:col-span-2">
                          <label className="text-[10px] font-bold text-muted-foreground uppercase mb-1 block">Peso na Nota</label>
                          <p className="text-sm font-semibold text-foreground">{p.peso == null ? "—" : `${p.peso}%`}</p>
                        </div>
                        <div className="md:col-span-4">
                          <CalendarDeadlineField value={p.trava_notas_em} disabled={!anoLetivo?.ativo || saving || loading || conflicted}
                            onChange={value=>setPeriodos(prev=>prev.map(item=>item.id===p.id?{...item,trava_notas_em:value}:item))}/>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            )}

            {activeTab === 'eventos' && (
              <div className="space-y-4">
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  {eventos.map((ev) => (
                    <div key={ev.id} className="group relative rounded-xl border border-border bg-card p-4 hover:border-amber/30 transition-all text-left">
                      <div className="flex justify-between items-start">
                        <div className="flex gap-3">
                          <div className={`mt-1 h-2 w-2 rounded-full ${ev.tipo === 'FERIADO' ? 'bg-red-400' : ev.tipo === 'PAUSA_PEDAGOGICA' ? 'bg-blue-400' : ev.tipo === 'PROVA_TRIMESTRAL' ? 'bg-amber-400' : 'bg-muted'}`} />
                          <div>
                            <p className="font-bold text-foreground text-sm">{ev.nome}</p>
                            <p className="text-xs text-muted-foreground mt-1">
                              {format(parseISO(ev.data_inicio), 'dd/MM/yyyy')} 
                              {ev.data_inicio !== ev.data_fim && ` — ${format(parseISO(ev.data_fim), 'dd/MM/yyyy')}`}
                            </p>
                            <span className="mt-2 inline-block rounded-full bg-muted px-2 py-0.5 text-[9px] font-bold text-muted-foreground uppercase">{ev.tipo.replace('_', ' ')}</span>
                          </div>
                        </div>
                        <button 
                          onClick={() => removeEvento(ev.id)}
                          disabled={!anoLetivo?.ativo || saving || loading || Boolean(ev.source_template_id)}
                          className="text-muted-foreground hover:text-red-500 transition-colors opacity-0 group-hover:opacity-100"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </div>
                    </div>
                  ))}
                  
                  {/* BOTÕES DE ACÇÃO EM GRID */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 md:col-span-2">
                    <button 
                      onClick={() => setIsModalOpen(true)}
                      disabled={!anoLetivo?.ativo || saving || loading || conflicted}
                      className="flex flex-col items-center justify-center rounded-xl border-2 border-dashed border-border p-6 text-muted-foreground hover:border-amber hover:text-amber transition-all"
                    >
                      <Plus className="h-6 w-6 mb-2" />
                      <span className="text-xs font-bold uppercase tracking-widest">Adicionar Evento</span>
                    </button>

                  </div>
                </div>
              </div>
            )}

          </div>
        )}
      </div>

      {/* MODAL: CRIAR EVENTO */}
      <ModalShell
        open={isModalOpen}
        onClose={() => setIsModalOpen(false)}
        title="Novo Evento de Calendário"
        description="Adicione feriados, pausas ou datas especiais da escola."
      >
        <form onSubmit={handleCreateEvent} className="space-y-5">
          <div className="space-y-4">
            <div>
              <label className="text-xs font-bold text-muted-foreground uppercase mb-1.5 block">Nome do Evento</label>
              <input 
                type="text" 
                required
                className="w-full rounded-xl border-border focus:border-amber focus:ring-amber"
                placeholder="Ex: Dia do Patrono, Festa da Escola..."
                value={newEvent.nome}
                onChange={e => setNewEvent(prev => ({ ...prev, nome: e.target.value }))}
              />
            </div>

            <div className="grid grid-cols-2 gap-4">
              <div>
                <label className="text-xs font-bold text-muted-foreground uppercase mb-1.5 block">Tipo</label>
                <select 
                  className="w-full rounded-xl border-border focus:border-amber focus:ring-amber"
                  value={newEvent.tipo}
                  onChange={e => setNewEvent(prev => ({ ...prev, tipo: e.target.value as EventoTipo }))}
                >
                  <option value="FERIADO">Feriado</option>
                  <option value="PAUSA_PEDAGOGICA" disabled={academicOnly || (anoLetivo?.ano ?? 0) >= 2026}>Pausa Pedagógica</option>
                  <option value="PROVA_TRIMESTRAL" disabled={academicOnly || (anoLetivo?.ano ?? 0) >= 2026}>Época de Provas</option>
                  <option value="EXAME_NACIONAL" disabled={academicOnly || (anoLetivo?.ano ?? 0) >= 2026}>Exame Nacional</option>
                  <option value="EVENTO_ESCOLA">Outro Evento da Escola</option>
                </select>
              </div>
              <div />
            </div>

            <div className="grid grid-cols-2 gap-4">
              <div>
                <label className="text-xs font-bold text-muted-foreground uppercase mb-1.5 block">Data Início</label>
                <input 
                  type="date" 
                  required
                  className="w-full rounded-xl border-border focus:border-amber focus:ring-amber"
                  value={newEvent.data_inicio}
                  onChange={e => setNewEvent(prev => ({ ...prev, data_inicio: e.target.value }))}
                />
              </div>
              <div>
                <label className="text-xs font-bold text-muted-foreground uppercase mb-1.5 block">Data Fim (Opcional)</label>
                <input 
                  type="date" 
                  className="w-full rounded-xl border-border focus:border-amber focus:ring-amber"
                  value={newEvent.data_fim}
                  onChange={e => setNewEvent(prev => ({ ...prev, data_fim: e.target.value }))}
                />
              </div>
            </div>
          </div>

          <div className="flex justify-end gap-3 pt-2">
            <button
              type="button"
              onClick={() => setIsModalOpen(false)}
              className="px-6 py-2.5 text-sm font-bold text-muted-foreground hover:text-foreground transition-colors"
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={saving}
              className="rounded-xl bg-klasse-gold px-8 py-2.5 text-sm font-bold text-klasse-gold-900 shadow-sm transition-all hover:brightness-95 disabled:opacity-70"
            >
              {saving ? "A criar..." : "Criar Evento"}
            </button>
          </div>
        </form>
      </ModalShell>
    </div>
  );
}
