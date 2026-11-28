import Mermaid from "@/components/Mermaid";
import { fluxoCriacaoAdmin } from "@/lib/diagrams";

export const dynamic = "force-dynamic";

export default function Page() {
  return (
    <section className="space-y-6">
      <header className="space-y-2">
        <h1 className="text-2xl font-bold">Criação de escola</h1>
        <p className="text-sm text-muted-foreground">
          Crie a escola e o seu administrador.
        </p>
      </header>

      <div className="rounded-xl border border-border bg-card p-4 shadow-sm md:p-6">
        <Mermaid chart={fluxoCriacaoAdmin} className="overflow-auto rounded-xl border bg-card p-4" />
      </div>
    </section>
  );
}
