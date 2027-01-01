"use client";

import { useParams } from "next/navigation";
import { useState } from "react";
import Link from "next/link";
import { ArrowRight, BellRing, Check } from "lucide-react";
import { buildPortalHref } from "@/lib/navigation";
import { createClient } from "@/lib/supabaseClient";
import type { Database } from "~types/supabase";

type Notification = Database["public"]["Tables"]["notifications"]["Row"];

export function FinanceiroAlerts({ notifications }: { notifications: Notification[] }) {
  const [lidas, setLidas] = useState<readonly string[]>([]);
  const items = notifications.filter((item) => !lidas.includes(item.id));
  const [loadingId, setLoadingId] = useState<string | null>(null);
  const supabase = createClient();
  const escola = useParams<{ id: string }>()?.id;

  async function handleMarkAsRead(id: string) {
    setLoadingId(id);
    setLidas((antes) => [...antes, id]);

    const { error } = await supabase
      .from("notifications")
      .update({ lida: true })
      .eq("id", id);

    setLoadingId(null);

    if (error) {
      console.error("Erro ao marcar notificação como lida:", error);
      setLidas((antes) => antes.filter((item) => item !== id));
    }
  }

  if (!items.length) return null;

  return (
    <section aria-label="Avisos" className="divide-y divide-border rounded-xl border border-border bg-card shadow-sm">
      {items.map((notif) => (
        <div key={notif.id} className="flex items-center justify-between gap-4 px-5 py-3">
          <div className="flex min-w-0 items-center gap-3">
            <BellRing aria-hidden="true" className="h-4 w-4 shrink-0 text-klasse-gold-600 dark:text-klasse-gold-300" />
            <div className="min-w-0">
              <p className="text-sm font-medium text-foreground">{notif.titulo}</p>
              {notif.mensagem && <p className="text-xs text-muted-foreground">{notif.mensagem}</p>}
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            {notif.link_acao && (
              <Link href={buildPortalHref(escola, notif.link_acao)} className="inline-flex min-h-9 items-center gap-1 rounded-lg border border-border px-3 text-xs font-medium text-foreground hover:bg-muted">
                Abrir <ArrowRight aria-hidden="true" className="h-3 w-3" />
              </Link>
            )}
            <button
              type="button"
              onClick={() => handleMarkAsRead(notif.id)}
              disabled={loadingId === notif.id}
              aria-label={`Marcar como lido: ${notif.titulo}`}
              className="inline-flex h-9 w-9 items-center justify-center rounded-lg text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-50"
            >
              <Check aria-hidden="true" className="h-4 w-4" />
            </button>
          </div>
        </div>
      ))}
    </section>
  );
}
