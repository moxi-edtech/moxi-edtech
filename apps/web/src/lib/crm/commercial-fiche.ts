import { z } from "zod";
export const CRM_PRESET_OPTIONS = [
  { value: "pre_escolar", label: "Educação Pré-Escolar" },
  { value: "primario_generico", label: "Ensino Primário (1ª à 6ª Classe)" },
  { value: "esg_ciclo1", label: "Iº Ciclo do Ensino Secundário (7ª à 9ª Classe)" },
  { value: "esg_puniv_cfb", label: "PUNIV - Ciências Físicas e Biológicas" },
  { value: "esg_puniv_cej", label: "PUNIV - Ciências Económicas e Jurídicas" },
  { value: "esg_puniv_cch", label: "PUNIV - Ciências Sociais e Humanas" },
  { value: "tec_informatica", label: "Técnico de Informática" },
  { value: "tec_contabilidade", label: "Técnico de Contabilidade" },
  { value: "tec_informatica_gestao", label: "Técnico de Informática de Gestão" },
  { value: "tec_saude_enfermagem", label: "Técnico de Enfermagem" },
  { value: "tec_saude_analises", label: "Técnico de Análises Clínicas" },
];
export const crmLevels = { pre_escolar:"Educação Pré-Escolar", primario:"Ensino Primário", ciclo1:"I Ciclo", puniv:"PUNIV / Geral", tecnico:"Ensino Técnico" } as const;
export const proposalStatuses = {rascunho:"Rascunho",proposta_enviada:"Proposta enviada",aceite_comercial:"Aceite comercial",aguardando_contrato_klasse:"A aguardar contrato"} as const;
const contact=z.object({nome:z.string().trim().max(160),email:z.union([z.literal(""),z.string().trim().email().max(160)]),telefone:z.string().trim().max(50)}).strict().nullable();
const amount=z.number().int().min(0).max(100_000_000);
export const crmCommercialSchema=z.object({
 nome_escola:z.string().trim().min(1).max(255),nome_contacto:z.string().trim().max(255),telefone:z.string().trim().max(50),email:z.union([z.literal(""),z.string().trim().email().max(255)]),
 segmento:z.enum(["publica","privada","comparticipada"]),alunos_estimados:z.number().int().min(0).max(1000000),plano_estimado:z.enum(["essencial","profissional","premium"]),
 trial_days:z.number().int().min(0).max(30),taxa_ativacao:amount,taxa_ativacao_original:amount.min(1).nullable().optional(),mensalidade_kz:amount.nullable(),commercial_status:z.enum(["rascunho","proposta_enviada","aceite_comercial","aguardando_contrato_klasse"]),
 etapa:z.enum(["prospeccao","contacto","apresentacao","negociacao","ganho","perdido"]),motivo_perda:z.string().trim().max(2000),
 curriculum_preset:z.string().refine(v=>v===""||CRM_PRESET_OPTIONS.some(p=>p.value===v)),niveis_ensino:z.array(z.enum(["pre_escolar","primario","ciclo1","puniv","tecnico"])).max(5),
 contacto_secretaria:contact,contacto_financeiro:contact,contacto_pedagogico:contact
}).strict().superRefine((v,ctx)=>{
 if(v.taxa_ativacao_original!=null&&v.taxa_ativacao!==0)ctx.addIssue({code:"custom",path:["taxa_ativacao"],message:"Uma taxa isenta deve ter valor a pagar igual a zero."});
 if(v.commercial_status!=="rascunho"&&(v.alunos_estimados<=0||(v.mensalidade_kz??0)<=0))ctx.addIssue({code:"custom",path:["mensalidade_kz"],message:"Indique alunos e mensalidade."});
 if(v.etapa==="ganho"&&!["aceite_comercial","aguardando_contrato_klasse"].includes(v.commercial_status))ctx.addIssue({code:"custom",path:["etapa"],message:"Registe o aceite comercial."});
 if(v.etapa==="perdido"&&!v.motivo_perda)ctx.addIssue({code:"custom",path:["motivo_perda"],message:"Indique o motivo."});
});
export type CrmCommercialData=z.infer<typeof crmCommercialSchema>;
