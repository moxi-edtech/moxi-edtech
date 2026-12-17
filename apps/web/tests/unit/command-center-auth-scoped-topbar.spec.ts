import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolveTopbarSearchMode } from "../../src/lib/command-center/search-visibility";

// Guard against a regression in which Topbar.userScope is optional but no
// AppShell caller ever passes a verified actor identifier.
const appShell = readFileSync(new URL("../../src/components/layout/klasse/AppShell.tsx", import.meta.url), "utf8");
const topbar = readFileSync(new URL("../../src/components/layout/klasse/Topbar.tsx", import.meta.url), "utf8");

test("CC-003 Topbar scope follows verified Supabase Auth actor, not userName", () => {
  assert.match(appShell, /supabase\.auth\.getUser\(\)/);
  assert.match(appShell, /setUserScope\(user\?\.id \?\? null\)/);
  assert.match(appShell, /userScope=\{userScope\}/);
  assert.match(topbar, /props\.userScope \?\? "-"/);
  assert.match(topbar, /return <ScopedTopbar key=\{scope\}/);
});
test("CC-003 auth switch invalidates student modal and stale lookup requests", () => {
  assert.match(appShell, /onAuthStateChange/);
  assert.match(appShell, /"SIGNED_OUT"/);
  assert.match(appShell, /"SIGNED_IN"/);
  assert.match(appShell, /requestVersion !== authVersion/);
  assert.match(appShell, /subscription\.unsubscribe\(\)/);
  assert.match(topbar, /clearExplorerReturnContext\(\)/);
});

test("professor has no global search triggers or mounted command palette", () => {
  assert.equal(resolveTopbarSearchMode("professor", false), "off");
  assert.equal(resolveTopbarSearchMode("professor", true), "off");
  assert.match(topbar, /const searchMode = resolveTopbarSearchMode\(portal, academicSearch\);/);
  assert.match(topbar, /const showCommandCenter = searchMode !== "off";/);
  const start = topbar.indexOf("{showCommandCenter && (");
  const end = topbar.indexOf('<div className={cn("ml-auto flex shrink-0', start);
  assert.ok(start >= 0 && end > start);
  const branch = topbar.slice(start, end);
  assert.match(branch, /Pesquisar ou digitar acção/);
  assert.match(branch, /aria-label="Pesquisar ou abrir Command Center"/);
  assert.match(branch, /<CommandPalette\b/);
  assert.match(branch, /academicOnly=\{searchMode === "academic"\}/);
  assert.equal((topbar.match(/<CommandPalette\b/g) ?? []).length, 1);
  assert.equal((topbar.match(/<Search\b/g) ?? []).length, 2);
  assert.match(topbar, /props\.portal \?\? "-"/);
  assert.match(topbar, /<NotificacoesDropdown/);
  assert.match(topbar, /<SignOutButton/);
});


test("Topbar search modes fail closed for missing portal and misplaced academic opt-in", () => {
  assert.equal(resolveTopbarSearchMode(undefined, false), "off");
  assert.equal(resolveTopbarSearchMode(undefined, true), "off");
  assert.equal(resolveTopbarSearchMode("admin", false), "off");
  assert.equal(resolveTopbarSearchMode("admin", true), "academic");
  for (const portal of ["secretaria", "financeiro", "operacoes", "aluno", "gestor", "superadmin"]) {
    assert.equal(resolveTopbarSearchMode(portal, false), "legacy", portal);
    assert.equal(resolveTopbarSearchMode(portal, true), "off", portal);
  }
  assert.match(topbar, /props\.academicSearch \? "academic" : "legacy"/);
});
