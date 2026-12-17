"use client";

import { useState } from "react";
import Link from "next/link";
import { useParams, usePathname } from "next/navigation";
import { FlaskConical, Play, CheckCircle2, AlertOctagon } from "lucide-react";
import ConfigSystemShell from "@/components/escola/settings/ConfigSystemShell";
import { buildConfigMenuItems } from "../_shared/menuItems";
import { useEscolaId } from "@/hooks/useEscolaId";
import { buildContextualPortalHref } from "@/lib/navigation";

type SimulationConflict = { severity: "critical" | "warning"; message: string };
type SimulationResult = {
  status: "success" | "warning" | "error";
  conflicts: SimulationConflict[];
};

/**
 * Teste de configuração: mostra apenas o resultado real da API de preview.
 * Sem dados da API, diz indisponível — nunca inventa estatísticas, conflitos
 * ou uma «aplicação» que não grava nada. Corrigir pendências é no Estado da
 * escola, com o Assist, no lugar.
 */
export default function SandboxConfiguracoesPage() {
  const params = useParams() as { id?: string };
  const escolaId = params?.id;
  const { escolaSlug } = useEscolaId();
  const escolaParam = escolaSlug || escolaId;
  const pathname = usePathname();
  const base = buildContextualPortalHref(escolaParam, "/admin/configuracoes", pathname);
  const menuItems = buildConfigMenuItems(base);

  const [simulating, setSimulating] = useState(false);
  const [result, setResult] = useState<SimulationResult | null>(null);
  const [unavailable, setUnavailable] = useState<string | null>(null);

  const runSimulation = async () => {
    if (!escolaParam || simulating) return;
    setSimulating(true);
    setResult(null);
    setUnavailable(null);
    try {
      const res = await fetch(`/api/escola/${escolaParam}/admin/setup/preview`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ changes: {} }),
      });
      const json = await res.json().catch(() => null);
      const data = json?.data;
      const conflicts = Array.isArray(data?.conflicts)
        ? data.conflicts.filter(
            (c: unknown): c is SimulationConflict =>
              typeof c === "object" && c !== null &&
              ((c as SimulationConflict).severity === "critical" ||
                (c as SimulationConflict).severity === "warning") &&
              typeof (c as SimulationConflict).message === "string",
          )
        : null;
      if (!res.ok || conflicts === null) {
        setUnavailable("Não foi possível verificar a configuração agora. Nenhum dado foi alterado.");
        return;
      }
      setResult({
        status: conflicts.some((c) => c.severity === "critical")
          ? "error"
          : conflicts.length > 0
            ? "warning"
            : "success",
        conflicts,
      });
    } catch {
      setUnavailable("Não foi possível verificar a configuração agora. Nenhum dado foi alterado.");
    } finally {
      setSimulating(false);
    }
  };

  return (
    <ConfigSystemShell
      escolaId={escolaParam ?? ""}
      title="Teste de configuração"
      subtitle="Verifique conflitos antes de publicar alterações."
      menuItems={menuItems}
      showInternalMenu={false} compact
      embedded
      backHref={base}
      prevHref={`${base}/avancado`}
      nextHref={`${base}/sistema`}
    >
      <div className="space-y-6">
        <div className="rounded-xl border border-border bg-card p-4 text-foreground">
          <div className="flex flex-col items-start gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <h2 className="flex items-center gap-2 text-sm font-semibold">
                <FlaskConical className="h-5 w-5" /> Verificação sem gravar
              </h2>
              <p className="mt-1 text-sm text-muted-foreground">
                Consulta o estado actual da configuração e lista conflitos
                reais. Não altera dados da escola.
              </p>
            </div>
            <button
              type="button"
              onClick={runSimulation}
              disabled={simulating}
              className="inline-flex min-h-11 items-center gap-2 rounded-full bg-klasse-gold px-6 py-3 text-sm font-bold text-klasse-gold-900 disabled:opacity-60"
            >
              <Play className="h-4 w-4 fill-current" />
              {simulating ? "A verificar..." : result || unavailable ? "Verificar novamente" : "Verificar configuração"}
            </button>
          </div>
        </div>

        {simulating && (
          <p className="py-8 text-center text-sm text-muted-foreground" aria-live="polite">
            A verificar a configuração...
          </p>
        )}

        {unavailable && !simulating && (
          <div role="alert" className="rounded-xl border border-border bg-card p-4 text-sm">
            <p className="font-semibold">Verificação indisponível</p>
            <p className="mt-1 text-muted-foreground">{unavailable}</p>
          </div>
        )}

        {result && !simulating && (
          <div className="overflow-hidden rounded-xl border border-border bg-card shadow-sm" aria-live="polite">
            <div className="border-b border-border bg-muted px-6 py-4">
              <h3 className="text-sm font-bold text-foreground">Relatório de validação</h3>
            </div>
            <div className="divide-y divide-border">
              {result.conflicts.length === 0 ? (
                <div className="flex flex-col items-center justify-center p-8 text-center">
                  <CheckCircle2 className="mb-3 h-6 w-6 text-emerald-600" />
                  <p className="font-semibold text-foreground">Sem conflitos detectados</p>
                  <p className="text-sm text-muted-foreground">
                    A verificação não encontrou conflitos na configuração actual.
                  </p>
                </div>
              ) : (
                result.conflicts.map((conflict, idx) => (
                  <div key={idx} className="flex items-start gap-3 px-6 py-4">
                    <AlertOctagon className={`h-5 w-5 shrink-0 ${conflict.severity === "critical" ? "text-red-500" : "text-amber-500"}`} />
                    <div>
                      <p className="text-sm font-medium text-foreground">{conflict.message}</p>
                      <p className="mt-0.5 text-xs text-muted-foreground">
                        {conflict.severity === "critical"
                          ? "Correção obrigatória antes de publicar."
                          : "Recomendamos verificar, mas não impede a publicação."}
                      </p>
                    </div>
                  </div>
                ))
              )}
            </div>
            <div className="border-t border-border px-6 py-4">
              <Link
                href={`${base}/sistema`}
                className="inline-flex min-h-11 items-center rounded-xl border border-border px-3 text-sm font-medium"
              >
                Resolver no Estado da escola
              </Link>
            </div>
          </div>
        )}
      </div>
    </ConfigSystemShell>
  );
}
