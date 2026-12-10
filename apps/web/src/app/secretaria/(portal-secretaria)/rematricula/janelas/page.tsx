"use client";
import { PORTAL_PAGE_INSET } from "@/lib/layout/portal-page";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { CalendarClock, CheckCircle2, Loader2, Plus, Power, Trash2 } from "lucide-react";
import { DashboardHeader } from "@/components/layout/DashboardHeader";
import { useToast, useConfirm } from "@/components/feedback/FeedbackSystem";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { useEscolaId } from "@/hooks/useEscolaId";
import { buildPortalHref } from "@/lib/navigation";

type AnoLetivo = {
  id: string;
  ano: number;
  ativo: boolean | null;
};

type Janela = {
  id: string;
  ano_letivo: number;
  data_inicio: string;
  data_fim: string;
  ativa: boolean;
  observacao: string | null;
  created_at: string | null;
  updated_at: string | null;
};

type FormState = {
  ano_letivo: string;
  data_inicio: string;
  data_fim: string;
  ativa: boolean;
  observacao: string;
};

function getInitialFormState(anoId?: number): FormState {
  const now = new Date();
  const later = new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000); // +30 days
  const offsetMs = -60 * 60_000; // Africa/Luanda (UTC+1)
  return {
    ano_letivo: anoId ? String(anoId) : "",
    data_inicio: new Date(now.getTime() - offsetMs).toISOString().slice(0, 16),
    data_fim: new Date(later.getTime() - offsetMs).toISOString().slice(0, 16),
    ativa: true,
    observacao: "",
  };
}

function toLocalInputValue(value: string | null | undefined) {
  if (!value) return "";
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return "";
  const offsetMs = -60 * 60_000; // Africa/Luanda (UTC+1)
  return new Date(date.getTime() - offsetMs).toISOString().slice(0, 16);
}

function toIsoFromLocal(value: string) {
  return new Date(`${value}:00+01:00`).toISOString();
}

function formatDateTime(value: string) {
  return new Intl.DateTimeFormat("pt-AO", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: "Africa/Luanda",
  }).format(new Date(value));
}

function isOpen(janela: Janela) {
  const now = Date.now();
  return janela.ativa && new Date(janela.data_inicio).getTime() <= now && new Date(janela.data_fim).getTime() >= now;
}

function getWindowStatus(janela: Janela) {
  if (!janela.ativa) return { label: "Inativa", class: "bg-muted text-muted-foreground" };
  const now = Date.now();
  const inicio = new Date(janela.data_inicio).getTime();
  const fim = new Date(janela.data_fim).getTime();

  if (now < inicio) return { label: "Agendada", class: "bg-blue-50 text-blue-700" };
  if (now > fim) return { label: "Encerrada", class: "bg-red-50 text-red-700" };
  return { label: "Aberta Agora", class: "bg-emerald-50 text-emerald-700" };
}

