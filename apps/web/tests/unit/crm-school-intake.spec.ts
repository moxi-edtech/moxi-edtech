import test from "node:test";
import assert from "node:assert/strict";
import {schoolIntakeCommand,intakeReviewSchema} from "../../src/lib/crm/school-intake";
const valid={escola_nome:"QA",escola_nif:"123456789",escola_provincia:"Benguela",escola_municipio:"Benguela",escola_morada:"Rua QA",escola_email:"escola@test.invalid",escola_tel:"923000000",director_nome:"Director QA",director_tel:"923000001"};
test("institution information accepts only the intake fields and valid revision",()=>{
 assert.equal(schoolIntakeCommand.safeParse({section:"instituicao",revision:0,data:valid}).success,true);
 for(const data of [{...valid,status:"activo"},{...valid,escola_nif:""},{...valid,escola_email:"bad"}])assert.equal(schoolIntakeCommand.safeParse({section:"instituicao",revision:0,data}).success,false);
 assert.equal(schoolIntakeCommand.safeParse({section:"instituicao",revision:-1,data:valid}).success,false);
});
test("contacts require unique email addresses and a valid role",()=>{
 const c={nome:"QA",email:"qa@test.invalid",telefone:"923000000",funcao:"secretaria"};
 assert.equal(schoolIntakeCommand.safeParse({section:"contactos",revision:1,data:[c]}).success,true);
 for(const data of [[],[c,c],[{...c,funcao:"super_admin"}]])assert.equal(schoolIntakeCommand.safeParse({section:"contactos",revision:1,data}).success,false);
});
test("structure requires courses and validates class and shift details",()=>{
 const course={nome:"Primário",preset_id:null,classes:[{classe:"1ª",disciplinas:["Matemática"],turmas:[{turma:"A",turno:"M",sala:"1"}]}]};
 assert.equal(schoolIntakeCommand.safeParse({section:"estrutura",revision:0,data:{ano_letivo:"2026",cursos_curriculares:[course]}}).success,true);
 assert.equal(schoolIntakeCommand.safeParse({section:"estrutura",revision:0,data:{ano_letivo:"2026",cursos_curriculares:[]}}).success,false);
});
test("review requires a reason for corrections and revision",()=>{
 const base={section:"instituicao",revision:1,decision:"corrigir",reason:"",updated_at:null};
 assert.equal(intakeReviewSchema.safeParse(base).success,false);
 assert.equal(intakeReviewSchema.safeParse({...base,reason:"Rever o NIF"}).success,true);
 assert.equal(intakeReviewSchema.safeParse({...base,decision:"aprovado",revision:0}).success,false);
});

test("school intake accepts institutional roles without granting access",()=>{
 const data=[{nome:"QA",email:"qa@test.invalid",telefone:"923000000",funcao:"recursos_humanos",cargo:"Chefe de RH",departamento:"Direcção do Colégio",perfil_sugerido:"sem_acesso",papel:"super_admin"}];
 const command=schoolIntakeCommand.parse({section:"contactos",revision:1,data});
 assert.equal(command.section,"contactos");
 if(command.section!=="contactos")throw Error("invalid section");
 assert.equal(command.data[0].cargo,"Chefe de RH");
 assert.equal(command.data[0].departamento,"Direcção do Colégio");
 assert.equal(command.data[0].perfil_sugerido,"sem_acesso");
 assert.equal("papel" in command.data[0],false);
});
