import type { ReactNode } from "react";
import Link from "next/link";
import { CalendarCheck, CheckCircle2, ChevronLeft, GraduationCap, Lock, MapPin, School } from "lucide-react";

export function TurmaDetailIdentity({ turma, backHref, turmaFechoStatus, actions }: {
  turma: { name: string; className?: string | null; courseName?: string | null; turno?: string | null; sala?: string | null };
  backHref: string;
  turmaFechoStatus?: "FECHADO" | "ABERTO" | null;
  actions?: ReactNode;
}) {
  return <>
    {/* Breadcrumb */}
    <Link
      href={backHref}
      className="inline-flex items-center gap-1.5 text-muted-foreground hover:text-foreground text-xs font-medium mb-6 transition-colors"
    >
      <ChevronLeft size={14} /> Turmas
    </Link>

    {/* Identity row */}
    <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-6">
      <div className="flex items-center gap-5">
        {/* Avatar — white on green */}
        <div className="w-16 h-16 rounded-2xl bg-klasse-green/10 border border-klasse-green/20 flex items-center justify-center flex-shrink-0">
          <span className="text-2xl font-black tracking-tighter text-klasse-green dark:text-klasse-green-300">
            {turma.name.substring(0, 2).toUpperCase()}
          </span>
        </div>

        <div>
          <h1 className="text-2xl font-black text-foreground tracking-tight">{turma.name}</h1>
          <div className="flex flex-wrap items-center gap-2 mt-2">
            {[
              turma.className ? { icon: School, label: turma.className } : null,
              turma.courseName ? { icon: GraduationCap, label: turma.courseName } : null,
              turma.turno ? { icon: CalendarCheck, label: turma.turno } : null,
              { icon: MapPin,        label: `Sala ${turma.sala || "N/D"}` },
              turmaFechoStatus
                ? {
                  icon: turmaFechoStatus === "FECHADO" ? Lock : CheckCircle2,
                  label: turmaFechoStatus === "FECHADO" ? "Turma fechada" : "Turma aberta",
                  className: turmaFechoStatus === "FECHADO"
                    ? "bg-rose-50 border border-rose-200 text-rose-600"
                    : "bg-klasse-green/10 border border-klasse-green/20 text-klasse-green dark:text-klasse-green-300",
                }
                : null,
            ].map(badge => badge && (
              <span
                key={badge.label}
                className={`flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-medium ${
                  badge.className ?? "bg-muted border border-border text-muted-foreground"
                }`}
              >
                <badge.icon size={11} /> {badge.label}
              </span>
            ))}
          </div>
        </div>
      </div>

      {actions && <div className="flex flex-wrap gap-3 flex-shrink-0">{actions}</div>}
    </div>
  </>;
}
