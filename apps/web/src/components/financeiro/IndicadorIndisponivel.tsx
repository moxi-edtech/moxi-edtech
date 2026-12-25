"use client";

import { useTransition } from "react";
import { useRouter } from "next/navigation";

export function IndicadorIndisponivel({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  const [aTentar, tentar] = useTransition();
  return (
    <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-500/40 bg-amber-500/10 p-3 text-sm text-foreground">
      <span>{children}</span>
      <button
        type="button"
        disabled={aTentar}
        onClick={() => tentar(() => router.refresh())}
        className="min-h-11 rounded-xl border border-border bg-card px-4 text-sm font-semibold hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60"
      >
        {aTentar ? "A tentar…" : "Tentar novamente"}
      </button>
    </div>
  );
}
