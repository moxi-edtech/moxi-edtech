"use client";

import SaasBillingWorkspace from "./SaasBillingWorkspace";

export default function AssinaturaKlasseClient({ escolaId }: { escolaId: string }) {
  return <SaasBillingWorkspace key={escolaId} escolaId={escolaId} />;
}
