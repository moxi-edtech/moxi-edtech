"use client";
import { useState } from "react";
import {
  ProfCard,
  ProfDetailDrawer,
  type Professor,
} from "@/components/professores/TeacherDirectoryPresentation";
import type { readAcademicTeachers } from "@/lib/professores/academic-read";
type Item = Awaited<ReturnType<typeof readAcademicTeachers>>["items"][number];
/** Same canonical card, drawer and workload form as the institutional directory.
 * SQL supplies only the academic projection; this adapter never fetches RH data. */
export default function AcademicTeacherCards({
  schoolId,
  items,
  canManageWorkload = false,
}: {
  schoolId: string;
  items: Item[];
  canManageWorkload?: boolean;
}) {
  const [updated, setUpdated] = useState<Record<string, Partial<Professor>>>(
    {},
  );
  const [selected, setSelected] = useState<string | null>(null);
  const rows: Professor[] = items.map((item) => ({
    user_id: item.user_id,
    nome: item.nome_completo ?? item.nome ?? "Professor",
    email: "",
    last_login: null,
    teacher_id: item.teacher_id,
    habilitacoes: item.habilitacoes,
    area_formacao: item.area_formacao,
    turnos_disponiveis:
      item.turnos_disponiveis as Professor["turnos_disponiveis"],
    carga_horaria_maxima: item.carga_horaria_maxima,
    carga_lectiva_limite_minutos: item.carga_lectiva_limite_minutos,
    ...updated[item.user_id],
  }));
  const target = rows.find((row) => row.user_id === selected);
  return (
    <>
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
        {rows.map((prof) => (
          <ProfCard
            key={prof.user_id}
            prof={prof}
            academicOnly
            onView={() => setSelected(prof.user_id)}
            onEdit={() => {}}
            onResend={() => {}}
            onReset={() => {}}
          />
        ))}
      </div>
      {target && (
        <ProfDetailDrawer
          key={schoolId + ":" + target.user_id}
          escolaId={schoolId}
          prof={target}
          academicOnly
          canManageWorkload={canManageWorkload}
          pendenciasState={undefined}
          onClose={() => setSelected(null)}
          onEdit={() => {}}
          onWorkloadSaved={(config) =>
            setUpdated((previous) => ({
              ...previous,
              [target.user_id]: {
                carga_horaria_maxima:
                  config.unidade === "tempos"
                    ? config.limite
                    : target.carga_horaria_maxima,
                carga_lectiva_limite_minutos:
                  config.unidade === "minutos" ? config.limite : null,
                carga_lectiva_minutos: config.minutos_atribuidos,
                carga_horaria_real: config.tempos_atribuidos,
              },
            }))
          }
        />
      )}
    </>
  );
}
