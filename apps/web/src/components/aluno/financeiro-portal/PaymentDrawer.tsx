"use client";

import { useEffect, useRef, useState } from "react";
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
  const [sent, setSent] = useState<string[]>([]);
  const sentFingerprints = useRef(new Set<string>());
  const inFlight = useRef(false);
  const navigation = usePortalDrawerNavigation();
  const retry = mensalidades.length > 0 && mensalidades.every(item => Boolean(item.comprovativo_rejeitado));
  const rejectionReasons = [...new Set(mensalidades.flatMap(item => item.comprovativo_rejeitado ? [item.comprovativo_rejeitado] : []))];
  const total = mensalidades.reduce((sum, item) => sum + item.valor, 0);
  const groups = proofGroups(mensalidades, assignments);
  const remaining = groups.filter(group => !sent.includes(group.key));
  const dirty = remaining.some(group => Boolean(files[group.key])) || Boolean(mensagem.trim() && remaining.length);
  usePortalDrawerGuard(open && dirty, open && sending);
  const requestClose = () => {
    if (inFlight.current || sending || (dirty && !window.confirm("Descartar os comprovativos não enviados?"))) return;
    onClose();
  };

  useEffect(() => {
    if (!open) return;
    setMensagem(""); setFiles({}); setErrors({}); setSent([]);
    setFriendlyError(null); setProgress(0); setActiveGroup(null);
    setSeparate(false); setAssignments({});
    sentFingerprints.current.clear();
  }, [open, studentId]);

  const changeGroups = (next: Record<string, number>, split: boolean) => {
    if (sending || sent.length || inFlight.current) return;
    const nextGroups = proofGroups(mensalidades, next);
    const nextKeys = new Set(nextGroups.map(group => group.key));
    if (Object.keys(files).some(key => !nextKeys.has(key)) && !window.confirm("A alteração remove os ficheiros dos comprovativos alterados. Continuar?")) return;
    setFiles(prev => Object.fromEntries(Object.entries(prev).filter(([key]) => nextKeys.has(key))));
    setErrors({}); setFriendlyError(null); setAssignments(next); setSeparate(split);
  };
  const chooseFile = (key: string, file: File | null) => {
    if (sending || sent.includes(key)) return;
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

  const submitFiles = async () => {
    if (inFlight.current || !remaining.length || remaining.some(group => !files[group.key])) return;
    inFlight.current = true; setSending(true); setFriendlyError(null); setErrors({});
    const acceptedKeys: string[] = [], acceptedIds: string[] = [];
    const fingerprints = new Map<string, string>();
    try {
      // Hash each original sequentially, before writing any group. A repeated
      // file belongs in a single consolidated group, never in two transfers.
      const seen = new Set(sentFingerprints.current);
      for (const group of remaining) {
        const hash = await proofFingerprint(files[group.key]);
        if (seen.has(hash)) {
          setErrors(prev => ({...prev,[group.key]:"Este ficheiro já foi associado a outro comprovativo."}));
          return;
        }
        seen.add(hash); fingerprints.set(group.key, hash);
      }
      // One raster + one request at a time, even on a low-memory phone.
      for (const group of remaining) {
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
          acceptedKeys.push(group.key); acceptedIds.push(...group.rows.map(item => item.id));
          sentFingerprints.current.add(hash); sentFingerprints.current.add(fingerprints.get(group.key)!);
          setSent(prev => [...prev,group.key]);
          setFiles(prev => { const next = {...prev}; delete next[group.key]; return next; });
        } catch (error) {
          setErrors(prev => ({...prev,[group.key]:error instanceof Error ? error.message : "Não foi possível enviar."}));
        }
      }
      if (acceptedIds.length) onUploaded(acceptedIds);
      if (acceptedKeys.length === remaining.length) onClose();
    } catch (error) {
      setFriendlyError(error instanceof Error ? error.message : "Não foi possível preparar os comprovativos.");
    } finally {
      inFlight.current = false; setSending(false); setActiveGroup(null);
    }
  };

  const submitLabel = retry ? (groups.length > 1 ? "Reenviar comprovativos" : "Reenviar comprovativo") : (groups.length > 1 ? "Enviar comprovativos" : "Enviar comprovativo");
  return (
    <PortalSheet open={open && mensalidades.length > 0} inline={Boolean(navigation)} onClose={requestClose} busy={sending} size="expanded" title={retry ? "Reenviar comprovativo" : mensalidades.length === 1 ? "Pagar propina" : "Pagar propinas"} description={retry ? "Não voltes a transferir." : `Total a transferir: ${money.format(total)}`}
      footer={<button type="button" disabled={sending || !remaining.length || remaining.some(group => !files[group.key])} onClick={() => void submitFiles()} className="klasse-portal-press min-h-11 w-full rounded-xl bg-primary px-4 text-sm font-semibold text-primary-foreground disabled:opacity-50">{sending ? "A enviar…" : sent.length ? "Enviar restantes" : submitLabel}</button>}>
        <div className="mt-3 flex flex-wrap gap-2">
          {mensalidades.map(item => <span key={item.id} className="rounded-full bg-muted px-3 py-1 text-xs font-semibold text-foreground">{competenceLabel(item.competencia)} · {money.format(item.valor)}</span>)}
        </div>
        {retry ? <p className="mt-4 text-sm text-destructive">{rejectionReasons.join(" · ")}</p> : <div className="mt-4"><ManualBankDetails data={dadosPagamento}/></div>}
        {mensalidades.length > 1 && <fieldset className="space-y-2 rounded-xl border border-border p-3" disabled={sending || Boolean(sent.length)}>
          <legend className="px-1 text-sm font-semibold text-primary">{retry ? "Comprovativos" : "Como fizeste o pagamento?"}</legend>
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
          <h3 className="text-sm font-semibold text-primary">{retry ? "Anexa outro ficheiro" : "2. Anexa os comprovativos"}</h3>
          {groups.map(group => {
            const done = sent.includes(group.key);
            const amount = group.rows.reduce((sum,row) => sum+row.valor,0);
            return <section key={group.key} aria-label={`Comprovativo ${group.number+1}`} className="space-y-2 rounded-xl border border-border bg-card p-3">
              <div className="flex items-start justify-between gap-2 text-sm">
                <div className="min-w-0"><p className="font-semibold">{group.rows.map(row => competenceLabel(row.competencia)).join(" · ")}</p><p className="text-muted-foreground">{money.format(amount)}</p></div>
                {done ? <span className="inline-flex shrink-0 items-center gap-1 text-xs font-semibold text-klasse-green"><Check className="h-4 w-4"/>Enviado</span> : <Upload aria-hidden className="h-4 w-4 shrink-0 text-muted-foreground"/>}
              </div>
              {!done && <label className="block text-xs text-muted-foreground">
                Anexar comprovativo {group.number+1}
                <input type="file" className="mt-1 block min-h-11 w-full rounded-xl border border-border bg-card p-2 text-sm file:mr-3 file:rounded-xl file:border-0 file:bg-muted file:px-3 file:py-2 focus-visible:ring-2 focus-visible:ring-ring" accept=".pdf,image/jpeg,image/png,image/webp" onChange={event => chooseFile(group.key,event.target.files?.[0] ?? null)} disabled={sending}/>
              </label>}
              {activeGroup === group.key && <p role="status" aria-live="polite" className="text-xs text-muted-foreground">{progress ? `A enviar: ${progress}%` : "A preparar comprovativo…"}</p>}
              {errors[group.key] && <p role="alert" className="text-xs text-destructive">{errors[group.key]}</p>}
            </section>;
          })}
        </div>
        <details className="mt-3 text-sm">
          <summary className="flex min-h-11 cursor-pointer items-center text-muted-foreground">Adicionar nota (opcional)</summary>
          <textarea aria-label="Nota para a secretaria" className="block w-full rounded-xl border border-border px-3 py-2 text-base" rows={2} maxLength={500} placeholder="Ex.: Referência da transferência" value={mensagem} onChange={event => setMensagem(event.target.value)} disabled={sending}/>
        </details>
        {friendlyError && <p role="alert" className="mt-2 text-sm text-destructive">{friendlyError}</p>}
    </PortalSheet>
  );
}
