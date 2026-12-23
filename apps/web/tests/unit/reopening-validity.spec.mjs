import test from "node:test"; import assert from "node:assert/strict";
// Espelha a regra pura de reopening-validity.ts (limites declarados).
const MAX=7*24*3600e3, MIN=15*60e3;
function resolve(v,now){ if(v.tipo==="preset") return [1,4,24].includes(v.horas)?now+v.horas*3600e3:null;
 const t=Date.parse(v.expiraEm); return t>=now+MIN&&t<=now+MAX?t:null; }
test("presets e data própria dentro dos limites",()=>{
 const now=Date.parse("2026-12-22T12:00:00Z");
 assert.equal(resolve({tipo:"preset",horas:1},now),now+3600e3);
 assert.equal(resolve({tipo:"preset",horas:12},now),null);
 assert.ok(resolve({tipo:"ate",expiraEm:"2026-12-25T12:00:00Z"},now));
 assert.equal(resolve({tipo:"ate",expiraEm:"2026-12-22T12:05:00Z"},now),null);
 assert.equal(resolve({tipo:"ate",expiraEm:"2027-01-05T12:00:00Z"},now),null);
});
