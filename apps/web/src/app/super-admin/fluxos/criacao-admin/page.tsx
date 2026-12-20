import Mermaid from "@/components/Mermaid";
import { DashboardHeader } from "@/components/dashboard/DashboardHeader";
import "./flow-diagram.css";
import { fluxoCriacaoAdmin } from "@/lib/diagrams";

export const dynamic = "force-dynamic";

export default function Page() {
  return (
    <section className="space-y-6">
      <DashboardHeader title="Criação de escola" description="Crie a escola e o seu administrador." />

      <div className="rounded-xl border border-border bg-card p-4 shadow-sm md:p-6">
        <Mermaid chart={fluxoCriacaoAdmin} className="klasse-super-admin-flow min-w-0 overflow-auto text-foreground" />
      </div>
    </section>
  );
}
