// apps/web/src/components/super-admin/health/WorkersTab.tsx
'use client';

import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/Card';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button } from '@/components/ui/Button';
import type { OutboxMetrics } from '@/app/super-admin/health/types';
import { Database, Cpu, AlertTriangle } from 'lucide-react';
import { WorkspaceLink } from '@/components/super-admin/workspace-navigation';

interface WorkersTabProps {
  outboxMetrics: OutboxMetrics | null;
  onRunWorker: () => void;
  onRecalcAggregates: () => void;
}

export function WorkersTab({ outboxMetrics, onRunWorker, onRecalcAggregates }: WorkersTabProps) {
  return (
    <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
      {/* Outbox Metrics */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Database className="h-5 w-5" />
            Outbox Events
          </CardTitle>
          <CardDescription>Processamento assíncrono do sistema</CardDescription>
        </CardHeader>
        <CardContent>
          {outboxMetrics ? <div className="space-y-4">
            <div className="grid grid-cols-2 gap-4">
              <div className="text-center p-4 bg-muted rounded-xl">
                <div className="text-2xl font-bold text-foreground">{outboxMetrics.pending}</div>
                <div className="text-sm text-muted-foreground">Pendentes</div>
              </div>
              <div className="text-center p-4 bg-yellow-50 dark:bg-yellow-950/30 rounded-xl">
                <div className="text-2xl font-bold text-yellow-700 dark:text-yellow-300">{outboxMetrics.failed}</div>
                <div className="text-sm text-yellow-600 dark:text-yellow-300">Em falha</div>
              </div>
              <div className="text-center p-4 bg-red-50 dark:bg-red-950/30 rounded-xl">
                <div className="text-2xl font-bold text-red-700 dark:text-red-300">{outboxMetrics.dead}</div>
                <div className="text-sm text-red-600 dark:text-red-300">Esgotado / bloqueado</div>
              </div>
              <div className="text-center p-4 bg-green-50 dark:bg-green-950/30 rounded-xl">
                <div className="text-2xl font-bold text-green-700 dark:text-green-300">{outboxMetrics.processing}</div>
                <div className="text-sm text-green-600 dark:text-green-300">Processando</div>
              </div>
            </div>
            
            <div className="text-sm text-muted-foreground">
              Evento mais antigo pendente: 
              <span className={`font-medium ml-1 ${
                (outboxMetrics.oldest_pending_minutes ?? 0) > 30 ? 'text-red-600 dark:text-red-300' : 'text-green-600 dark:text-green-300'
              }`}>
                {outboxMetrics.oldest_pending_minutes == null ? "—" : outboxMetrics.oldest_pending_minutes + " minutos"}
              </span>
            </div>
            
            {(outboxMetrics.oldest_pending_minutes ?? 0) > 30 && (
              <Alert variant="destructive">
                <AlertTriangle className="h-4 w-4" />
                <AlertTitle>Outbox com eventos antigos</AlertTitle>
                <AlertDescription>Investigue os bloqueios e a operação antes de executar qualquer reprocessamento.</AlertDescription>
              </Alert>
            )}
          </div> : <p role="alert" className="text-sm text-muted-foreground">Métricas da fila indisponíveis.</p>}
        </CardContent>
      </Card>

      {/* Worker Control */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Cpu className="h-5 w-5" />
            Worker Control
          </CardTitle>
          <CardDescription>Controle do processamento assíncrono</CardDescription>
        </CardHeader>
        <CardContent>
          <div className="space-y-4">
            <div className="space-y-2">
              <h4 className="font-medium">Ações Rápidas</h4>
              <div className="grid grid-cols-1 gap-2">
                <Button variant="outline" className="justify-start" onClick={onRunWorker}>
                  <Cpu className="h-4 w-4 mr-2" />
                  Executar Worker
                </Button>
                <Button variant="outline" className="justify-start" onClick={onRecalcAggregates}>
                  <Database className="h-4 w-4 mr-2" />
                  Recalcular Todos Aggregates
                </Button>
                <Button variant="outline" className="justify-start" asChild>
                  <WorkspaceLink href="/super-admin/diagnostics/falhas">
                    <Database className="h-4 w-4 mr-2" />
                    Ver Detalhes da Outbox
                  </WorkspaceLink>
                </Button>
              </div>
            </div>
            
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
