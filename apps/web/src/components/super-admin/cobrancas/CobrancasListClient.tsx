"use client";

/**
 * CobrancasListClient — Super Admin Billing Portal
 * Design: Light Management — clareza, profissionalismo, consistência.
 * Tokens KLASSE: emerald, amber, slate.
 */

import { useSuperAdminWorkspace, useWorkspaceGuard } from "@/components/super-admin/workspace-navigation";
import { useEffect, useMemo, useState } from "react";
import { WorkspaceLink as Link } from "@/components/super-admin/workspace-navigation";
import { createClient } from "@/lib/supabaseClient";
import { toast } from "sonner";
import { format } from "date-fns";
import { pt } from "date-fns/locale";
import { PLAN_NAMES, type PlanTier } from "@/config/plans";
import AssinaturaDetailsSlideover from "./AssinaturaDetailsSlideover";
import { AlertTriangle, Plus } from "lucide-react";
import LegacyBillingActivation, { type UnconfiguredSchool } from "./LegacyBillingActivation";
import type { BillingSummary } from "@/lib/super-admin/billing-summary";

// ─── Tipos ────────────────────────────────────────────────────────────────────

type AssinaturaPendente = {
  id: string;
  escola_id: string;
  escola_nome: string;
  plano: PlanTier;
  ciclo: 'mensal' | 'anual';
  valor_kz: number;
  data_renovacao: string;
  metodo_pagamento: string;
  status: string;
  origem_registo: string | null;
  motivo_origem: string | null;
  pagamento_id?: string;
  comprovativo_url?: string;
  billing_proof_path?: string;
  pagamento_status?: string;
  managed?: boolean;
  tenant_type?: string;
  referencia_ext?: string;
  created_at: string;
};

// ─── Helpers visuais ──────────────────────────────────────────────────────────

const PLAN_META: Record<PlanTier, { pill: string; dot: string }> = {
  essencial:    { pill: "bg-muted border border-border text-muted-foreground",  dot: "bg-muted"   },
  profissional: { pill: "bg-muted border border-border text-foreground", dot: "bg-amber" },
  premium:      { pill: "bg-emerald/10 border border-emerald/20 text-emerald", dot: "bg-emerald" },
};

