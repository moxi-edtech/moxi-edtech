import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { ACADEMIC_WORKSPACE_ROUTES, academicWorkspaceHref } from "../../src/lib/academico/academic-workspace-routes";
import { sidebarConfig } from "../../src/lib/sidebarNav";
import {
  DIRECTOR_AREA_CAPABILITIES,
  canAccessDirectorArea,
  directorRouteAlias,
  pedagogicalActiveHref,
  pedagogicalSettingsLinks,
} from "../../src/lib/institutional-access/director-routes";
import {
  NON_ACADEMIC_SIDEBAR_ROUTES,
  PEDAGOGICAL_PARITY,
  parityCapabilities,
  parityCounts,
} from "../../src/lib/institutional-access/pedagogical-parity";

const webRoot = [process.cwd(), join(process.cwd(), "apps/web")].find((candidate) =>
  existsSync(join(candidate, "src/app/escola")),
) ?? process.cwd();

function sidebarOperacoesRoutes(): string[] {
  const routes = new Set<string>();
  const walk = (items: readonly { href?: string; children?: readonly unknown[] }[]) => {
    for (const item of items) {
      if (item.href?.startsWith("/escola/[escolaId]/")) {
        routes.add(item.href.slice("/escola/[escolaId]".length));
      }
      if (item.children) walk(item.children as never[]);
    }
  };
  walk((sidebarConfig.operacoes ?? []) as never[]);
  return [...routes];
}

test("matriz enumera as 37 superfícies com estado real, sem declarar paridade falsa", () => {
  assert.equal(PEDAGOGICAL_PARITY.length, 37);
  assert.equal(new Set(PEDAGOGICAL_PARITY.map((x) => x.id)).size, 37);
  const counts = parityCounts();
  assert.equal(counts.P + counts.L + counts.S, 37);
  for (const surface of PEDAGOGICAL_PARITY) {
    if (surface.estado !== "P") {
      assert.ok(surface.gap, `${surface.id}: L/S exige classe do gap`);
      assert.ok(surface.nota, `${surface.id}: L/S exige nota do gap`);
    }
    if (surface.estado === "S") {
      assert.equal(surface.menu, false, `${surface.id}: sem acesso não aparece no menu`);
      assert.equal(surface.escrita, "não", surface.id);
    }
    if (surface.area) {
      assert.ok(parityCapabilities(surface).length > 0, `${surface.id}: área sem capabilities`);
    }
  }
});

test("toda a área de director-routes está classificada na matriz", () => {
  const classified = new Set(PEDAGOGICAL_PARITY.flatMap((x) => [x.area, ...(x.areasExtra ?? [])]).filter(Boolean));
  for (const area of Object.keys(DIRECTOR_AREA_CAPABILITIES)) {
    assert.ok(classified.has(area as never), `área sem classificação: ${area}`);
  }
});

test("toda a rota da sidebar de Operações está classificada ou excluída com motivo", () => {
  const classified = new Set([
    ...PEDAGOGICAL_PARITY.map((x) => x.rota),
    ...Object.keys(NON_ACADEMIC_SIDEBAR_ROUTES),
  ]);
  for (const route of sidebarOperacoesRoutes()) {
    assert.ok(classified.has(route), `rota nova sem classificação de paridade: ${route}`);
  }
  for (const [route, reason] of Object.entries(NON_ACADEMIC_SIDEBAR_ROUTES)) {
    assert.ok(reason.length > 0, route);
  }
});

test("alias e capability decidem o acesso; a matriz não concede nada", () => {
  const authority = {
    schoolId: "escola", userId: "user", membershipRole: "diretor_pedagogico",
    capabilities: ["classes.read", "curriculum.read"],
  } as never;
  assert.equal(directorRouteAlias("/operacoes/classes", "diretor_pedagogico"), "classes");
  assert.equal(canAccessDirectorArea(authority, "classes"), true);
  assert.equal(canAccessDirectorArea(authority, "lancamento-notas"), false);
  // Superfícies S continuam sem alias: a matriz regista, não abre.
  for (const surface of PEDAGOGICAL_PARITY.filter((x) => x.estado === "S" && x.rota.startsWith("/operacoes/"))) {
    assert.equal(directorRouteAlias(surface.rota, "diretor_pedagogico"), null, surface.id);
  }
});

