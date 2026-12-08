"use client";

import { Paperclip } from "lucide-react";
import { OnboardingCommercialTermsCard } from "./OnboardingCommercialTermsCard";
import SchoolIntakeReview from "./SchoolIntakeReview";
import { SchoolContactsCard } from "./SchoolContactsCard";
import SchoolPortalLinks from "./SchoolPortalLinks";
import { onboardingAdminPath } from "@/lib/crm/school-links";
import { WorkspaceLink } from "./workspace-navigation";
import { onboardingCoursesSchema, type OnboardingCourse } from "@/lib/crm/onboarding-courses";
import { readMissingCourse } from "@/lib/crm/missing-course";
import type { SchoolImplementation } from "@/lib/crm/school-implementation";

const statusLabel: Record<string, string> = {
  pendente: "Pendente", em_configuracao: "Em preparação", activo: "Escola criada", cancelado: "Cancelado",
  em_progresso: "Em curso", concluido: "Concluído", aprovado: "Aprovado", rejeitado: "A corrigir",
  processando: "Em revisão", pendencia_cliente: "A corrigir", pronto_para_klasse: "Em revisão", em_revisao_parceiro: "Em revisão",
};
const categoryLabel: Record<string, string> = {
  alunos: "Alunos e turmas", bolseiros: "Bolseiros", estrutura: "Disciplinas por classe", horarios: "Horários", pagamentos: "Pagamentos", outros: "Documento",
};
const action = "inline-flex min-h-10 items-center gap-2 rounded-xl border border-border bg-card px-3 text-sm font-semibold text-foreground";
const block = "space-y-3 rounded-xl border border-border bg-card p-4";
type Changes = Pick<SchoolImplementation, "financeiro" | "condicoes_publicadas" | "updated_at">;

