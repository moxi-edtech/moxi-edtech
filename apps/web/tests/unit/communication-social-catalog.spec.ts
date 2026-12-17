import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { CURRICULUM_PRESETS, CURRICULUM_PRESETS_META } from "../../src/lib/academico/curriculum-presets";

const key = "tec_comunicacao_social";
const sql = readFileSync("../../supabase/migration_candidates/communication_social_catalog_v1.sql", "utf8");

test("Communication Social exposes only the declared classes and provisional metadata", () => {
  const subjects = CURRICULUM_PRESETS[key];
  assert.equal(CURRICULUM_PRESETS_META[key].badge, "Provisório");
  assert.equal(subjects.length, 11);
  assert.deepEqual([...new Set(subjects.map(s => s.classe))], ["12ª Classe", "13ª Classe"]);
  assert.equal(subjects.filter(s => s.classe === "12ª Classe").length, 9);
  assert.equal(subjects.find(s => s.nome === "Atelier de Jornalismo")?.tipo, "eletivo");
  assert.equal(subjects.find(s => s.nome === "Projecto Tecnológico")?.tipo, "projeto");
  assert.equal(subjects.find(s => s.nome === "Estágio Curricular")?.tipo, "estagio");
  assert.ok(subjects.every(s => s.horas > 0));
  assert.ok(!subjects.some(s => /Aptidão Profissional/i.test(s.nome)));
  for (const s of subjects) {
    assert.ok(sql.includes(`('${key}','${s.nome}','${s.classe}','${s.componente}',${s.horas},'${s.tipo ?? "core"}'`));
  }
  assert.match(sql, /'tec_comunicacao_social','TECNICO_PROFISSIONAL','SECONDARY'/);
  assert.match(sql, /ON CONFLICT \(preset_id,name,grade_level\) DO NOTHING/);
});

test("Existing course and onboarding selectors recognise the new preset", () => {
  for (const path of ["src/lib/courseTypes.ts","src/components/escola/onboarding/AcademicStep2.tsx","src/components/escola/onboarding/CurriculumPresetSelector.tsx","src/components/escola/configuracoes/CurriculumPresetSelector.tsx","src/components/escola/settings/CurriculumBuilder.tsx"]) {
    assert.ok(readFileSync(path, "utf8").includes(key), path);
  }
});
