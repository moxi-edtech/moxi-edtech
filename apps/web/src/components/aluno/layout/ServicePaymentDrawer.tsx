"use client";

import { useEffect, useId, useRef, useState } from "react";
import { usePortalDrawerGuard, usePortalDrawerNavigation } from "@/components/portal/ui/PortalDrawerNavigator";
import { PortalSheet } from "@/components/portal/ui/PortalSheet";
import { StudentAppyPayButton } from "@/components/financeiro/AppyPayReferenceButton";
import { ManualBankDetails } from "../financeiro-portal/ManualBankDetails";
import { Upload, Loader2 } from "lucide-react";

const PORTAL_GATEWAY_ENABLED = process.env.NEXT_PUBLIC_KLASSE_PORTAL_GATEWAY_ENABLED === "true";
const money = new Intl.NumberFormat("pt-AO", { style: "currency", currency: "AOA", maximumFractionDigits: 0 });
const MAX_BYTES = 5 * 1024 * 1024;
const ALLOWED = ["application/pdf", "image/jpeg", "image/png", "image/webp"];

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

export function ServicePaymentDrawer({
  open,
  documento,
  dadosPagamento,
  onClose,
  onSuccess,
  onPaid,
  studentId,
  academicYearId,
}: {
  open: boolean;
  documento: { codigo: string, nome: string, valor: number, intentId?: string | null, rejectReason?: string | null, retry?: boolean } | null;
  dadosPagamento: {
    iban?: string;
    banco?: string;
    titular_conta?: string;
    kwik_chave?: string;
  } | null;
  onClose: () => void;
  onSuccess: () => void;
  onPaid?: () => void;
  studentId?: string | null;
  academicYearId?: string | null;
}) {
  const [sending, setSending] = useState(false);
  const [progress, setProgress] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [mensagem, setMensagem] = useState("");
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const fileInputId = useId();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const inFlight = useRef(false);
  const navigation = usePortalDrawerNavigation();
  usePortalDrawerGuard(open && Boolean(selectedFile || mensagem.trim()), open && sending);
  const requestClose = () => {
    if (sending || (navigation && (selectedFile || mensagem.trim()) && !window.confirm("Descartar o comprovativo não enviado?"))) return;
    onClose();
  };

  useEffect(() => {
    if (open) {
      setError(null);
      setProgress(0);
      setMensagem("");
      setSelectedFile(null);
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  }, [open, documento?.intentId]);

  const selectFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const original = e.target.files?.[0];
    setSelectedFile(null);
    if (!original) return;

    setError(null);
    if (!ALLOWED.includes(original.type)) {
      setError("Tipo inválido. Envie PDF, JPG, PNG ou WEBP.");
      return;
    }

    if (original.size === 0) {
      setError("O comprovativo está vazio.");
      return;
    }
    if (original.size > MAX_BYTES) {
      setError("O ficheiro ultrapassa 5 MB.");
      return;
    }
    setSelectedFile(original);
  };

  const handleUpload = async () => {
    if (!documento?.intentId || !selectedFile || inFlight.current) return;
    inFlight.current = true;
    const original = selectedFile;
    const fd = new FormData();
    fd.append("intentId", documento.intentId || "");
    fd.append("file", original);
    if (studentId) fd.append("studentId", studentId);
    if (academicYearId) fd.append("ano_letivo_id", academicYearId);
    if (mensagem.trim()) fd.append("mensagem", mensagem.trim());

    setSending(true);
    setProgress(0);

    try {
      const json = await uploadWithProgress("/api/aluno/documentos/comprovativo", fd, setProgress);
      if (!json?.ok) throw new Error(json?.error ?? "Falha ao enviar");
      setSelectedFile(null);
      onSuccess();
      onClose();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Erro ao enviar comprovativo");
    } finally {
      inFlight.current = false;
      setSending(false);
    }
  };

  return (
    <PortalSheet open={open && Boolean(documento)} inline={Boolean(navigation)} busy={sending} onClose={requestClose} size="expanded" title={documento?.retry ? "Reenviar comprovativo" : "Pagar serviço"} description={documento?.retry ? "Não voltes a transferir." : documento?.nome ?? ""}
      footer={<button type="button" onClick={() => void handleUpload()} disabled={!selectedFile || !documento?.intentId || sending}
        className="klasse-portal-press inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-xl bg-primary px-4 text-sm font-semibold text-primary-foreground focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50">
        <Upload aria-hidden="true" className="h-4 w-4" /> {sending ? "A enviar…" : documento?.retry ? "Reenviar comprovativo" : "Enviar comprovativo"}
      </button>}>
        {documento && (
          <div className="space-y-4">
            <div className="rounded-xl border border-border bg-muted/50 p-4">
              <p className="mt-2 text-lg font-semibold">{money.format(documento.valor)}</p>
            </div>
            {documento.retry ? <p className="text-sm text-destructive">{documento.rejectReason || "Comprovativo rejeitado."}</p> : <ManualBankDetails data={dadosPagamento}/>}
            {PORTAL_GATEWAY_ENABLED && !documento.retry && documento.intentId && <StudentAppyPayButton targetId={documento.intentId} kind="service" studentId={studentId} descricao={documento.nome} onPaid={() => { (onPaid ?? onSuccess)(); onClose(); }} />}
            <div className="space-y-2">
              <label htmlFor={fileInputId} className="text-sm font-semibold text-primary">{documento.retry ? "Anexa outro ficheiro" : "2. Anexa o comprovativo"}</label>
              <input ref={fileInputRef} id={fileInputId} type="file" accept=".pdf,image/jpeg,image/png,image/webp"
                onChange={selectFile} disabled={sending}
                className="block min-h-11 w-full rounded-xl border border-input bg-background p-2 text-sm file:mr-3 file:rounded-xl file:border-0 file:bg-muted file:px-3 file:py-2 focus-visible:ring-2 focus-visible:ring-ring" />
            </div>
            <details className="text-sm">
              <summary className="flex min-h-11 cursor-pointer items-center text-muted-foreground">Adicionar nota (opcional)</summary>
              <textarea aria-label="Nota para a secretaria" value={mensagem} onChange={(event) => setMensagem(event.target.value)}
                disabled={sending} maxLength={500} rows={2} placeholder="Ex.: Referência da transferência"
                className="w-full rounded-xl border border-input bg-background p-3 text-base focus-visible:ring-2 focus-visible:ring-ring" />
            </details>
            {sending && <p role="status" aria-live="polite" className="flex items-center gap-2 text-sm"><Loader2 className="h-4 w-4 motion-safe:animate-spin" /> A enviar comprovativo: {progress}%</p>}
            {error && <p role="alert" className="rounded-xl border border-destructive/40 p-3 text-sm text-destructive">{error}</p>}
          </div>
        )}
    </PortalSheet>
  );
}