export default function RematriculaJanelasPage() {
  const { success, error: toastError } = useToast();
  const confirm = useConfirm();
  const { escolaId, escolaSlug } = useEscolaId();
  const escolaParam = escolaSlug || escolaId;
  const [anos, setAnos] = useState<AnoLetivo[]>([]);
  const [items, setItems] = useState<Janela[]>([]);
  const [form, setForm] = useState<FormState>(getInitialFormState());
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingVersion, setEditingVersion] = useState<string | null>(null);
  const [loadError, setLoadError] = useState("");
  const endpoint = escolaParam ? `/api/secretaria/rematricula/janelas?escolaId=${encodeURIComponent(escolaParam)}` : null;
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  const activeWindow = useMemo(() => items.find(isOpen) ?? null, [items]);


  const load = useCallback(async () => {
    if (!endpoint) return;
    setLoading(true);
    setLoadError("");
    try {
      const res = await fetch(endpoint!, { cache: "no-store" });
      const json = await res.json();
      if (!res.ok || !json.ok) throw new Error(json.error || "Falha ao carregar janelas");
      setItems(json.items ?? []);
      setAnos(json.anos ?? []);
      setForm((current) => {
        if (current.ano_letivo || !json.anos?.length) return current;
        return { ...current, ano_letivo: String(json.anos[0].ano ?? "") };
      });
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : "Não foi possível carregar as janelas.");
    } finally {
      setLoading(false);
    }
  }, [endpoint]);

  useEffect(() => {
    load();
  }, [load]);

  const resetForm = () => {
    setEditingId(null);
    setEditingVersion(null);
    setForm(getInitialFormState(anos[0]?.ano));
  };

  const edit = (janela: Janela) => {
    setEditingId(janela.id);
    setEditingVersion(janela.updated_at);
    setForm({
      ano_letivo: String(janela.ano_letivo),
      data_inicio: toLocalInputValue(janela.data_inicio),
      data_fim: toLocalInputValue(janela.data_fim),
      ativa: janela.ativa,
      observacao: janela.observacao ?? "",
    });
  };

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!endpoint || saving || loading || loadError) return;
    if (!form.ano_letivo || !form.data_inicio || !form.data_fim) {
      toastError("Dados incompletos", "Informe ano letivo, início e fim da janela.");
      return;
    }

    setSaving(true);
    try {
      const payload = {
        ...(editingId ? { id: editingId, expected_updated_at: editingVersion ?? undefined } : {}),
        ano_letivo: Number(form.ano_letivo),
        data_inicio: toIsoFromLocal(form.data_inicio),
        data_fim: toIsoFromLocal(form.data_fim),
        ativa: form.ativa,
        observacao: form.observacao || null,
      };

      const res = await fetch(endpoint!, {
        method: editingId ? "PATCH" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const json = await res.json();
      if (!res.ok || !json.ok) throw new Error(json.error || "Falha ao salvar janela");

      success("Janela guardada", `Estado: ${getWindowStatus(json.item).label}.`);
      resetForm();
      await load();
    } catch (err) {
      toastError("Falha ao salvar", err instanceof Error ? err.message : "Não foi possível salvar a janela.");
    } finally {
      setSaving(false);
    }
  };

  const toggle = async (janela: Janela) => {
    if (!endpoint || saving || loading || loadError) return;
    setSaving(true);
    try {
      const res = await fetch(endpoint!, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: janela.id, ativa: !janela.ativa, expected_updated_at: janela.updated_at ?? undefined }),
      });
      const json = await res.json();
      if (!res.ok || !json.ok) throw new Error(json.error || "Falha ao atualizar janela");
      success(!janela.ativa ? "Janela ativada" : "Janela desativada", "Estado da janela atualizado.");
      await load();
    } catch (err) {
      toastError("Falha ao atualizar", err instanceof Error ? err.message : "Não foi possível atualizar a janela.");
    } finally {
      setSaving(false);
    }
  };

  const remove = async (janela: Janela) => {
    if (!endpoint || saving || loading || loadError) return;
    const ok = await confirm({
      title: "Remover janela",
      message: `Deseja remover a janela de rematrícula de ${janela.ano_letivo}? Esta ação não remove candidaturas já submetidas.`,
      confirmLabel: "Remover",
      cancelLabel: "Cancelar",
      variant: "danger",
    });
    if (!ok) return;

    setSaving(true);
    try {
      const res = await fetch(endpoint!, {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: janela.id }),
      });
      const json = await res.json();
      if (!res.ok || !json.ok) throw new Error(json.error || "Falha ao remover janela");
      success("Janela removida", "A janela foi removida.");
      await load();
    } catch (err) {
      toastError("Falha ao remover", err instanceof Error ? err.message : "Não foi possível remover a janela.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className={`${PORTAL_PAGE_INSET} space-y-6`}>
      <DashboardHeader
        title="Janelas de Rematrícula"
        description="Abra ou feche o período em que alunos podem confirmar a rematrícula pelo portal."
        breadcrumbs={[
          { label: "Secretaria", href: "/secretaria" },
          { label: "Rematrícula", href: buildPortalHref(escolaParam, "/secretaria/rematricula") },
          { label: "Janelas" },
        ]}
      />

      {loadError && <div role="alert" className="rounded-xl border border-destructive/30 p-4 text-sm"><p>{loadError}</p><button type="button" onClick={()=>void load()} className="mt-2 font-semibold underline">Tentar novamente</button></div>}
      <div className="rounded-xl border border-border bg-card p-5 shadow-sm">
        <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
          <div>
            <p className="text-xs font-semibold uppercase tracking-[0.2em] text-muted-foreground">Estado atual</p>
            <h2 className="mt-1 text-lg font-bold text-foreground">
              {loading ? "A consultar janelas…" : loadError ? "Estado indisponível" : activeWindow ? `Janela aberta para ${activeWindow.ano_letivo}` : "Nenhuma janela aberta agora"}
            </h2>
            <p className="mt-1 text-sm text-muted-foreground">
              {activeWindow
                ? `Aberta até ${formatDateTime(activeWindow.data_fim)}.`
                : "O banner de rematrícula não aparece para alunos enquanto não houver janela ativa."}
            </p>
          </div>
          <Link
            href={buildPortalHref(escolaParam, "/secretaria/rematricula")}
            className="rounded-xl border border-border px-4 py-2 text-sm font-semibold text-foreground hover:bg-muted"
          >
            Voltar para promoção em massa
          </Link>
        </div>
      </div>

      <div className="grid gap-6 lg:grid-cols-[380px_1fr]">
        <form onSubmit={submit} className="rounded-xl border border-border bg-card p-5 shadow-sm">
          <div className="mb-4 flex items-center gap-2">
            <CalendarClock className="h-5 w-5 text-amber-600" />
            <h2 className="text-sm font-bold text-foreground">
              {editingId ? "Editar janela" : "Nova janela"}
            </h2>
          </div>

          <div className="space-y-4">
            <label className="block">
              <span className="mb-1 block text-xs font-semibold text-foreground">Ano letivo</span>
              <select
                value={form.ano_letivo}
                onChange={(event) => setForm((current) => ({ ...current, ano_letivo: event.target.value }))}
                className="w-full rounded-lg border border-border p-3 text-sm focus:border-teal-500 focus:ring-teal-500"
                required
              >
                <option value="">Selecione...</option>
                {anos.map((ano) => (
                  <option key={ano.id} value={ano.ano}>
                    {ano.ano}{ano.ativo ? " · ativo" : ""}
                  </option>
                ))}
              </select>
            </label>

            <Input
              label="Início"
              type="datetime-local"
              value={form.data_inicio}
              onChange={(event) => setForm((current) => ({ ...current, data_inicio: event.target.value }))}
              required
            />

            <Input
              label="Fim"
              type="datetime-local"
              value={form.data_fim}
              onChange={(event) => setForm((current) => ({ ...current, data_fim: event.target.value }))}
              required
            />

            <label className="block">
              <span className="mb-1 block text-xs font-semibold text-foreground">Observação</span>
              <textarea
                value={form.observacao}
                onChange={(event) => setForm((current) => ({ ...current, observacao: event.target.value }))}
                maxLength={500}
                rows={3}
                className="w-full rounded-lg border border-border p-3 text-sm focus:border-teal-500 focus:ring-teal-500"
                placeholder="Ex.: Rematrícula online aberta para alunos sem pendências"
              />
            </label>

            <label className="flex items-center gap-2 rounded-xl border border-border bg-muted p-3 text-sm font-semibold text-foreground">
              <input
                type="checkbox"
                checked={form.ativa}
                onChange={(event) => setForm((current) => ({ ...current, ativa: event.target.checked }))}
              />
              Janela ativa
            </label>
          </div>

          <div className="mt-5 flex flex-col gap-2 sm:flex-row">
            <Button type="submit" tone="gold" disabled={saving || loading}>
              {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Plus className="h-4 w-4" />}
              {editingId ? "Salvar alterações" : "Criar janela"}
            </Button>
            {editingId && (
              <Button type="button" variant="outline" onClick={resetForm} disabled={saving || loading || !!loadError}>
                Cancelar edição
              </Button>
            )}
          </div>
        </form>

        <section className="rounded-xl border border-border bg-card shadow-sm">
          <div className="border-b border-border px-5 py-4">
            <h2 className="text-sm font-bold text-foreground">Janelas cadastradas</h2>
            <p className="mt-1 text-xs text-muted-foreground">
              A janela ativa e dentro do intervalo é a única que libera o banner no portal do aluno.
            </p>
          </div>

          {loading ? (
            <div className="flex items-center gap-2 p-5 text-sm text-muted-foreground">
              <Loader2 className="h-4 w-4 animate-spin" />
              Carregando...
            </div>
          ) : items.length === 0 ? (
            <div className="p-8 text-center text-sm text-muted-foreground">
              Nenhuma janela cadastrada.
            </div>
          ) : (
            <div className="divide-y divide-border">
              {items.map((janela) => {
                const status = getWindowStatus(janela);
                const hasStarted = new Date(janela.data_inicio).getTime() <= Date.now();
                return (
                  <article key={janela.id} className="p-5">
                    <div className="flex flex-col gap-4 md:flex-row md:items-start md:justify-between">
                      <div>
                        <div className="flex flex-wrap items-center gap-2">
                          <h3 className="text-base font-bold text-foreground">Ano letivo {janela.ano_letivo}</h3>
                          <span className={`rounded-full px-2 py-1 text-[10px] font-bold uppercase ${status.class}`}>
                            {status.label}
                          </span>
                        </div>
                        <p className="mt-2 text-sm text-muted-foreground">
                          {formatDateTime(janela.data_inicio)} até {formatDateTime(janela.data_fim)}
                        </p>
                        {janela.observacao && (
                          <p className="mt-2 text-xs text-muted-foreground">{janela.observacao}</p>
                        )}
                      </div>

                      <div className="flex flex-wrap gap-2">
                        <Button type="button" size="sm" variant="outline" onClick={() => edit(janela)} disabled={saving}>
                          Editar
                        </Button>
                        <Button type="button" size="sm" variant="outline" onClick={() => toggle(janela)} disabled={saving}>
                          {janela.ativa ? <Power className="h-4 w-4" /> : <CheckCircle2 className="h-4 w-4" />}
                          {janela.ativa ? "Desativar" : "Ativar"}
                        </Button>
                        <Button 
                          type="button" 
                          size="sm" 
                          tone="red" 
                          onClick={() => remove(janela)} 
                          disabled={saving || hasStarted}
                          title={hasStarted ? "Janelas que já iniciaram não podem ser removidas, apenas desativadas." : ""}
                        >
                          <Trash2 className="h-4 w-4" />
                          Remover
                        </Button>
                      </div>
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
