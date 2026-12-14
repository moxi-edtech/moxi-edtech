import assert from "node:assert/strict";
import {test} from "node:test";
import {readFileSync} from "node:fs";
import {timetableDraftKey,lessonsFingerprint,checkpointFingerprint,makeDraftCheckpoint} from "../../src/lib/horarios/timetable-draft-journal";
import {timetableRevisionPayload} from "../../src/lib/horarios/timetable-editor-contract";
import type {TimetableEditorSnapshot} from "../../src/lib/horarios/timetable-editor-contract";
const scope={schoolId:"slug",yearId:"year",turmaId:"class"};
const row={slot_id:"slot-a",disciplina_id:"math",professor_id:null,sala_id:null};
const other={...row,slot_id:"slot-b",sala_id:"room"};
const snap:TimetableEditorSnapshot={actor_id:"actor",school_id:"canonical-school",revision:"a".repeat(32),official_id:"official",draft_id:null,items:[row],rooms:[],slots:[],subjects:[]};
const source=(p:string)=>readFileSync(new URL("../../src/"+p,import.meta.url),"utf8");
test("checkpoint scope includes actual actor, canonical school, year and class",()=>{
 const key=timetableDraftKey(scope,snap);
 assert.equal(key,'timetable-draft:v1:'+JSON.stringify(["actor","canonical-school","year","class"]));
 assert.equal(timetableDraftKey({...scope,schoolId:"other-alias"},snap),key);
 assert.notEqual(timetableDraftKey(scope,{...snap,actor_id:"other"}),key);
 assert.notEqual(timetableDraftKey(scope,{...snap,school_id:"other"}),key);
 assert.notEqual(timetableDraftKey({...scope,yearId:"other"},snap),key);
 assert.notEqual(timetableDraftKey({...scope,turmaId:"other"},snap),key);
 assert.equal(timetableDraftKey(scope,{...snap,actor_id:undefined}),null);
});
test("checkpoint preserves base revision and resource identities, compares unordered rows",()=>{
 const next=[other,{...row,professor_id:"teacher"}];
 const record=makeDraftCheckpoint(snap,next);
 assert.deepEqual(record.base,[row]);
 assert.deepEqual(record.items,next);
 assert.equal(record.revision,snap.revision);
 next[0]={...other,sala_id:null};
 assert.equal(record.items[0].sala_id,"room");
 assert.equal(lessonsFingerprint([row,other]),lessonsFingerprint([other,row]));
 assert.notEqual(lessonsFingerprint([row,other]),lessonsFingerprint([row,{...other,sala_id:null}]));
 assert.notEqual(checkpointFingerprint("a",[row]),checkpointFingerprint("b",[row]));
});
test("revision payload binds actor and school and autosaves only drafts",()=>{
 const p=timetableRevisionPayload({...scope,schoolId:"canonical-school"},snap.revision,[row],"draft","actor");
 assert.deepEqual(p,{turma_id:"class",ano_letivo_id:"year",expected_revision:snap.revision,items:[row],mode:"draft",expected_actor_id:"actor",expected_school_id:"canonical-school"});
 const route=source("app/api/escolas/[id]/horarios/quadro/route.ts");
 assert.match(route,/expected_actor_id!==user.id/);
 assert.match(route,/expected_school_id!==escolaIdResolved/);
 assert.ok(route.indexOf("code:'ACTOR_CHANGED'")<route.indexOf("p_expected_revision:parsed.data.expected_revision"));
 const dg=source("components/escola/horarios/HorarioEditor.tsx"),dp=source("components/institutional-access/DirectorTimetableEditor.tsx");
 for(const editor of [dg,dp]){
  assert.match(editor,/useTimetableDraftPersistence\(/);
  assert.match(editor,/recoverTimetableEdits\(record.base,record.items,/);
  assert.match(editor,/persistence\.ready/);
 }
 assert.match(dg,/saveDraft:\(\)=>submitQuadro\(grid,"draft",\{automatic:true\}\)/);
 assert.match(dp,/saveDraft:\(\)=>save\(false,true\)/);
 assert.doesNotMatch(dg,/enqueueOfflineAction\(/);
 const hook=source("hooks/useTimetableDraftPersistence.ts");
 assert.match(hook,/TIMETABLE_AUTOSAVE_DELAY=1500/);
 const manager=source("lib/horarios/timetable-draft-session.ts");
 assert.match(manager,/this.tail=this.tail.then/);
 assert.match(manager,/lessonsFingerprint\(snapshot.items\)!==lessonsFingerprint\(this.record!.items\)/);
 assert.match(manager,/this.key=prefix\+":"\+crypto.randomUUID\(\)/);
 assert.match(hook,/if\(!online\)attempted.current=null/);
 assert.doesNotMatch(hook,/setInterval|publish\(/);
 const queue=source("lib/offline/queue.ts");
 assert.match(queue,/candidate.type==='horarios_quadro'[\s\S]*?candidate.status='conflict'[\s\S]*?await enqueueAction\(candidate\);continue;/);
});

test("confirmed teacher updates preserve draft slots, rooms and unrelated subjects",async()=>{
 const {rebindConfirmedTeachers}=await import("../../src/lib/horarios/recover-timetable-edits");
 const subject={id:"math",nome:"Matemática",professor_id:"chosen",professor:"Professor",carga:4};
 const unknown={...other,disciplina_id:"unknown",professor_id:"untouched"};
 const {items,changed}=rebindConfirmedTeachers([row,other,unknown],[subject]);
 assert.equal(changed,true);
 assert.deepEqual(items,[{...row,professor_id:"chosen"},{...other,professor_id:"chosen"},unknown]);
 assert.equal(rebindConfirmedTeachers(items,[subject]).changed,false);
 assert.deepEqual(rebindConfirmedTeachers(items,[{...subject,professor_id:null}]).items,[row,other,unknown]);
});
