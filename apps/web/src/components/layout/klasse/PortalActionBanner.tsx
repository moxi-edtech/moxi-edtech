"use client";

import type { Ref } from "react";
import type { LucideIcon } from "lucide-react";

export type PortalAction = {
  id: string;
  icon: LucideIcon;
  title: string;
  description: string;
  label: string;
  onOpen: () => void;
  triggerRef?: Ref<HTMLButtonElement>;
  expanded?: boolean;
};

export default function PortalActionBanner({ actions }: { actions: PortalAction[] }) {
  if (!actions.length) return null;
  return (
    <section aria-label="Decisões pendentes" className="mx-4 mt-3 divide-y divide-border rounded-xl border border-klasse-gold/40 bg-card md:mx-6">
      {actions.map(({ id, icon: Icon, title, description, label, onOpen, triggerRef, expanded }) => (
        <div key={id} className="flex flex-wrap items-center gap-3 px-4 py-3">
          <Icon className="h-5 w-5 shrink-0 text-klasse-green" aria-hidden="true" />
          <div className="min-w-0 flex-1" role="status" aria-live="polite">
            <p className="text-sm font-semibold text-primary">{title}</p>
            <p className="text-xs text-muted-foreground">{description}</p>
          </div>
          <button ref={triggerRef} type="button" aria-haspopup={expanded === undefined ? undefined : "dialog"} aria-expanded={expanded} onClick={onOpen}
            className="inline-flex min-h-11 items-center rounded-xl bg-klasse-gold px-4 text-sm font-semibold text-klasse-gold-900">
            {label}
          </button>
        </div>
      ))}
    </section>
  );
}
