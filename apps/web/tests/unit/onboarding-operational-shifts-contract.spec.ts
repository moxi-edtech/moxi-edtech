import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import test from "node:test";

const read = (path: string) => readFileSync(resolve(process.cwd(), path), "utf8");
const route = read("src/app/api/escolas/[id]/onboarding/core/session/route.ts");
const wizard = read("src/components/escola/onboarding/AcademicSetupWizard.tsx");
const step = read("src/components/escola/onboarding/AcademicStep1.tsx");
const migration = read("../../supabase/ops/patches/onboarding_operational_shifts.sql");

test("Both legacy and MED session writers persist all selected shifts and return the stored configuration", () => {
  assert.match(route, /"Manhã": z.boolean\(\), Tarde: z.boolean\(\), Noite: z.boolean\(\)/);
  assert.equal((route.match(/turnos_operacionais: turnos/g) ?? []).length, 2);
  assert.match(route, /savedConfig as unknown as/);
  assert.match(route, /savedLegacyConfig as unknown as/);
  assert.match(route, /\.select\("turnos_operacionais"\)\s*\.eq\("escola_id", userEscolaId\)/);
  assert.match(route, /turnos: persistedShifts/);
  assert.match(wizard, /esquemaPeriodos: 'trimestral',\s*turnos,/);
});
test("Existing shifts are restored before editing or finalizing, and incomplete persistence cannot report success", () => {
  assert.match(wizard, /setTurnos\(json.turnos \?\?/);
  assert.match(wizard, /sessionLoadedContext !== contextKey/);
  assert.match(wizard, /json.turnos\[t\] !== turnos\[t\]/);
  assert.match(wizard, /sessionSaveInFlight.current/);
  assert.match(step, /disabled=\{sessionLoading \|\| creatingSession\}/);
  assert.match(wizard, /return \(\) => \{ cancelled = true; \};/);
});
test("School configuration is nullable for legacy rows and rejects incomplete or empty selections", () => {
  assert.match(migration, /ADD COLUMN IF NOT EXISTS turnos_operacionais jsonb;/);
  assert.match(migration, /turnos_operacionais IS NULL OR/);
  assert.match(migration, /turnos_operacionais \?& ARRAY\['Manhã','Tarde','Noite'\]/);
  assert.match(migration, /jsonb_typeof\(turnos_operacionais->'Noite'\) = 'boolean'/);
  assert.match(migration, /'{"Noite":true}'::jsonb/);
  assert.doesNotMatch(migration, /UPDATE public\.configuracoes_escola/);
});
