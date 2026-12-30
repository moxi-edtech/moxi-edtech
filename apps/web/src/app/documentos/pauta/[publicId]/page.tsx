import type { Metadata } from "next";
import { verifyPublicPauta } from "@/lib/pedagogico/public-pauta-validation";
import PautaDigestCheck from "./PautaDigestCheck";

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
  const pauta = result.status === "valid" ? result.pauta : null;
  return (
    <main className="min-h-screen bg-slate-50 flex items-center justify-center p-4">
      <section className="max-w-xl w-full bg-white border border-slate-200 rounded-xl p-6 shadow-sm">
        <p className="text-xs font-semibold text-[#1F6B3B]">KLASSE · Documentos escolares</p>
        <h1 className="mt-2 text-xl font-semibold text-slate-900">Verificação de pauta</h1>
        {pauta ? (
          <>
            <div className={`mt-4 p-4 rounded-lg ${pauta.estado === "parcial" ? "bg-amber-50 text-amber-900" : "bg-green-50 text-green-900"}`}>
              <p className="font-semibold">{pauta.estado === "parcial" ? "Pauta registada com pendências" : "Publicação oficial registada"}</p>
              <p className="mt-1 text-sm">{pauta.estado === "parcial" ? "Documento emitido com avaliações por concluir. Não certifica o fecho do trimestre." : "Esta referência corresponde à edição oficial actualmente registada pela escola. Não substitui a consulta da situação individual dos alunos."}</p>
            </div>
            <dl className="mt-5 space-y-2 text-sm text-slate-700">
              <div><dt className="font-medium">Escola (cadastro actual)</dt><dd>{pauta.escola}</dd></div>
              <div><dt className="font-medium">Turma (cadastro actual)</dt><dd>{pauta.turma}</dd></div>
              <div><dt className="font-medium">Ano lectivo</dt><dd>{pauta.ano}</dd></div>
              <div><dt className="font-medium">Período</dt><dd>{pauta.tipo === "anual" ? "Pauta anual" : pauta.trimestre + ".º trimestre"}</dd></div>
              <div><dt className="font-medium">Emissão registada</dt><dd>{new Date(pauta.emitido_em).toLocaleString("pt-PT", { timeZone: "Africa/Luanda" })} (Angola)</dd></div>
            </dl>
            <PautaDigestCheck checksum={pauta.checksum_sha256}/>
            <p className="mt-4 text-xs text-slate-500">O QR confirma o registo; para provar que um ficheiro PDF não foi alterado, compare-o acima. Os nomes institucionais reflectem o cadastro actual e podem diferir dos impressos numa edição antiga. O SHA-256 identifica o PDF original.</p>
          </>
        ) : (
          <p className="mt-4 rounded-lg bg-slate-100 p-4 text-sm text-slate-800">
            {result.status === "unavailable" ? "Não foi possível verificar agora. Tente novamente mais tarde." : "Referência inválida, substituída ou já não verificável. Contacte a escola."}
          </p>
        )}
        <div className="mt-6 border-t border-slate-200 pt-4">
          <p className="text-sm text-slate-700">As notas individuais são privadas. Entre no portal do aluno ou do encarregado de educação com as suas credenciais para consultar apenas as avaliações às quais tem acesso.</p>
          <a href="/login" rel="noreferrer" className="mt-3 inline-block rounded-md bg-[#1F6B3B] px-4 py-2 text-sm font-medium text-white">Entrar no KLASSE</a>
        </div>
      </section>
    </main>
  );
}
