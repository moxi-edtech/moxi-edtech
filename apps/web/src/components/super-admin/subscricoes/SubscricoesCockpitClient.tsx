"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { WorkspaceLink as Link } from "@/components/super-admin/workspace-navigation";
import { Mail, MessageCircle, RefreshCw, FileText, CheckCircle2, XCircle } from "lucide-react";
import { useToast, useConfirm } from "@/components/feedback/FeedbackSystem";
import { Button } from "@/components/ui/Button";

type CentroItem = {
  id: string;
  escola_id: string;
  nome: string;
  abrev: string | null;
  status: string;
  plano: string;
  subscription_status: string;
  trial_ends_at: string | null;
  municipio: string | null;
  provincia: string | null;
  email: string | null;
  telefone: string | null;
  capacidade_max: number | null;
  updated_at: string | null;
  last_automated_reminder_at: string | null;
  last_manual_reminder_at: string | null;
  last_commercial_contact_at: string | null;
  commercial_notes: string | null;
  billing?: {
    id: string;
    status: string;
    data_renovacao: string;
    valor_kz: number;
    last_payment_status: string | null;
    last_payment_id: string | null;
    comprovativo_url: string | null;
  } | null;
};

function daysLeft(trialEndsAt: string | null) {
  if (!trialEndsAt) return null;
  return Math.ceil((new Date(trialEndsAt).getTime() - Date.now()) / 86_400_000);
}

function getStatus(item: CentroItem) {
  const days = daysLeft(item.trial_ends_at);
  if (item.subscription_status === "expired" || (item.subscription_status === "trial" && days !== null && days < 0)) return "expired";
  if (item.subscription_status === "trial") return "trial";
  if (item.subscription_status === "active") return "active";
  if (item.subscription_status === "past_due") return "past_due";
  return item.subscription_status;
}

function statusLabel(item: CentroItem) {
  const days = daysLeft(item.trial_ends_at);
  const status = getStatus(item);
  if (status === "expired") return "Expirado";
  if (status === "trial") return days == null ? "Trial" : `Trial · ${Math.max(0, days)} dia${days === 1 ? "" : "s"}`;
  if (status === "active") return "Activo";
  if (status === "past_due") return "Em atraso";
  return status;
}

