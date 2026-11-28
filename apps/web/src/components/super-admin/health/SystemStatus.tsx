// apps/web/src/components/super-admin/health/SystemStatus.tsx
'use client';

import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/Card';
import { Badge } from '@/components/ui/Badge';
import type { SystemHealth, EscolaMetricas } from '@/app/super-admin/health/types';
import { Activity, School, Users, CreditCard, Clock } from 'lucide-react';

interface SystemStatusProps {
  systemHealth: Partial<SystemHealth>;
  escolas: EscolaMetricas[];
}

const getStatusColor = (status: string) => {
  switch (status) {
    case 'healthy': return 'bg-green-100 dark:bg-green-950/30 text-green-800 dark:text-green-200';
    case 'degraded': return 'bg-yellow-100 dark:bg-yellow-950/30 text-yellow-800 dark:text-yellow-200';
    case 'critical': return 'bg-red-100 dark:bg-red-950/30 text-red-800 dark:text-red-200';
    default: return 'bg-muted text-foreground';
  }
};

export function SystemStatus({ systemHealth }: SystemStatusProps) {

  return (
    <Card>
      <CardHeader className="pb-3">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-3">
            <Activity className={`h-6 w-6 ${
              systemHealth.status === 'healthy' ? 'text-green-600 dark:text-green-300' :
              systemHealth.status === 'degraded' ? 'text-yellow-600 dark:text-yellow-300' : systemHealth.status === 'critical' ? 'text-red-600 dark:text-red-300' : 'text-muted-foreground'
            }`} />
            <CardTitle>Estado da fila</CardTitle>
          </div>
          <Badge className={getStatusColor(systemHealth.status ?? "unknown")}>
            {systemHealth.status === 'healthy' ? 'SEM ALERTAS NA FILA' :
             systemHealth.status === 'degraded' ? 'ATENÇÃO' : systemHealth.status === 'critical' ? 'CRÍTICO' : 'INDISPONÍVEL'}
          </Badge>
        </div>
        <CardDescription>Estado da fila assíncrona; não mede disponibilidade da plataforma.</CardDescription>
      </CardHeader>
      <CardContent>
        <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
          <div className="space-y-2">
            <div className="flex items-center gap-2">
              <School className="h-4 w-4 text-muted-foreground" />
              <span className="text-sm text-muted-foreground">Escolas Ativas</span>
            </div>
            <div className="text-2xl font-bold">{systemHealth.escolas_ativas ?? "—"}</div>
          </div>
          
          <div className="space-y-2">
            <div className="flex items-center gap-2">
              <Users className="h-4 w-4 text-muted-foreground" />
              <span className="text-sm text-muted-foreground">Alunos Totais</span>
            </div>
            <div className="text-2xl font-bold">{systemHealth.alunos_totais?.toLocaleString('pt-AO') ?? '—'}</div>
          </div>
          
          <div className="space-y-2">
            <div className="flex items-center gap-2">
              <CreditCard className="h-4 w-4 text-muted-foreground" />
              <span className="text-sm text-muted-foreground">MRR contratual</span>
            </div>
            <div className="text-2xl font-bold">{systemHealth.mrr_total == null ? "—" : "Kz " + systemHealth.mrr_total.toLocaleString("pt-AO", { maximumFractionDigits: 2 })}</div>
          </div>
          
          <div className="space-y-2">
            <div className="flex items-center gap-2">
              <Clock className="h-4 w-4 text-muted-foreground" />
              <span className="text-sm text-muted-foreground">Latência Média</span>
            </div>
            <div className="text-2xl font-bold text-muted-foreground">—</div>
          </div>
        </div>
      </CardContent>
    </Card>
  );
}
