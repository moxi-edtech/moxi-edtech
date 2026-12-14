import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const read = (p: string) => readFileSync(new URL(p, import.meta.url), "utf8");

test("teacher directory consumes all pages, including filtered short pages", () => {
  const api = read("../../src/app/api/secretaria/professores/route.ts");
  const ui = read("../../src/app/escola/[id]/(portal)/professores/page.tsx");
  assert.match(api, /hasMore: vincList\.length === pageSize/);
  assert.match(api, /column: 'created_at', ascending: false.*column: 'id', ascending: false/);
  assert.match(ui, /const pageSize = 50/);
  assert.match(ui, /json\.page\?\.offset !== \(page - 1\) \* pageSize/);
  assert.match(ui, /if \(!json\.page\.hasMore\) return Array\.from\(byId\.values\(\)\)/);
  assert.match(ui, /byId\.set\(item\.user_id, item\)/);
  assert.doesNotMatch(ui, /pageSize=200/);
});

test("last login is a history signal, not an account lifecycle state", () => {
  const ui = read("../../src/app/escola/[id]/(portal)/professores/page.tsx");
  const presentation = read("../../src/components/professores/TeacherDirectoryPresentation.tsx");
  assert.match(ui, /login_history_available: Object\.prototype\.hasOwnProperty\.call\(pp, "last_login"\)/);
  assert.match(ui, /statusFilter === "pendentes" \? p\.login_history_available !== false && !p\.last_login/);
  assert.match(ui, /"Já entraram"/);
  assert.match(ui, /"Nunca entraram"/);
  assert.match(presentation, /"Histórico indisponível"/);
  assert.doesNotMatch(presentation, /<UserCheck size=9[^>]*> Ativo/);
});

test("student manual access never changes academic status or touches archived rows", () => {
  const api = read("../../src/app/api/secretaria/alunos/gerir-acesso/route.ts");
  const block = api.slice(api.indexOf('if (action === "bloquear")'), api.indexOf('} else if (action === "restaurar")'));
  const restore = api.slice(api.indexOf('} else if (action === "restaurar")'), api.indexOf('} else if (action === "reset-senha")'));
  for (const source of [block, restore]) {
    assert.match(source, /\.eq\("escola_id", escolaId\)/);
    assert.match(source, /\.is\("deleted_at", null\)/);
    assert.match(source, /affected\?\.length !== alunoIds\.length/);
    assert.doesNotMatch(source, /\.update\(\{\s*status:/);
  }
  assert.match(restore, /\.eq\("status", "ativo"\)/);
  assert.match(restore, /acesso_bloqueado: false/);
});
