"use client";
import { useEffect, useState } from 'react';
import { readBillingHistory } from './read-billing-history';
import { format } from 'date-fns';
import { pt } from 'date-fns/locale';


const EMPTY_STATE = (
  <div className="rounded-xl bg-card border border-border p-12 text-center shadow-sm">
    <div className="w-12 h-12 rounded-full bg-muted flex items-center justify-center mx-auto mb-4 border border-border">
      <span className="text-xl">📜</span>
    </div>
    <h3 className="text-foreground font-bold mb-1">Sem eventos consolidados</h3>
    <p className="text-muted-foreground text-sm max-w-xs mx-auto italic">
      Assim que ocorrerem alterações, suspensões, reativações e validações de comprovativo,
      elas aparecerão aqui.
    </p>
  </div>
);

function formatField(field: string) {
  switch (field) {
    case 'valor_kz':
      return 'valor';
    case 'notas_internas':
      return 'notas';
    default:
      return field;
  }
}

function formatAction(action: string) {
  switch (action) {
    case 'BILLING_SUBSCRIPTION_SUSPENDED':
      return 'Suspensão de assinatura';
    case 'BILLING_SUBSCRIPTION_REACTIVATED':
      return 'Reativação de assinatura';
    case 'BILLING_RECEIPT_CONFIRMED':
      return 'Comprovativo confirmado';
    case 'BILLING_RECEIPT_REJECTED':
      return 'Comprovativo rejeitado';
    default:
      return 'Atualização de assinatura';
  }
}

export default function BillingAuditHistoryTab() {
  const [events, setEvents] = useState<Awaited<ReturnType<typeof readBillingHistory>>>();
  useEffect(() => {
    let mounted = true;
    readBillingHistory().then(data => { if (mounted) setEvents(data); })
      .catch(() => { if (mounted) setEvents(null); });
    return () => { mounted = false; };
  }, []);
  if (events === undefined) return <p role="status">A carregar o histórico…</p>;
  if (events === null) return <p role="alert">Não foi possível carregar o histórico.</p>;

  if (events.length === 0) {
    return EMPTY_STATE;
  }

  return (
    <div className="rounded-xl bg-card border border-border shadow-sm overflow-hidden">
      <div className="border-b border-border px-6 py-4 bg-muted/50">
        <p className="text-xs font-medium tracking-tight text-muted-foreground">Histórico consolidado</p>
        <p className="text-xs text-muted-foreground">Últimos 50 eventos de contratos e comprovativos</p>
      </div>

      <div className="divide-y divide-border">
        {events.map((event) => {
          const changedFields = event.changedFields;
          return (
            <div key={event.id} className="px-6 py-4">
              <div className="flex items-start justify-between gap-4">
                <div>
                  <p className="text-sm font-semibold text-foreground">{formatAction(event.acao ?? '')}</p>
                  <p className="text-xs text-muted-foreground font-mono">Assinatura: {(event.entity_id || '').slice(0, 8)}</p>
                  <p className="text-xs text-muted-foreground font-mono">Escola: {(event.escola_id || '').slice(0, 8)}</p>
                </div>
                <p className="text-xs text-muted-foreground whitespace-nowrap">
                  {event.created_at && format(new Date(event.created_at), "dd/MM/yyyy 'às' HH:mm", { locale: pt })}
                </p>
              </div>

              <div className="mt-2 text-xs text-muted-foreground">
                Campos alterados:{' '}
                {changedFields.length > 0
                  ? changedFields.map((field: string) => formatField(field)).join(', ')
                  : 'sem mudanças rastreadas'}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
