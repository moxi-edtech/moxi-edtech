import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import test from "node:test";

// Sidebar/topbar persist across page navigation (David, 2026-12-20).
// The Direcção shell (Director Geral + Director Pedagógico) lives inside
// direccao/page.tsx, so a loading.tsx in that segment replaces the whole
// page — shell included — on every area navigation and remounts it.
// Professor/aluno/portal shells live in layout.tsx and are unaffected.
test("direccao has no loading boundary that unmounts the shell", () => {
  assert.equal(
    existsSync("src/app/escola/[id]/direccao/loading.tsx"),
    false,
    "direccao/loading.tsx remounts sidebar/topbar on every navigation",
  );
});

test("shell keys are identity-scoped, never pathname/area-scoped", () => {
  const direccao = readFileSync("src/app/escola/[id]/direccao/page.tsx", "utf8");
  assert.match(direccao, /<AppShell key=\{authority\.userId \+ ":" \+ escolaId\}/);
  assert.doesNotMatch(direccao, /<AppShell key=\{[^}]*area/);

  const portalLayout = readFileSync("src/app/escola/[id]/(portal)/layout.tsx", "utf8");
  assert.match(portalLayout, /<AppShell key=\{directionScope\?\.userId/);

  const shell = readFileSync("src/components/layout/klasse/AppShell.tsx", "utf8");
  assert.doesNotMatch(shell, /<Sidebar[^>]*key=/);
  assert.doesNotMatch(shell, /<Topbar[^>]*key=/);
});

test("shell school info does not refetch on every navigation", () => {
  const shell = readFileSync("src/components/layout/klasse/AppShell.tsx", "utf8");
  assert.doesNotMatch(
    shell,
    /\[navEscolaId, navRole, userRole, pathname,/,
    "pathname in the escola-info effect deps refetches shell data per page",
  );
});
