"use client";

import { useState, useMemo, useEffect, useRef } from "react";
import { 
  Users, 
  Search, 
  Filter, 
  Check, 
  X, 
  Key, 
  Lock, 
  Unlock, 
  RefreshCw, 
  MoreHorizontal,
  AlertCircle,
  Loader2,
  ShieldAlert,
  Calendar,
  Clock,
  Printer,
  Mail,
  MessageSquare,
  ChevronRight,
  UserCheck,
  UserMinus,
  AlertTriangle
} from "lucide-react";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/Card";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { Select } from "@/components/ui/Select";
import { Badge } from "@/components/ui/Badge";
import { useGestaoAcessos, AlunoAcesso } from "@/hooks/useGestaoAcessos";
import { useLimitesPlano } from "@/hooks/useLimitesPlano";
import { useTurmas } from "@/hooks/useTurmas";
import { format } from "date-fns";
import { ptBR } from "date-fns/locale";
import { createClient } from "@/lib/supabaseClient";
import { printStudentAccessCredentials } from "@/lib/client/student-access-print";

type Props = {
  escolaId: string;
  initialAlunoId?: string | null;
};

type TabType = "pendentes" | "ativos" | "bloqueados";

export function AcessoPortalManager({ escolaId, initialAlunoId = null }: Props) {
  const supabase = createClient();
  const [activeTab, setActiveTab] = useState<TabType>("pendentes");
  const [search, setSearch] = useState("");
  const [turmaId, setTurmaId] = useState<string>("");
  const [selecionados, setSelecionados] = useState<string[]>([]);
  
  const { items, loading, error, refetch } = useGestaoAcessos({ 
    escolaId, 
    tab: activeTab, 
    search, 
    turmaId: turmaId || null 
  });

  const { licencasUsadas, licencasTotais, loading: loadingLimites } = useLimitesPlano(escolaId);
  const { turmas } = useTurmas(escolaId);

  const [portalEnabled, setPortalEnabled] = useState<boolean | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const actionInFlight = useRef(false);
  const [actionMessage, setActionMessage] = useState<{ type: 'success' | 'error', text: string } | null>(null);
  const [liberados, setLiberados] = useState<any[]>([]);

  // Carregar config da escola
  useEffect(() => {
    async function fetchConfig() {
      const { data } = await supabase
        .from("escolas")
        .select("aluno_portal_enabled")
        .eq("id", escolaId)
        .maybeSingle();
      if (data) setPortalEnabled(!!data.aluno_portal_enabled);
    }
    fetchConfig();
  }, [escolaId]);

  const licencasDisponiveis =
    licencasTotais === null ? Number.POSITIVE_INFINITY : Math.max(0, licencasTotais - licencasUsadas);
  const licencasTotaisLabel = licencasTotais === null ? "Ilimitado" : String(licencasTotais);
  const licencasDisponiveisLabel =
    licencasTotais === null ? "∞" : String(Math.max(0, licencasTotais - licencasUsadas));

  // Limpar seleção ao trocar de aba
  useEffect(() => {
    setSelecionados([]);
    setLiberados([]);
    setActionMessage(null);
  }, [activeTab, escolaId]);

  useEffect(() => {
    if (activeTab !== "pendentes" || !initialAlunoId || loading) return;
    if (items.some((aluno) => aluno.id === initialAlunoId)) {
      setSelecionados((current) => current.includes(initialAlunoId) ? current : [...current, initialAlunoId]);
      setActionMessage({ type: "success", text: "Aluno selecionado. Escolha 'Gerar credenciais' para liberar o portal." });
    }
  }, [activeTab, initialAlunoId, items, loading]);

  const toggleSelecionar = (id: string) => {
    setSelecionados((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  };

  const selecionarTodos = () => {
    if (activeTab === "pendentes") {
      const limiteSeguro = [...items.filter(a => a.acesso_liberado), ...items.filter(a => !a.acesso_liberado).slice(0, licencasDisponiveis)];
      setSelecionados(limiteSeguro.map((a) => a.id));
    } else {
      setSelecionados(items.map((a) => a.id));
    }
  };

  const limparSelecao = () => setSelecionados([]);

  const [showBlockModal, setShowBlockModal] = useState(false);
  const [blockReason, setBlockReason] = useState("");
  const [showDistributionModal, setShowDistributionModal] = useState(false);
  const [selectedChannel, setSelectedChannel] = useState<'digital' | 'whatsapp' | 'email' | 'print'>('digital');

  const handleAction = async (action: 'gerar' | 'bloquear' | 'restaurar' | 'reset-senha' | 'pedir-alteracao-senha', targetIds = selecionados) => {
    if (actionInFlight.current || targetIds.length === 0) return;
    if (action === 'reset-senha' || action === 'pedir-alteracao-senha') {
      const selected = items.filter(aluno => targetIds.includes(aluno.id) && aluno.conta_provisionada && !aluno.acesso_bloqueado && !aluno.inadimplente);
      if (selected.length !== targetIds.length || targetIds.length > 50) {
        setActionMessage({type: 'error', text: 'Seleccione até 50 contas liberadas e não bloqueadas.'});
        return;
      }
      const target = selected.length === 1 ? selected[0].nome + ' (Proc. ' + selected[0].numero_processo + ')' : selected.length + ' alunos';
      if (!window.confirm(action === 'reset-senha' ? 'Redefinir a senha de ' + target + '? A senha anterior deixará de funcionar. Serão emitidas novas credenciais temporárias para impressão.' : 'Pedir a ' + target + ' para alterar a senha no próximo acesso? A senha actual não muda agora. As sessões abertas serão terminadas.')) return;
    }
    
    if (action === 'bloquear' && !showBlockModal) {
      setShowBlockModal(true);
      return;
    }

    if (action === 'gerar' && !showDistributionModal) {
      setShowDistributionModal(true);
      return;
    }

    actionInFlight.current = true;
    setSubmitting(true);
    setActionMessage(null);
    setLiberados([]);
    if (action === 'bloquear') setShowBlockModal(false);
    if (action === 'gerar') setShowDistributionModal(false);

    try {
      let res;
      if (action === 'gerar') {
        if (items.filter(a => selecionados.includes(a.id) && !a.acesso_liberado).length > licencasDisponiveis) {
          throw new Error("A seleção excede o limite do seu plano atual.");
        }
        res = await fetch('/api/secretaria/alunos/liberar-acesso', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ 
            escolaId, 
            alunoIds: targetIds,
            canal: selectedChannel, 
            gerarCredenciais: true 
          }),
        });
      } else {
        res = await fetch('/api/secretaria/alunos/gerir-acesso', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ 
            escolaId, 
            alunoIds: targetIds,
            action,
            motivo: action === 'bloquear' ? blockReason : undefined
          }),
        });
      }

      const json = await res.json().catch(() => null);
      const hasReleaseResults = (action === 'gerar' && Array.isArray(json?.detalhes)) || (['reset-senha', 'pedir-alteracao-senha'].includes(action) && Array.isArray(json?.resultados));
      if ((!res.ok || !json?.ok) && !hasReleaseResults) {
        if (action === 'bloquear' || action === 'restaurar') {
          // A scoped batch may have affected some rows, even when the request fails.
          limparSelecao();
          refetch();
        }
        throw new Error(json?.error || 'Falha ao processar ação');
      }

      if (action === 'gerar') {
        const detalhes = Array.isArray(json.detalhes) ? json.detalhes : [];
        setLiberados(detalhes.filter((item: any) => item.login && item.senha && ['activated', 'already_activated'].includes(item.status)));
        const ready = detalhes.filter((item: any) => item.delivery_status === 'ready_to_print').length;
        const queued = detalhes.filter((item: any) => item.delivery_status === 'queued').length;
        const accepted = detalhes.filter((item: any) => item.delivery_status === 'invitation_sent').length;
        const needsReset = detalhes.filter((item: any) => item.delivery_status === 'requires_password_reset').length;
        const failed = detalhes.filter((item: any) => ['activation_failed', 'not_eligible'].includes(item.status) || item.delivery_status === 'delivery_failed').length;
        const summary = [`${json.liberados ?? 0} acesso(s) liberado(s).`, ready ? `${ready} pronto(s) para imprimir.` : '', queued ? `${queued} convite(s) em fila (WhatsApp: ${detalhes.filter((item: any) => item.delivery_status === "queued" && item.canal === "whatsapp").length}, e-mail: ${detalhes.filter((item: any) => item.delivery_status === "queued" && item.canal === "email").length}). Aguardam activação.` : '', accepted ? `${accepted} convite(s) já enviado(s).` : '', needsReset ? `${needsReset} conta(s) já existente(s): use Redefinir senha se necessário.` : '', failed ? `${failed} operação(ões) não concluída(s). ${selectedChannel === "print" ? "Não foi possível preparar todas as credenciais. Verifique o estado do aluno e, se a conta já existir, utilize Redefinir senha." : "Verifique o contacto do aluno ou encarregado para envio remoto, ou utilize impressão."}` : '', Array.isArray(json.channelErrors) && json.channelErrors.length ? `Não foi possível preparar: ${json.channelErrors.map((channel: string) => channel === 'email' ? 'e-mail' : 'WhatsApp').join(', ')}.` : ''].filter(Boolean).join(' ');
        setActionMessage({ type: json.ok ? 'success' : 'error', text: summary });
      } else if (action === 'pedir-alteracao-senha') {
        const results = Array.isArray(json?.resultados) ? json.resultados : [];
        const done = results.filter((item: any) => item.status === 'success').length;
        const failed = targetIds.length - done;
        setActionMessage({ type: failed ? 'error' : 'success', text: `${done} aluno(s) terão de alterar a senha no próximo acesso.${failed ? ` Não foi possível alterar ${failed} conta(s).` : ''}` });
      } else if (action === 'reset-senha') {
        const credenciais = Array.isArray(json.resultados)
          ? json.resultados
              .filter((resultado: any) => resultado.status === 'success' && resultado.data?.senha)
              .map((resultado: any) => ({
                id: resultado.id,
                nome: items.find((aluno) => aluno.id === resultado.id)?.nome ?? 'Aluno',
                login: resultado.data.login,
                senha: resultado.data.senha,
                status: resultado.status,
              }))
          : [];
        setLiberados(credenciais);
        const failed = (Array.isArray(json.resultados) ? json.resultados.length : targetIds.length) - credenciais.length;
        setActionMessage({ type: failed ? 'error' : 'success', text: String(credenciais.length) + ' credencial(is) pronta(s) para imprimir.' + (failed ? ' ' + failed + ' conta(s) não redefinida(s).' : '') });
      } else {
        setActionMessage({ type: 'success', text: "Ação executada com sucesso." });
      }
      
      setBlockReason("");
      limparSelecao();
      refetch();
    } catch (e: any) {
      setActionMessage({ type: 'error', text: e.message || 'Erro ao processar' });
    } finally {
      actionInFlight.current = false;
      setSubmitting(false);
    }
  };

  const isOverLimit = activeTab === "pendentes" && items.filter(a => selecionados.includes(a.id) && !a.acesso_liberado).length > licencasDisponiveis;

  return (
    <div className="space-y-6">
      {portalEnabled === false && (
        <div className="bg-amber-50 border border-amber-200 rounded-2xl p-4 flex items-start gap-3 animate-in fade-in slide-in-from-top-2">
          <AlertTriangle className="w-5 h-5 text-amber-600 shrink-0 mt-0.5" />
          <div>
            <h4 className="text-sm font-bold text-amber-900">Portal do Aluno Desativado</h4>
            <p className="text-xs text-amber-700 mt-1">
              O acesso ao portal está desabilitado para esta escola. Para liberar acessos e permitir login de alunos, 
              é necessário ativar o Portal do Aluno nas <strong>Configurações Globais</strong> da escola.
            </p>
          </div>
        </div>
      )}

      {/* Header & Estatísticas */}
      <Card className="rounded-xl shadow-sm border-border overflow-hidden">
        <div className="bg-muted/50 border-b border-border p-6 flex flex-row items-center justify-between">
          <div>
            <CardTitle className="flex items-center gap-2 text-klasse-green dark:text-klasse-green-300">
              <Users className="w-6 h-6" />
              Gestor de Acessos ao Portal
            </CardTitle>
            <p className="text-sm text-muted-foreground mt-1 font-sora">
              Controle o ciclo de vida das contas dos alunos e distribuição de credenciais.
            </p>
          </div>
          
          {!loadingLimites && (
            <div className="flex flex-col items-end rounded-xl border border-border bg-card px-5 py-3 shadow-sm">
              <span className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground mb-1">Licenças Disponíveis</span>
              <div className="flex items-baseline gap-1">
                <span className={`text-2xl font-bold ${licencasTotais !== null && licencasDisponiveis <= 5 ? 'text-rose-600' : 'text-klasse-gold-700 dark:text-klasse-gold-300'}`}>
                  {licencasDisponiveisLabel}
                </span>
                <span className="text-sm text-muted-foreground font-medium">/ {licencasTotaisLabel}</span>
              </div>
              <div className="w-full bg-muted h-1.5 rounded-full mt-2 overflow-hidden">
                <div 
                  className="bg-klasse-gold h-full transition-all duration-500"
                  style={{ width: `${licencasTotais ? (licencasUsadas / licencasTotais) * 100 : 0}%` }}
                />
              </div>
              <span className="mt-1.5 text-[10px] text-muted-foreground font-medium">Usadas: {licencasUsadas}</span>
            </div>
          )}
        </div>

        <CardContent className="p-0">
          <Tabs value={activeTab} onValueChange={(v) => { if (!actionInFlight.current) setActiveTab(v as TabType); }} className="w-full">
            <div className="px-6 pt-4 border-b border-border">
              <TabsList className="bg-transparent h-auto p-0 gap-6 w-full justify-start border-none">
                <TabsTrigger 
                  value="pendentes" 
                  className="px-0 py-3 rounded-none border-b-2 border-transparent data-[state=active]:border-klasse-gold data-[state=active]:bg-transparent data-[state=active]:text-klasse-gold-700 dark:data-[state=active]:text-klasse-gold-300 data-[state=active]:shadow-none font-bold text-muted-foreground"
                >
                  Pendentes
                </TabsTrigger>
                <TabsTrigger 
                  value="ativos" 
                  className="px-0 py-3 rounded-none border-b-2 border-transparent data-[state=active]:border-klasse-gold data-[state=active]:bg-transparent data-[state=active]:text-klasse-gold-700 dark:data-[state=active]:text-klasse-gold-300 data-[state=active]:shadow-none font-bold text-muted-foreground"
                >
                  Acesso liberado
                </TabsTrigger>
                <TabsTrigger 
                  value="bloqueados" 
                  className="px-0 py-3 rounded-none border-b-2 border-transparent data-[state=active]:border-klasse-gold data-[state=active]:bg-transparent data-[state=active]:text-klasse-gold-700 dark:data-[state=active]:text-klasse-gold-300 data-[state=active]:shadow-none font-bold text-muted-foreground"
                >
                  Bloqueados
                </TabsTrigger>
              </TabsList>
            </div>

            {/* Filtros */}
            <div className="p-6 grid grid-cols-1 md:grid-cols-3 gap-4 bg-muted/30">
              <div className="relative">
                <Search className="absolute left-3 top-[42px] w-4 h-4 text-muted-foreground" />
                <Input 
                  label="Pesquisar"
                  placeholder="Nome ou processo..." 
                  className="pl-10 rounded-xl border-border"
                  value={search}
                  disabled={submitting}
                  onChange={(e) => { setSelecionados([]); setSearch(e.target.value); }}
                />
              </div>
              <Select 
                value={turmaId}
                disabled={submitting}
                onChange={(e) => { setSelecionados([]); setTurmaId(e.target.value); }}
                className="rounded-xl border-border"
                options={[
                  { value: "", label: "Todas as Turmas" },
                  ...(turmas?.map(t => ({ value: t.id, label: `${t.nome} (${t.turma_codigo})` })) || [])
                ]}
              />
              <div className="flex items-center gap-2">
                 <Button variant="outline" className="rounded-xl flex-1" onClick={selecionarTodos}>
                   Selecionar Todos
                 </Button>
                 {selecionados.length > 0 && (
                   <Button variant="ghost" className="rounded-xl text-muted-foreground" onClick={limparSelecao}>
                     Limpar ({selecionados.length})
                   </Button>
                 )}
              </div>
            </div>

            <div className="px-6 pb-24 min-h-[400px]">
              {/* Alertas */}
              {actionMessage && (
                <div className={`flex items-center gap-3 p-4 rounded-xl border mb-6 ${
                  actionMessage.type === 'success' 
                    ? 'text-emerald-700 bg-emerald-50 border-emerald-200' 
                    : 'text-rose-700 bg-rose-50 border-rose-200'
                }`}>
                  {actionMessage.type === 'success' ? <Check className="w-5 h-5" /> : <AlertCircle className="w-5 h-5" />}
                  <span className="text-sm font-semibold">{actionMessage.text}</span>
                  <button onClick={() => setActionMessage(null)} className="ml-auto">
                    <X className="w-4 h-4" />
                  </button>
                </div>
              )}

              {isOverLimit && (
                <div className="flex items-center gap-3 p-4 rounded-xl border border-amber-200 bg-amber-50 text-amber-700 mb-6">
                  <ShieldAlert className="w-5 h-5" />
                  <span className="text-sm font-semibold">
                    Atenção: Seleccionou mais novas licenças do que o seu plano permite ({licencasDisponiveisLabel}).
                  </span>
                </div>
              )}

              {/* Lista de Alunos */}
              {loading ? (
                <div className="flex flex-col items-center justify-center py-20 gap-3 text-muted-foreground">
                  <Loader2 className="w-8 h-8 animate-spin text-klasse-gold-700 dark:text-klasse-gold-300" />
                  <p className="text-sm font-medium">Carregando alunos...</p>
                </div>
              ) : error ? (
                <p role="alert" className="py-8 text-sm text-rose-600">Não foi possível consultar os acessos. <button className="underline" onClick={refetch}>Tentar novamente</button></p>
              ) : items.length === 0 ? (
                <div className="flex flex-col items-center justify-center py-20 text-muted-foreground">
                  <div className="bg-muted p-4 rounded-full mb-4">
                    <Users className="w-10 h-10 text-muted-foreground" />
                  </div>
                  <p className="text-sm font-medium">Nenhum aluno encontrado nesta aba.</p>
                </div>
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4 py-4">
                  {items.map((aluno) => {
                    const isActive = selecionados.includes(aluno.id);
                    return (
                      <div
                        key={aluno.id}
                        onClick={() => { if (!actionInFlight.current) toggleSelecionar(aluno.id); }}
                        className={`group relative flex flex-col p-4 rounded-2xl border transition-all cursor-pointer ${
                          isActive 
                            ? 'border-klasse-gold bg-card ring-2 ring-klasse-gold/10 shadow-md'
                            : 'border-border bg-card hover:border-border hover:shadow-sm'
                        }`}
                      >
                        <div className="flex items-start justify-between gap-3 mb-3">
                          <div className="flex-1 min-w-0">
                            <h3 className="font-bold text-foreground truncate">{aluno.nome}</h3>
                            <p className="text-xs text-muted-foreground font-medium">Proc: {aluno.numero_processo || '—'}</p>
                          </div>
                          <div className={`w-5 h-5 rounded-full border flex items-center justify-center transition-colors ${
                            isActive ? 'bg-klasse-gold border-klasse-gold' : 'border-border group-hover:border-klasse-gold'
                          }`}>
                            {isActive && <Check className="w-3 h-3 text-klasse-gold-900 stroke-[3px]" />}
                          </div>
                        </div>

                        <div className="space-y-2">
                          <Badge variant="outline" className="rounded-full text-xs">
                            {aluno.conta_provisionada ? 'Conta criada' : aluno.acesso_liberado ? 'Conta por confirmar' : 'Acesso por liberar'}
                          </Badge>
                          {activeTab === 'pendentes' && (
                            <div className="flex items-center gap-2 text-[10px] text-muted-foreground bg-muted px-2 py-1 rounded-lg w-fit">
                              <Calendar className="w-3 h-3" />
                              Criado em: {aluno.created_at ? format(new Date(aluno.created_at), "dd/MM/yyyy") : '—'}
                            </div>
                          )}

                          {activeTab === 'ativos' && (
                            <>
                              <div className="flex items-center gap-2 text-[10px] text-muted-foreground bg-muted px-2 py-1 rounded-lg w-fit">
                                <Clock className="w-3 h-3" />
                                {aluno.first_login_state === 'signed_in' && aluno.last_login
                                  ? 'Último login: ' + format(new Date(aluno.last_login), "dd/MM/yyyy HH:mm")
                                  : aluno.first_login_state === 'not_signed_in' ? 'Primeiro login pendente' : 'Último acesso indisponível'}
                              </div>
                              {aluno.data_ativacao && (
                                <div className="flex items-center gap-2 text-[10px] text-muted-foreground mt-1 ml-1">
                                  <UserCheck className="w-3 h-3 text-emerald-500" />
                                  Ativado em: {format(new Date(aluno.data_ativacao), "dd/MM/yyyy")}
                                </div>
                              )}
                              {aluno.conta_provisionada && !aluno.acesso_bloqueado && !aluno.inadimplente && (
                                <Button variant="outline" size="sm" className="w-full rounded-xl"
                                  disabled={submitting || portalEnabled !== true}
                                  onClick={(event) => { event.stopPropagation(); void handleAction('reset-senha', [aluno.id]); }}>
                                  <Key className="w-4 h-4 mr-2" /> Redefinir senha e imprimir
                                </Button>
                              )}
                              {aluno.conta_provisionada && !aluno.acesso_bloqueado && !aluno.inadimplente && (
                                <Button variant="outline" size="sm" className="w-full rounded-xl" disabled={submitting || portalEnabled !== true}
                                  onClick={(event) => { event.stopPropagation(); void handleAction('pedir-alteracao-senha', [aluno.id]); }}>
                                  <Key className="w-4 h-4 mr-2" /> Pedir alteração da senha
                                </Button>
                              )}
                              {aluno.inadimplente && (
                                <Badge variant="destructive" className="bg-rose-50 text-rose-700 border-rose-200 text-[10px] mt-2">
                                  <AlertTriangle className="w-3 h-3 mr-1" />
                                  Débito: {aluno.dias_atraso} dias
                                </Badge>
                              )}
                            </>
                          )}

                          {activeTab === 'bloqueados' && (
                            <div className="bg-rose-50 border border-rose-100 rounded-xl p-2.5">
                              <p className="text-[10px] font-bold text-rose-900 uppercase tracking-wider mb-1">Motivo do Bloqueio</p>
                              <p className="text-xs text-rose-800 line-clamp-2 italic">"{aluno.motivo_bloqueio || 'Bloqueio administrativo'}"</p>
                              <div className="flex items-center justify-between mt-1.5 pt-1.5 border-t border-rose-100/50">
                                {aluno.bloqueado_em && (
                                  <p className="text-[10px] text-rose-600/70 font-medium">
                                    {format(new Date(aluno.bloqueado_em), "dd/MM/yyyy")}
                                  </p>
                                )}
                                {aluno.bloqueado_por_nome && (
                                  <p className="text-[10px] text-rose-600/70 font-bold uppercase">
                                    Por: {aluno.bloqueado_por_nome.split(' ')[0]}
                                  </p>
                                )}
                              </div>
                            </div>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </Tabs>
        </CardContent>
      </Card>

      {/* Modal de Motivo de Bloqueio */}
      {showBlockModal && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center bg-klasse-dark/70 p-4 backdrop-blur-sm">
          <div className="w-full max-w-md overflow-hidden rounded-2xl border border-border bg-card shadow-2xl animate-in zoom-in-95 duration-200">
            <div className="flex items-center justify-between border-b border-border px-6 py-4">
              <h3 className="font-bold text-foreground">Bloquear Acesso</h3>
              <button onClick={() => setShowBlockModal(false)} className="rounded-xl p-2 hover:bg-muted transition-colors">
                <X className="h-5 w-5 text-muted-foreground" />
              </button>
            </div>
            <div className="p-6">
              <div className="flex gap-3 rounded-xl border border-amber-200 bg-amber-50 p-4 mb-4">
                <AlertTriangle className="h-5 w-5 text-amber-600 shrink-0" />
                <p className="text-xs text-amber-800 font-medium">
                  O acesso ao portal será interrompido imediatamente para os {selecionados.length} alunos selecionados.
                </p>
              </div>
              <label className="block text-sm font-bold text-foreground mb-2">Motivo do Bloqueio</label>
              <textarea 
                className="w-full rounded-xl border-border focus:ring-klasse-gold focus:border-klasse-gold min-h-[100px] text-sm p-3"
                placeholder="Ex: Pendência financeira, mau comportamento digital, etc..."
                value={blockReason}
                onChange={(e) => setBlockReason(e.target.value)}
              />
            </div>
            <div className="flex justify-end gap-3 border-t border-border bg-muted px-6 py-4">
              <Button variant="ghost" className="rounded-xl" onClick={() => setShowBlockModal(false)}>
                Cancelar
              </Button>
              <Button 
                className="bg-rose-600 hover:bg-rose-700 text-white rounded-xl px-6"
                onClick={() => handleAction('bloquear')}
                disabled={!blockReason.trim() || submitting}
              >
                Confirmar Bloqueio
              </Button>
            </div>
          </div>
        </div>
      )}

      {/* Modal de Distribuição de Credenciais */}
      {showDistributionModal && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center bg-klasse-dark/70 p-4 backdrop-blur-sm">
          <div className="w-full max-w-md overflow-hidden rounded-2xl border border-border bg-card shadow-2xl animate-in zoom-in-95 duration-200">
            <div className="flex items-center justify-between border-b border-border px-6 py-4">
              <h3 className="font-bold text-foreground">Gerar e Enviar Acessos</h3>
              <button onClick={() => setShowDistributionModal(false)} className="rounded-xl p-2 hover:bg-muted transition-colors">
                <X className="h-5 w-5 text-muted-foreground" />
              </button>
            </div>
            <div className="p-6">
              <p className="text-sm text-muted-foreground mb-6">
                Como deseja distribuir as credenciais para os {selecionados.length} alunos?
              </p>
              
              <div className="space-y-3">
                {[
                  { id: 'digital', label: 'Envio digital (recomendado)', icon: MessageSquare, desc: 'WhatsApp e e-mail, conforme os contactos registados' },
                  { id: 'whatsapp', label: 'Apenas WhatsApp', icon: MessageSquare, desc: 'Envia convite pelo WhatsApp' },
                  { id: 'email', label: 'Apenas e-mail', icon: Mail, desc: 'Envia convite de activação para o e-mail registado' },
                  { id: 'print', label: 'Apenas Gerar (Imprimir)', icon: Printer, desc: 'Gera credenciais para entrega presencial' },
                ].map((channel) => (
                  <label 
                    key={channel.id}
                    className={`flex items-start gap-4 p-4 rounded-xl border transition-all cursor-pointer ${
                      selectedChannel === channel.id 
                        ? 'border-klasse-gold bg-card ring-2 ring-klasse-gold/10'
                        : 'border-border hover:border-border'
                    }`}
                  >
                    <input 
                      type="radio" 
                      name="channel" 
                      className="mt-1 accent-klasse-gold"
                      checked={selectedChannel === channel.id}
                      onChange={() => setSelectedChannel(channel.id as any)}
                    />
                    <div className="flex-1">
                      <div className="flex items-center gap-2">
                        <channel.icon className={`w-4 h-4 ${selectedChannel === channel.id ? 'text-klasse-gold-700 dark:text-klasse-gold-300' : 'text-muted-foreground'}`} />
                        <span className="text-sm font-bold text-foreground">{channel.label}</span>
                      </div>
                      <p className="text-xs text-muted-foreground mt-0.5">{channel.desc}</p>
                    </div>
                  </label>
                ))}
              </div>
            </div>
            <div className="flex justify-end gap-3 border-t border-border bg-muted px-6 py-4">
              <Button variant="ghost" className="rounded-xl" onClick={() => setShowDistributionModal(false)}>
                Cancelar
              </Button>
              <Button 
                className="bg-klasse-gold hover:bg-klasse-gold-500 text-klasse-gold-900 rounded-xl px-8"
                onClick={() => handleAction('gerar')}
                disabled={submitting}
              >
                Gerar Acessos
              </Button>
            </div>
          </div>
        </div>
      )}

      {/* Floating Action Bar (FAB) */}
      {selecionados.length > 0 && (
        <div className="fixed bottom-8 left-1/2 -translate-x-1/2 w-full max-w-2xl px-4 z-50 animate-in fade-in slide-in-from-bottom-4 duration-300">
          <div className="bg-klasse-dark rounded-xl shadow-2xl p-4 flex items-center justify-between border border-border backdrop-blur-md">
            <div className="flex items-center gap-4 pl-2">
              <div className="bg-klasse-gold text-klasse-gold-900 rounded-xl px-3 py-1.5 text-sm font-bold shadow-lg shadow-klasse-gold/20">
                {selecionados.length} selecionados
              </div>
              <div className="h-8 w-px bg-muted-foreground/30" />
            </div>

            <div className="flex items-center gap-2">
              {activeTab === 'pendentes' && (
                <Button 
                  className="bg-klasse-gold hover:bg-klasse-gold-500 text-klasse-gold-900 rounded-xl h-11 px-6 shadow-lg shadow-klasse-gold/10 border-none transition-all active:scale-95"
                  onClick={() => handleAction('gerar')}
                  disabled={submitting || isOverLimit}
                  loading={submitting}
                >
                  <Key className="w-4 h-4 mr-2" />
                  Gerar Acessos
                </Button>
              )}

              {activeTab === 'ativos' && (
                <>
                  <Button 
                    variant="ghost"
                    className="text-muted-foreground hover:text-white hover:bg-foreground/10 rounded-xl h-11"
                    onClick={() => handleAction('reset-senha')}
                    disabled={submitting || portalEnabled !== true || selecionados.length > 50 || items.filter(a => selecionados.includes(a.id) && a.conta_provisionada && !a.acesso_bloqueado && !a.inadimplente).length !== selecionados.length}
                  >
                    <RefreshCw className={`w-4 h-4 mr-2 ${submitting ? 'animate-spin' : ''}`} />
                    Redefinir senha e imprimir
                  </Button>
                  <Button variant="ghost" className="text-muted-foreground rounded-xl h-11" onClick={() => handleAction('pedir-alteracao-senha')}
                    disabled={submitting || portalEnabled !== true || selecionados.length > 50 || items.filter(a => selecionados.includes(a.id) && a.conta_provisionada && !a.acesso_bloqueado && !a.inadimplente).length !== selecionados.length}>
                    <Key className="w-4 h-4 mr-2" /> Pedir alteração da senha
                  </Button>
                  <Button 
                    className="bg-rose-600 hover:bg-rose-700 text-white rounded-xl h-11 px-6 shadow-lg shadow-rose-900/20 border-none transition-all active:scale-95"
                    onClick={() => handleAction('bloquear')}
                    disabled={submitting}
                    loading={submitting}
                  >
                    <Lock className="w-4 h-4 mr-2" />
                    Bloquear
                  </Button>
                </>
              )}

              {activeTab === 'bloqueados' && (
                <Button 
                  className="bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl h-11 px-6 shadow-lg shadow-emerald-900/20 border-none transition-all active:scale-95"
                  onClick={() => handleAction('restaurar')}
                  disabled={submitting}
                  loading={submitting}
                >
                  <Unlock className="w-4 h-4 mr-2" />
                  Restaurar Acesso
                </Button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Bloco de Credenciais Geradas (Exibir quando houver) */}
      {liberados.length > 0 && (
        <Card className="rounded-xl border-klasse-gold/30 bg-klasse-gold/5 shadow-sm overflow-hidden animate-in zoom-in-95 duration-300">
          <div className="p-5 border-b border-klasse-gold/20 flex items-center justify-between">
            <div className="flex items-center gap-3">
              <div className="bg-klasse-gold p-2 rounded-xl">
                <Key className="w-5 h-5 text-klasse-gold-900" />
              </div>
              <div>
                <h3 className="font-bold text-foreground">Credenciais disponíveis</h3>
                <p className="text-xs text-muted-foreground font-medium">Entregue os dados abaixo apenas ao aluno ou encarregado autorizado.</p>
              </div>
            </div>
            <div className="flex gap-2">
               <Button 
                 variant="outline" 
                 size="sm" 
                 className="rounded-xl border-border bg-card"
                 onClick={() => { if (!printStudentAccessCredentials(liberados)) setActionMessage({ type: "error", text: "Não foi possível abrir a impressão. Permita janelas emergentes e tente novamente." }); }}
               >
                 <Printer className="w-4 h-4 mr-2 text-klasse-gold-700 dark:text-klasse-gold-300" />
                 Imprimir credenciais
               </Button>
               <Button variant="ghost" size="sm" className="rounded-xl text-muted-foreground" onClick={() => setLiberados([])}>
                 <X className="w-4 h-4" />
               </Button>
            </div>
          </div>
          <CardContent className="p-5">
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3 max-h-[400px] overflow-y-auto pr-2 custom-scrollbar">
              {liberados.map((item) => (
                <div key={item.id} className="flex flex-col gap-2 rounded-xl border border-border bg-card/60 p-3 shadow-sm">
                  <div className="flex items-center justify-between border-b border-border pb-2 mb-1">
                    <p className="text-sm font-bold text-foreground truncate">{item.nome ?? "Aluno"}</p>
                    <Badge variant="outline" className="text-[10px] font-bold border-emerald-200 text-emerald-700 bg-emerald-50">OK</Badge>
                  </div>
                  <div className="flex flex-col gap-1.5">
                    <div className="flex items-center justify-between text-xs">
                      <span className="text-muted-foreground font-medium">Usuário:</span>
                      <span className="font-mono font-bold text-klasse-gold-700 dark:text-klasse-gold-300">{item.login || "—"}</span>
                    </div>
                    <div className="flex items-center justify-between text-xs">
                      <span className="text-muted-foreground font-medium">Senha:</span>
                      <span className="font-mono font-bold text-foreground">{item.senha}</span>
                    </div>
                  </div>
                  <Button variant="outline" size="sm" className="rounded-xl" onClick={() => {
                    if (!printStudentAccessCredentials([item])) setActionMessage({ type: "error", text: "Não foi possível abrir a impressão. Permita janelas emergentes e tente novamente." });
                  }}>
                    <Printer className="w-4 h-4 mr-2" /> Imprimir
                  </Button>
                  {item.status === "bi_missing" && (
                    <div className="mt-1 flex items-center gap-1.5 text-[10px] text-rose-600 font-bold bg-rose-50 p-1.5 rounded-lg">
                      <AlertCircle className="w-3 h-3" />
                      Documento de identificação ausente
                    </div>
                  )}
                </div>
              ))}
            </div>
          </CardContent>
        </Card>
      )}
    </div>
  );
}