function PlanBadge({ plano }: { plano: PlanTier }) {
  const m = PLAN_META[plano] || PLAN_META.essencial;
  return (
    <span className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-xs font-medium tracking-wide ${m.pill}`}>
      <span className={`w-1.5 h-1.5 rounded-full flex-shrink-0 ${m.dot}`} />
      {PLAN_NAMES[plano]}
    </span>
  );
}

function StatusBadge({ status }: { status: string }) {
  const isActiva = status === 'activa';
  const isPendente = status === 'pendente';
  
  return (
    <span className={`inline-flex items-center px-2 py-0.5 rounded-full text-xs font-medium tracking-wide
      ${isActiva ? 'bg-emerald/10 text-emerald border border-emerald/20' :
        isPendente ? 'bg-amber/10 text-amber border border-amber/20' :
        'bg-muted text-muted-foreground border border-border'}`}>
      {status}
    </span>
  );
}

function SkeletonRow() {
  return (
    <tr>
      {Array.from({ length: 7 }).map((_, j) => (
        <td key={j} className="py-4 px-4">
          <div className="h-3 rounded bg-muted motion-safe:animate-pulse" style={{ width: `${35 + (j * 17) % 45}%` }} />
        </td>
      ))}
    </tr>
  );
}

// ─── Componente Principal ─────────────────────────────────────────────────────

export default function CobrancasListClient() {
  const workspace = useSuperAdminWorkspace();
  const [items, setItems] = useState<AssinaturaPendente[]>([]);
  const [loading, setLoading] = useState(true);
  const [summary, setSummary] = useState<BillingSummary | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [confirmingId, setConfirmingId] = useState<string | null>(null);
  const [syncing, setSyncing] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [unconfigured, setUnconfigured] = useState<UnconfiguredSchool[]>([]);
  const [unconfiguredError, setUnconfiguredError] = useState(false);
  const [activation, setActivation] = useState<UnconfiguredSchool | null>(null);
  useWorkspaceGuard("billing-list", syncing || Boolean(confirmingId));
  const [syncReport, setSyncReport] = useState<{ total_escolas_sync: number; assinaturas_criadas: number; escolas_criadas: Array<{ escola_id: string; escola_nome: string; plano: PlanTier; ciclo: "mensal" | "anual"; valor_kz: number; }>; pendentes_parametrizacao: number; escolas_pendentes_parametrizacao: Array<{ escola_id: string; escola_nome: string; plano: PlanTier; ciclo: "mensal" | "anual"; motivo: string; }>; } | null>(null);

  const supabase = createClient();

  const handleSync = async () => {
    try {
      setSyncing(true);
      const res = await fetch('/api/super-admin/billing/sync-assinaturas', { method: 'POST' });
      const json = await res.json();
      if (!res.ok || !json?.ok) throw new Error(json?.error || 'Falha ao sincronizar');
      setSyncReport(json.report_super_admin ?? null);
      toast.success(json.message || 'Sincronização concluída');
      workspace?.markChanged();
      loadData();
    } catch (err: any) {
      toast.error('Erro ao sincronizar: ' + err.message);
    } finally {
      setSyncing(false);
    }
  };

  const loadData = async () => {
    try {
      setLoading(true);
      setErro(null);
      setSummary(null);
      const missingRequest = (supabase as any).rpc("saas_billing_unconfigured_schools").then((r: any) => {
        setUnconfiguredError(Boolean(r.error)); setUnconfigured(r.error ? [] : r.data ?? []);
      }, () => { setUnconfiguredError(true); setUnconfigured([]); });
      const summaryRequest = fetch("/api/super-admin/billing/summary", { cache: "no-store" }).then(async res => {
        const body = await res.json();
        return res.ok && body.ok ? body.summary as BillingSummary : null;
      }).catch(() => null);

      const { data, error, count } = await (supabase as any)
        .from('assinaturas')
        .select(`
          *,
          escolas:escola_id (nome, tenant_type),
          pagamentos:pagamentos_saas (
            id,
            status,
            comprovativo_url,
            billing_proof_path,
            referencia_ext,
            created_at
          )
        `, { count: "exact" })
        .order('created_at', { ascending: false });

      if (error) throw error;

      const normalized: AssinaturaPendente[] = (data || []).map((row: any) => {
        const ultimoPg = row.pagamentos?.sort((a: any, b: any) => 
          Number(b.status === "pendente") - Number(a.status === "pendente") || new Date(b.created_at).getTime() - new Date(a.created_at).getTime()
        )[0];

        return {
          id: row.id,
          escola_id: row.escola_id,
          escola_nome: (row.escolas as any)?.nome || 'Escola Desconhecida',
          plano: row.plano as PlanTier,
          ciclo: row.ciclo as any,
          valor_kz: row.valor_kz,
          data_renovacao: row.data_renovacao,
          metodo_pagamento: row.metodo_pagamento,
          status: row.status,
          origem_registo: row.origem_registo,
          motivo_origem: row.motivo_origem,
          pagamento_id: ultimoPg?.id,
          pagamento_status: ultimoPg?.status,
          billing_proof_path: ultimoPg?.billing_proof_path,
          managed: Boolean(row.billing_first_due_on),
          tenant_type: row.escolas?.tenant_type,
          comprovativo_url: ultimoPg?.comprovativo_url || undefined,
          referencia_ext: ultimoPg?.referencia_ext,
          created_at: row.created_at
        } as AssinaturaPendente;
      });

      setItems(normalized);
      setSummary(await summaryRequest);
      await missingRequest;
      if (count == null || count !== normalized.length) setErro("Lista parcial. Consulte a instituição antes de efectuar alterações.");
    } catch {
      setItems([]);
      setErro('Não foi possível carregar as cobranças.');
      toast.error('Falha ao carregar dados de faturação');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadData();
  }, []);

  const handleConfirmar = async (item: AssinaturaPendente) => {
    if (!confirm('Deseja confirmar o pagamento desta subscrição?')) return;

    try {
      setConfirmingId(item.id);

      const res = await fetch(`/api/super-admin/billing/assinaturas/${item.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'confirm_receipt', pagamento_id: item.pagamento_id ?? null }),
      });

      const json = await res.json();
      if (!res.ok || !json?.ok) throw new Error(json?.error || 'Falha ao confirmar comprovativo');

      toast.success("Pagamento confirmado.");
      workspace?.markChanged();
      loadData();
    } catch (err: any) {
      toast.error('Erro ao confirmar: ' + err.message);
    } finally {
      setConfirmingId(null);
    }
  };

  const cols = ["Escola", "Plano / Ciclo", "Valor", "Status", "Pagamento", "Renovação", "Acções"];

  const pendentesParametrizacao = useMemo(
    () => items.filter((item) => item.status === "pendente" && item.valor_kz <= 0),
    [items],
  );

  if (activation) return <LegacyBillingActivation key={activation.escola_id} school={activation} onClose={() => setActivation(null)} onUpdated={() => { setActivation(null); workspace?.markChanged(); void loadData(); }} />;

  if (workspace && selectedId) return <AssinaturaDetailsSlideover assinaturaId={selectedId} onClose={() => setSelectedId(null)} onUpdated={() => { workspace.markChanged(); void loadData(); }} />;

  return (
    <div className="text-foreground">
      
      {syncReport && (
        <div className="mb-4 rounded-xl border border-amber/30 bg-amber/10 p-3">
          <p className="text-xs font-medium tracking-tight text-amber">Relatório de bootstrap para revisão Super Admin</p>
          <p className="mt-1 text-xs text-foreground">
            {syncReport.total_escolas_sync} escola(s) no sync; {syncReport.assinaturas_criadas} assinatura(s) criada(s); {syncReport.pendentes_parametrizacao} pendente(s) de parametrização.
          </p>
          {syncReport.escolas_criadas.length > 0 && (
            <div className="mt-2">
              <p className="text-xs font-medium tracking-wide text-amber">Escolas com assinatura criada</p>
              <ul className="mt-1 space-y-1 text-xs text-foreground">
                {syncReport.escolas_criadas.map((escola) => (
                  <li key={escola.escola_id}>
                    • {escola.escola_nome} ({PLAN_NAMES[escola.plano]} / {escola.ciclo}) — Kz {escola.valor_kz.toLocaleString()}
                  </li>
                ))}
              </ul>
            </div>
          )}
          {syncReport.escolas_pendentes_parametrizacao.length > 0 && (
            <div className="mt-2">
              <p className="text-xs font-medium tracking-wide text-amber">Escolas pendentes de parametrização</p>
              <ul className="mt-1 space-y-1 text-xs text-foreground">
                {syncReport.escolas_pendentes_parametrizacao.map((escola) => (
                  <li key={escola.escola_id}>
                    • {escola.escola_nome} ({PLAN_NAMES[escola.plano]} / {escola.ciclo}) — {escola.motivo}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}

      {pendentesParametrizacao.length > 0 && (
        <div className="mb-4 rounded-xl border border-amber/30 bg-amber/10 p-4 flex items-start gap-3">
          <AlertTriangle className="h-4 w-4 mt-0.5 text-amber" />
          <div>
            <p className="text-xs font-medium tracking-tight text-amber">Assinaturas pendentes de parametrização</p>
            <p className="mt-1 text-xs text-foreground">
              {pendentesParametrizacao.length} assinatura(s) com valor_kz inválido ou pendência de configuração inicial. Rever e parametrizar antes da activação.
            </p>
          </div>
        </div>
      )}

      <div className="mb-4 rounded-xl border border-border bg-card p-4 shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <p className="text-xs font-medium tracking-tight text-muted-foreground">Preços gerais</p>
            <p className="mt-1 text-sm text-foreground">
              Configure os preços globais dos planos, promoções, descontos e períodos de trial antes de parametrizar instituições específicas.
            </p>
          </div>
          <Link
            href="/super-admin/planos"
            className="inline-flex items-center rounded-xl bg-klasse-gold px-3 py-2 text-xs font-medium text-klasse-gold-900 transition hover:brightness-95"
          >
            Configurar preços gerais
          </Link>
        </div>
      </div>

      {erro && <p role="alert" className="mb-4 text-sm text-destructive">{erro}</p>}
      {!loading && summary && (summary.invalidActiveContracts > 0 || summary.duplicateActiveSchools > 0) && <p role="alert" className="mb-4 text-sm text-destructive">MRR indisponível: {summary.invalidActiveContracts} contratos inválidos, {summary.duplicateActiveSchools} escolas com contratos activos duplicados.</p>}
      {/* ── Dashboard Stats ── */}
      <div className="grid grid-cols-1 md:grid-cols-4 gap-4 mb-6">
        <div className="bg-card border border-border p-4 rounded-xl shadow-sm">
          <p className="text-xs font-medium tracking-tight text-muted-foreground mb-1" title="Contratos activos, ciclos anuais divididos por 12; não é receita recebida.">MRR contratual</p>
          <p className="text-2xl font-bold text-foreground">
            {summary?.mrrKz == null ? '—' : 'Kz ' + summary.mrrKz.toLocaleString('pt-AO', { maximumFractionDigits: 2 })}
          </p>
        </div>
        <div className="bg-card border border-border p-4 rounded-xl shadow-sm">
          <p className="text-xs font-medium tracking-tight text-muted-foreground mb-1">Pendentes</p>
          <p className="text-2xl font-bold text-amber">
            {summary?.pendingContracts ?? '—'}
          </p>
        </div>
        <div className="bg-card border border-border p-4 rounded-xl shadow-sm">
          <p className="text-xs font-medium tracking-tight text-muted-foreground mb-1">Contratos activos</p>
          <p className="text-2xl font-bold text-emerald">
            {summary?.activeContracts ?? '—'}
          </p>
        </div>
        <div className="bg-card border border-border p-4 rounded-xl shadow-sm">
          <p className="text-xs font-medium tracking-tight text-muted-foreground mb-1">Renovação vencida</p>
          <p className="text-2xl font-bold text-muted-foreground">
            {summary?.overdueContracts ?? '—'}
          </p>
        </div>
      </div>

      {!loading && unconfiguredError && <p role="alert" className="mb-4 text-sm text-destructive">Não foi possível consultar escolas sem assinatura. <button type="button" className="underline" onClick={loadData}>Tentar novamente</button></p>}
      {!loading && unconfigured.length > 0 && <div className="mb-4 rounded-xl border border-border bg-card p-4 space-y-3">
        <h2 className="font-semibold text-foreground">Escolas sem assinatura</h2>
        {unconfigured.map(s => <div key={s.escola_id} className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-3">
          <div><p className="font-medium">{s.nome}</p><p className="text-xs text-muted-foreground">{PLAN_NAMES[s.plano]}</p></div>
          <button type="button" onClick={()=>setActivation(s)} className="inline-flex items-center gap-2 rounded-xl bg-klasse-gold px-3 py-2 text-sm font-medium text-klasse-gold-900 hover:brightness-95"><Plus className="h-4 w-4"/>Iniciar cobrança</button>
        </div>)}
      </div>}
      {/* ── Tabela Principal ── */}
      <div className="rounded-xl bg-card border border-border shadow-sm overflow-hidden">
        <div className="border-b border-border px-6 py-4 flex items-center justify-between bg-muted/50">
          <div className="flex flex-col gap-0.5">
            <p className="text-xs font-medium tracking-tight text-muted-foreground">Controlo de Subscrições</p>
            <p className="text-xs text-muted-foreground">Gestão global de contratos e planos ativos</p>
          </div>
          <div className="flex gap-3">
            <Link
              href="/super-admin/planos"
              className="px-3 py-1.5 rounded-xl bg-card border border-border text-muted-foreground text-xs font-medium hover:bg-muted transition-all"
            >
              Preços Gerais
            </Link>
            <button 
              onClick={handleSync} 
              disabled={syncing}
              className="px-3 py-1.5 rounded-xl bg-amber/10 border border-amber/20 text-amber text-xs font-medium hover:bg-accent transition-all disabled:opacity-50"
            >
              {syncing ? 'Sincronizando...' : 'Inicializar centros de formação'}
            </button>
            <button 
              onClick={loadData} 
              className="px-3 py-1.5 rounded-xl bg-card border border-border text-muted-foreground text-xs font-medium hover:bg-muted transition-all"
            >
              Actualizar
            </button>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-border bg-muted/30">
                {cols.map(h => (
                  <th key={h} className="py-3 px-6 text-left text-xs font-bold text-muted-foreground uppercase tracking-tight whitespace-nowrap">
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {loading && Array.from({ length: 5 }).map((_, i) => <SkeletonRow key={i} />)}
              
              {!loading && !erro && items.length === 0 && (
                <tr>
                  <td colSpan={7} className="py-20 text-center">
                    <p className="text-muted-foreground text-sm italic">Nenhuma subscrição registada no sistema.</p>
                  </td>
                </tr>
              )}

              {!loading && items.map((item) => (
                <tr key={item.id} className="hover:bg-muted transition-colors">
                  <td className="py-4 px-6">
                    <p className="font-bold text-foreground">{item.escola_nome}</p>
                    <p className="text-xs text-muted-foreground font-mono mt-0.5">{item.id.slice(0,8)}</p>
                  </td>
                  <td className="py-4 px-6">
                    <div className="flex flex-col gap-1.5 items-start">
                      <PlanBadge plano={item.plano} />
                      <span className="text-xs text-muted-foreground font-medium uppercase tracking-tighter">
                        Ciclo: {item.ciclo}
                      </span>
                    </div>
                  </td>
                  <td className="py-4 px-6">
                    <p className="text-foreground font-mono font-semibold">Kz {item.valor_kz.toLocaleString()}</p>
                    {item.status === 'pendente' && item.valor_kz <= 0 && (
                      <p className="mt-1 text-xs font-medium tracking-wide text-amber">Parametrização obrigatória</p>
                    )}
                  </td>
                  <td className="py-4 px-6">
                    <StatusBadge status={item.status} />
                  </td>
                  <td className="py-4 px-6">
                    {item.billing_proof_path ? (
                      <button type="button" className="text-xs font-medium text-foreground hover:underline" onClick={async () => { const result = await supabase.storage.from("billing-proofs").createSignedUrl(item.billing_proof_path!, 120); if (result.error || !result.data?.signedUrl) toast.error("Comprovativo indisponível."); else window.open(result.data.signedUrl, "_blank", "noopener,noreferrer"); }}>Ver comprovativo</button>
                    ) : item.comprovativo_url ? (
                      <button 
                        onClick={() => window.open(item.comprovativo_url, '_blank')}
                        className="flex items-center gap-2 text-xs font-bold text-amber uppercase hover:text-amber/80"
                      >
                        📄 Ver Comprovativo
                      </button>
                    ) : (
                      <span className="text-xs text-muted-foreground uppercase italic">Sem prova</span>
                    )}
                    {item.pagamento_status === "pendente" && <p className="mt-1 text-xs font-medium text-amber">Em validação</p>}
                    {item.referencia_ext && (
                      <p className="text-xs text-muted-foreground mt-1 font-mono">Ref: {item.referencia_ext}</p>
                    )}
                  </td>
                  <td className="py-4 px-6">
                    <p className="text-xs text-muted-foreground">
                      {item.tenant_type==="k12"&&!item.managed&&item.status!=="cancelada"?"Por configurar":format(new Date(item.data_renovacao), "dd 'de' MMM, yyyy", { locale: pt })}
                    </p>
                  </td>
                  <td className="py-4 px-6">
                    <div className="flex gap-2">
                      {!item.managed && item.status === 'pendente' && item.pagamento_status === 'pendente' && (
                        <button
                          disabled={confirmingId === item.id}
                          onClick={() => handleConfirmar(item)}
                          className="px-3 py-1.5 rounded-xl bg-klasse-gold hover:brightness-95 text-klasse-gold-900 text-xs font-medium transition-colors disabled:opacity-50 shadow-sm"
                        >
                          {confirmingId === item.id ? '...' : 'Activar'}
                        </button>
                      )}
                      <button 
                        onClick={() => setSelectedId(item.id)}
                        className="px-3 py-1.5 rounded-xl bg-card border border-border hover:bg-muted text-muted-foreground text-xs font-medium transition-colors"
                      >
                        {item.tenant_type==="k12"&&!item.managed&&["activa","pendente"].includes(item.status)&&item.valor_kz>0?"Configurar calendário":"Detalhes"}
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* ── Slideover de Detalhes ── */}
      {selectedId && (
        <AssinaturaDetailsSlideover 
          assinaturaId={selectedId} 
          onClose={() => setSelectedId(null)} 
          onUpdated={() => { workspace?.markChanged(); void loadData(); }}
        />
      )}
    </div>
  );
}
