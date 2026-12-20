"use client";
import { useParams } from "next/navigation";
import { useEscolaId } from "@/hooks/useEscolaId";
import AvaliacaoUnificadaClient from "./AvaliacaoUnificadaClient";
import AssessmentModelSteps from "@/components/escola/settings/AssessmentModelSteps";
export default function Page() {
  const params = useParams() as { id?: string };
  const { escolaSlug } = useEscolaId();
  if (!params.id) return null;
  return (
    <div className="space-y-4">
      <AvaliacaoUnificadaClient key={params.id} escolaId={params.id} escolaParam={escolaSlug || params.id} />
      <AssessmentModelSteps />
    </div>
  );
}
