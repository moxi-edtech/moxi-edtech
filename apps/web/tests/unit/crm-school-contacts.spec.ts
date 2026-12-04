import test from "node:test";
import assert from "node:assert/strict";
import { schoolContactsSchema, readSchoolContacts, schoolYearOptions } from "../../src/lib/crm/school-contacts";
const person={nome:"Ana",email:"ANA@school.example",telefone:"923000000",funcao:"secretaria"};
test("first access contacts normalize email, allow several secretaries, reject duplicates",()=>{
 assert.equal(schoolContactsSchema.parse([person])[0].email,"ana@school.example");
 assert.equal(schoolContactsSchema.safeParse([person,{...person,email:"b@school.example"}]).success,true);
 assert.equal(schoolContactsSchema.safeParse([person,{...person,email:"ana@school.example"}]).success,false);
 assert.equal(schoolContactsSchema.safeParse([{...person,funcao:"super_admin"}]).success,false);
 assert.equal(schoolContactsSchema.safeParse([{...person,telefone:""}]).success,false);
});
test("legacy requests are not silently converted into access grants",()=>{
 assert.deepEqual(readSchoolContacts({principal:{nome:"A"}}),[]);
 assert.equal(readSchoolContacts({contactos_primeiro_acesso:[person]}).length,1);
});
test("year choices include current, next and recent historical years",()=>{
 assert.ok([2023,2026,2027].every(y=>schoolYearOptions(2026).includes(y)));
});
