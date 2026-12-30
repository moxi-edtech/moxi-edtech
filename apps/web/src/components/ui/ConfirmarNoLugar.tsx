"use client";

import { useCallback, useEffect, useId, useRef, useState } from "react";
import { trazerParaVista } from "@/components/ui/operacao-no-contexto";

type Pedido = {
  titulo: string;
  mensagem?: string;
  confirmar: string;
  /** Texto do botão que mantém tudo como está. */
  manter?: string;
  perigo?: boolean;
  /** Pede um texto. Vazio só é aceite se for opcional. */
  motivo?: { placeholder: string; opcional?: boolean };
};

type Pendente = Pedido & { id: number; onde: string; responder: (motivo: string | null) => void };

const MOTIVO_MINIMO = 3;

/**
 * Confirmação desenhada no lugar dos botões que a pediram, sem abrir janela.
 * `pedir` devolve o motivo ("" se não houver) ou null quando se cancela.
 */
export function useConfirmarNoLugar() {
  const [pendente, setPendente] = useState<Pendente | null>(null);
  const actual = useRef<Pendente | null>(null);
  const foco = useRef<HTMLElement | null>(null);
  const contador = useRef(0);

  const responder = useCallback((motivo: string | null) => {
    const pedido = actual.current;
    if (!pedido) return;
    actual.current = null;
    setPendente(null);
    pedido.responder(motivo);
    requestAnimationFrame(() => foco.current?.focus());
  }, []);

  const cancelar = useCallback(() => responder(null), [responder]);

  const pedir = useCallback((pedido: Pedido, onde = "") => {
    responder(null);
    const gatilho = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const menu = gatilho?.closest("details");
    if (menu) menu.open = false;
    foco.current = menu?.querySelector("summary") ?? gatilho;
    return new Promise<string | null>((resolve) => {
      contador.current += 1;
      actual.current = { ...pedido, id: contador.current, onde, responder: resolve };
      setPendente(actual.current);
    });
  }, [responder]);

  const painel = (onde = "") => pendente?.onde === onde
    ? <PainelConfirmacao key={pendente.id} pedido={pendente} onResponder={responder} />
    : null;

  return { pedir, cancelar, painel, aPedir: (onde = "") => pendente?.onde === onde };
}

function PainelConfirmacao({ pedido, onResponder }: { pedido: Pedido; onResponder: (motivo: string | null) => void }) {
  const [texto, setTexto] = useState("");
  const ref = useRef<HTMLFormElement>(null);
  const tituloId = useId();
  const limpo = texto.trim();
  const valido = !pedido.motivo || limpo.length >= MOTIVO_MINIMO || (Boolean(pedido.motivo.opcional) && !limpo);

  useEffect(() => {
    const form = ref.current;
    (form?.querySelector("input") ?? form)?.focus({ preventScroll: true });
    trazerParaVista(form);
    // Antes de qualquer janela que contenha o painel: Escape cancela só a pergunta.
    const aoEscape = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || !form?.contains(document.activeElement)) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      onResponder(null);
    };
    window.addEventListener("keydown", aoEscape, true);
    return () => window.removeEventListener("keydown", aoEscape, true);
  }, [onResponder]);

  return (
    <form ref={ref} tabIndex={-1} aria-labelledby={tituloId}
      className="w-full space-y-3 text-left focus:outline-none"
      onSubmit={(event) => { event.preventDefault(); event.stopPropagation(); if (valido) onResponder(limpo); }}>
      <div>
        <p id={tituloId} className="text-sm font-semibold text-foreground">{pedido.titulo}</p>
        {pedido.mensagem && <p className="mt-0.5 text-xs text-muted-foreground">{pedido.mensagem}</p>}
      </div>
      {pedido.motivo && (
        <label className="block text-xs font-semibold text-foreground">
          {pedido.motivo.opcional ? "Motivo (opcional)" : "Motivo"}
          <input value={texto} maxLength={500} placeholder={pedido.motivo.placeholder}
            onChange={(event) => setTexto(event.target.value)}
            className="mt-1 min-h-10 w-full rounded-xl border border-border bg-card px-3 text-sm font-normal text-foreground focus:outline-none focus:ring-4 focus:ring-ring" />
          {limpo && !valido ? <span className="mt-1 block font-normal text-muted-foreground">Escreva pelo menos {MOTIVO_MINIMO} letras.</span> : null}
        </label>
      )}
      <div className="flex flex-wrap justify-end gap-2">
        <button type="button" onClick={() => onResponder(null)}
          className="min-h-10 rounded-lg border border-border bg-card px-3 text-xs font-semibold text-foreground hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
          {pedido.manter ?? "Cancelar"}
        </button>
        <button type="submit" disabled={!valido}
          className={`min-h-10 rounded-lg px-4 text-xs font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50 ${pedido.perigo ? "bg-rose-700 text-white hover:bg-rose-800" : "bg-amber text-amber-950 hover:brightness-95"}`}>
          {pedido.confirmar}
        </button>
      </div>
    </form>
  );
}
