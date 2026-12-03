"use client";

import { useEffect, useId, useRef, useState } from "react";
import { usePortalDrawerGuard, usePortalDrawerNavigation } from "@/components/portal/ui/PortalDrawerNavigator";
import { ManualBankDetails } from "./ManualBankDetails";
import { competenceLabel } from "@/lib/financeiro/payment-priority";
import { Check, Upload } from "lucide-react";
import { proofGroups, proofFileError } from "@/lib/financeiro/proof-policy";
import { prepareProofFile, proofFingerprint, uploadProof } from "@/lib/financeiro/proof-client";
import { PortalSheet } from "@/components/portal/ui/PortalSheet";

type Mensalidade = { id: string; competencia: string; valor: number; comprovativo_rejeitado?: string | null };
type DadosPagamento = {
  iban?: string;
  banco?: string;
  titular?: string;
  titular_conta?: string;
  kwik_chave?: string;
};
const money = new Intl.NumberFormat("pt-AO", { style: "currency", currency: "AOA", maximumFractionDigits: 0 });
export function PaymentDrawer({
  open,
  mensalidades,
  dadosPagamento,
  onClose,
  onUploaded,
  studentId,
}: {
  open: boolean;
  mensalidades: Mensalidade[];
  dadosPagamento: DadosPagamento | null;
  onClose: () => void;
  onUploaded: (mensalidadeIds: string[]) => void;
  studentId?: string | null;
}) {
  const [sending, setSending] = useState(false);
  const [progress, setProgress] = useState(0);
  const [activeGroup, setActiveGroup] = useState<string | null>(null);
  const [friendlyError, setFriendlyError] = useState<string | null>(null);
  const [mensagem, setMensagem] = useState("");
  const [assignments, setAssignments] = useState<Record<string, number>>({});
  const [separate, setSeparate] = useState(false);
  const [files, setFiles] = useState<Record<string, File>>({});
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [sent, setSent] = useState<Record<string, string>>({});
  const [failed, setFailed] = useState<string[]>([]);
  const fieldPrefix = useId();
  const sentFingerprints = useRef(new Set<string>());
  const inFlight = useRef(false);
  const navigation = usePortalDrawerNavigation();
  const retry = mensalidades.length > 0 && mensalidades.every(item => Boolean(item.comprovativo_rejeitado));
  const rejectionReasons = [...new Set(mensalidades.flatMap(item => item.comprovativo_rejeitado ? [item.comprovativo_rejeitado] : []))];
  const total = mensalidades.reduce((sum, item) => sum + item.valor, 0);
  const groups = proofGroups(mensalidades, assignments);
  const remaining = groups.filter(group => !sent[group.key]);
  const sentCount = groups.length - remaining.length;
  const completed = sentCount > 0 && remaining.length === 0;
  const dirty = remaining.some(group => Boolean(files[group.key])) || Boolean(mensagem.trim() && remaining.length);
  usePortalDrawerGuard(open && dirty, open && sending);
  const requestClose = () => {
    if (inFlight.current || sending || (dirty && !window.confirm("Descartar os comprovativos não enviados?"))) return;
    onClose();
  };

  useEffect(() => {
    if (!open) return;
    setMensagem(""); setFiles({}); setErrors({}); setSent({}); setFailed([]);
    setFriendlyError(null); setProgress(0); setActiveGroup(null);
    setSeparate(false); setAssignments({});
    sentFingerprints.current.clear();
  }, [open, studentId]);

  const changeGroups = (next: Record<string, number>, split: boolean) => {
    if (sending || sentCount || inFlight.current) return;
    const nextGroups = proofGroups(mensalidades, next);
    const nextKeys = new Set(nextGroups.map(group => group.key));
    if (Object.keys(files).some(key => !nextKeys.has(key)) && !window.confirm("A alteração remove os ficheiros dos comprovativos alterados. Continuar?")) return;
    setFiles(prev => Object.fromEntries(Object.entries(prev).filter(([key]) => nextKeys.has(key))));
    setErrors({}); setFailed([]); setFriendlyError(null); setAssignments(next); setSeparate(split);
  };
  const chooseFile = (key: string, file: File | null) => {
    if (sending || sent[key]) return;
    const error = file ? proofFileError(file) : null;
    setFiles(prev => {
      const next = {...prev};
      if (file && !error) next[key] = file;
      else delete next[key];
      return next;
    });
    setErrors(prev => ({...prev, [key]: error ?? ""}));
    setFriendlyError(null);
  };

  const submitFiles = async (onlyKey?: string) => {
    const batch = onlyKey ? remaining.filter(group => group.key === onlyKey) : remaining;
    if (inFlight.current || !batch.length || batch.some(group => !files[group.key])) return;
    inFlight.current = true; setSending(true); setFriendlyError(null);
    setErrors(prev => ({ ...prev, ...Object.fromEntries(batch.map(group => [group.key, ""])) }));
    const acceptedIds: string[] = [];
    const fingerprints = new Map<string, string>();
    try {
      // Hash each original sequentially, before writing any group. A repeated
      // file belongs in a single consolidated group, never in two transfers.
      const seen = new Set(sentFingerprints.current);
      // An individual retry must not duplicate another selected proof.
      for (const other of remaining) {
        if (onlyKey && other.key !== onlyKey && files[other.key]) seen.add(await proofFingerprint(files[other.key]));
      }
      for (const group of batch) {
        const hash = await proofFingerprint(files[group.key]);
        if (seen.has(hash)) {
          setErrors(prev => ({...prev,[group.key]:"Este ficheiro já foi associado a outro comprovativo."}));
          return;
        }
        seen.add(hash); fingerprints.set(group.key, hash);
      }
      // One raster + one request at a time, even on a low-memory phone.
      for (const group of batch) {
        setActiveGroup(group.key); setProgress(0);
        try {
          const file = await prepareProofFile(files[group.key]);
          const hash = await proofFingerprint(file);
          if (sentFingerprints.current.has(hash)) throw new Error("Este comprovativo já foi enviado noutro grupo.");
          const fd = new FormData();
          group.rows.forEach(item => fd.append("mensalidadeIds",item.id));
          fd.append("file",file);
          if (studentId) fd.append("studentId",studentId);
          if (mensagem.trim()) fd.append("mensagem",mensagem.trim());
          await uploadProof("/api/aluno/financeiro/comprovativo",fd,setProgress);
          acceptedIds.push(...group.rows.map(item => item.id));
          sentFingerprints.current.add(hash); sentFingerprints.current.add(fingerprints.get(group.key)!);
          setSent(prev => ({ ...prev, [group.key]: files[group.key].name }));
          setFailed(prev => prev.filter(key => key !== group.key));
          setFiles(prev => { const next = {...prev}; delete next[group.key]; return next; });
        } catch (error) {
          setFailed(prev => prev.includes(group.key) ? prev : [...prev, group.key]);
          setErrors(prev => ({...prev,[group.key]:error instanceof Error ? error.message : "Não foi possível enviar."}));
        }
      }
      if (acceptedIds.length) onUploaded(acceptedIds);
      if (acceptedIds.length && groups.length === 1) onClose();
    } catch (error) {
      setFriendlyError(error instanceof Error ? error.message : "Não foi possível preparar os comprovativos.");
    } finally {
      inFlight.current = false; setSending(false); setActiveGroup(null);
    }
  };

  const submitLabel = retry ? (groups.length > 1 ? "Reenviar comprovativos" : "Reenviar comprovativo") : (groups.length > 1 ? "Enviar comprovativos" : "Enviar comprovativo");
  return (
    <PortalSheet open={open && mensalidades.length > 0} inline={Boolean(navigation)} onClose={requestClose} busy={sending} size="expanded" title={retry ? "Reenviar comprovativo" : mensalidades.length === 1 ? "Pagar propina" : "Pagar propinas"} description={retry ? "Não voltes a transferir." : `Total a transferir: ${money.format(total)}`}
      footer={<button type="button" disabled={!completed && (sending || !remaining.length || remaining.some(group => !files[group.key]))} onClick={() => completed ? requestClose() : void submitFiles()} className="klasse-portal-press min-h-11 w-full rounded-xl bg-primary px-4 text-sm font-semibold text-primary-foreground focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50">{completed ? "Concluir" : sending ? "A enviar…" : sentCount ? "Enviar restantes" : submitLabel}</button>}>
        {groups.length > 1 && sentCount > 0 && <p role="status" className="text-sm font-semibold text-foreground">{sentCount} de {groups.length} comprovativos enviados</p>}
        {!completed && (retry ? <p className="mt-4 border-l-2 border-destructive pl-3 text-sm text-foreground">{rejectionReasons.join(" · ")}</p> : <div className="mt-4"><ManualBankDetails data={dadosPagamento}/></div>)}
        {!completed && mensalidades.length > 1 && <fieldset className="space-y-2 rounded-xl border border-border p-3" disabled={sending || Boolean(sentCount)}>
          <legend className="px-1 text-sm font-semibold text-foreground">{retry ? "Comprovativos" : "Como fizeste o pagamento?"}</legend>
          <label className="flex min-h-11 items-center gap-2 text-sm"><input type="radio" name="proof-mode" checked={!separate} onChange={() => changeGroups({},false)}/>Uma transferência</label>
          <label className="flex min-h-11 items-center gap-2 text-sm"><input type="radio" name="proof-mode" checked={separate} onChange={() => changeGroups(Object.fromEntries(mensalidades.map((row,index) => [row.id,index])),true)}/>Transferências separadas</label>
          {separate && <div className="space-y-2 border-t border-border pt-2">
            {mensalidades.map(item => <label key={item.id} className="flex flex-wrap items-center justify-between gap-2 text-sm">
              <span>{competenceLabel(item.competencia)}</span>
              <select aria-label={`Comprovativo de ${competenceLabel(item.competencia)}`} value={assignments[item.id] ?? 0} onChange={event => changeGroups({...assignments,[item.id]:Number(event.target.value)},true)} className="min-h-11 rounded-xl border border-border bg-card px-2 text-sm">
                {mensalidades.map((_,index) => <option key={index} value={index}>Comprovativo {index+1}</option>)}
              </select>
            </label>)}
          </div>}
        </fieldset>}
        <div className="space-y-3">
          <h3 className="text-sm font-semibold text-foreground">{completed ? "Comprovativos enviados" : retry ? "Anexa outro ficheiro" : "2. Anexa os comprovativos"}</h3>
          {groups.map(group => {
            const done = Boolean(sent[group.key]);
            const selected = files[group.key];
            const hasFailed = failed.includes(group.key);
            const fileId = fieldPrefix + "-proof-" + group.number;
            const amount = group.rows.reduce((sum,row) => sum+row.valor,0);
            return <section key={group.key} aria-label={`Comprovativo ${group.number+1}`} className="space-y-2 rounded-xl border border-border bg-card p-3 text-card-foreground">
              <div className="flex items-start justify-between gap-2 text-sm">
                <div className="min-w-0"><p className="font-semibold">{group.rows.map(row => competenceLabel(row.competencia)).join(" · ")}</p><p className="tabular-nums">{money.format(amount)}</p></div>
                {done ? <span className="inline-flex shrink-0 items-center gap-1 text-xs font-semibold text-card-foreground"><Check aria-hidden className="h-4 w-4"/>Enviado</span>
                  : hasFailed ? <span className="shrink-0 rounded-md border border-destructive px-2 py-1 text-xs font-semibold text-card-foreground">{errors[group.key] ? "Não enviado" : "Por reenviar"}</span> : null}
              </div>
              {(selected || done) && <p className="min-w-0 break-all rounded-lg bg-muted p-2 text-sm text-foreground" data-proof-filename>{done ? sent[group.key] : selected?.name}</p>}
              {!done && <div className="flex flex-wrap items-center gap-2">
                <div className="relative">
                  <input id={fileId} type="file" aria-label={`Anexar comprovativo ${group.number+1}`} className="peer sr-only" accept=".pdf,image/jpeg,image/png,image/webp" onChange={event => chooseFile(group.key,event.target.files?.[0] ?? null)} disabled={sending}/>
                  <label htmlFor={fileId} className="inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-xl border border-border bg-card px-3 text-sm font-semibold text-card-foreground peer-focus-visible:ring-2 peer-focus-visible:ring-ring peer-disabled:cursor-default peer-disabled:opacity-50">
                    <Upload aria-hidden className="h-4 w-4"/>{selected ? "Trocar ficheiro" : "Anexar ficheiro"}
                  </label>
                </div>
                {hasFailed && selected && <button type="button" disabled={sending} onClick={() => void submitFiles(group.key)} className="min-h-11 rounded-xl bg-primary px-3 text-sm font-semibold text-primary-foreground focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50">
                  Reenviar este
                </button>}
              </div>}
              {activeGroup === group.key && <p role="status" aria-live="polite" className="text-xs text-muted-foreground">{progress ? `A enviar: ${progress}%` : "A preparar comprovativo…"}</p>}
              {errors[group.key] && <p role="alert" className="border-l-2 border-destructive pl-2 text-sm text-card-foreground">{errors[group.key]}</p>}
            </section>;
          })}
        </div>
        {!completed && <details className="mt-3 text-sm">
          <summary className="flex min-h-11 cursor-pointer items-center text-muted-foreground">Adicionar nota (opcional)</summary>
          <textarea aria-label="Nota para a secretaria" className="block w-full rounded-xl border border-border px-3 py-2 text-base" rows={2} maxLength={500} placeholder="Ex.: Referência da transferência" value={mensagem} onChange={event => setMensagem(event.target.value)} disabled={sending}/>
        </details>}
        {friendlyError && <p role="alert" className="mt-2 border-l-2 border-destructive pl-2 text-sm text-foreground">{friendlyError}</p>}
    </PortalSheet>
  );
}
