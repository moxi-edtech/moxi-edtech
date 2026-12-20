// apps/web/src/app/super-admin/health/hooks.ts
'use client';

import { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { createClient } from '@/lib/supabaseClient';
import type { SystemHealth, EscolaMetricas, OutboxMetrics, InfraMetrics, Alerta } from './types';
import { calcularSaudeEscola, gerarAlertasEscola } from '@/lib/super-admin/escola-saude-utils';
import { runOutboxWorker, recalcAllAggregates, forceRefreshFinancialMVs } from './actions';
import { useToast, useConfirm } from '@/components/feedback/FeedbackSystem';
import { parseHealthQueue, queueStatus } from '@/lib/super-admin/health-queue';
import { countValue } from '@/lib/super-admin/global-metrics';
import type { BillingSummary } from '@/lib/super-admin/billing-summary';

type EscolaMetaApiItem = {
  id: string;
  cidade: string | null;
  estado: string | null;
  onboarding_finalizado: boolean;
  nota_interna: string | null;
};

type OnboardingProgressApiItem = {
  escola_id: string;
  last_step: number | null;
};

type ApiEnvelope<T> = {
  status: number;
  ok: boolean;
  json: {
    items?: T[];
  } | null;
};

export function useHealthData() {
  const supabase = useMemo(() => createClient(), []);
  const inFlight = useRef(false);
  const { success, error } = useToast();
  const confirm = useConfirm();
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [lastUpdated, setLastUpdated] = useState<string>('');
  
  const [systemHealth, setSystemHealth] = useState<Partial<SystemHealth>>({ status: "unknown" });
  const [escolas, setEscolas] = useState<EscolaMetricas[]>([]);
  const [schoolsAvailable, setSchoolsAvailable] = useState(false);
  const [outboxMetrics, setOutboxMetrics] = useState<OutboxMetrics | null>(null);
  const [infraMetrics, setInfraMetrics] = useState<InfraMetrics | null>(null);
  const [alertas, setAlertas] = useState<Alerta[]>([]);

  const loadHealthData = useCallback(async () => {
    if (inFlight.current) return;
    inFlight.current = true;
    setSystemHealth({ status: "unknown" });
    setSchoolsAvailable(false);
    setEscolas([]);
    setOutboxMetrics(null);
    setInfraMetrics(null);
    setAlertas([]);
    setLastUpdated("");
    try {
      setRefreshing(true);
      
      const { data: systemHealthDataRaw, error: systemHealthError } = await supabase.rpc('admin_get_system_health');
      if (systemHealthError) {
        console.error('HEALTH_SUMMARY_UNAVAILABLE');
      }
      const systemHealthData = systemHealthDataRaw as Partial<SystemHealth> & { last_updated?: string } | null;

      const { data: escolasComMetricasRaw, error: escolasMetricsError } = await supabase.rpc('admin_get_escola_health_metrics');
      if (escolasMetricsError) {
        console.error('SCHOOL_METRICS_UNAVAILABLE');
      }

      const baseEscolas = ((escolasComMetricasRaw as Array<{
        id: string;
        nome: string;
        plano: 'essencial' | 'profissional';
        alunos_ativos: number;
        professores: number;
        turmas: number;
        ultimo_acesso: string | null;
        sync_status: 'synced' | 'pending' | 'error';
        mrr: number;
      }> | null) ?? []);

      const expectedSchools = systemHealthError ? undefined : countValue(systemHealthData?.escolas_ativas);
      const completeSchools = !escolasMetricsError && Array.isArray(escolasComMetricasRaw) && expectedSchools !== undefined && baseEscolas.length === expectedSchools && new Set(baseEscolas.map(item => item.id)).size === expectedSchools;
      const escolaIds = new Set(baseEscolas.map((item) => item.id));
      const [metaRes, onboardingRes] = await Promise.all([
        fetch('/api/super-admin/health/escolas-meta', { cache: 'no-store' }).then((res) =>
          res.json().catch(() => null).then((json) => ({ status: res.status, ok: res.ok, json }) as ApiEnvelope<EscolaMetaApiItem>),
        ).catch(() => ({ status: 0, ok: false, json: null })),
        fetch('/api/super-admin/escolas/onboarding/progress', { cache: 'no-store' }).then((res) =>
          res.json().catch(() => null).then((json) => ({ status: res.status, ok: res.ok, json }) as ApiEnvelope<OnboardingProgressApiItem>),
        ).catch(() => ({ status: 0, ok: false, json: null })),
      ]);

      const metaItems: EscolaMetaApiItem[] = Array.isArray(metaRes.json?.items) ? metaRes.json.items : [];
      const onboardingItems: OnboardingProgressApiItem[] = Array.isArray(onboardingRes.json?.items) ? onboardingRes.json.items : [];

      const metaById = new Map(
        metaItems
          .filter((row) => escolaIds.has(String(row.id)))
          .map((row) => [String(row.id), row] as const),
      );
      const onboardingById = new Map(
        onboardingItems
          .filter((row) => escolaIds.has(String(row.escola_id)))
          .map((row) => [String(row.escola_id), row] as const),
      );

      const escolasComMetricas: EscolaMetricas[] = baseEscolas.map((raw) => {
        const meta = metaById.get(String(raw.id));
        const onboardingRow = onboardingById.get(String(raw.id));
        const onboardingStep = Number(onboardingRow?.last_step ?? 0);
        const onboardingPct = meta?.onboarding_finalizado
          ? 100
          : onboardingStep > 0
            ? Math.round((onboardingStep / 3) * 100)
            : null;

        const saude = calcularSaudeEscola({
          alunos_ativos: raw.alunos_ativos,
          turmas_total: raw.turmas,
          onboarding_pct: onboardingPct,
          ultimo_acesso: raw.ultimo_acesso,
          sync_status: raw.sync_status,
        });

        const diasRenovacao = null;

        const alertas = gerarAlertasEscola({
          saude,
          dias_renovacao: diasRenovacao,
          alunos_ativos: raw.alunos_ativos,
          ultimo_acesso: raw.ultimo_acesso,
          sync_status: raw.sync_status,
        });

        return {
          id: raw.id,
          nome: raw.nome,
          plano: raw.plano,
          alunos_ativos: raw.alunos_ativos,
          professores: raw.professores,
          turmas: raw.turmas,
          ultimo_acesso: raw.ultimo_acesso ?? '',
          latencia_media: null,
          sync_status: raw.sync_status,
          mrr: raw.mrr,
          saude,
          dias_renovacao: diasRenovacao,
          onboarding_pct: onboardingPct,
          provincia: meta?.estado ?? meta?.cidade ?? null,
          alertas,
          nota_interna: meta?.nota_interna ?? null,
        };
      });
      setEscolas(completeSchools ? escolasComMetricas : []);
      setSchoolsAvailable(completeSchools);

      const read = async (url: string) => {
        try { const res = await fetch(url, { cache: "no-store" }); const json = await res.json(); return res.ok && json?.ok ? json : null; }
        catch { return null; }
      };
      const [outboxRes, infraRes, billingRes] = await Promise.all([
        read("/api/super-admin/diagnostics?view=summary"),
        read("/api/super-admin/infra/usage"),
        read("/api/super-admin/billing/summary"),
      ]);
      const queue = parseHealthQueue(outboxRes?.outbox);
      setOutboxMetrics(queue);
      if (infraRes?.metrics) setInfraMetrics(infraRes.metrics as InfraMetrics);
      const billing = billingRes?.summary as BillingSummary | undefined;
      const mrr = billing?.mrrKz;
      const oldestPendingMinutes = queue?.oldest_pending_minutes ?? null;
      setSystemHealth({
        status: queueStatus(queue),
        timestamp: new Date().toISOString(),
        escolas_ativas: systemHealthError ? undefined : countValue(systemHealthData?.escolas_ativas),
        alunos_totais: systemHealthError ? undefined : countValue(systemHealthData?.alunos_totais),
        professores_totais: systemHealthError ? undefined : countValue(systemHealthData?.professores_totais),
        mrr_total: typeof mrr === "number" && Number.isFinite(mrr) && mrr >= 0 ? mrr : undefined,
      });
      const novosAlertas: Alerta[] = [];
      if (infraRes?.ok && typeof infraRes.metrics?.db_size_limit_mb === "number" && infraRes.metrics.db_size_limit_mb > 0 && infraRes.metrics?.db_size_mb >= infraRes.metrics.db_size_limit_mb * 0.9) {
        novosAlertas.push({
          id: 'infra-db-quota',
          nivel: 'critico',
          titulo: 'Base de dados próxima ou acima do limite',
          descricao: `Uso atual ${Math.round(infraRes.metrics.db_size_mb)} MB de ${infraRes.metrics.db_size_limit_mb} MB.`,
          criado_em: new Date().toISOString(),
        });
      }
      if (oldestPendingMinutes !== null && oldestPendingMinutes > 30) {
        novosAlertas.push({
          id: 'outbox-stuck',
          nivel: oldestPendingMinutes > 120 ? 'critico' : 'alto',
          titulo: 'Outbox com eventos antigos',
          descricao: `Evento mais antigo pendente há ${oldestPendingMinutes} minutos`,
          criado_em: new Date().toISOString()
        });
      }
      if (queue && (queue.failed > 0 || queue.dead > 0)) novosAlertas.push({ id: "outbox-errors", nivel: queue.dead > 0 ? "critico" : "alto", titulo: "Fila com ocorrências", descricao: queue.failed + " em falha · " + queue.dead + " esgotadas ou bloqueadas. Consulte os detalhes antes de reprocessar.", criado_em: new Date().toISOString() });
      setAlertas(novosAlertas);

      setLastUpdated(new Date().toLocaleTimeString('pt-AO'));
      
    } catch {
      console.error("HEALTH_SNAPSHOT_UNAVAILABLE");
    } finally {
      inFlight.current = false;
      setLoading(false);
      setRefreshing(false);
    }
  }, [supabase]);

  useEffect(() => {
    loadHealthData();
  }, [loadHealthData]);

  const handleRecalcAggregates = async () => {
    const ok = await confirm({
      title: 'Recalcular indicadores globais',
      message: 'Esta acção irá recalcular os agregados de todas as escolas. O processo pode levar alguns minutos e impactar a performance momentaneamente. Deseja continuar?',
      confirmLabel: 'Recalcular tudo',
      variant: 'danger'
    });
    
    if (!ok) return;

    try {
      const result = await recalcAllAggregates();
      if (!result.success) throw new Error("RECALC_FAILED");
      success("Recálculo iniciado", "Os indicadores globais estão a ser recalculados. Os dados serão actualizados em breve.");
      loadHealthData();
    } catch (err) {
      console.error('Erro ao recalcular:', err);
      error("Erro no recálculo", "Não foi possível iniciar o processamento dos indicadores.");
    }
  };

  const handleRunOutboxWorker = async () => {
    const ok = await confirm({ title: "Executar processamento", message: "A execução pode afectar várias escolas. Confirme apenas após investigar as ocorrências.", confirmLabel: "Executar", variant: "danger" });
    if (!ok) return;
    try {
      const result = await runOutboxWorker();
      if (!result.success) throw new Error("WORKER_FAILED");
      if(result.data) {
        const data = result.data as Array<{ processed_count?: number; failed_count?: number }>;
        success("Worker executado", `O processamento foi concluído: ${data[0]?.processed_count || 0} eventos processados e ${data[0]?.failed_count || 0} falhas.`);
      }
      loadHealthData();
    } catch (err) {
      console.error('Erro ao executar worker:', err);
      error("Erro no worker", "Não conseguimos executar o processamento manual da fila outbox.");
    }
  };

  const handleForceRefreshFinancialMVs = async () => {
    try {
      setRefreshing(true);
      const result = await forceRefreshFinancialMVs();
      if (result.success) {
        success("Dashboards atualizados", "Os indicadores financeiros foram actualizados com sucesso.");
      } else {
        throw new Error(result.error);
      }
      loadHealthData();
    } catch (err: any) {
      console.error('Erro ao atualizar MVs:', err);
      error("Erro na atualização", err.message || "Não foi possível forçar a atualização dos dashboards.");
    } finally {
      setRefreshing(false);
    }
  };
  
  return {
    loading,
    refreshing,
    lastUpdated,
    systemHealth,
    escolas,
    schoolsAvailable,
    outboxMetrics,
    infraMetrics,
    alertas,
    loadHealthData,
    handleRecalcAggregates,
    handleRunOutboxWorker,
    handleForceRefreshFinancialMVs,
  };
}
