import {z} from "zod";
import {schoolContactsSchema} from "./school-contacts";
import {onboardingCoursesSchema} from "./onboarding-courses";
const text=(max:number)=>z.string().trim().min(1).max(max);
export const institutionSchema=z.object({
 escola_nome:text(255),escola_nif:z.string().trim().regex(/^[0-9]{9,14}$/),
 escola_provincia:text(120),escola_municipio:text(120),escola_morada:text(320),
 escola_email:z.string().trim().toLowerCase().email().max(160),escola_tel:text(64),
 director_nome:text(160),director_tel:text(50),
}).strict();
export const structureSchema=z.object({ano_letivo:z.string().regex(/^20[0-9]{2}$/),cursos_curriculares:onboardingCoursesSchema.refine(v=>v.length>0,"Adicione pelo menos um curso.")}).strict();
export const intakeSection=z.enum(["instituicao","contactos","estrutura"]);
const revision=z.number().int().min(0).max(2147483646);
export const schoolIntakeCommand=z.discriminatedUnion("section",[
 z.object({section:z.literal("instituicao"),revision,data:institutionSchema}).strict(),
 z.object({section:z.literal("contactos"),revision,data:schoolContactsSchema.refine(v=>v.length>0,"Adicione pelo menos um responsável.")}).strict(),
 z.object({section:z.literal("estrutura"),revision,data:structureSchema}).strict(),
]);
export type IntakeSection=z.infer<typeof intakeSection>;
export type IntakeEntry={section:IntakeSection;revision:number;status:"pendente"|"aprovado"|"corrigir";data:unknown;reason:string|null;updated_at:string;logo_preview?:string|null;has_logo?:boolean};
export const intakeLabels={instituicao:"Dados institucionais",contactos:"Contactos dos responsáveis",estrutura:"Estrutura académica"} as const;
export const intakeReviewSchema=z.object({section:intakeSection,revision:revision.min(1),decision:z.enum(["aprovado","corrigir"]),reason:z.string().trim().max(500),updated_at:z.string().datetime({offset:true}).nullable()}).strict().refine(v=>v.decision!=="corrigir"||v.reason.length>1);
