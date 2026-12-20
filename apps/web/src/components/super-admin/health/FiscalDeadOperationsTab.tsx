"use client";

import { useEffect, useState } from "react";
import { ArrowLeft, ArrowRight, CheckCircle2, FileWarning, Loader2, RefreshCw } from "lucide-react";
import { WorkspaceLink } from "@/components/super-admin/workspace-navigation";
import { fieldControlClass, fieldErrorClass, fieldFocusClass, fieldLabelClass } from "@/components/ui/fieldStyles";
import {
  ACTION_OPTIONS,
  RESOLVED_STATUS_LABELS,
  buildResolutionBody,
  deadQueueUrl,
  describeErrorCode,
  emptyResolutionForm,
  needsEvidence,
  nextCursorFrom,
  type DeadCursor,
  type DeadOperation,
  type FormErrors,
  type ResolutionForm,
} from "@/lib/fiscal/providers/dead-resolution-ui";

const btn =
  "inline-flex min-h-10 items-center justify-center gap-2 rounded-xl border border-border bg-card px-3 py-2 text-sm font-medium text-foreground hover:bg-muted disabled:opacity-50";
const primary =
  "inline-flex min-h-10 items-center justify-center gap-2 rounded-xl bg-foreground px-3 py-2 text-sm font-medium text-background disabled:opacity-50";
const dateFormat = new Intl.DateTimeFormat("pt-AO", { dateStyle: "short", timeStyle: "short" });

function field(error?: string) {
  return `${fieldControlClass} ${error ? fieldErrorClass : fieldFocusClass}`;
}

