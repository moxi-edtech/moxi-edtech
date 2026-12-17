import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { assistDeferralKey, parseAssistDeferral } from "../../src/lib/assist-deferral-storage";
import {
  assistNotificationHref,
  parseAssistDeepLink,
  parseAssistNotification,
  stripAssistDeepLink,
} from "../../src/lib/notificacoes/assistNotificationLink";
import { assistAssignmentTarget } from "../../src/lib/setupContextualResolution";

const read = (path: string) =>
  readFileSync(new URL("../../src/" + path, import.meta.url), "utf8");

// Final-closure homologation floor (front C). Executable evidence for the
// journeys that can be proven without an authenticated session: pure
// presentation logic plus source-level a11y/mobile/design-system floors.
// Authenticated HTTP/visual homologation remains with ChatGPT/David; this
// file never claims it.

const ESCOLA = "11111111-2222-4333-8444-555555555555";
const ANO = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee";

test("notification click stays in place and preserves school/year/filters", () => {
  const link = parseAssistNotification({
    tipo: "A",
    modal_id: "assist:FINANCE_IBAN_MISSING",
    agrupamento_chave: `assist:${ESCOLA}:${ANO}:FINANCE_IBAN_MISSING:financeiro`,
    action_url: `/escola/${ESCOLA}/admin/configuracoes`,
  });
  assert.ok(link);
  const { href, inPlace } = assistNotificationHref(link, {
    pathname: `/escola/${ESCOLA}/financeiro/cobrancas`,
    search: `?ano_letivo_id=${ANO}&polo=norte&estado=pendente`,
    escolaId: ESCOLA,
  });
  assert.equal(inPlace, true);
  const url = new URL(href, "https://klasse.example");
  assert.equal(url.pathname, `/escola/${ESCOLA}/financeiro/cobrancas`);
  assert.equal(url.searchParams.get("assist"), "FINANCE_IBAN_MISSING");
  assert.equal(url.searchParams.get("polo"), "norte");
  assert.equal(url.searchParams.get("estado"), "pendente");
  // Host side: strict parse, and stripping removes only the assist param.
  assert.deepEqual(parseAssistDeepLink(url.search), { code: "FINANCE_IBAN_MISSING" });
  const stripped = new URLSearchParams(stripAssistDeepLink(url.search));
  assert.equal(stripped.get("assist"), null);
  assert.equal(stripped.get("ano_letivo_id"), ANO);
  assert.equal(stripped.get("polo"), "norte");
  // A forged/unknown code never opens the host.
  assert.equal(parseAssistDeepLink("?assist=CODIGO_INVENTADO"), null);
});

test("assignment presentation covers Financeiro, Secretaria and Direção only", () => {
  assert.equal(assistAssignmentTarget("FINANCE_PRICING_MISSING"), "financeiro");
  assert.equal(assistAssignmentTarget("FINANCE_IBAN_MISSING"), "financeiro");
  assert.equal(assistAssignmentTarget("TEAM_TEACHERS_MISSING"), "secretaria");
  assert.equal(assistAssignmentTarget("HORARIOS_PUBLISH_MISSING"), "direcao");
  assert.equal(assistAssignmentTarget("ACADEMIC_PERIODS_INVALID"), "direcao");
  assert.equal(assistAssignmentTarget("NO_TURMAS"), null);
  const host = read("components/escola/settings/OperationalResolutionHost.tsx");
  assert.match(host, /Passar para \$\{label\}/);
  assert.match(host, /a pendência continua aqui até ser resolvida/);
});

