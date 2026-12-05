import * as XLSX from "xlsx";
import { studentRecordPatchSchema } from "../student-records/contract";
import { intakeContextFromSource } from "../student-records/intake-context";

export const intakeFields = {
  naturalidade:"Naturalidade", provincia:"Província", pai_nome:"Nome do pai", mae_nome:"Nome da mãe", encarregado_relacao:"Parentesco", encarregado_profissao:"Profissão do encarregado", documento_data_emissao:"Emissão do documento", documento_data_validade:"Validade do documento", documento_local_emissao:"Local de emissão", escola_proveniencia:"Escola de proveniência", modalidade_ingresso:"Modalidade de ingresso", situacao_classe:"Situação nesta classe", lingua_estrangeira:"Língua estrangeira declarada", disciplina_opcional:"Opção declarada", dependencias_declaradas:"Dependências declaradas", processo_individual:"Estado documental declarado",
  nif:"NIF", telefone:"Telefone", email:"E-mail", encarregado:"Encarregado de educação", telefone_encarregado:"Telefone do encarregado", email_encarregado:"E-mail do encarregado", nome: "Nome completo", processo: "Número de processo", bi: "BI", nascimento: "Nascimento", genero: "Género", curso: "Curso", classe: "Classe", turma: "Turma", turno: "Turno", bolsa: "Bolseiro", percentagem: "Percentagem da bolsa", vigencia: "Início da bolsa",
} as const;
export type IntakeField = keyof typeof intakeFields;
export type IntakeMapping = Partial<Record<IntakeField, number>>;
export type IntakeCategory = "alunos" | "bolseiros";
export const normalizeHeader = (s: string) => s.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase().replace(/[^a-z0-9]+/g," ").trim();
const aliases: Record<IntakeField,string[]> = {
 naturalidade:["naturalidade"], provincia:["provincia"], pai_nome:["nome do pai","pai"], mae_nome:["nome da mae","mae"], encarregado_relacao:["parentesco","grau de parentesco","relacao com o aluno"], encarregado_profissao:["profissao do encarregado"], documento_data_emissao:["data de emissao do bi","data de emissao","data emissao"], documento_data_validade:["data de validade do bi","data de validade","validade do bi"], documento_local_emissao:["local de emissao do bi","local de emissao"], escola_proveniencia:["escola de proveniencia","escola anterior","proveniencia"], modalidade_ingresso:["modalidade de ingresso","modo de acesso"], situacao_classe:["nesta classe","situacao nesta classe"], lingua_estrangeira:["lingua estrangeira"], disciplina_opcional:["opcao","disciplina opcional"], dependencias_declaradas:["deficiencias","dependencias academicas"], processo_individual:["processo individual"],
 nif:["nif"], telefone:["telefone","telefone aluno","contacto do aluno","contato do aluno"], email:["email","email aluno"], encarregado:["nome encarregado","encarregado","encarregado de educacao"], telefone_encarregado:["telefone encarregado","telefone do encarregado"], email_encarregado:["email encarregado","email do encarregado"], nome:["nome completo","nome do aluno","aluno","nome"], processo:["numero processo","numero de processo","n processo","processo","n de processo","no de processo","n aluno","numero aluno","numero de aluno","no aluno"], bi:["bi numero","numero bi","bi","bilhete de identidade","n do bilhete de identidade","numero do bilhete de identidade","no do bilhete de identidade"], nascimento:["data nascimento","data de nascimento","nascimento"], genero:["genero","sexo","genero do aluno","sexo do aluno"], curso:["curso","curso codigo"], classe:["classe","classe numero"], turma:["turma codigo","codigo turma","turma","turma letra"], turno:["turno","turno codigo"], bolsa:["bolseiro","bolsista","bolsa","tem bolsa"], percentagem:["percentagem bolsa","percentagem da bolsa","percentual bolsa","percentagem","percentual"], vigencia:["vigencia inicio","inicio da bolsa","vigencia"],
};
export function suggestIntakeMapping(headers:string[]): IntakeMapping {
 const normalized=headers.map(normalizeHeader); const result:IntakeMapping={};
 for(const [field, names] of Object.entries(aliases) as [IntakeField,string[]][]) {const hits=normalized.flatMap((h,i)=>names.includes(h)?[i]:[]); if(hits.length===1)result[field]=hits[0];}
 return result;
}
/** Only auto-select a unique, strongly identifiable student header.
 * Explicit header selection always wins; ambiguous sheets still require review.
 * Count field families, not duplicate header cells.
 */
