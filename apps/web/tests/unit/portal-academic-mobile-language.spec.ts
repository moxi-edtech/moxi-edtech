import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
const read = (path: string) => readFileSync(new URL("../../src/" + path, import.meta.url), "utf8");

test("mobile academic visual layer is scoped to student and teacher layouts", () => {
  const student = read("app/(portal-aluno)/aluno/AlunoLayoutClient.tsx");
  const teacher = read("components/professor/layout/ProfessorPortalLayout.tsx");
  const css = read("app/globals.css");
  for (const layout of [student, teacher]) assert.match(layout, /klasse-portal-theme klasse-academic-mobile/);
  assert.match(css, /@media \(max-width: 767px\)/);
  assert.match(css, /\.klasse-academic-mobile \.klasse-portal-tabs/);
  assert.match(css, /\.klasse-academic-mobile \.klasse-portal-operational-card/);
  assert.match(css, /\.klasse-portal-theme \.klasse-welcome-card/);
  assert.match(read("components/portal/ui/PortalTabs.tsx"), /aria-selected=\{value === tab.id\}/);
});

test("academic homes share mobile rhythm without widening other portal layouts", () => {
  const student = read("app/(portal-aluno)/aluno/AlunoLayoutClient.tsx");
  const shell = read("components/layout/klasse/AppShell.tsx");
  const css = read("app/globals.css");
  assert.match(student, /max-w-\[1200px\] px-4 pt-3[^"]*md:px-6/);
  assert.match(shell, /<main className=\{mobileNav \? "p-4 md:p-6/);
  for (const path of ["components/aluno/dashboard/DashboardLoader.tsx", "app/professor/page.tsx"]) {
    assert.match(read(path), /klasse-academic-home[^"]*max-md:space-y-6/);
  }
  assert.match(css, /\.klasse-academic-mobile \.klasse-academic-home \.klasse-portal-section \{\s*gap: 0\.75rem;/);
  assert.match(read("components/portal/ui/PortalAction.tsx"), /min-h-11/);
});

test("internal academic areas retain routes and semantic state while dropping decorative colors", () => {
  const schedule = read("components/aluno/tabs/TabHorario.tsx");
  const calendar = read("components/professor/ProfessorCalendarWorkspace.tsx");
  assert.match(schedule, /aria-pressed=\{activeDay === dia.id\}/);
  assert.doesNotMatch(schedule, /bg-klasse-gold text-klasse-gold-900/);
  assert.doesNotMatch(calendar, /blur-3xl/);
  assert.match(calendar, /upcomingItems\.length/);
  assert.match(read("components/professor/ProfessorGradesWorkspace.tsx"), /max-md:px-0 max-md:py-0/);
});
