import type { IntakeSection } from "./school-intake";

// The existing review reason is public to the verified school link. Keep it
// human-readable and compatible with older clients and the existing RPC.
export const correctionFields:Record<IntakeSection,Record<string,string>>={
 instituicao:{escola_nome:"Nome da escola",escola_nif:"NIF",escola_provincia:"Província",escola_municipio:"Município",escola_morada:"Morada",escola_email:"E-mail institucional",escola_tel:"Telefone institucional",director_nome:"Nome do director",director_tel:"Telefone do director",logo:"Logótipo"},
 contactos:{nome:"Nome completo",email:"E-mail",telefone:"Telefone",funcao:"Função / cargo",departamento:"Departamento",perfil_sugerido:"Perfil pretendido"},
 estrutura:{ano_letivo:"Ano lectivo",cursos:"Cursos",classes:"Classes",disciplinas:"Disciplinas",turmas:"Turmas",turnos:"Turnos",salas:"Salas"},
};
const prefix="Campos a corrigir: ";
export function correctionReason(section:IntakeSection,keys:string[],message:string):string{
 const labels=Object.entries(correctionFields[section]).filter(([key])=>keys.includes(key)).map(([,label])=>label);
 return (labels.length?prefix+labels.join("; ")+"\n":"")+message.trim();
}
export function markedCorrectionFields(section:IntakeSection,reason:string|null|undefined):string[]{
 if(!reason?.startsWith(prefix)||!reason.includes("\n"))return [];
 const labels=reason.slice(prefix.length).split("\n")[0].split("; ");
 return Object.entries(correctionFields[section]).filter(([,label])=>labels.includes(label)).map(([key])=>key);
}