// Super Admin queue of fiscal operations that stopped after exhausting automatic attempts
// (sandbox). Every decision is recorded with reason and evidence by the database.
export function FiscalDeadOperationsTab() {
  const [items, setItems] = useState<DeadOperation[]>([]);
  const [cursor, setCursor] = useState<DeadCursor | null>(null);
  const [previous, setPrevious] = useState<(DeadCursor | null)[]>([]);
  const [next, setNext] = useState<DeadCursor | null>(null);
  const [busy, setBusy] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const [revision, setRevision] = useState(0);
  const [openId, setOpenId] = useState<string | null>(null);
  const [form, setForm] = useState<ResolutionForm>(emptyResolutionForm);
  const [formKey, setFormKey] = useState("");
  const [errors, setErrors] = useState<FormErrors>({});
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState("");
  const [done, setDone] = useState<{ id: string; message: string } | null>(null);

  useEffect(() => {
    const ctrl = new AbortController();
    setBusy(true);
    setLoadError(false);
    setItems([]);
    setNext(null);
    void (async () => {
      try {
        const res = await fetch(deadQueueUrl(cursor), { cache: "no-store", signal: ctrl.signal });
        const data = await res.json();
        if (!res.ok || data.ok !== true || !Array.isArray(data.items)) throw Error("unavailable");
        if (!ctrl.signal.aborted) {
          setItems(data.items);
          setNext(nextCursorFrom(data.nextCursor));
        }
      } catch {
        if (!ctrl.signal.aborted) setLoadError(true);
      } finally {
        if (!ctrl.signal.aborted) setBusy(false);
      }
    })();
    return () => ctrl.abort();
  }, [cursor, revision]);

  function openForm(id: string) {
    setOpenId(id);
    setForm(emptyResolutionForm);
    setFormKey(crypto.randomUUID());
    setErrors({});
    setSubmitError("");
    setDone(null);
  }

  function refresh() {
    setCursor(null);
    setPrevious([]);
    setOpenId(null);
    setRevision(v => v + 1);
  }

  async function submit(item: DeadOperation) {
    if (submitting) return;
    const built = buildResolutionBody(form, formKey);
    if (!built.ok) {
      setErrors(built.errors);
      return;
    }
    setErrors({});
    setSubmitError("");
    setSubmitting(true);
    try {
      const res = await fetch(
        `/api/super-admin/fiscal/operacoes-mortas/${encodeURIComponent(item.operation_id)}/resolucao`,
        { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(built.body), cache: "no-store" },
      );
      const data = await res.json().catch(() => null);
      if (res.ok && data?.ok === true) {
        const status = String(data.item?.status ?? "");
        setItems(list => list.filter(entry => entry.operation_id !== item.operation_id));
        setOpenId(null);
        setDone({ id: item.operation_id, message: RESOLVED_STATUS_LABELS[status] ?? "Decisão registada" });
        return;
      }
      setSubmitError(typeof data?.error === "string" ? data.error : "Não foi possível registar a decisão.");
      // Another Super Admin decided first: the item is no longer in the queue.
      if (res.status === 409 && data?.error?.includes("já não aguarda")) setRevision(v => v + 1);
    } catch {
      setSubmitError("Sem ligação. A decisão pode ter sido registada; tente de novo, não será duplicada.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <section className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-sm font-semibold">Operações fiscais paradas (sandbox)</h2>
          <p className="text-xs text-muted-foreground">
            Pararam depois de esgotar as tentativas automáticas. Nada é emitido de novo sem uma decisão sua.
          </p>
        </div>
        <button className={btn} disabled={busy} onClick={refresh}>
          <RefreshCw size={16} /> Actualizar
        </button>
      </div>

      {done && (
        <p role="status" className="flex items-center gap-2 rounded-xl border border-border bg-card p-3 text-sm">
          <CheckCircle2 size={16} /> {done.message}. <span className="font-mono text-xs text-muted-foreground">Ref. {done.id}</span>
        </p>
      )}

      {busy ? (
        <div role="status" className="flex items-center gap-2 text-sm text-muted-foreground">
          <Loader2 size={16} className="animate-spin" /> A carregar
        </div>
      ) : loadError ? (
        <p role="alert" className="text-sm text-muted-foreground">Fila fiscal indisponível.</p>
      ) : items.length === 0 ? (
        <p className="text-sm text-muted-foreground">Nenhuma operação parada nesta página.</p>
      ) : (
        items.map(item => {
          const open = openId === item.operation_id;
          const formId = `fiscal-dead-${item.operation_id}`;
          return (
            <article key={item.operation_id} className="space-y-3 rounded-xl border border-border bg-card p-3">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0 space-y-1">
                  <h3 className="flex items-center gap-2 text-sm font-semibold">
                    <FileWarning size={16} /> {item.document_type} · {describeErrorCode(item.last_error_code)}
                  </h3>
                  <p className="text-xs text-muted-foreground">
                    {item.attempts} tentativa(s) · fornecedor {item.provider_code} · origem {item.source_kind} · parada desde{" "}
                    {dateFormat.format(new Date(item.dead_since))}
                  </p>
                  <p className="break-all font-mono text-xs text-muted-foreground">Ref. {item.operation_id}</p>
                </div>
                <div className="flex flex-wrap gap-2">
                  <WorkspaceLink href={"/super-admin/escolas/" + item.empresa_id} className="text-sm underline">
                    Abrir escola
                  </WorkspaceLink>
                  {!open && (
                    <button className={btn} onClick={() => openForm(item.operation_id)}>
                      Decidir
                    </button>
                  )}
                </div>
              </div>

              {open && (
                <form
                  id={formId}
                  className="space-y-3 border-t border-border pt-3"
                  onSubmit={event => {
                    event.preventDefault();
                    void submit(item);
                  }}
                >
                  <fieldset className="space-y-2" disabled={submitting}>
                    <legend className={fieldLabelClass}>Decisão</legend>
                    {ACTION_OPTIONS.map(option => (
                      <label key={option.value} className="flex cursor-pointer items-start gap-2 rounded-xl border border-border p-2 text-sm">
                        <input
                          type="radio"
                          name={`${formId}-action`}
                          value={option.value}
                          checked={form.action === option.value}
                          onChange={() => setForm(f => ({ ...f, action: option.value }))}
                          className="mt-1"
                        />
                        <span>
                          <span className="font-medium">{option.label}</span>
                          <span className="block text-xs text-muted-foreground">{option.help}</span>
                        </span>
                      </label>
                    ))}
                    {errors.action && <p role="alert" className="text-xs text-red-600">{errors.action}</p>}
                  </fieldset>

                  <div>
                    <label htmlFor={`${formId}-reason`} className={fieldLabelClass}>Motivo</label>
                    <textarea
                      id={`${formId}-reason`}
                      className={field(errors.reason)}
                      rows={3}
                      maxLength={1000}
                      disabled={submitting}
                      value={form.reason}
                      onChange={event => setForm(f => ({ ...f, reason: event.target.value }))}
                      aria-invalid={Boolean(errors.reason)}
                    />
                    {errors.reason && <p role="alert" className="mt-1 text-xs text-red-600">{errors.reason}</p>}
                  </div>

                  {form.action && needsEvidence(form.action) && (
                    <div>
                      <label htmlFor={`${formId}-evidence`} className={fieldLabelClass}>Evidência</label>
                      <input
                        id={`${formId}-evidence`}
                        className={field(errors.evidenceReference)}
                        maxLength={500}
                        placeholder="Ticket, e-mail ou referência no portal do fornecedor"
                        disabled={submitting}
                        value={form.evidenceReference}
                        onChange={event => setForm(f => ({ ...f, evidenceReference: event.target.value }))}
                        aria-invalid={Boolean(errors.evidenceReference)}
                      />
                      {errors.evidenceReference && <p role="alert" className="mt-1 text-xs text-red-600">{errors.evidenceReference}</p>}
                    </div>
                  )}

                  {form.action === "confirm_issued" && (
                    <div className="grid gap-3 md:grid-cols-2">
                      <div>
                        <label htmlFor={`${formId}-doc`} className={fieldLabelClass}>Referência do documento no fornecedor</label>
                        <input
                          id={`${formId}-doc`}
                          className={field(errors.externalDocumentId)}
                          maxLength={200}
                          disabled={submitting}
                          value={form.externalDocumentId}
                          onChange={event => setForm(f => ({ ...f, externalDocumentId: event.target.value }))}
                          aria-invalid={Boolean(errors.externalDocumentId)}
                        />
                        {errors.externalDocumentId && <p role="alert" className="mt-1 text-xs text-red-600">{errors.externalDocumentId}</p>}
                      </div>
                      <div>
                        <label htmlFor={`${formId}-number`} className={fieldLabelClass}>Número do documento</label>
                        <input
                          id={`${formId}-number`}
                          className={field(errors.documentNumber)}
                          maxLength={200}
                          disabled={submitting}
                          value={form.documentNumber}
                          onChange={event => setForm(f => ({ ...f, documentNumber: event.target.value }))}
                          aria-invalid={Boolean(errors.documentNumber)}
                        />
                        {errors.documentNumber && <p role="alert" className="mt-1 text-xs text-red-600">{errors.documentNumber}</p>}
                      </div>
                    </div>
                  )}

                  {submitError && <p role="alert" className="text-sm text-red-600">{submitError}</p>}

                  <div className="flex flex-wrap justify-end gap-2">
                    <button type="button" className={btn} disabled={submitting} onClick={() => setOpenId(null)}>
                      Cancelar
                    </button>
                    <button type="submit" className={primary} disabled={submitting}>
                      {submitting && <Loader2 size={16} className="animate-spin" />} Registar decisão
                    </button>
                  </div>
                </form>
              )}
            </article>
          );
        })
      )}

      <div className="flex justify-between">
        <button
          className={btn}
          disabled={busy || previous.length === 0}
          onClick={() => {
            setCursor(previous[previous.length - 1] ?? null);
            setPrevious(p => p.slice(0, -1));
          }}
        >
          <ArrowLeft size={16} /> Anterior
        </button>
        <button
          className={btn}
          disabled={busy || !next}
          onClick={() => {
            if (!next) return;
            setPrevious(p => [...p, cursor]);
            setCursor(next);
          }}
        >
          Seguinte <ArrowRight size={16} />
        </button>
      </div>
    </section>
  );
}
