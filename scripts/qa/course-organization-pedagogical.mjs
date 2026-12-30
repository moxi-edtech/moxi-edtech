// Generates a rollback-only test on the existing synthetic #840 classes.
// No network or database connection. Run only on KLASSE homologação.
// Uses its installed course writer, never replays historical migrations.
import {execFileSync} from "node:child_process";
import {readFileSync} from "node:fs";
import {fileURLToPath} from "node:url";
import assert from "node:assert/strict";
const fixture=execFileSync(process.execPath,[fileURLToPath(new URL("./course-transfer-equivalence-write.mjs",import.meta.url))],{encoding:"utf8"});
const marker="-- This is an explicit isolated transaction";
assert.equal(fixture.split(marker).length,2);
let body=fixture.slice(fixture.indexOf(marker));
assert.ok(body.trimEnd().endsWith("ROLLBACK;"));
const candidate=readFileSync(new URL("../../supabase/ops/candidates/pedagogical_course_history_read_v1.sql",import.meta.url),"utf8")
 .replace("\nBEGIN;\n","\n").replace("\nCOMMIT;","");
body=body.replace("SET LOCAL ROLE authenticated;",`UPDATE klasse_presence_private.institutional_staff_rollout
 SET pedagogical_class_organization_enabled=true,pedagogical_students_enabled=true,pedagogical_grade_write_enabled=true
 WHERE school_id='5c86b0dc-95d6-4fa7-a621-965c5728bb81';
 SET LOCAL ROLE authenticated;
 DO $scopeqa$ DECLARE p jsonb; n int; BEGIN
 IF public.klasse_class_organization_ready_v1('5c86b0dc-95d6-4fa7-a621-965c5728bb81') IS NOT TRUE THEN RAISE EXCEPTION 'DP scenario not ready'; END IF;
 p:=public.klasse_class_organization_preview_v1('5c86b0dc-95d6-4fa7-a621-965c5728bb81','c73a8ee0-259d-485d-810a-000000000003','94600000-0000-4000-8000-000000000001',NULL,NULL,'individual');
 IF p->>'matricula_id'<>'94600000-0000-4000-8000-000000000011' OR p->>'turma_atual_id'<>'84000000-0000-4000-8000-000000000002' THEN RAISE EXCEPTION 'Invalid canonical context'; END IF;
 SELECT count(*) INTO n FROM public.turmas s JOIN public.turmas d ON d.escola_id=s.escola_id AND d.session_id=s.session_id AND d.ano_letivo_id=s.ano_letivo_id AND d.classe_num=s.classe_num AND d.curso_id<>s.curso_id AND d.status_validacao='ativo' AND d.status_fecho='ABERTO'
 WHERE s.escola_id='5c86b0dc-95d6-4fa7-a621-965c5728bb81' AND s.id='84000000-0000-4000-8000-000000000002' AND d.id='84000000-0000-4000-8000-000000000001';
 IF n<>1 THEN RAISE EXCEPTION 'Course selection not visible under RLS'; END IF;
 IF EXISTS(SELECT 1 FROM public.matriculas WHERE id='94600000-0000-4000-8000-000000000011' AND aluno_id='94600000-0000-4000-8000-000000000001') THEN RAISE EXCEPTION 'Unexpected raw enrollment access'; END IF;
 END $scopeqa$;`);
const historyMarker="IF jsonb_array_length(h)<>1 OR jsonb_array_length(h->0->'notes')<>11 THEN RAISE EXCEPTION 'History archive not readable'; END IF;";
assert.equal(body.split(historyMarker).length,2);
body=body.replace(historyMarker,historyMarker+`
 h:=public.klasse_class_organization_history_v1(school,'94600000-0000-4000-8000-000000000001','c73a8ee0-259d-485d-810a-000000000003');
 IF jsonb_array_length(h->'items')<>1 OR (h->'items'->0->>'note_count')::int<>11 OR jsonb_array_length(h->'items'->0->'notes')<>11 THEN RAISE EXCEPTION 'Canonical course history not readable'; END IF;
 IF EXISTS(SELECT 1 FROM jsonb_array_elements(h->'items'->0->'notes') n WHERE n ? 'note_id' OR n ? 'mapping' OR NOT (n ? 'value')) THEN RAISE EXCEPTION 'History projection leaked raw rows'; END IF;
`);
process.stdout.write("BEGIN;\n"+candidate+"\n"+body);
