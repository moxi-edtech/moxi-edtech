"use client";
import { Suspense } from "react";
import { useParams, usePathname, useRouter, useSearchParams } from "next/navigation";
import TimetableWorkspace from "@/components/institutional-access/DirectorTimetableModalWorkspace";
import { Spinner } from "@/components/ui/Spinner";
import { PORTAL_PAGE_INSET } from "@/lib/layout/portal-page";

function Quadro() {
  const escolaId = useParams<{ id: string }>()?.id ?? "";
  const query = useSearchParams();
  const pathname = usePathname();
  const router = useRouter();
  if (!escolaId) return <p role="alert" className="p-6 text-sm">Não foi possível identificar a escola.</p>;
  const setup = query?.get("configurar") === "1";
  const closeSetup = () => {
    if (!setup) return;
    const next = new URLSearchParams(query?.toString());
    next.delete("configurar");
    router.replace((pathname ?? "") + (next.size ? "?" + next : ""), { scroll: false });
  };
  return <main className={PORTAL_PAGE_INSET}>
    <TimetableWorkspace key={escolaId} escolaId={escolaId} modal initialTurmaId={query?.get("turmaId")} initialSetup={setup} onSetupClosed={closeSetup}/>
  </main>;
}

export default function QuadroHorariosPage() {
  return <Suspense fallback={<div className="flex items-center justify-center gap-3 p-8 text-sm text-muted-foreground"><Spinner size={24}/> A carregar horários…</div>}>
    <Quadro/>
  </Suspense>;
}
