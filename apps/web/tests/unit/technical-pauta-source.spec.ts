import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
const source=readFileSync(new URL("../../../../supabase/ops/candidates/raa_technical_quarterly_pauta_source_v1.sql",import.meta.url),"utf8");
test("technical quarterly pauta resolves an approved period source without adapting a general assessment model",()=>{
 for(const text of [
   "p.key='raa.pauta.trimestral.formacao_media_tecnica_regular'","p.status='approved'","p.source_document_id IS NOT NULL",
   "source_ambiguous","source_period_uncovered","public.resolve_regime_academico(p_turma)",
   "cv.ano_letivo_id=p_year","cv.status='published'",
 ])assert.ok(source.includes(text),text);
 assert.doesNotMatch(source,/INSERT INTO public\.assessment_policy_versions|lancar_notas_batch|UPDATE public\.notas/i);
 assert.match(source,/REVOKE ALL ON FUNCTION internal\.raa_technical_pauta_context_v1[^\n]+FROM PUBLIC,anon,authenticated,service_role/);
});

test("all technical curricula use one policy key; the published curriculum is still checked",()=>{
 assert.doesNotMatch(source,/p\.key=.*curriculum_key|p\.key=.*p_preset/);
 assert.match(source,/regime->>'curriculum_key' IS DISTINCT FROM ctx\.curriculum_key/);
 assert.match(source,/raa_technical_pauta_policy_source_v1\(ctx\.data_inicio,ctx\.data_fim\)/);
});