test("deferral survives refresh only under the canonical school/year scope", () => {
  const now = 1_700_000_000_000;
  const raw = JSON.stringify({ version: 1, count: 1, until: now + 60_000 });
  assert.deepEqual(parseAssistDeferral(raw, now), { count: 1, until: now + 60_000 });
  assert.equal(parseAssistDeferral(raw, now + 60_000), null);
  // Slug route / unselected year keys differ from the canonical snapshot
  // scope the ambient layer reads: writers must use the canonical ids.
  assert.notEqual(
    assistDeferralKey("actor", "escola-slug", null, "FINANCE_IBAN_MISSING"),
    assistDeferralKey("actor", ESCOLA, ANO, "FINANCE_IBAN_MISSING"),
  );
  const ambient = read("components/escola/settings/AmbientOperationalAssist.tsx");
  assert.match(ambient, /writeAssistDeferral\(actor,result\.data\?\.escola_id\?\?school,result\.data\?\.ano_letivo_id\?\?sessionId/);
  const host = read("components/escola/settings/OperationalResolutionHost.tsx");
  assert.match(host, /writeAssistDeferral\(request\.actor,canonicalSchool\.current,pinnedYear\.current/);
  assert.match(host, /clearAssistDeferral\(request\.actor,canonicalSchool\.current,pinnedYear\.current/);
});

test("deep-link opening retries past the closing sheet and never drops the click silently", () => {
  const host = read("components/escola/settings/OperationalResolutionHost.tsx");
  assert.match(host, /frames < 90/);
  assert.match(host, /if\(attempt\(\)\)\{ deepLinkHandled\.current = key; strip\(\); return; \}/);
  // No unconditional strip/mark on failure, and no focus steal behind a dialog.
  assert.doesNotMatch(host, /attempt\(\); strip\(\);/);
  assert.match(host, /data-assist-notification-trigger/);
});

test("popover guard is current, queue advance names its deferral side effect", () => {
  const components = read("components/assist/AssistExperience.tsx");
  assert.match(components, /beforeCloseRef\.current = onBeforeClose/);
  assert.match(components, /aria-controls=\{open \? panelId : undefined\}/);
  assert.match(components, /aria-label=\{nextLabel\}/);
  assert.match(components, /w-\[min\(22rem,calc\(100vw-2rem\)\)\]/);
  const host = read("components/escola/settings/OperationalResolutionHost.tsx");
  assert.match(host, /Adiar esta e ver a seguinte/);
  assert.match(host, /Preçário verificado/);
  assert.match(host, /summary className="inline-flex min-h-11/);
});

test("resolver surfaces keep the 44px, focus, motion and language floor", () => {
  const surfaces = [
    "components/professores/PendingTeacherResolution.tsx",
    "components/financeiro/PendingFinancialStartResolution.tsx",
    "components/escola/horarios/PendingTimetableResolution.tsx",
    "components/escola/settings/PendingCalendarResolution.tsx",
    "components/escola/settings/PendingCurriculumResolution.tsx",
    "app/escola/[id]/(portal)/admin/configuracoes/identidade/BankingDataForm.tsx",
    "components/financeiro/PriceRuleFields.tsx",
    "components/layout/klasse/PortalActionBanner.tsx",
    "components/ui/NotificacoesSurface.tsx",
  ];
  for (const path of surfaces) {
    const source = read(path);
    assert.match(source, /min-h-11/, path);
    assert.doesNotMatch(source, /px-3 py-2"/, path);
    assert.doesNotMatch(source, /\boferta/i, path);
  }
  const bell = read("components/ui/NotificacoesSurface.tsx");
  assert.doesNotMatch(bell, /md:h-10|md:w-10/);
  assert.match(bell, /motion-reduce:transition-none/);
  const dialog = read("components/ui/dialog.tsx");
  assert.match(dialog, /motion-reduce:animate-none/);
  assert.match(dialog, /sr-only">Fechar/);
  assert.doesNotMatch(dialog, /sr-only">Close/);
});

test("banking fields are labelled and the fee hint describes the invalid state", () => {
  const banking = read("app/escola/[id]/(portal)/admin/configuracoes/identidade/BankingDataForm.tsx");
  for (const field of ["banco", "titular", "iban", "kwik", "conta"]) {
    assert.match(banking, new RegExp(`htmlFor=\\{\\x60\\$\\{fieldId\\}-${field}\\x60\\}`), field);
    assert.match(banking, new RegExp(`id=\\{\\x60\\$\\{fieldId\\}-${field}\\x60\\}`), field);
  }
  const inline = read("components/financeiro/InlineServicePriceResolution.tsx");
  assert.match(inline, /invalidId/);
  assert.match(inline, /aria-describedby=\{error\?errorId:/);
});

test("rendered readiness is reactive state, not a ref read during render",()=>{
 const host=read("components/escola/settings/OperationalResolutionHost.tsx");
 assert.match(host,/\[lastReadiness,setLastReadiness\]=useState/);
 assert.doesNotMatch(host,/readiness=\{lastReadiness\.current\}/);
 const preview=read("components/financeiro/NewPriceRuleImpactPreview.tsx");
 assert.match(preview,/resultScope===queryScope/);
 const prices=read("components/financeiro/PropinasPrecosClient.tsx");
 assert.match(prices,/saveFinanceiroPriceRule\(escolaId, t\.own \? "PATCH" : "POST", payload,edit\.epoch\)/);
});
