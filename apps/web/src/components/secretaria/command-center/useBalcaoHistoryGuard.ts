"use client";

import { useEffect, useRef } from "react";

const MARCA = "__balcaoProtectedHistory";

/**
 * App Router doesn't provide a cancellable beforePopState. Add a same-URL
 * history fence only while there is pending work. The first Back leaves the
 * fence; we return to it at once and ask inside the Balcão before traversing
 * to the previous route.
 *
 * No form values/IDs go into history.state. In-flight writes never navigate.
 */
export function useBalcaoHistoryGuard(dirty: boolean, submitting: boolean, podeSair: () => Promise<boolean>) {
  const current = useRef({ submitting, podeSair });
  useEffect(() => { current.current = { submitting, podeSair }; }, [submitting, podeSair]);
  const protegido = dirty || submitting;
  useEffect(() => {
    if (!protegido) return;
    const history = window.history;
    let activo = true;
    let aRepor = false;
    let aSair = false;
    const vedar = () => {
      const state = history.state;
      // Never store personal data in the extra entry.
      history.pushState({ ...(typeof state === "object" && state !== null ? state : {}), [MARCA]: true }, "", window.location.href);
    };
    const caminho = window.location.pathname;
    vedar();
    const onPop = () => {
      if (aRepor) { aRepor = false; return; }
      if (aSair) {
        aSair = false;
        // Recuou para outra operação do mesmo balcão: continua protegido.
        if (window.location.pathname === caminho) vedar();
        return;
      }
      // Entradas do próprio balcão, acima da vedação: nada se perde.
      if (history.state?.[MARCA]) return;
      aRepor = true;
      history.forward();
      if (current.current.submitting) return;
      void current.current.podeSair().then((sair) => {
        if (!sair || !activo || current.current.submitting) return;
        aSair = true;
        history.go(-2);
      });
    };
    window.addEventListener("popstate", onPop);
    return () => {
      activo = false;
      window.removeEventListener("popstate", onPop);
      // Do not call history.back() during cleanup: React rerenders/route
      // transitions must never trigger an implicit, unconfirmed navigation.
    };
  }, [protegido]);
}
