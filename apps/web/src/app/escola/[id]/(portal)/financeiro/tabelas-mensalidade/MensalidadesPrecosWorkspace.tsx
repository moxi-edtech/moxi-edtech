"use client";

import { PORTAL_PAGE_INSET } from "@/lib/layout/portal-page";
import PropinasPrecosClient from "@/components/financeiro/PropinasPrecosClient";
import { GerarMensalidadesModal } from "@/components/financeiro/GerarMensalidadesModal";

export default function MensalidadesPrecosWorkspace({ escolaId, initialView = "mensalidades" }: { escolaId: string | null; initialView?: "mensalidades" | "precos" }) {
  return (
    <div className={`${PORTAL_PAGE_INSET} space-y-6`}>
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-klasse-green dark:text-foreground md:text-3xl">Propinas e preços</h1>
          <p className="mt-1 text-sm text-muted-foreground">Defina os valores das classes e as condições de cobrança.</p>
        </div>
        {escolaId && <GerarMensalidadesModal escolaId={escolaId} />}
      </header>
      {!escolaId ? <p role="alert">Não foi possível identificar a escola.</p> : <PropinasPrecosClient key={escolaId} escolaId={escolaId} initialTab={initialView === "precos" ? "matriculas" : "propinas"} />}
    </div>
  );
}
