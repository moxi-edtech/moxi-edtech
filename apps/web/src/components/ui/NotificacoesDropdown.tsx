"use client";

import { useRef, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import { ModalShell } from "@/components/ui/ModalShell";
import { NotificacoesSurface } from "@/components/ui/NotificacoesSurface";
import { useNotificacoes, type Notificacao } from "@/hooks/useNotificacoes";
import { useEscolaId } from "@/hooks/useEscolaId";
import { buildPortalHref, getEscolaParamFromPath } from "@/lib/navigation";
import { assistNotificationHref, parseAssistNotification } from "@/lib/notificacoes/assistNotificationLink";

export function NotificacoesDropdown({ onOpenReceivings }: {onOpenReceivings?:()=>boolean} = {}) {
  const router = useRouter();
  const pathname = usePathname();
  const academicPortal = /^(?:\/escola\/[^/]+)?\/(?:aluno|professor)(?:\/|$)/.test(pathname ?? "");
  const { escolaId, escolaSlug } = useEscolaId();
  const escolaParam = getEscolaParamFromPath(pathname) ?? escolaSlug ?? escolaId;
  const triggerRef = useRef<HTMLButtonElement>(null);
  const [modalNotificacao, setModalNotificacao] = useState<Notificacao | null>(null);
  // Both presentations share the same hook, data, and read actions.
  const { notificacoes, naoLidas, loading, marcarLida, marcarTodasLidas } = useNotificacoes();
  const resolveActionUrl = (actionUrl: string) => {
    // A escola da própria sessão mantém o endereço aberto; outro identificador voltava a montar o portal.
    if (/^\/(aluno|professor|financeiro)(\/|\?|$)/.test(actionUrl) || (escolaId && getEscolaParamFromPath(actionUrl) === escolaId)) {
      return buildPortalHref(escolaParam, actionUrl);
    }
    return actionUrl;
  };
  const navigateAction = (actionUrl: string) => {
    // Only intercept known receiving destinations, not arbitrary notification URLs.
    if (/^\/(?:escola\/[^/?#]+\/)?(?:secretaria\/recebimentos|operacoes\/(?:financeiro\/)?recebimentos|financeiro\/recebimentos)\/?(?:[?#]|$)/.test(actionUrl) && onOpenReceivings?.()) return;
    router.push(resolveActionUrl(actionUrl));
  };
  const handleAction = (notificacao: Notificacao) => {
    if (notificacao.tipo === "A" || notificacao.modal_id) {
      setModalNotificacao(notificacao);
      return;
    }
    void marcarLida(notificacao.id);
    if (notificacao.action_url) navigateAction(notificacao.action_url);
  };
  const modalAssistLink = modalNotificacao ? parseAssistNotification(modalNotificacao) : null;
  const handleModalAction = () => {
    if (!modalNotificacao) return;
    void marcarLida(modalNotificacao.id);
    const actionUrl = modalNotificacao.action_url;
    setModalNotificacao(null);
    // Encaminhamento Assist: a metadata validada (code/escola/ano) abre o
    // host no contexto actual via ?assist=<code>, em vez de levar a pessoa
    // para o Estado da escola. O host revalida no snapshot autorizado;
    // fora do contexto (outra escola/ano/portal sem host) o destino é o
    // action_url do servidor com o mesmo parâmetro, como fallback honesto.
    // Não passa por navigateAction: a intercepção de recebimentos não pode
    // capturar um deep-link Assist aberto a partir da página de recebimentos.
    if (modalAssistLink) {
      const { href } = assistNotificationHref(modalAssistLink, {
        pathname,
        search: window.location.search,
        escolaId,
      });
      router.push(href);
      return;
    }
    if (actionUrl) navigateAction(actionUrl);
  };

  return <>
    <NotificacoesSurface triggerRef={triggerRef} notificacoes={notificacoes} naoLidas={naoLidas} loading={loading}
      onLida={marcarLida} onTodasLidas={marcarTodasLidas} onAction={handleAction}/>
    <ModalShell
      open={Boolean(modalNotificacao)}
      title={modalNotificacao?.titulo ?? "Notificação"}
      mobileFullscreen
      onRestoreFocus={() => requestAnimationFrame(() => triggerRef.current?.focus())}
      onClose={() => setModalNotificacao(null)}
      footer={
        modalNotificacao?.action_url ? <div className="flex justify-end">
          <button type="button" onClick={handleModalAction}
            className={"min-h-11 rounded-xl px-4 py-2 text-sm font-semibold focus-visible:ring-2 focus-visible:ring-ring " + (academicPortal ? "bg-primary text-primary-foreground hover:bg-primary/90" : "bg-klasse-gold text-klasse-gold-900 hover:brightness-95")}>
            {modalNotificacao.action_label || "Abrir"}
          </button>
        </div> : undefined
      }
    >
      <div className="min-w-0 whitespace-pre-wrap break-words text-sm text-foreground">
        {modalAssistLink
          ? <p>Esta pendência foi passada para a sua equipa. Ao resolver, confirmo primeiro se continua pendente.</p>
          : modalNotificacao?.corpo ? <p>{modalNotificacao.corpo}</p> : null}
      </div>
    </ModalShell>
  </>;
}
