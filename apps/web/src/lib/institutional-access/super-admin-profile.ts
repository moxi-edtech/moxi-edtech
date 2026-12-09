import { z } from "zod";

// Distinct command contract: no role, membership, auth metadata or recovery fields.
export const PersonalProfileSchema = z.object({
 nome:z.string().trim().min(1).max(200),
 telefone:z.string().max(500).nullable(),
}).strict();
export const PersonalProfileCommandSchema=z.object({
 userId:z.string().uuid(),
 mode:z.literal("profile"),
 updates:PersonalProfileSchema,
 expected:z.object({nome:z.string(),telefone:z.string().nullable()}).strict(),
}).strict().superRefine((command,ctx)=>{
 if(command.updates.telefone!==command.expected.telefone && command.updates.telefone!==null && !/^[+0-9() .-]{1,40}$/.test(command.updates.telefone))
  ctx.addIssue({code:"custom",path:["updates","telefone"],message:"Telefone inválido"});
});
export type PersonalProfileCommand=z.infer<typeof PersonalProfileCommandSchema>;
export const IdentityEmailCommandSchema=z.object({
 userId:z.string().uuid(),mode:z.literal("email"),
 updates:z.object({email:z.string().trim().toLowerCase().email().max(254)}).strict(),
 expected:z.object({email:z.string().trim().toLowerCase().email().max(254)}).strict(),
}).strict();
export const isFormationRole=(role:string|null|undefined)=>["formacao_admin","formacao_secretaria","formacao_financeiro","formador","formando"].includes(role??"");

const uuid=z.string().uuid();
const date=z.string().datetime({offset:true});
const ProfileContextSchema=z.object({
 version:z.literal(1),user_id:uuid,name:z.string(),email:z.string().nullable(),phone:z.string().nullable(),
 formation_link:z.boolean(),managed:z.boolean(),
 memberships:z.array(z.object({id:uuid,school_id:uuid,school_name:z.string(),state:z.enum(["active","suspended","closed","unmanaged"]),legacy_role:z.string().nullable(),authority_read:z.boolean()})).max(500),
 security:z.object({auth_present:z.boolean(),blocked_until:date.nullable(),sessions:z.number().int().nonnegative()}),
});
export type GlobalProfileContext=z.infer<typeof ProfileContextSchema>;
export function parseGlobalProfileContext(value:unknown,userId:string):GlobalProfileContext|null{
 const parsed=ProfileContextSchema.safeParse(value);
 if(!parsed.success||parsed.data.user_id!==userId||new Set(parsed.data.memberships.map(m=>m.id)).size!==parsed.data.memberships.length)return null;
 return parsed.data;
}
const ProfileHistorySchema=z.object({version:z.literal(1),user_id:uuid,events:z.array(z.object({
 action:z.enum(["CREATE","UPDATE","DELETE","USUARIO_ATUALIZADO","RESET_PASSWORD_FORCADO","RESET_PASSWORD_SOLICITADO","IDENTITY_RECOVERY_REQUESTED","IDENTITY_RECOVERY_ACCEPTED","IDENTITY_RECOVERY_FAILED","IDENTITY_EMAIL_CHANGED"]),
 at:date,
})).max(25)});
export type ProfileHistory=z.infer<typeof ProfileHistorySchema>;
export function parseProfileHistory(value:unknown,userId:string):ProfileHistory|null{
 const parsed=ProfileHistorySchema.safeParse(value);
 return parsed.success&&parsed.data.user_id===userId?parsed.data:null;
}
