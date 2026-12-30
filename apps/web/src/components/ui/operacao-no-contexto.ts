"use client";

import { createContext, useCallback, useContext, useRef, type ForwardedRef } from "react";

/**
 * Verdadeiro dentro de um balcão ou de uma ficha: as operações abrem no próprio
 * separador. Nunca se abre uma janela por cima de outra.
 */
export const OperacaoNoContexto = createContext(false);

/** Ref que traz a operação para a vista quando ela aparece fora do ecrã. */
export function trazerParaVista(node: HTMLElement | null) {
  if (!node) return;
  requestAnimationFrame(() => {
    const { top, bottom } = node.getBoundingClientRect();
    if (top < 0 || top > window.innerHeight * 0.5 || bottom > window.innerHeight) {
      node.scrollIntoView({ behavior: "smooth", block: "start" });
    }
  });
}

function entregarRef<T>(ref: ForwardedRef<T>, node: T | null) {
  if (typeof ref === "function") ref(node);
  else if (ref) ref.current = node;
}

/** Ref estável que só desliza quando a operação é desenhada no contexto. */
export function useOperacaoNoContexto<T extends HTMLElement>(ref: ForwardedRef<T>) {
  const noContexto = useContext(OperacaoNoContexto);
  const jaMostrado = useRef<T | null>(null);
  const interno = useCallback((node: T | null) => {
    entregarRef(ref, node);
    // Um ref novo do chamador não volta a deslocar a mesma operação.
    if (!noContexto || !node || jaMostrado.current === node) return;
    jaMostrado.current = node;
    trazerParaVista(node);
  }, [noContexto, ref]);
  return { noContexto, ref: interno };
}

/** Anula a geometria de janela herdada de quem chama. */
export const FORMA_NO_CONTEXTO =
  "relative inset-auto z-auto mx-0 mt-4 h-auto max-h-none w-full max-w-none translate-x-0 translate-y-0 scroll-mt-4 overflow-visible rounded-xl border border-border bg-card shadow-none sm:max-w-none data-[state=open]:animate-none data-[state=closed]:animate-none";