export function CommercialImplementation({ leadId, value, unavailable, archived, onChanged, onReload, onViewCommercial, onViewDocuments }: {
  leadId: string; value: SchoolImplementation | null; unavailable: boolean; archived: boolean;
  onChanged: (saved: Changes) => void;
  onReload: () => void;
  onViewCommercial: () => void;
  onViewDocuments: () => void;
}) {
  if (unavailable) return (
    <section className={block}>
      <p role="status" className="text-sm text-muted-foreground">Não foi possível carregar a implementação.</p>
      <button type="button" className={action} onClick={onReload}>Actualizar</button>
    </section>
  );
  if (!value) return (
    <section className={block}>
      <p className="text-sm text-muted-foreground">Ainda não há um pedido de implementação para esta escola.</p>
      <button type="button" className={action} onClick={onViewCommercial}>Ver dados e condições</button>
    </section>
  );

  const parsed = onboardingCoursesSchema.safeParse(value.cursos_curriculares ?? []);
  const custom = readMissingCourse(value.curso_personalizado);
  const courses: OnboardingCourse[] = parsed.success && parsed.data.length ? parsed.data : custom ? [{ ...custom, preset_id: null }] : [];
  const stepOrder=["diagnostico","planilhas","validacao","config","treinamento","live"];
  const steps=[...value.steps].sort((a,b)=>{const order=(code:string)=>{const i=stepOrder.indexOf(code);return i<0?99:i;};return order(a.step_code)-order(b.step_code);});
  const completed = steps.filter(step => step.status === "concluido").length;
  const next = steps.find(step => step.status !== "concluido");

  return (
    <div className="space-y-4" data-onboarding-request={value.id}>
      <section className={block}>
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <h3 className="font-semibold text-foreground">{value.crm_intake_only ? "Recolha de informações" : "Implementação da escola"}</h3>
            <p className="mt-1 text-sm text-muted-foreground">{statusLabel[value.status] ?? value.status}
              {value.steps.length > 0 ? ` · ${completed}/${value.steps.length} etapas` : ""}
            </p>
          </div>
          {!value.crm_intake_only && <WorkspaceLink className={action} href={onboardingAdminPath(value.id)}>Gerir implementação</WorkspaceLink>}
        </div>
        {next?.title && value.status !== "cancelado" && <p className="text-sm text-foreground"><strong>Próxima etapa:</strong> {next.title}</p>}
        {value.public_url ? <SchoolPortalLinks url={value.public_url}/> : <p className="text-sm text-muted-foreground">Link indisponível.</p>}
      </section>
      {value.steps.length > 0 && <details className={block}>
        <summary className="cursor-pointer text-sm font-semibold text-foreground">Etapas</summary>
        <ul className="divide-y divide-border text-sm">{steps.map(step => <li key={step.id} className="flex items-center justify-between gap-2 py-2">
          <span className="text-foreground">{step.title}</span><span className="text-muted-foreground">{statusLabel[step.status] ?? step.status}</span>
        </li>)}</ul>
      </details>}
      <details className={block}>
        <summary className="cursor-pointer text-sm font-semibold text-foreground">Estrutura da escola</summary>
        <p className="text-sm text-muted-foreground">{value.estrutura_conferida_em ? "Estrutura conferida" : "Estrutura por conferir"}{value.ano_letivo ? ` · ${value.ano_letivo}` : ""}</p>
        {courses.length ? courses.map((course, index) => <div key={`${course.nome}-${index}`} className="rounded-lg border border-border p-3">
          <p className="font-semibold text-foreground">{course.nome}</p>
          <ul className="space-y-2 pt-2 text-sm text-muted-foreground">{course.classes.map((row, i) => <li key={`${row.classe}-${i}`}>
            <strong className="text-foreground">{row.classe}: </strong>{row.disciplinas.join(", ")}
            {row.turmas?.length ? <p>{row.turmas.map(g => `${g.turma} · ${{M:"Manhã",T:"Tarde",N:"Noite"}[g.turno]} · ${g.sala}`).join(" / ")}</p> : null}
          </li>)}</ul>
        </div>) : <p className="text-sm text-muted-foreground">Nenhuma estrutura preenchida no formulário. Consulta os documentos enviados.</p>}
      </details>
      <details className={block}>
        <summary className="cursor-pointer text-sm font-semibold text-foreground">Documentos recentes ({value.documents.length})</summary>
        <button type="button" className={action} onClick={onViewDocuments}><Paperclip size={16}/> Gerir documentos</button>
        {value.documents.length ? <ul className="divide-y divide-border">{value.documents.map(doc => (
          <li key={doc.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
            <div className="min-w-0"><p className="break-words text-sm font-semibold text-foreground">{doc.name || categoryLabel[doc.category ?? ""] || "Documento"}</p>
              <p className="text-xs text-muted-foreground">{statusLabel[doc.status] ?? doc.status}</p>
            </div>
            <a className={action} href={`/api/super-admin/onboarding/uploads/${encodeURIComponent(doc.id)}/download`}><Paperclip size={16} aria-hidden="true" /> Descarregar</a>
          </li>
        ))}</ul> : <p className="text-sm text-muted-foreground">Ainda não há ficheiros enviados.</p>}
      </details>
      {value.contactos !== undefined && <SchoolContactsCard key={value.id+":"+value.updated_at} id={value.id}
        utilizadores={{contactos_primeiro_acesso:value.contactos}} updatedAt={value.updated_at}
        disabled={archived || value.status === "cancelado"} onSaved={onReload}/>}
      <SchoolIntakeReview key={value.id} id={value.id} disabled={archived} onReviewed={onReload}/>
      {!value.crm_intake_only && <OnboardingCommercialTermsCard key={`${leadId}:${value.id}:${value.updated_at ?? ""}`}
        id={value.id} updatedAt={value.updated_at} financeiro={value.financeiro}
        publication={value.condicoes_publicadas} disabled={archived || value.status === "cancelado"} onSaved={onChanged} />}
    </div>
  );
}
