import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {typingState,equationState,fractionState,eventState,canonicalKey} from './timeline.mjs';
const f=JSON.parse(readFileSync(new URL('../../episodes/EP01-provas/prova-matematica-demo.json',import.meta.url),'utf8'));
test('canonical prompt is typed without changes',()=>{assert.equal(typingState(f.questions[0].prompt,0).count,0);assert.equal(typingState(f.questions[0].prompt,5.6).typed.join(''),f.questions[0].prompt);});
test('equation is deterministic, complete and does not expose answers',()=>{assert.equal(equationState(6).count,0);assert.equal(equationState(9.8).typed.join(''),f.questions[0].formula);});
test('fraction tokens and total marks',()=>{assert.deepEqual(fractionState(13.8).typed,['3','4','+','2','3','−','1','6']);assert.equal(f.questions.reduce((sum,q)=>sum+q.scoreCent,0),f.totalCent);});
test('key press is bounded and accent maps to base key',()=>{assert.equal(eventState(['a','b'],0,.2).activeKey,'a');assert.equal(eventState(['a','b'],.19,.2).activeKey,'');assert.equal(canonicalKey('ç'),'c');assert.throws(()=>eventState(['a'],0,0));});