export function detectIntakeHeader(rows: readonly (readonly string[])[]): number {
 const matches=(row:readonly string[])=>{
  const headers=new Set(row.map(normalizeHeader));
  return (Object.keys(aliases) as IntakeField[]).filter(field=>aliases[field].some(alias=>headers.has(alias)));
 };
 if(matches(rows[0]??[]).length>0)return 0;
 const candidates=rows.slice(1,101).flatMap((row,i)=>{
  const fields=matches(row);
  return fields.includes("nome")&&(fields.includes("processo")||fields.includes("bi"))&&fields.length>=4?[i+1]:[];
 });
 return candidates.length===1?candidates[0]:0;
}
export function parseIntakeWorkbook(bytes:Buffer, filename:string, sheetIndex=0, headerIndex?:number) {
 if(!/\.(xlsx|xls|csv)$/i.test(filename)||bytes.length>4*1024*1024)throw new Error("Use um ficheiro Excel ou CSV até 4 MB.");
 const book=XLSX.read(bytes,{type:"buffer",raw:true,cellFormula:false,sheetRows:5005});
 const sheetName=book.SheetNames[sheetIndex]; if(!sheetName)throw new Error("Seleccione uma folha válida.");
 const sheet=book.Sheets[sheetName];
 const range=XLSX.utils.decode_range(sheet["!fullref"]??sheet["!ref"]??"A1:A1");
 if(range.e.c>119||range.e.r>5104)throw new Error("Divida a lista em folhas com até 5.000 linhas e 120 colunas.");
 const rows=XLSX.utils.sheet_to_json<string[]>(sheet,{header:1,range:{s:{r:0,c:0},e:range.e},raw:false,defval:"",blankrows:true}).map(row=>row.map(v=>String(v??"").trim()));
 const index=headerIndex??(rows[0]?.[0]?.includes("KLASSE")?3:detectIntakeHeader(rows));
 if(index<0||index>=rows.length||index>100)throw new Error("Seleccione a linha dos títulos.");
 const headers=rows[index]; if(headers.length>120)throw new Error("O ficheiro tem demasiadas colunas.");
 const data=rows.slice(index+1).map((cells,i)=>({line:index+i+2,cells})).filter(row=>row.cells.some(Boolean));
 if(data.length>5000||rows.length>=5005)throw new Error("Divida o ficheiro em listas de até 5.000 linhas.");
 return {sheetNames:book.SheetNames,headerIndex:index,headers,rows:data};
}
export function scholarshipValue(status:string,percentage:string,category:IntakeCategory): {kind:"none"|"unknown"|"grant"|"invalid";percent?:number} {
 const flag=normalizeHeader(status);const no=["nao","n","false","0","nao bolseiro","sem bolsa"].includes(flag);const yes=["sim","s","true","1","bolseiro","bolsista","integral","parcial"].includes(flag);
 const raw=percentage.trim().replace(/%$/," ").trim().replace(",",".");
 const percent=raw&&/^\d{1,3}(?:\.\d{1,2})?$/.test(raw)?Number(raw):undefined;
 if(raw&&(percent===undefined||percent<0||percent>100))return {kind:"invalid"};
 if(flag&&!no&&!yes)return {kind:"invalid"};
 if(no)return percent!==undefined&&percent>0?{kind:"invalid"}:{kind:"none"};
 if(percent===0)return yes||category==="bolseiros"?{kind:"invalid"}:{kind:"none"};
 if(flag==="integral"&&percent!==undefined&&percent!==100||flag==="parcial"&&percent===100)return {kind:"invalid"};
 if(percent!==undefined)return {kind:"grant",percent};
 if(flag==="integral")return {kind:"grant",percent:100};
 return {kind:"unknown"}; // A list or 'Sim' alone never implies a 100% scholarship.
}
/** Only normalized, explicitly mapped values enter this payload. Declarations are not academic decisions. */
export function intakeStudentRecord(v: Partial<Record<IntakeField,string>>) {
 const date = (raw?: string) => {
  const value = raw?.trim(); if (!value) return undefined;
  const local = value.match(/^(\d{1,2})[\/.-](\d{1,2})[\/.-](\d{4})$/);
  return local ? `${local[3]}-${local[2].padStart(2,"0")}-${local[1].padStart(2,"0")}` : value;
 };
 return studentRecordPatchSchema.safeParse({
  documento_data_emissao:date(v.documento_data_emissao),
  documento_data_validade:date(v.documento_data_validade),
  documento_local_emissao:v.documento_local_emissao?.trim() || undefined,
  encarregado_profissao:v.encarregado_profissao?.trim() || undefined,
 });
}
export function reviewIntakeRows(rows:{line:number;cells:string[]}[], mapping:IntakeMapping, category:IntakeCategory) {
 const read=(row:string[],f:IntakeField)=>mapping[f]===undefined?"":String(row[mapping[f]!]??"").trim();
 const entries=rows.map(({line,cells})=>{
 const values=Object.fromEntries(Object.keys(intakeFields).map(f=>[f,read(cells,f as IntakeField)])) as Record<IntakeField,string>;
 const bolsa=scholarshipValue(values.bolsa,values.percentagem,category);const issues:string[]=[];
 if(!values.nome)issues.push("Nome em falta");
 if(category==="alunos"&&!intakeContextFromSource(values).success)issues.push("Confira os dados declarados de ingresso (máximo 160 caracteres por campo)");
 if(category==="alunos"&&!intakeStudentRecord(values).success)issues.push("Confira as datas e os dados complementares do documento/encarregado");
 if(!values.processo&&!values.bi)issues.push("Identificador em falta");
 if(category==="alunos"&&(!values.turma||(!values.classe&&!/^[A-Z0-9]{2,8}-\d{1,2}-[MTN]-[A-Z0-9]{1,3}$/i.test(values.turma))))issues.push("Confirmar classe e turma");
 if(bolsa.kind==="invalid"||(category==="bolseiros"&&bolsa.kind!=="grant"))issues.push("Confirmar tipo e percentagem da bolsa");
 return {line,values,bolsa,issues};});
 const counts=new Map<string,number>(); for(const e of entries)for(const key of [e.values.processo&&`p:${e.values.processo}`,e.values.bi&&`b:${e.values.bi.toUpperCase().replace(/\s/g,"")}`].filter(Boolean))counts.set(key,(counts.get(key)??0)+1);
 for(const e of entries)if([e.values.processo&&`p:${e.values.processo}`,e.values.bi&&`b:${e.values.bi.toUpperCase().replace(/\s/g,"")}`].some(k=>k&&(counts.get(k)??0)>1))e.issues.push("Identificador repetido no ficheiro");
 return entries;
}

