import assert from "node:assert/strict";
import { normalizePublicColor, publicColorContrast, resolvePublicSchoolTheme } from "../../src/lib/school-public-theme";
import { test } from "node:test";
import { isLightOnlyPortalPath, parseThemePreference, resolveDarkTheme } from "../../src/lib/theme-preference";

test("aceita apenas preferências suportadas", () => {
  assert.equal(parseThemePreference("dark"), "dark");
  assert.equal(parseThemePreference("light"), "light");
  assert.equal(parseThemePreference("system"), "system");
  for (const value of [null, undefined, "automatic", "", 1]) {
    assert.equal(parseThemePreference(value), "system");
  }
});

test("preferência explícita prevalece sobre o sistema", () => {
  assert.equal(resolveDarkTheme("dark", false), true);
  assert.equal(resolveDarkTheme("light", true), false);
});

test("preferência sistema acompanha o dispositivo", () => {
  assert.equal(resolveDarkTheme("system", true), true);
  assert.equal(resolveDarkTheme("system", false), false);
});

test("portais de aluno e professor mantêm tema claro sem afetar áreas administrativas", () => {
  for (const path of [
    "/aluno", "/aluno/dashboard", "/professor", "/professor/turmas",
    "/escola/escola-klasse/aluno/academico",
    "/escola/123/professor/diario",
  ]) {
    assert.equal(isLightOnlyPortalPath(path), true, path);
  }
  for (const path of [
    "/", "/login", "/admin", "/professores", "/alunos", "/professorado",
    "/escola/escola-klasse/admin", "/escola/escola-klasse/professores",
    "/escola/escola-klasse/alunos", "/escola/escola-klasse/secretaria",
    "/escola/escola-klasse/professorado",
    null, undefined,
  ]) {
    assert.equal(isLightOnlyPortalPath(path), false, String(path));
  }
});


test("portal institucional público permanece claro sem alterar portais privados", () => {
  assert.equal(isLightOnlyPortalPath("/escolas/colegio-zinga"), true);
  assert.equal(isLightOnlyPortalPath("/escolas/colegio-zinga/"), true);
  assert.equal(isLightOnlyPortalPath("/escola/colegio-zinga/admin"), false);
  assert.equal(isLightOnlyPortalPath("/escolas/colegio-zinga/admin"), false);
});


test("public school palette uses stored values without slug-specific presets", () => {
  const zinga = resolvePublicSchoolTheme(null, { primary_color: "#215F9A", accent_color: "#C00000", footer_color: "#0B1E31" });
  assert.equal(zinga.primary, "#215F9A");
  assert.equal(zinga.accent, "#C00000");
  assert.equal(zinga.footer, "#0B1E31");
  const other = resolvePublicSchoolTheme("#123456", null);
  assert.equal(other.primary, "#123456");
  assert.equal(other.accent, "#123456");
  assert.equal(resolvePublicSchoolTheme(null, null).primary, "#1F6B3B");
});

test("public theme rejects unsafe CSS and meets normal text contrast", () => {
  for (const value of [null, "#fff", "red", "url(https://example.com)", "#123456;"]) {
    assert.equal(normalizePublicColor(value), null);
  }
  for (const color of ["#FFFFFF", "#000000", "#FFFF00", "#767676", "#215F9A", "#C00000"]) {
    const theme = resolvePublicSchoolTheme(color);
    assert.ok(publicColorContrast(theme.primary, theme.primaryForeground) >= 4.5);
    assert.ok(publicColorContrast(theme.accent, theme.accentForeground) >= 4.5);
    assert.ok(publicColorContrast(theme.footer, theme.footerForeground) >= 4.5);
    assert.ok(publicColorContrast(theme.heading, "#FFFFFF") >= 4.5);
  }
});

import { publicAcademicOptions } from "../../src/lib/admissoes/public-academic-options";
import { emptyWebsiteContent, websiteContentSchema, websiteGalleryPath, imageExtension } from "../../src/lib/school-website-content";

test("public academic options collapse parallel groups and omit invalid shifts", () => {
  const rows = [{ curso_id: "c1", classe_id: "a", turno: "M" }, { curso_id: "c1", classe_id: "a", turno: "Matutino" }, { curso_id: "c1", classe_id: "a", turno: "T" }, { curso_id: "c2", classe_id: "a", turno: "N" }, { curso_id: "c1", classe_id: null, turno: "M" }, { curso_id: "c1", classe_id: "a", turno: "invalid" }];
  assert.deepEqual(publicAcademicOptions(rows), [{ curso_id:"c1", classe_id:"a", turno:"M" }, { curso_id:"c1", classe_id:"a", turno:"T" }, { curso_id:"c2", classe_id:"a", turno:"N" }]);
});

test("editorial schema rejects cross-tenant paths, arbitrary URLs and oversized news", () => {
  const id = "00000000-0000-4000-8000-000000000001";
  const file = "00000000-0000-4000-8000-000000000002.jpg";
  assert.equal(websiteGalleryPath(id, file), "escolas/" + id + "/website/" + file);
  assert.equal(websiteGalleryPath(id, "../other-school/a.jpg"), null);
  assert.equal(websiteGalleryPath(id, "https://example.com/a.jpg"), null);
  assert.equal(websiteContentSchema.safeParse({...emptyWebsiteContent(), gallery:[{file,caption:"Sala"},{file,caption:"Sala"}]}).success, false);
  assert.equal(websiteContentSchema.safeParse({...emptyWebsiteContent(), news:[{title:"Aviso",body:"a".repeat(2001)}]}).success, false);
  assert.equal(imageExtension("image/jpeg", Uint8Array.from([255,216,255,0])), "jpg");
  assert.equal(imageExtension("image/png", Uint8Array.from([255,216,255,0])), null);
});