export default function SubscricoesCockpitClient() {
  const { toast, success, error } = useToast();
  const confirm = useConfirm();
  const [items, setItems] = useState<CentroItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [searchTerm, setSearchTerm] = useState("");
  const [statusFilter, setStatusFilter] = useState("all");
  const [provinceFilter, setProvinceFilter] = useState("all");
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [notesEditingId, setNotesEditingId] = useState<string | null>(null);
  const [notesDraft, setNotesDraft] = useState("");

  const notifySuccess = useCallback((title: string) => {
    toast({ variant: "success", title });
  }, [toast]);

  const notifyError = useCallback((title: string) => {
    toast({ variant: "error", title, duration: 6000 });
  }, [toast]);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const centrosRes = await fetch("/api/super-admin/centros-formacao/list", { cache: "no-store" });
      const centrosJson = await centrosRes.json().catch(() => null);
      if (!centrosRes.ok || !centrosJson?.ok) throw new Error(centrosJson?.error || "Falha ao carregar centros");
      setItems(Array.isArray(centrosJson.items) ? centrosJson.items : []);
    } catch (error) {
      notifyError(error instanceof Error ? error.message : "Erro inesperado");
    } finally {
      setLoading(false);
    }
  }, [notifyError]);

  useEffect(() => {
    load();
  }, [load]);

  const stats = useMemo(() => {
    const trial = items.filter((item) => item.subscription_status === "trial").length;
    const expiring = items.filter((item) => {
      const days = daysLeft(item.trial_ends_at);
      return item.subscription_status === "trial" && days !== null && days >= 0 && days <= 2;
    }).length;
    const expired = items.filter((item) => {
      const days = daysLeft(item.trial_ends_at);
      return item.subscription_status === "expired" || (item.subscription_status === "trial" && days !== null && days < 0);
    }).length;
    return { trial, expiring, expired, active: items.filter((item) => item.subscription_status === "active").length };
  }, [items]);

  const filteredItems = useMemo(() => {
    return items.filter((item) => {
      const matchesSearch = 
        item.nome.toLowerCase().includes(searchTerm.toLowerCase()) ||
        (item.email || "").toLowerCase().includes(searchTerm.toLowerCase()) ||
        (item.abrev || "").toLowerCase().includes(searchTerm.toLowerCase());
      
      const status = getStatus(item);
      const matchesStatus = statusFilter === "all" || status === statusFilter;
      const matchesProvince = provinceFilter === "all" || (item.provincia || "") === provinceFilter;
      
      return matchesSearch && matchesStatus && matchesProvince;
    });
  }, [items, searchTerm, statusFilter, provinceFilter]);

  const provinces = useMemo(() => {
    return Array.from(new Set(items.map((item) => item.provincia).filter(Boolean) as string[])).sort();
  }, [items]);

  async function extendTrial(item: CentroItem) {
    setBusyId(item.escola_id);
    try {
      const res = await fetch(`/api/super-admin/centros-formacao/${item.escola_id}/trial/extend`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ days: 5 }),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok || !json?.ok) throw new Error(json?.error || "Falha ao prolongar trial");
      notifySuccess(`Trial prolongado para ${item.nome}`);
      await load();
    } catch (error) {
      notifyError(error instanceof Error ? error.message : "Erro inesperado");
    } finally {
      setBusyId(null);
    }
  }

  async function sendReminder(item: CentroItem) {
    setBusyId(item.escola_id);
    try {
      const res = await fetch(`/api/super-admin/centros-formacao/${item.escola_id}/trial/reminder`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ channel: "email" }),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok || !json?.ok) throw new Error(json?.error || "Falha ao enviar lembrete");
      notifySuccess(`Lembrete enviado para ${json.to || item.email}`);
    } catch (error) {
      notifyError(error instanceof Error ? error.message : "Erro inesperado");
    } finally {
      setBusyId(null);
    }
  }

  async function sendBulkReminders() {
    const targets = items.filter((item) => selectedIds.includes(item.escola_id));
    if (targets.length === 0) {
      toast({ variant: "info", title: "Selecione pelo menos um centro." });
      return;
    }
    
    const ok = await confirm({
      title: "Enviar lembretes",
      message: `Deseja enviar um lembrete por e-mail para os ${targets.length} centros seleccionados?`,
      confirmLabel: "Enviar lembretes",
    });
    if (!ok) return;

    setBusyId("bulk");
    let sent = 0;
    try {
      for (const item of targets) {
        const res = await fetch(`/api/super-admin/centros-formacao/${item.escola_id}/trial/reminder`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ channel: "email" }),
        });
        const json = await res.json().catch(() => null);
        if (res.ok && json?.ok) sent += 1;
      }
      notifySuccess(`${sent}/${targets.length} lembrete(s) enviados.`);
      setSelectedIds([]);
      await load();
    } finally {
      setBusyId(null);
    }
  }

  async function saveNotes(item: CentroItem) {
    setBusyId(item.escola_id);
    try {
      const res = await fetch(`/api/super-admin/centros-formacao/${item.escola_id}/trial/notes`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ notes: notesDraft }),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok || !json?.ok) throw new Error(json?.error || "Falha ao guardar notas");
      notifySuccess("Notas comerciais atualizadas");
      setNotesEditingId(null);
      setNotesDraft("");
      await load();
    } catch (error) {
      notifyError(error instanceof Error ? error.message : "Erro inesperado");
    } finally {
      setBusyId(null);
    }
  }

  async function openWhatsapp(item: CentroItem) {
    setBusyId(item.escola_id);
    try {
      const res = await fetch(`/api/super-admin/centros-formacao/${item.escola_id}/trial/reminder`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ channel: "whatsapp" }),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok || !json?.ok) throw new Error(json?.error || "Falha ao preparar WhatsApp");
      if (json.url) window.open(json.url, "_blank", "noopener,noreferrer");
      else toast({ variant: "info", title: "Mensagem preparada, mas o centro não tem telefone/WhatsApp válido." });
    } catch (error) {
      notifyError(error instanceof Error ? error.message : "Erro inesperado");
    } finally {
      setBusyId(null);
    }
  }

  async function handleConfirmPayment(item: CentroItem) {
    if (!item.billing?.id || !item.billing?.last_payment_id) {
      notifyError("Dados de pagamento incompletos");
      return;
    }

    const ok = await confirm({
      title: "Validar pagamento",
      message: `Deseja confirmar o pagamento de ${item.nome} e activar a subscrição agora?`,
      confirmLabel: "Activar subscrição",
    });
    if (!ok) return;

    setBusyId(item.escola_id);
    try {
      const res = await fetch(`/api/super-admin/billing/assinaturas/${item.billing.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ 
          action: "confirm_receipt", 
          pagamento_id: item.billing.last_payment_id 
        }),
      });

      const json = await res.json();
      if (!res.ok || !json?.ok) throw new Error(json?.error || "Falha ao confirmar pagamento");

      notifySuccess(`Pagamento confirmado e subscrição activada para ${item.nome}`);
      await load();
    } catch (error) {
      notifyError(error instanceof Error ? error.message : "Erro inesperado");
    } finally {
      setBusyId(null);
    }
  }

  async function handleRejectPayment(item: CentroItem) {
    if (!item.billing?.id || !item.billing?.last_payment_id) {
      notifyError("Dados de pagamento incompletos");
      return;
    }

    const motivo = await confirm({
      title: "Rejeitar comprovativo",
      message: `Deseja marcar o comprovativo de ${item.nome} como inválido? Por favor, indique o motivo para que o cliente possa corrigir.`,
      inputType: "text",
      placeholder: "Ex: Valor insuficiente ou imagem ilegível",
      confirmLabel: "Rejeitar",
      variant: "danger",
    });

    if (motivo === null) return;
    const msg = String(motivo).trim();
    if (msg.length < 3) {
      error("Motivo necessário", "Por favor, indique um motivo válido com pelo menos 3 caracteres.");
      return;
    }

    setBusyId(item.escola_id);
    try {
      const res = await fetch(`/api/super-admin/billing/assinaturas/${item.billing.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "reject_receipt",
          pagamento_id: item.billing.last_payment_id,
          motivo: msg
        }),
      });

      const json = await res.json();
      if (!res.ok || !json?.ok) throw new Error(json?.error || "Falha ao rejeitar comprovativo");

      notifySuccess(`Comprovativo rejeitado para ${item.nome}`);
      await load();
    } catch (error) {
      notifyError(error instanceof Error ? error.message : "Erro inesperado");
    } finally {
      setBusyId(null);
    }
  }

  return (
    <div className="space-y-6">
      <section className="grid gap-4 md:grid-cols-4">
        <Stat label="Centros em trial" value={stats.trial} tone="gold" />
        <Stat label="Expiram em 48h" value={stats.expiring} tone="amber" />
        <Stat label="Expirados" value={stats.expired} tone="rose" />
        <Stat label="Ativos" value={stats.active} tone="green" />
      </section>

      <section className="grid gap-6 ">
        <div className="rounded-xl border border-border bg-card shadow-sm">
          <div className="flex flex-col gap-4 border-b border-border px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <h2 className="text-base font-bold text-foreground">Subscrições</h2>
              <p className="text-xs text-muted-foreground">Ações rápidas para trials e conversão de centros.</p>
            </div>
            <div className="flex items-center gap-2">
              <Button variant="secondary" size="sm" onClick={load} disabled={loading}>
                <RefreshCw className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} />
              </Button>
            </div>
          </div>

          <div className="flex flex-col gap-3 border-b border-border bg-muted/50 px-5 py-3 sm:flex-row sm:items-center">
            <div className="relative flex-1">
              <input
                type="text"
                placeholder="Buscar centro, email ou sigla..."
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                className="w-full rounded-xl border border-border bg-card px-3 py-2 text-sm outline-none focus:border-emerald focus:ring-1 focus:ring-emerald/20"
              />
            </div>
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className="rounded-xl border border-border bg-card px-3 py-2 text-sm outline-none focus:border-emerald"
            >
              <option value="all">Todos os estados</option>
              <option value="trial">Em Trial</option>
              <option value="active">Ativos</option>
              <option value="expired">Expirados</option>
              <option value="past_due">Em atraso</option>
            </select>
            <select
              value={provinceFilter}
              onChange={(e) => setProvinceFilter(e.target.value)}
              className="rounded-xl border border-border bg-card px-3 py-2 text-sm outline-none focus:border-emerald"
            >
              <option value="all">Todas províncias</option>
              {provinces.map((province) => (
                <option key={province} value={province}>{province}</option>
              ))}
            </select>
            <Button size="sm" variant="secondary" onClick={sendBulkReminders} disabled={busyId === "bulk" || selectedIds.length === 0}>
              <Mail className="h-3 w-3" />
              Enviar selecionados ({selectedIds.length})
            </Button>
          </div>

          <div className="overflow-x-auto">
            <table className="min-w-full text-sm">
              <thead className="bg-muted text-left text-muted-foreground">
                <tr>
                  <th className="px-4 py-3 font-semibold">
                    <input
                      type="checkbox"
                      checked={filteredItems.length > 0 && filteredItems.every((item) => selectedIds.includes(item.escola_id))}
                      onChange={(event) => {
                        const ids = filteredItems.map((item) => item.escola_id);
                        setSelectedIds((current) =>
                          event.target.checked
                            ? Array.from(new Set([...current, ...ids]))
                            : current.filter((id) => !ids.includes(id))
                        );
                      }}
                    />
                  </th>
                  <th className="px-4 py-3 font-semibold">Centro</th>
                  <th className="px-4 py-3 font-semibold">Estado</th>
                  <th className="px-4 py-3 font-semibold">Faturação</th>
                  <th className="px-4 py-3 font-semibold">Contacto</th>
                  <th className="px-4 py-3 font-semibold text-right">Ações</th>
                </tr>
              </thead>
              <tbody>
                {loading ? (
                  <tr><td className="px-4 py-5 text-muted-foreground" colSpan={6}>A carregar subscrições...</td></tr>
                ) : filteredItems.length === 0 ? (
                  <tr><td className="px-4 py-5 text-center text-muted-foreground" colSpan={6}>Nenhum centro encontrado para os filtros aplicados.</td></tr>
                ) : (
                  filteredItems.map((item) => (
                    <tr key={item.id} className="border-t border-border hover:bg-muted/50">
                      <td className="px-4 py-3">
                        <input
                          type="checkbox"
                          checked={selectedIds.includes(item.escola_id)}
                          onChange={(event) => {
                            setSelectedIds((current) =>
                              event.target.checked
                                ? Array.from(new Set([...current, item.escola_id]))
                                : current.filter((id) => id !== item.escola_id)
                            );
                          }}
                        />
                      </td>
                      <td className="px-4 py-3">
                        <p className="font-semibold text-foreground">{item.nome}</p>
                        <p className="text-xs text-muted-foreground">{item.abrev || item.escola_id}</p>
                        {item.commercial_notes ? (
                          <p className="mt-1 max-w-[260px] truncate text-xs text-muted-foreground">Nota: {item.commercial_notes}</p>
                        ) : null}
                      </td>
                      <td className="px-4 py-3">
                        <span className={`rounded-full border px-2.5 py-1 text-xs font-medium tracking-wider ${
                          getStatus(item) === 'active' ? 'border-green-200 dark:border-green-900/60 bg-green-50 dark:bg-green-950/30 text-green-700 dark:text-green-300' :
                          getStatus(item) === 'expired' ? 'border-rose-200 dark:border-rose-900/60 bg-rose-50 dark:bg-rose-950/30 text-rose-700 dark:text-rose-300' :
                          'border-border bg-muted text-foreground'
                        }`}>
                          {statusLabel(item)}
                        </span>
                        <p className="mt-1 text-xs text-muted-foreground">Plano {item.plano}</p>
                      </td>
                      <td className="px-4 py-3">
                        {item.billing ? (
                          <>
                            <div className="flex items-center gap-1.5">
                              <span className={`h-1.5 w-1.5 rounded-full ${
                                item.billing.last_payment_status === 'confirmado' ? 'bg-green-50 dark:bg-green-950/30' :
                                item.billing.last_payment_status === 'pendente' ? 'bg-amber-50 dark:bg-amber-950/30' :
                                'bg-muted'
                              }`} />
                              <span className="font-semibold text-foreground">
                                {item.billing.last_payment_status === 'confirmado' ? 'Pago' : 
                                 item.billing.last_payment_status === 'pendente' ? 'Pendente' : 'Sem prova'}
                              </span>
                            </div>
                            <div className="mt-1 flex flex-col gap-1">
                              <p className="text-xs text-muted-foreground uppercase tracking-tight">
                                Renova: {new Date(item.billing.data_renovacao).toLocaleDateString()}
                              </p>
                              {item.billing.comprovativo_url && (
                                <a 
                                  href={item.billing.comprovativo_url} 
                                  target="_blank" 
                                  rel="noopener noreferrer"
                                  className="text-xs font-bold text-emerald hover:underline flex items-center gap-1"
                                >
                                  <FileText className="h-3 w-3" /> Ver Prova
                                </a>
                              )}
                            </div>
                          </>
                        ) : (
                          <span className="text-xs italic text-muted-foreground">Sem subscrição</span>
                        )}
                      </td>
                      <td className="px-4 py-3 text-foreground">
                        <p className="max-w-[180px] truncate">{item.email || "sem email"}</p>
                        <p className="text-xs text-muted-foreground">{item.telefone || "sem telefone"}</p>
                        {item.last_automated_reminder_at && (
                          <p className="mt-1 text-xs font-bold uppercase text-blue-600 dark:text-blue-300">
                            Auto-lembrete: {new Date(item.last_automated_reminder_at).toLocaleDateString()}
                          </p>
                        )}
                        {item.last_commercial_contact_at && (
                          <p className="mt-1 text-xs font-bold uppercase text-muted-foreground">
                            Último contacto: {new Date(item.last_commercial_contact_at).toLocaleDateString()}
                          </p>
                        )}
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex flex-wrap justify-end gap-2">
                          {item.billing?.last_payment_status === 'pendente' && (
                            <>
                              <Button size="sm" onClick={() => handleConfirmPayment(item)} disabled={busyId === item.escola_id} className="bg-emerald hover:bg-emerald/90">
                                <CheckCircle2 className="h-3 w-3 mr-1" /> Confirmar
                              </Button>
                              <Button size="sm" variant="secondary" onClick={() => handleRejectPayment(item)} disabled={busyId === item.escola_id} className="border-rose-200 dark:border-rose-900/60 text-rose-700 dark:text-rose-300 hover:bg-rose-50 dark:hover:bg-rose-950/30">
                                <XCircle className="h-3 w-3 mr-1" /> Rejeitar
                              </Button>
                            </>
                          )}
                          <Button size="sm" variant="secondary" onClick={() => sendReminder(item)} disabled={busyId === item.escola_id}>
                            <Mail className="h-3 w-3 sm:mr-1" />
                            <span className="hidden sm:inline">Email</span>
                          </Button>
                          <Button size="sm" variant="secondary" onClick={() => openWhatsapp(item)} disabled={busyId === item.escola_id}>
                            <MessageCircle className="h-3 w-3 sm:mr-1" />
                            <span className="hidden sm:inline">WhatsApp</span>
                          </Button>
                          <Button size="sm" variant="secondary" onClick={() => extendTrial(item)} disabled={busyId === item.escola_id}>
                            +5d
                          </Button>
                          <Button
                            size="sm"
                            variant="secondary"
                            onClick={() => {
                              setNotesEditingId(item.escola_id);
                              setNotesDraft(item.commercial_notes || "");
                            }}
                          >
                            Nota
                          </Button>
                        </div>
                        {notesEditingId === item.escola_id ? (
                          <div className="mt-3 min-w-[280px] rounded-xl border border-border bg-card p-3">
                            <textarea
                              className={`${inputClass} min-h-20 resize-y`}
                              value={notesDraft}
                              onChange={(event) => setNotesDraft(event.target.value)}
                              placeholder="Ex: Diretor prometeu comprovativo até 6ª feira"
                            />
                            <div className="mt-2 flex justify-end gap-2">
                              <Button size="sm" variant="ghost" onClick={() => setNotesEditingId(null)}>Cancelar</Button>
                              <Button size="sm" onClick={() => saveNotes(item)} disabled={busyId === item.escola_id}>Guardar</Button>
                            </div>
                          </div>
                        ) : null}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>

        <div className="self-start"><Link href="/super-admin/configuracoes?section=comercial" className="text-sm font-semibold text-klasse-green underline">Configurar dados comerciais</Link></div>
      </section>
    </div>
  );
}

const inputClass = "w-full rounded-xl border border-border bg-muted px-3 py-2 text-sm outline-none focus:border-emerald focus:bg-card";

function Stat({ label, value, tone }: { label: string; value: number; tone: "gold" | "amber" | "rose" | "green" }) {
  const colors = {
    gold: "text-amber",
    amber: "text-amber-700 dark:text-amber-300",
    rose: "text-rose-700 dark:text-rose-300",
    green: "text-emerald",
  };
  return (
    <div className="rounded-xl border border-border bg-card p-4 shadow-sm">
      <p className="text-xs font-medium tracking-tight text-muted-foreground">{label}</p>
      <p className={`mt-2 text-3xl font-semibold ${colors[tone]}`}>{value}</p>
    </div>
  );
}
