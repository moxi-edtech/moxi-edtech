"use client";
import { createUuid, timeoutSignal } from "@/lib/browser-compat";
import { useRef, useState } from "react";
import { Printer } from "lucide-react";

export default function ReceiptPrintTrigger({ docId, initialCount, requireStudentOwnership }: {
  docId: string; initialCount: number; requireStudentOwnership: boolean;
}) {
  const [count, setCount] = useState(initialCount);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const pending = useRef<string | null>(null);
  const locked = useRef(false);
  async function requestPrint() {
    if (locked.current) return;
    locked.current = true;
    setBusy(true);
    setError("");
    try {
      const attemptId = pending.current ??= createUuid();
      const response = await fetch("/api/documentos/recibo/print-attempt", {
        method: "POST", credentials: "same-origin", cache: "no-store",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ docId, attemptId, requireStudentOwnership }),
        signal: timeoutSignal(15000),
      });
      const data = await response.json();
      if (!response.ok || !Number.isInteger(data.print_count)) throw Error("print_attempt");
      setCount(data.print_count);
      pending.current = null;
      await Promise.race([
        Promise.all([document.fonts?.ready, ...Array.from(document.images, image => image.decode().catch(() => undefined))]),
        new Promise(resolve => setTimeout(resolve, 2000)),
      ]);
      window.print();
    } catch {
      setError("Não foi possível registar o pedido de impressão. Tente novamente.");
    } finally {
      locked.current = false;
      setBusy(false);
    }
  }
  return (
    <div className="fixed right-4 top-4 z-[100] flex flex-col gap-2 rounded-xl border border-border bg-card p-3 shadow-lg print:hidden">
      <span className="text-xs text-muted-foreground">{count > 0 ? "Impressões solicitadas: " + count : "Recibo pronto para impressão"}</span>
      <button type="button" disabled={busy} onClick={() => void requestPrint()}
        className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-klasse-gold px-4 py-2 text-sm font-semibold text-white disabled:opacity-50">
        <Printer className="h-4 w-4" aria-hidden="true" /> {busy ? "A preparar…" : "Imprimir recibo"}
      </button>
      {error ? <p role="alert" className="max-w-64 text-xs text-red-600">{error}</p> : null}
    </div>
  );
}
