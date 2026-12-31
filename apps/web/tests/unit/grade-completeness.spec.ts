import test from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { gradeCompleteness, requiredGradeComponents, missingGradeComponents, calculateGradePreview, resolveGradeAverageMode, parseGradeAverageMode, roundPeriodWeightedGrade, parseStoredGradeInput } from "../../src/lib/academico/grade-completeness.ts"

const complete = { mac1: 16, npp1: 12, npt1: 16 }
const partial = { ...complete, npp1: null }
test("incident: 11 students, 9 missing NPP; no invented zero", () => {
  const rows = [complete, complete, ...Array.from({ length: 9 }, () => partial)]
  const result = gradeCompleteness(rows, ["MAC", "NPP", "PT"])
  assert.equal(result.missing, 9)
  assert.equal(result.incomplete, 9)
  assert.deepEqual(result.byComponent, { NPP: 9 })
  assert.deepEqual(result.indices, [2,3,4,5,6,7,8,9,10])
  assert.equal(gradeCompleteness(rows.map(() => complete), ["MAC","NPP","PT"]).missing, 0)
})
test("zero is a persisted numeric grade; optional NPP does not count; aliases deduplicate", () => {
  assert.deepEqual(requiredGradeComponents([" mac ", "PT", "NPT"]), ["MAC","NPT"])
  assert.equal(gradeCompleteness([{mac1:0,npp1:null,npt1:0}], ["MAC","PT","NPT"]).missing, 0)
  assert.deepEqual(missingGradeComponents({mac1:0,npp1:null,npt1:NaN}, ["MAC","NPP","NPT"]), ["NPP","NPT"])
})
test("missing or unsupported model is unknown, never assumed complete", () => {
  for (const model of [undefined, [], ["MAC","EXAME"]]) {
    assert.equal(gradeCompleteness([partial], model).known, false)
  }
})
test("pending navigation preserves roster order and backend remains final authority", () => {
  const grid = readFileSync(new URL("../../src/components/professor/GradeEntryGrid.tsx",import.meta.url),"utf8")
  const workspace = readFileSync(new URL("../../src/components/professor/ProfessorGradesWorkspace.tsx",import.meta.url),"utf8")
  assert.match(grid,/data-grade-row=\{row.index\}/)
  assert.match(grid,/Próxima pendência/)
  assert.match(grid,/Provisória/)
  assert.match(grid,/Nota obrigatória em falta/)
  assert.match(workspace,/gradeCompleteness\(confirmedProgressRows, gradeComponentes\)/)
  assert.match(workspace,/completionPreview.missing > 0/)
  assert.doesNotMatch(workspace,/fetch\("\/api\/professor\/notas\/concluir"/)
  assert.match(workspace,/payload\.already_completed : null/)
  assert.match(workspace,/completion\.complete === true/)
})

test("preview for MAC/NPT ignores legacy NPP and deduplicates PT aliases", () => {
  assert.equal(calculateGradePreview({mac1:10,npp1:20,npt1:16}, {MAC:50,PT:50}, ["MAC","PT","NPT"]),13)
  assert.equal(calculateGradePreview({mac1:0,npp1:null,npt1:0}, undefined, ["MAC","NPT"]),0)
})
test("preview never invents missing grades, weights or unknown models", () => {
  assert.equal(calculateGradePreview({mac1:10,npp1:20,npt1:null}, undefined, ["MAC","NPT"]),null)
  assert.equal(calculateGradePreview(complete, undefined, undefined),null)
  assert.equal(calculateGradePreview(complete, {MAC:40}, ["MAC","NPT"]),null)
  assert.equal(calculateGradePreview(complete, {MAC:40,NPT:60,PT:50}, ["MAC","NPT"]),null)
  assert.equal(calculateGradePreview(complete, {MAC:40,NPT:-60}, ["MAC","NPT"]),null)
  assert.equal(calculateGradePreview(complete, undefined, ["MAC","EXAME"]),null)
  assert.equal(calculateGradePreview({mac1:10,npp1:20,npt1:15}, {MAC:40,NPP:20,PT:40}, ["MAC","NPP","PT"]),14)
})

test("period model follows frozen offering and term, not year or a manual toggle", () => {
  assert.equal(resolveGradeAverageMode(false, "exam_class", 3), "legacy")
  for (const term of [1,2,3]) assert.equal(resolveGradeAverageMode(true, "transition", term), "period")
  assert.equal(resolveGradeAverageMode(true, "exam_class", 2), "period")
  assert.equal(resolveGradeAverageMode(true, "exam_class", 3), "deferred")
  assert.equal(parseGradeAverageMode("deferred"), "deferred")
  assert.equal(parseGradeAverageMode(null), "legacy")
  assert.equal(calculateGradePreview({mac1:15,npp1:null,npt1:null}, {MAC:100}, ["MAC"], "deferred"), null)
  assert.equal(gradeCompleteness([{mac1:0,npp1:null,npt1:null}], ["MAC"]).missing, 0)
  assert.equal(calculateGradePreview({mac1:15,npp1:null,npt1:null}, {MAC:100}, ["MAC"]), 15)
  assert.equal(calculateGradePreview({mac1:13.1,npp1:null,npt1:12.2}, {MAC:50,NPT:50}, ["MAC","NPT"], "period"), 13)
})

test("marked preview uses PostgreSQL numeric half-up rounding, including exact decimal weights",()=>{
  assert.equal(roundPeriodWeightedGrade([{value:10.1,weight:50},{value:10.9,weight:50}]),11)
  assert.equal(roundPeriodWeightedGrade([{value:10.1,weight:0.1},{value:10.9,weight:0.1}]),11)
  assert.equal(roundPeriodWeightedGrade([{value:10.1,weight:50},{value:10.8,weight:50}]),10)
  assert.equal(roundPeriodWeightedGrade([{value:0,weight:100}]),0)
  assert.equal(roundPeriodWeightedGrade([{value:21,weight:1}]),null)
  assert.equal(calculateGradePreview({mac1:12,npp1:null,npt1:12}, undefined, ["MAC","NPT"], "period"),null)
})

test("raw grade input preserves numeric(6,2) precision and never clamps",()=>{
  assert.equal(parseStoredGradeInput("14,55",20),14.55)
  assert.equal(parseStoredGradeInput("0",20),0)
  assert.equal(parseStoredGradeInput("",20),null)
  assert.throws(()=>parseStoredGradeInput("145",20))
  assert.throws(()=>parseStoredGradeInput("12.555",20))
  assert.throws(()=>parseStoredGradeInput("10.01",10))
})
