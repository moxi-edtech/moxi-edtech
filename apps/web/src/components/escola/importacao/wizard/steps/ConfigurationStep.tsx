"use client";

import { useState, useMemo } from "react";
import { Loader2, CheckCircle, Save, Info, ArrowLeft, X, AlertCircle } from "lucide-react";
import { buildEscolaUrl } from "@/lib/escola/url";
import { useUserRole } from "@/hooks/useUserRole";
import { useToast } from "@/components/feedback/FeedbackSystem";

type Curso = {
  id: string;
  nome: string;
  codigo: string;
  status_aprovacao: 'pendente' | 'aprovado';
  import_id: string;
};

type Turma = {
  id: string;
  nome: string;
  turma_codigo: string;
  curso_id: string | null;
  classe_id: string | null;
  turno: string | null;
  status_validacao: 'rascunho' | 'ativo';
  import_id: string;
  curso_nome: string; // From get_import_summary
  curso_status: 'pendente' | 'aprovado'; // From get_import_summary
  classe_nome: string; // From get_import_summary
};

type SummaryData = {
  cursos: Curso[];
  turmas: Turma[];
};

type ConfigurationStepProps = {
  escolaId: string;
  importId: string;
  initialSummaryData: SummaryData;
  onComplete: () => void;
  onBack: () => void;
};

export default function ConfigurationStep({
  escolaId,
  importId,
  initialSummaryData,
  onComplete,
  onBack,
}: ConfigurationStepProps) {
  const [loading, setLoading] = useState(false);
  const [cursosToConfigure, setCursosToConfigure] = useState<Curso[]>(initialSummaryData.cursos || []);
  const turmasToConfigure = initialSummaryData.turmas || [];
  const { userRole, isLoading: loadingRole } = useUserRole();
  const { success, error } = useToast();

  const canApproveCourses = useMemo(() => userRole === 'admin' || userRole === 'superadmin', [userRole]);

  const handleCursoChange = (id: string, field: keyof Curso, value: any) => {
    setCursosToConfigure((prev) =>
      prev.map((curso) => (curso.id === id ? { ...curso, [field]: value } : curso))
    );
  };

  const handleSaveConfiguration = async () => {
    setLoading(true);
    try {
      const payload = {
        cursos: cursosToConfigure.map(c => ({
            id: c.id,
            nome: c.nome,
            status_aprovacao: c.status_aprovacao // Admins can change this
        })),
        turmas: [],
      };

      const response = await fetch(`/api/migracao/${importId}/configure`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });

      const result = await response.json();

      if (!response.ok) {
        throw new Error(result.error || "Erro ao salvar configurações.");
      }

      success("Configurações salvas com sucesso.");
      onComplete();
    } catch (error: any) {
      console.error("Erro ao salvar configurações:", error);
      error(error.message || "Erro de conexão ao salvar configurações.");
    } finally {
      setLoading(false);
    }
  };

  if (loading || loadingRole) {
    return (
      <div className="flex flex-col items-center gap-2 text-muted-foreground py-20">
        <Loader2 className="h-6 w-6 animate-spin text-teal-600" />
        <p>Carregando dados para configuração...</p>
      </div>
    );
  }

  const hasCursosToApprove = useMemo(() => cursosToConfigure.some(c => c.status_aprovacao === 'pendente'), [cursosToConfigure]);

  return (
    <div className="space-y-6">
      <div className="p-4 bg-muted border border-border rounded-lg flex items-start gap-3 text-sm text-foreground">
        <Info className="h-5 w-5 flex-shrink-0" />
        <div>
          <h3 className="font-bold">Ajuste os itens criados durante a importação.</h3>
          <p className="mt-1">
            Configure os cursos pendentes. As turmas são criadas na estrutura académica com currículo válido.
          </p>
        </div>
      </div>

      {cursosToConfigure.length > 0 && (
        <div className="space-y-4">
          <h2 className="text-lg font-semibold text-foreground">Cursos Novos/Pendentes</h2>
          {cursosToConfigure.map((curso) => (
            <div key={curso.id} className="border border-border rounded-lg p-4 space-y-2">
              <div className="flex items-center justify-between">
                <h4 className="font-bold text-foreground">{curso.nome} ({curso.codigo})</h4>
                {curso.status_aprovacao === 'pendente' && (
                  <span className="px-2 py-0.5 text-xs font-semibold text-orange-700 bg-orange-50 rounded-full border border-orange-200">
                    Pendente
                  </span>
                )}
                {curso.status_aprovacao === 'aprovado' && (
                  <span className="px-2 py-0.5 text-xs font-semibold text-emerald-700 bg-emerald-50 rounded-full border border-emerald-200">
                    Aprovado
                  </span>
                )}
              </div>
              
              <div>
                <label className="block text-xs font-medium text-muted-foreground mb-1">Nome do Curso</label>
                <input
                  type="text"
                  value={curso.nome}
                  onChange={(e) => handleCursoChange(curso.id, 'nome', e.target.value)}
                  className="w-full rounded-md border-border shadow-sm text-sm"
                />
              </div>

              {curso.status_aprovacao === 'pendente' && canApproveCourses && (
                <button
                  onClick={() => handleCursoChange(curso.id, 'status_aprovacao', 'aprovado')}
                  className="px-4 py-2 text-sm font-medium text-white bg-green-600 rounded-md hover:bg-green-700 mt-2"
                >
                  <CheckCircle className="inline-block w-4 h-4 mr-2" /> Aprovar Curso
                </button>
              )}
              {curso.status_aprovacao === 'pendente' && !canApproveCourses && (
                <div className="p-2 text-xs text-orange-700 bg-orange-50 border border-orange-200 rounded-md mt-2">
                    <AlertCircle className="inline-block w-3 h-3 mr-1" /> Este curso precisa da aprovação de um Administrador para ser ativado.
                </div>
              )}
            </div>
          ))}
        </div>
      )}

      {turmasToConfigure.length > 0 && (
        <div className="space-y-3">
          <h2 className="text-lg font-semibold text-foreground">Turmas da importação</h2>
          {turmasToConfigure.map(turma => (
            <div key={turma.id} className="border border-border rounded-xl p-4">
              <p className="font-semibold text-foreground">{turma.nome}</p>
              <p className="text-sm text-muted-foreground">{turma.turma_codigo} · {turma.status_validacao === 'ativo' ? 'Activa' : 'Rever estrutura académica'}</p>
            </div>
          ))}
        </div>
      )}

      {(cursosToConfigure.length === 0 && turmasToConfigure.length === 0) && (
        <div className="text-center py-10 text-muted-foreground">
            Nenhuma estrutura para configurar nesta importação.
        </div>
      )}

      <div className="flex justify-between gap-3 pt-4 border-t border-border">
        <button
          onClick={onBack}
          className="px-4 py-2 text-sm font-medium text-muted-foreground hover:text-foreground flex items-center gap-2"
        >
          <ArrowLeft className="h-4 w-4" /> Voltar
        </button>
        <button
          onClick={handleSaveConfiguration}
          disabled={loading}
          className={`
            inline-flex items-center justify-center gap-2
            rounded-lg px-4 py-2.5 text-sm font-medium
            bg-klasse-gold text-klasse-gold-900
            hover:brightness-95
            disabled:opacity-50 disabled:cursor-not-allowed
            focus:outline-none focus:ring-2 focus:ring-ring focus:ring-offset-2
            transition-colors
          `}
        >
          {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
          <span>{loading ? "Salvando..." : "Salvar Configurações"}</span>
        </button>
      </div>
    </div>
  );
}
