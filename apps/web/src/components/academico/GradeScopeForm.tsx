"use client";

import type { ReactNode } from "react";

// A native GET keeps URLs shareable and server-side filtering authoritative.
// Changing a parent clears its dependent selection before requesting fresh options.
const descendants: Record<string, readonly string[]> = {
  ano: ["classe", "turma", "disciplina", "professor"],
  classe: ["turma", "disciplina", "professor"],
  turma: ["disciplina", "professor"],
  disciplina: ["professor"],
  professor: [],
};

export default function GradeScopeForm({ action, children }: { action: string; children: ReactNode }) {
  return (
    <form method="get" action={action} className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3"
      onChange={(event) => {
        const target = event.target;
        if (!(target instanceof HTMLSelectElement) || !Object.prototype.hasOwnProperty.call(descendants, target.name)) return;
        const form = event.currentTarget;
        for (const name of descendants[target.name]) {
          const field = form.elements.namedItem(name);
          if (field instanceof HTMLSelectElement) field.value = "";
        }
        form.requestSubmit();
      }}>
      {children}
    </form>
  );
}
