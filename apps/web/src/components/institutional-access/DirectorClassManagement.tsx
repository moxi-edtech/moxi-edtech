"use client";
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Plus, Pencil } from "lucide-react";
import { ModalShell } from "@/components/ui/ModalShell";
import TurmaForm from "@/components/secretaria/TurmaForm";
export type ClassChoice = {
  id: string;
  nome: string;
  courseId: string;
  courseName: string;
};
export type ClassMetadata = {
  id: string;
  nome: string;
  sala: string | null;
  capacity: number | null;
  updatedAt: string | null;
};
const action =
  "inline-flex min-h-11 items-center justify-center gap-2 rounded-xl border border-border px-3 py-2 text-sm font-medium disabled:opacity-50";
export default function DirectorClassManagement({
  schoolId,
  choices,
  selected,
  onSaved,
  canCreate = true,
  initialEdit = false,
  onEditClosed,
}: {
  schoolId: string;
  yearId: string;
  year: number;
  choices: ClassChoice[];
  polos: { id: string; nome: string }[];
  selected: ClassMetadata | null;
  onSaved: (id?: string) => void;
  canCreate?: boolean;
  initialEdit?: boolean;
  onEditClosed?: () => void;
}) {
  const router = useRouter();
  const [mode, setMode] = useState<"create" | "edit" | null>(
      initialEdit && selected ? "edit" : null,
    ),
    [course, setCourse] = useState(""),
    [busy, setBusy] = useState(false),
    [dirty, setDirty] = useState(false);
  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);
  function close() {
    if (busy || (dirty && !window.confirm("Descartar as alterações da turma?")))
      return;
    setMode(null);
    onEditClosed?.();
  }
  function open(next: "create" | "edit") {
    setDirty(false);
    setMode(next);
  }
  const courses = [
    ...new Map(
      choices.map((c) => [c.courseId, { id: c.courseId, nome: c.courseName }]),
    ).values(),
  ];
  return (
    <section className="space-y-3 rounded-xl border border-border p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-semibold text-klasse-green">
          Organização das turmas
        </h3>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            className={action}
            disabled={!canCreate || !courses.length}
            onClick={() => open("create")}
          >
            <Plus size={16} />
            Criar turma a partir de curso
          </button>
          {selected && (
            <button
              type="button"
              className={action}
              onClick={() => open("edit")}
            >
              <Pencil size={16} />
              Editar turma
            </button>
          )}
        </div>
      </div>
      <ModalShell open={mode === "create"} title="Criar turma a partir de curso" onClose={close}>
        <div className="space-y-4">
          <label className="block space-y-1 text-sm font-medium">
            <span>Curso</span>
            <select
              aria-label="Curso"
              className="min-h-11 w-full rounded-xl border border-border bg-card px-3"
              value={course}
              onChange={(e) => setCourse(e.target.value)}
            >
              <option value="">Seleccionar</option>
              {courses.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.nome}
                </option>
              ))}
            </select>
          </label>
          <button
            type="button"
            className={action}
            disabled={!canCreate || !courses.some((c) => c.id === course)}
            onClick={() =>
              router.push(
                "/escola/" +
                  schoolId +
                  "/admin/dashboard?" +
                  new URLSearchParams({
                    area: "curriculo",
                    criarTurmas: course,
                  }),
              )
            }
          >
            Abrir gerador de turmas
          </button>
        </div>
      </ModalShell>
      <ModalShell
        open={mode === "edit"}
        title="Editar turma"
        closeDisabled={busy}
        onClose={close}
      >
        {mode === "edit" && selected && (
          <TurmaForm
            key={selected.id + ":" + selected.updatedAt}
            escolaId={schoolId}
            academicOnly
            academicMetadata={selected}
            onBusyChange={setBusy}
            onDirtyChange={setDirty}
            onCancel={close}
            onSuccess={() => {
              setMode(null);
              onEditClosed?.();
              onSaved(selected.id);
            }}
          />
        )}
      </ModalShell>
    </section>
  );
}
