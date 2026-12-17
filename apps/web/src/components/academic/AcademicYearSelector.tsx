"use client";

import { useEffect, useState } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { CalendarDays, ChevronDown } from "lucide-react";
import { ACADEMIC_YEAR_PARAM } from "@/lib/academic-year/context";

type AcademicYearOption = {
  id: string;
  label: string;
  status: "PLANNED" | "ACTIVE" | "CLOSED";
};
type SchoolSessionResponse = { id: string; nome?: string | null; ano_letivo?: number | null; status?: string | null; data_inicio?: string | null };

function mapStatus(value: string | null | undefined, dataInicio?: string | null): AcademicYearOption["status"] {
  if (value === "ativa") return "ACTIVE";
  if (dataInicio && new Date(`${dataInicio}T00:00:00Z`) > new Date()) return "PLANNED";
  return "CLOSED";
}

export default function AcademicYearSelector({ escolaId }: { escolaId?: string | null }) {
  const router = useRouter();
  const pathname = usePathname() ?? "";
  const searchParams = useSearchParams();
  const selectedId = searchParams?.get(ACADEMIC_YEAR_PARAM);
  const scope = escolaId ?? "";
  const [loaded, setLoaded] = useState<{ scope: string; options: AcademicYearOption[] } | null>(null);
  const options = loaded?.scope === scope ? loaded.options : [];

  useEffect(() => {
    const controller = new AbortController();
    const query = scope ? `?escolaId=${encodeURIComponent(scope)}` : "";
    fetch(`/api/secretaria/school-sessions${query}`, { cache: "no-store", signal: controller.signal })
      .then(async (response) => {
        const payload = await response.json().catch(() => null);
        if (!response.ok || payload?.ok !== true || !Array.isArray(payload.data)) {
          throw new Error("Não foi possível consultar os anos lectivos.");
        }
        if (controller.signal.aborted) return;
        setLoaded({ scope, options: payload.data.map((item: SchoolSessionResponse) => ({
          id: String(item.id),
          label: String(item.nome ?? `${item.ano_letivo}/${Number(item.ano_letivo) + 1}`),
          status: mapStatus(item.status, item.data_inicio),
        })) });
      })
      .catch(() => {
        if (!controller.signal.aborted) setLoaded({ scope, options: [] });
      });
    return () => controller.abort();
  }, [scope]);

  const active = options.find((option) => option.status === "ACTIVE");
  // Never manufacture an option from a stale URL or a different tenant.
  const currentValue = selectedId
    ? (options.some((option) => option.id === selectedId) ? selectedId : "")
    : (active?.id ?? "");

  if (options.length === 0) return null;

  function changeYear(nextId: string) {
    if (!options.some((option) => option.id === nextId)) return;
    const params = new URLSearchParams(searchParams?.toString() ?? "");
    params.set(ACADEMIC_YEAR_PARAM, nextId);
    for (const key of ["turma_id", "matricula_id", "disciplina_id", "aluno_id", "periodo_id"]) params.delete(key);
    router.push(`${pathname}?${params.toString()}`);
  }

  return (
    <label className="flex items-center gap-2 rounded-xl border border-border bg-card px-3 py-2 text-sm shadow-sm">
      <CalendarDays className="h-4 w-4 text-klasse-green dark:text-klasse-green-300" aria-hidden="true" />
      <span className="hidden lg:inline text-xs text-muted-foreground">Ano letivo</span>
      <select
        aria-label="Ano letivo"
        value={currentValue}
        disabled={options.length === 1 && Boolean(currentValue)}
        onChange={(event) => changeYear(event.target.value)}
        className="max-w-[140px] appearance-none bg-transparent pr-5 font-semibold text-foreground outline-none"
      >
        {!currentValue && <option value="" disabled>{selectedId ? "Ano indisponível" : "Seleccionar ano"}</option>}
        {options.map((option) => (
          <option key={option.id} value={option.id}>
            {option.label}{option.status === "ACTIVE" ? " · actual" : option.status === "PLANNED" ? " · planeado" : " · histórico"}
          </option>
        ))}
      </select>
      <ChevronDown className="-ml-6 h-3.5 w-3.5 pointer-events-none text-muted-foreground" aria-hidden="true" />
    </label>
  );
}