export type IntakeStudent = {id:string;nome:string|null;nome_completo:string|null;numero_processo:string|null;numero_processo_legado:string|null;bi_numero:string|null;deleted_at:string|null};
export type IntakeEnrollment = {id:string;aluno_id:string;ano_letivo:number;turma_id:string|null;ativo:boolean|null;status:string|null;bolsa_integral:boolean|null;bolsa_parcial_percentagem:number|null;percentagem_desconto:number|null};
export function reconcileIntakeRows(rows:ReturnType<typeof reviewIntakeRows>,students:IntakeStudent[],enrollments:IntakeEnrollment[],category:IntakeCategory) {
 const byKey=new Map<string,Map<string,IntakeStudent>>();
 const add=(key:string|null,row:IntakeStudent)=>{if(!key)return;const m=byKey.get(key)??new Map();m.set(row.id,row);byKey.set(key,m);};
 for(const s of students){for(const p of [s.numero_processo,s.numero_processo_legado])if(p)add(`p:${p}`,s);if(s.bi_numero)add(`b:${s.bi_numero.toUpperCase().replace(/\s/g,"")}`,s);}
 const byStudent=new Map<string,IntakeEnrollment[]>();for(const m of enrollments){const list=byStudent.get(m.aluno_id)??[];list.push(m);byStudent.set(m.aluno_id,list);}
 const matched=new Map<string,number>();
 const result=rows.map(r=>{
  const issues=[...r.issues]; const ids=[r.values.processo&&`p:${r.values.processo}`,r.values.bi&&`b:${r.values.bi.toUpperCase().replace(/\s/g,"")}`].filter(Boolean);
  const hits=ids.map(k=>byKey.get(k)??new Map<string,IntakeStudent>()); const union=new Map(hits.flatMap(m=>[...m.entries()]));
  if(union.size===0){if(category==="bolseiros")issues.push("Aluno não encontrado nesta escola");return {...r,issues,match:"not_found",existingScholarship:null as number|null,studentId:null as string|null};}
  const s=[...union.values()][0];
  if(union.size!==1||hits.some(h=>h.size!==1)||s.deleted_at||normalizeHeader(s.nome_completo||s.nome||"")!==normalizeHeader(r.values.nome)){issues.push("Identidade divergente ou arquivada; revisão necessária");return {...r,issues,match:"conflict",existingScholarship:null,studentId:null};}
  matched.set(s.id,(matched.get(s.id)??0)+1);
  const ms=byStudent.get(s.id)??[];
  if(ms.length!==1||!ms[0].ativo||!["ativo","ativa","matriculado","active"].includes(ms[0].status??"")){if(category==="bolseiros")issues.push("Confirmar matrícula activa no ano lectivo");return {...r,issues,match:"no_enrollment",existingScholarship:null,studentId:s.id};}
  const m=ms[0];const existing=m.bolsa_integral?100:Number(m.bolsa_parcial_percentagem??0);
  if(Number(m.percentagem_desconto??0)>0&&!m.bolsa_integral)issues.push("Benefício anterior exige revisão");
  if((r.bolsa.kind==="none"&&existing>0)||(r.bolsa.kind==="grant"&&existing>0&&existing!==r.bolsa.percent))issues.push("Bolsa existente diverge da lista; não alterar automaticamente");
  return {...r,issues,match:"matched",existingScholarship:existing,studentId:s.id};
 });
 return result.map(r=>r.studentId&&(matched.get(r.studentId)??0)>1?{...r,issues:[...r.issues,"Mais de uma linha corresponde ao mesmo aluno"]}:r);
}

