import assert from "node:assert/strict";
import {test} from "node:test";
import {crmCommercialSchema} from "../../src/lib/crm/commercial-fiche";
const base={nome_escola:"Escola teste",nome_contacto:"",telefone:"",email:"",segmento:"privada",alunos_estimados:500,plano_estimado:"profissional",trial_days:0,taxa_ativacao:0,mensalidade_kz:40000,commercial_status:"aceite_comercial",etapa:"ganho",motivo_perda:"",curriculum_preset:"",niveis_ensino:["primario"],contacto_secretaria:null,contacto_financeiro:null,contacto_pedagogico:null};
test("waived activation fee is explicit and permitted",()=>assert.equal(crmCommercialSchema.safeParse(base).success,true));
test("won lead requires agreed commercial conditions",()=>{for(const delta of [{commercial_status:"rascunho"},{mensalidade_kz:0},{alunos_estimados:0},{taxa_ativacao:-1},{trial_days:31}])assert.equal(crmCommercialSchema.safeParse({...base,...delta}).success,false);});
test("invalid curriculum, lost reason and email are rejected",()=>{for(const delta of [{curriculum_preset:"unknown"},{etapa:"perdido"},{email:"invalid"}])assert.equal(crmCommercialSchema.safeParse({...base,...delta}).success,false);});
