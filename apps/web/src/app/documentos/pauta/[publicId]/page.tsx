import type { Metadata } from "next";
import { verifyPublicPauta } from "@/lib/pedagogico/public-pauta-validation";
import PautaValidationCard from "./PautaValidationCard";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const metadata: Metadata = {
  title: "Verificação de pauta | KLASSE",
  robots: { index: false, follow: false, nocache: true },
  referrer: "no-referrer",
};

export default async function PublicPautaPage({params, searchParams}: {
  params: Promise<{publicId: string}>; searchParams: Promise<{v?: string}>;
}) {
  const {publicId} = await params;
  const {v} = await searchParams;
  const result = await verifyPublicPauta(publicId, typeof v === "string" ? v : null);
  const consultationUrl=result.status==="valid" && result.pauta.tipo==="trimestral" && result.pauta.publicado_para_alunos===true && typeof v==="string"
    ? "/documentos/pauta/"+encodeURIComponent(publicId)+"/notas?v="+encodeURIComponent(v) : null;
  return <PautaValidationCard result={result} consultationUrl={consultationUrl}/>;
}