test("detalhe de classe monta a tela canónica e a API revalida no servidor", () => {
  const root = join(webRoot, "src");
  const page = readFileSync(join(root, "app/escola/[id]/direccao/page.tsx"), "utf8");
  assert.ok(page.includes("<ClasseDetailClient"), "detalhe canónico em falta");
  assert.ok(!page.includes("Sem currículo publicado disponível"), "tela mínima residual");
  assert.ok(page.includes('from("classes")'), "classe validada na própria escola");
  const api = readFileSync(join(root, "app/api/escolas/[id]/disciplinas/route.ts"), "utf8");
  assert.ok(api.includes('"classes.read"') && api.includes('"curriculum.read"'),
    "API tem de revalidar as capabilities da área Classes");
});

test("gestão de acessos do Pedagógico é leitura restrita a relações académicas", () => {
  // Verificação da fatia 1: /admin/gestao-acessos só entra no menu via RPC
  // klasse_identity_admin_portals com flag de homologação, e o candidato
  // identity_admin_read restringe o Pedagógico a relações académicas em
  // modo read_only. Sem excesso inequívoco a corrigir nesta fatia; se a
  // entrada deixar de ser condicionada, este guarda falha.
  const root = join(webRoot, "src");
  const page = readFileSync(join(root, "app/escola/[id]/direccao/page.tsx"), "utf8");
  assert.ok(page.includes('KLASSE_IDENTITY_ADMIN_READ === "true"'));
  assert.ok(page.includes("klasse_identity_admin_portals"));
});

test("academic flow aliases converge without granting access or exposing unready settings", () => {
  const authority = {schoolId:"school",userId:"actor",membershipRole:"diretor_pedagogico",capabilities:["dashboard.read","academic.settings.manage"]} as never;
  assert.equal(directorRouteAlias("/admin/configuracoes/fluxos","diretor_pedagogico"), "fluxos");
  assert.equal(directorRouteAlias("/operacoes/configuracoes/fluxos","diretor_pedagogico"), "fluxos");
  assert.equal(pedagogicalActiveHref("school","fluxos"),"/escola/school/operacoes/configuracoes/fluxos");
  assert.equal(canAccessDirectorArea(authority,"fluxos"),true);
  assert.equal(canAccessDirectorArea(authority,"fechos"),false);
  assert.equal(pedagogicalSettingsLinks(authority,"school","actor",false).fluxos,undefined);
  assert.equal(pedagogicalSettingsLinks(authority,"school","actor",false,new Set(["fluxos"])).fluxos,"/escola/school/operacoes/configuracoes/fluxos");
  assert.deepEqual(pedagogicalSettingsLinks(authority,"other","actor",false,new Set(["fluxos"])),{});
});

test("academic sidebar has one closure entrance; diagnostics remain valid deep links", () => {
  const routes = sidebarOperacoesRoutes();
  assert.equal(routes.filter(route=>route===ACADEMIC_WORKSPACE_ROUTES.fecho).length,1);
  assert.equal(routes.includes(ACADEMIC_WORKSPACE_ROUTES.prontidao),false);
  assert.equal(routes.includes(ACADEMIC_WORKSPACE_ROUTES.pendencias),false);
  assert.equal(directorRouteAlias(ACADEMIC_WORKSPACE_ROUTES.prontidao,"diretor_pedagogico"),"fechos-cockpit");
  assert.equal(directorRouteAlias(ACADEMIC_WORKSPACE_ROUTES.pendencias,"diretor_pedagogico"),"fechos-sanidade");
  assert.equal(pedagogicalActiveHref("school","configuracao-calendario"),academicWorkspaceHref("school","calendario"));
  assert.equal(pedagogicalActiveHref("school","calendario"),academicWorkspaceHref("school","agenda"));
  assert.notEqual(academicWorkspaceHref("school","agenda"),academicWorkspaceHref("school","calendario"));
});
