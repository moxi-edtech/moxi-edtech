"use client";

import { useEffect, useRef, useState } from "react";
import { usePortalDrawerGuard, usePortalDrawerNavigation } from "@/components/portal/ui/PortalDrawerNavigator";
import { ManualBankDetails } from "./ManualBankDetails";
import { competenceLabel } from "@/lib/financeiro/payment-priority";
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
const MAX_BYTES = 5 * 1024 * 1024;
const ALLOWED = ["application/pdf", "image/jpeg", "image/png", "image/webp"];

async function compressImage(file: File): Promise<File> {
  if (!file.type.startsWith("image/")) return file;
  const bitmap = await createImageBitmap(file);
  const maxW = 1600;
  const ratio = Math.min(1, maxW / bitmap.width);
  const w = Math.round(bitmap.width * ratio);
  const h = Math.round(bitmap.height * ratio);
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d");
  if (!ctx) return file;
  ctx.drawImage(bitmap, 0, 0, w, h);
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.78));
  if (!blob) return file;
  return new File([blob], file.name.replace(/\.[^.]+$/, ".jpg"), { type: "image/jpeg" });
}

function uploadWithProgress(url: string, formData: FormData, onProgress: (pct: number) => void) {
  return new Promise<{ ok?: boolean; error?: string }>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("POST", url);
    xhr.upload.onprogress = (event) => {
      if (!event.lengthComputable) return;
      onProgress(Math.round((event.loaded / event.total) * 100));
    };
    xhr.onload = () => {
      try {
        const json = JSON.parse(xhr.responseText || "{}");
        if (xhr.status >= 200 && xhr.status < 300) resolve(json);
        else reject(new Error(json?.error ?? "Falha no upload"));
      } catch {
        reject(new Error("Resposta inválida do servidor"));
      }
    };
    xhr.onerror = () => reject(new Error("Falha de rede ao enviar comprovativo"));
    xhr.send(formData);
  });
}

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
  const [friendlyError, setFriendlyError] = useState<string | null>(null);
  const [mensagem, setMensagem] = useState("");
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const inFlight = useRef(false);
  const navigation = usePortalDrawerNavigation();
  usePortalDrawerGuard(open && Boolean(selectedFile || mensagem.trim()), open && sending);
  const requestClose = () => {
    if (sending || (navigation && (selectedFile || mensagem.trim()) && !window.confirm("Descartar o comprovativo não enviado?"))) return;
    onClose();
  };

  useEffect(() => {
    if (!open) return;
    setMensagem("");
    setSelectedFile(null);
    setFriendlyError(null);
    setProgress(0);
  }, [open, studentId]);

  const retry = mensalidades.length > 0 && mensalidades.every(item => Boolean(item.comprovativo_rejeitado));
  const rejectionReasons = [...new Set(mensalidades.flatMap(item => item.comprovativo_rejeitado ? [item.comprovativo_rejeitado] : []))];
  const total = mensalidades.reduce((sum, item) => sum + item.valor, 0);

  const submitFile = async (original: File) => {
    if (inFlight.current || !mensalidades.length) return;
    setFriendlyError(null);
    if (!ALLOWED.includes(original.type) || original.size === 0) {
      setFriendlyError("Tipo inválido. Envie PDF, JPG, PNG ou WEBP.");
      return;
    }

    inFlight.current = true;
    setSending(true);
    setProgress(0);
    try {
    const file = original.size > MAX_BYTES && original.type.startsWith("image/") ? await compressImage(original) : original;
    if (file.size > MAX_BYTES) {
      setFriendlyError("O ficheiro ultrapassa 5 MB.");
      return;
    }

    const fd = new FormData();
    mensalidades.forEach((item) => fd.append("mensalidadeIds", item.id));
    fd.append("file", file);
    if (mensagem.trim()) {
      fd.append("mensagem", mensagem.trim());
    }
    if (studentId) fd.append("studentId", studentId);

      const json = await uploadWithProgress("/api/aluno/financeiro/comprovativo", fd, setProgress);
      if (!json?.ok) throw new Error(json?.error ?? "Falha ao anexar comprovativo");
      onUploaded(mensalidades.map((item) => item.id));
      onClose();
    } catch (e) {
      const message = e instanceof Error ? e.message : "Não foi possível anexar o comprovativo. Tente novamente.";
      setFriendlyError(message);
    } finally {
      inFlight.current = false;
      setSending(false);
    }
  };

  return (
    <PortalSheet open={open && mensalidades.length > 0} inline={Boolean(navigation)} onClose={requestClose} busy={sending} size="expanded" title={retry ? "Reenviar comprovativo" : mensalidades.length === 1 ? "Pagar propina" : "Pagar propinas"} description={retry ? "Não voltes a transferir." : `Total a transferir: ${money.format(total)}`}
      footer={<button type="button" disabled={!selectedFile || sending || !mensalidades.length} onClick={() => { if (selectedFile) void submitFile(selectedFile); }} className="klasse-portal-press min-h-11 w-full rounded-xl bg-primary px-4 text-sm font-semibold text-primary-foreground disabled:opacity-50">{sending ? "A enviar…" : retry ? "Reenviar comprovativo" : "Enviar comprovativo"}</button>}>
        <div className="mt-3 flex flex-wrap gap-2">
          {mensalidades.map((item) => <span key={item.id} className="rounded-full bg-muted px-3 py-1 text-xs font-semibold text-foreground">{competenceLabel(item.competencia)} · {money.format(item.valor)}</span>)}
        </div>
        {retry ? <p className="mt-4 text-sm text-destructive">{rejectionReasons.join(" · ")}</p> : <div className="mt-4"><ManualBankDetails data={dadosPagamento}/></div>}
        <label className="mt-4 block">
          <span className="mb-2 block text-sm font-semibold text-primary">{retry ? "Anexa outro ficheiro" : "2. Anexa o comprovativo"}</span>
          <input type="file" className="block min-h-11 w-full rounded-xl border border-border bg-card p-2 text-sm file:mr-3 file:rounded-xl file:border-0 file:bg-muted file:px-3 file:py-2 focus-visible:ring-2 focus-visible:ring-ring" accept=".pdf,image/jpeg,image/png,image/webp" onChange={(event) => { setFriendlyError(null); setSelectedFile(event.target.files?.[0] ?? null); }} disabled={sending} />
        </label>
        <details className="mt-3 text-sm">
          <summary className="flex min-h-11 cursor-pointer items-center text-muted-foreground">Adicionar nota (opcional)</summary>
          <textarea aria-label="Nota para a secretaria" className="block w-full rounded-xl border border-border px-3 py-2 text-base" rows={2} maxLength={500} placeholder="Ex.: Referência da transferência" value={mensagem} onChange={(event) => setMensagem(event.target.value)} disabled={sending} />
        </details>
        {sending && <p role="status" aria-live="polite" className="mt-2 text-sm text-muted-foreground">A enviar comprovativo: {progress}%</p>}
        {friendlyError && <p role="alert" className="mt-2 text-sm text-destructive">{friendlyError}</p>}
    </PortalSheet>
  );
}
