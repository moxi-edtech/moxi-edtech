import type { PublicPautaResult } from "@/lib/pedagogico/public-pauta-validation";

export default function PautaValidationCard({result,consultationUrl}: {result: PublicPautaResult; consultationUrl?: string | null}) {
  const pauta = result.status === "valid" ? result.pauta : null;
  return (
    <main className="min-h-screen bg-background flex items-start justify-center p-4 sm:items-center">
      <section className="max-w-xl w-full min-w-0 break-words bg-card border border-border rounded-xl p-6 shadow-sm">
        <p className="text-sm font-bold tracking-wide text-klasse-green-500 dark:text-klasse-green-300">KLASSE</p>
        <h1 className="mt-2 text-2xl font-semibold text-foreground">Validar pauta</h1>
        {pauta ? (
          <>
            <div role="status" className={`mt-4 rounded-lg p-3 ${pauta.estado === "parcial" ? "bg-klasse-gold-50 text-klasse-gold-800" : "bg-klasse-green-50 text-klasse-green-700"}`}>
              <p className="font-semibold">{pauta.estado === "parcial" ? "Pauta com pendências" : "Pauta válida"}</p>
              {pauta.estado === "parcial" ? <p className="mt-1 text-sm">Há avaliações por concluir.</p> : null}
            </div>
            <dl className="mt-5 space-y-3 text-sm text-foreground">
              <div><dt className="text-xs text-muted-foreground">Escola actual</dt><dd className="font-medium">{pauta.escola}</dd></div>
              <div><dt className="text-xs text-muted-foreground">Turma actual</dt><dd className="font-medium">{pauta.turma}</dd></div>
              <div className="grid grid-cols-2 gap-3">
                <div><dt className="text-xs text-muted-foreground">Ano lectivo</dt><dd className="font-medium">{pauta.ano}</dd></div>
                <div><dt className="text-xs text-muted-foreground">Período</dt><dd className="font-medium">{pauta.tipo === "anual" ? "Pauta anual" : pauta.trimestre + ".º trimestre"}</dd></div>
              </div>
              <div><dt className="text-xs text-muted-foreground">Emitida em</dt><dd className="font-medium">{new Date(pauta.emitido_em).toLocaleDateString("pt-PT", { timeZone: "Africa/Luanda" })}</dd></div>
            </dl>
            {pauta.publicado_para_alunos && pauta.tipo === "trimestral" && consultationUrl ? <a href={consultationUrl} className="mt-4 block rounded-lg bg-klasse-green-500 px-4 py-3 text-center text-sm font-semibold text-white hover:bg-klasse-green-600 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-klasse-gold-500">Consultar as minhas notas</a>:pauta.tipo === "trimestral" && pauta.publicado_para_alunos === false ? <p className="mt-4 text-sm text-muted-foreground">Notas ainda não disponibilizadas.</p> : null}
          </>
        ) : (
          <p role="status" className="mt-4 rounded-lg bg-muted p-4 text-sm text-foreground">
            {result.status === "unavailable" ? "Não foi possível verificar. Tente novamente." : "Pauta inválida ou substituída. Contacte a escola."}
          </p>
        )}
      </section>
    </main>
  );
}