export function registrationRows(rows:ReturnType<typeof reviewIntakeRows>) {
 return rows.map(r=>{
  const v=r.values; const raw=v.nascimento; const m=raw.match(/^(\d{1,2})[\/.-](\d{1,2})[\/.-](\d{4})$/); const birth=m?`${m[3]}-${m[2].padStart(2,"0")}-${m[1].padStart(2,"0")}`:raw;
  const date=new Date(birth); const gender=normalizeHeader(v.genero);const sexo=["m","masculino"].includes(gender)?"M":["f","feminino"].includes(gender)?"F":"";
  if(r.issues.length||!/^\d{4}-\d{2}-\d{2}$/.test(birth)||!Number.isFinite(date.getTime())||date.toISOString().slice(0,10)!==birth||date>=new Date()||!sexo)throw new Error(`Linha ${r.line}: confira os dados pessoais, nascimento e género.`);
  const context=intakeContextFromSource(v); if(!context.success)throw new Error(`Linha ${r.line}: dados de ingresso inválidos.`);
  const record=intakeStudentRecord(v); if(!record.success)throw new Error(`Linha ${r.line}: dados complementares inválidos.`);
  const code=v.turma.toUpperCase().trim();const shift=normalizeHeader(v.turno); const turno=["m","manha","matutino"].includes(shift)?"M":["t","tarde","vespertino"].includes(shift)?"T":["n","noite","noturno"].includes(shift)?"N":null;
  const classe=v.classe.match(/^(\d{1,2})(?:[.ªºaAoO ]*(?:classe)?)?$/i);
  return {nome:v.nome,data_nascimento:birth,sexo,numero_processo:v.processo||null,bi_numero:v.bi||null,nif:v.nif||null,telefone:v.telefone||null,email:v.email||null,encarregado_nome:v.encarregado||null,encarregado_telefone:v.telefone_encarregado||null,encarregado_email:v.email_encarregado||null,turma_codigo:code,curso_codigo:v.curso||null,classe_numero:classe?Number(classe[1]):null,turno_codigo:turno,turma_letra:/^[A-Z0-9]{1,3}$/.test(code)?code:null,row_number:r.line,raw_data:{...v,student_record_v1:record.data,intake_context_v1:context.data,bolsa_indicada:r.bolsa.kind,bolsa_percentagem:r.bolsa.percent??null}};
 });
}

