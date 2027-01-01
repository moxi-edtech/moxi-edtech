// apps/web/src/app/super-admin/health/page.tsx
'use client';

import { DashboardHeader } from "@/components/dashboard/DashboardHeader";
import { useSuperAdminWorkspace, WorkspaceLink } from "@/components/super-admin/workspace-navigation";
import { Button } from '@/components/ui/Button';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { useHealthData } from './hooks';
import { AlertsTab } from '@/components/super-admin/health/AlertsTab';
import { SchoolsTab } from '@/components/super-admin/health/SchoolsTab';
import { WorkersTab } from '@/components/super-admin/health/WorkersTab';
import { StudentIntegrityTab } from "@/components/super-admin/health/StudentIntegrityTab";
import { AcademicIntegrityPanel } from "@/components/super-admin/health/AcademicIntegrityPanel";
import { ArchivedStudentIntegrityTab } from "@/components/super-admin/health/ArchivedStudentIntegrityTab";
import { FiscalProviderAdminTab } from "@/components/super-admin/health/FiscalProviderAdminTab";
import { FiscalModuleTab } from "@/components/super-admin/health/FiscalModuleTab";
import { FiscalDeadOperationsTab } from "@/components/super-admin/health/FiscalDeadOperationsTab";
import { InfraTab } from '@/components/super-admin/health/InfraTab';
import { SystemStatus } from '@/components/super-admin/health/SystemStatus';
import AuditPageView from '@/components/audit/AuditPageView';
import { 
  AlertTriangle, 
  School, 
  Database,
  Cpu,
  FileWarning,
} from 'lucide-react';

export default function AdminHealthDashboard() {
  const workspace = useSuperAdminWorkspace();
  const {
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
  } = useHealthData();

  if (loading) {
    return (
      <div className="min-w-0">
        <div className="w-full min-w-0">
          <div className="animate-pulse space-y-4">
            <div className="h-8 bg-muted rounded-xl w-1/4"></div>
            <div className="h-40 bg-muted rounded-xl"></div>
            <div className="h-10 bg-muted rounded-xl w-full"></div>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              <div className="h-64 bg-muted rounded-xl"></div>
              <div className="h-64 bg-muted rounded-xl"></div>
              <div className="h-64 bg-muted rounded-xl"></div>
            </div>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="min-w-0">
      <AuditPageView portal="super_admin" acao="PAGE_VIEW" entity="health_dashboard" />
      <div className="w-full min-w-0 space-y-6">
        {/* Header */}
        <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-4">
          <div>{!workspace && <DashboardHeader title="Saúde da rede" />}{lastUpdated && <p className="text-xs text-muted-foreground">Actualizado: {lastUpdated}</p>}</div>
          <div className="flex flex-wrap gap-2">
            <Button 
              variant="outline" 
              size="sm"
              onClick={() => loadHealthData()}
              disabled={refreshing}
            >
              {refreshing ? 'A actualizar...' : 'Actualizar'}
            </Button>
          </div>
        </div>

        {/* Status Geral */}
        <div className="min-w-0">
          <SystemStatus systemHealth={systemHealth} escolas={escolas} />
        </div>

        {/* Tabs Principal */}
        <Tabs defaultValue="alertas" className="min-w-0 space-y-3">
          <TabsList className="grid h-auto w-full grid-cols-2 gap-1 rounded-xl md:grid-cols-6">
            <TabsTrigger value="alertas" className="flex h-auto min-h-10 min-w-0 items-center gap-2 whitespace-normal rounded-xl px-2 text-center">
              <AlertTriangle className="h-4 w-4" />
              Alertas
            </TabsTrigger>
            <TabsTrigger value="escolas" className="flex h-auto min-h-10 min-w-0 items-center gap-2 whitespace-normal rounded-xl px-2 text-center">
              <School className="h-4 w-4" />
              Escolas ({schoolsAvailable ? escolas.length : "—"})
            </TabsTrigger>
            <TabsTrigger value="outbox" className="flex h-auto min-h-10 min-w-0 items-center gap-2 whitespace-normal rounded-xl px-2 text-center">
              <Database className="h-4 w-4" />
              Outbox & Workers
            </TabsTrigger>
            <TabsTrigger value="integridade" className="flex h-auto min-h-10 min-w-0 items-center gap-2 whitespace-normal rounded-xl px-2 text-center">
              <AlertTriangle className="h-4 w-4" /> Integridade
            </TabsTrigger>
            <TabsTrigger value="fiscal" className="flex h-auto min-h-10 min-w-0 items-center gap-2 whitespace-normal rounded-xl px-2 text-center">
              <FileWarning className="h-4 w-4" /> Fiscal
            </TabsTrigger>
            <TabsTrigger value="infra" className="flex h-auto min-h-10 min-w-0 items-center gap-2 whitespace-normal rounded-xl px-2 text-center">
              <Cpu className="h-4 w-4" />
              Infraestrutura
            </TabsTrigger>
          </TabsList>

          <TabsContent value="alertas">
            <AlertsTab alertas={alertas} available={outboxMetrics !== null && infraMetrics !== null && infraMetrics.db_size_limit_mb !== null} />
          </TabsContent>
          <TabsContent value="escolas">
            {schoolsAvailable ? <SchoolsTab escolas={escolas} /> : <p role="alert" className="text-sm text-muted-foreground">Métricas das escolas indisponíveis.</p>}
          </TabsContent>
          <TabsContent value="outbox">
            <WorkersTab 
              outboxMetrics={outboxMetrics} 
              onRunWorker={handleRunOutboxWorker}
              onRecalcAggregates={handleRecalcAggregates}
            />
          </TabsContent>
          <TabsContent value="integridade" className="space-y-6"><StudentIntegrityTab /><ArchivedStudentIntegrityTab /><AcademicIntegrityPanel schools={schoolsAvailable ? escolas : []} /></TabsContent>
          <TabsContent value="fiscal" className="space-y-6"><FiscalProviderAdminTab schools={schoolsAvailable ? escolas : []} /><FiscalModuleTab schools={schoolsAvailable ? escolas : []} /><FiscalDeadOperationsTab /></TabsContent>
          <TabsContent value="infra">
            {infraMetrics ? <InfraTab
              infraMetrics={infraMetrics}
              onRefresh={loadHealthData}
              onRunWorker={handleRunOutboxWorker}
              onRecalcAggregates={handleRecalcAggregates}
              onForceRefreshFinancialMVs={handleForceRefreshFinancialMVs}
            /> : <p role="alert" className="text-sm text-muted-foreground">Métricas de infraestrutura indisponíveis.</p>}
          </TabsContent>
        </Tabs>
        
        {/* Footer Actions */}
        <div className="pt-4 border-t border-border">
          <div className="flex flex-wrap justify-between items-center gap-4">
            <div className="text-sm text-muted-foreground">
              <p>KLASSE Admin • Sistema de monitoramento para Angola</p>
              <p className="mt-1">Para suporte emergencial: +244 944 811 150 (WhatsApp)</p>
            </div>
            
            <div className="flex flex-wrap gap-2">
              <Button variant="outline" size="sm" asChild>
                <WorkspaceLink href="/super-admin/diagnostics">
                  Ver Logs Completos
                </WorkspaceLink>
              </Button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
