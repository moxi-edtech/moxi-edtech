import test from "node:test";
import assert from "node:assert/strict";
import { schoolContactsSchema, readSchoolContacts, schoolYearOptions, initialAdministratorContact, contactPositionLabel } from "../../src/lib/crm/school-contacts";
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


test("institutional positions round-trip independently of access profiles",()=>{
 const contacts=schoolContactsSchema.parse([
  {...person,funcao:"direcao",cargo:" Director Geral ",departamento:" Gerência ",perfil_sugerido:"admin_escola"},
  {...person,email:"assessor@school.example",funcao:"direcao",cargo:"Assessor do Director Geral",departamento:"Gerência",perfil_sugerido:"sem_acesso"},
  {...person,email:"rh@school.example",funcao:"recursos_humanos",cargo:"Chefe dos Recursos Humanos",departamento:"Direcção do Colégio"},
  {...person,email:"ped@school.example",funcao:"pedagogico",cargo:"Subdirector Pedagógico"},
 ]);
 assert.equal(contacts[0].cargo,"Director Geral");
 assert.equal(contacts[0].departamento,"Gerência");
 assert.equal(contacts[1].perfil_sugerido,"sem_acesso");
 assert.equal(contactPositionLabel(contacts[2]),"Chefe dos Recursos Humanos");
 assert.deepEqual(JSON.parse(JSON.stringify(readSchoolContacts({contactos_primeiro_acesso:JSON.parse(JSON.stringify(contacts))}))),JSON.parse(JSON.stringify(contacts)));
 assert.equal(initialAdministratorContact(contacts),undefined);
 assert.equal(initialAdministratorContact([contacts[0]])?.email,contacts[0].email);
 assert.equal(initialAdministratorContact([contacts[1]]),undefined);
 assert.equal(initialAdministratorContact([{...contacts[0],perfil_sugerido:undefined}]),undefined);
 assert.equal(initialAdministratorContact(schoolContactsSchema.parse([{...person,funcao:"direcao"}]))?.nome,"Ana");
});
test("legacy contacts remain readable; suggestions cannot introduce privileged roles",()=>{
 const legacy=schoolContactsSchema.parse([person])[0];
 assert.equal(contactPositionLabel(legacy),"Secretaria");
 assert.equal(legacy.perfil_sugerido,undefined);
 for(const role of ["super_admin","global_admin","diretor","admin_secretaria"]){
  assert.equal(schoolContactsSchema.safeParse([{...person,perfil_sugerido:role}]).success,false);
 }
 assert.equal(schoolContactsSchema.safeParse([{...person,cargo:"a".repeat(121)}]).success,false);
 const cleaned=schoolContactsSchema.parse([{...person,cargo:" ",departamento:" ",papel:"super_admin",role:"admin",permissions:["*"]}])[0];
 assert.equal(cleaned.cargo,undefined);
 assert.equal(cleaned.departamento,undefined);
 assert.equal("papel" in cleaned,false);
 assert.equal("role" in cleaned,false);
 assert.equal("permissions" in cleaned,false);
});