/** Dates are explicit month starts. Never infer an effective date from the list date. */
export function scholarshipStart(value:string): string | null {
 const raw=value.trim(); if(!raw)return null;
 const month=raw.match(/^(20\d{2})-(0[1-9]|1[0-2])$/);
 const local=raw.match(/^\d{1,2}[\/.-]\d{1,2}[\/.-]20\d{2}$/);
 let iso=month?`${raw}-01`:raw;
 if(local){const [day,m,y]=raw.split(/[\/.-]/);iso=`${y}-${m.padStart(2,"0")}-${day.padStart(2,"0")}`;}
 if(!/^20\d{2}-(0[1-9]|1[0-2])-01$/.test(iso))throw new Error("Indique o primeiro dia do mês de início da bolsa.");
 return iso;
}
export function intakeBatchRows(rows:ReturnType<typeof reviewIntakeRows>,category:IntakeCategory,operation:"matricula"|"bolsa",defaultStart?:string){
 if(operation==="matricula"){
  const staged=registrationRows(rows);
  return staged.map((r,i)=>{
   const row=rows[i];
   const vigencia=row.bolsa.kind==="grant"?scholarshipStart(row.values.vigencia||defaultStart||""):null;
   return {line:r.row_number,nome:r.nome,processo:r.numero_processo,bi:r.bi_numero,nascimento:r.data_nascimento,turma:r.turma_codigo,curso:r.curso_codigo,classe:r.classe_numero,turno:r.turno_codigo,letra:r.turma_letra,percentagem:row.bolsa.kind==="none"?0:row.bolsa.percent??null,vigencia};
  });
 }
 if(rows.some(r=>r.issues.length))throw new Error("Confira os dados e as percentagens antes de aplicar as bolsas.");
 const grants=rows.filter(r=>r.bolsa.kind==="grant");
 if(!grants.length)throw new Error("Nenhuma bolsa com percentagem confirmada nesta lista.");
 if(category==="alunos"){
  const staged=registrationRows(rows);const byLine=new Map(staged.map(r=>[r.row_number,r]));
  return grants.map(r=>{const a=byLine.get(r.line)!;const vigencia=scholarshipStart(r.values.vigencia||defaultStart||"");if(!vigencia)throw new Error(`Linha ${r.line}: indique o início da bolsa.`);return {line:r.line,nome:a.nome,processo:a.numero_processo,bi:a.bi_numero,nascimento:a.data_nascimento,percentagem:r.bolsa.percent,vigencia};});
 }
 return grants.map(r=>{const vigencia=scholarshipStart(r.values.vigencia||defaultStart||"");if(!vigencia)throw new Error(`Linha ${r.line}: indique o início da bolsa.`);return {line:r.line,nome:r.values.nome,processo:r.values.processo||null,bi:r.values.bi||null,nascimento:null,percentagem:r.bolsa.percent,vigencia};});
}
