"use client";
import { useEffect, useState } from "react";
import { AlertCircle, X } from "lucide-react";
import { SUPPORT_FAILURE_EVENT, type SupportFailureEvent } from "@/lib/support/client-fetch";
import { supportLabels } from "@/lib/support/report-contract";
import { ReportProblemButton } from "./ReportProblemButton";
export default function SupportFailureBanner({ path, schoolParam }: { path: string; schoolParam?: string }) {
  const [failure, setFailure] = useState<SupportFailureEvent | null>(null);
  useEffect(() => {
    const listener = (event: Event) => {
      const value = (event as CustomEvent<SupportFailureEvent>).detail;
      if (value?.path === path) setFailure(value);
    };
    window.addEventListener(SUPPORT_FAILURE_EVENT, listener);
    return () => window.removeEventListener(SUPPORT_FAILURE_EVENT, listener);
  }, [path]);
  if (!failure || failure.path !== path) return null;
  return <div role="status" className="mx-4 mt-3 flex flex-wrap items-center gap-3 rounded-xl border border-border bg-card p-3 text-sm md:mx-6">
    <AlertCircle size={20} className="text-destructive" aria-hidden />
    <span className="flex-1 font-medium">{supportLabels[failure.context.operation]}</span>
    <ReportProblemButton context={failure.context} schoolParam={schoolParam} />
    <button type="button" aria-label="Dispensar aviso" onClick={() => setFailure(null)} className="p-2 text-muted-foreground"><X size={16} /></button>
  </div>;
}
