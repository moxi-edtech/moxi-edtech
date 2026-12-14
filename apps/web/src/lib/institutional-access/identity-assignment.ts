import { z } from 'zod';

const roles = ['director_general','director_pedagogical','finance','secretary','teacher','class_director'] as const;
const grantSchema = z.object({
  role: z.enum(roles), operationId: z.string().uuid().transform(v=>v.toLowerCase()),
  validUntil: z.string().datetime({offset:true}),
}).strict();
const legacyCommandSchema = z.object({
  mode: z.literal('institutional_assign'), userId: z.string().uuid().transform(v=>v.toLowerCase()),
  reason: z.string().trim().min(5).max(500), grants: z.array(grantSchema).min(1).max(6),
}).strict().refine(v=>new Set(v.grants.map(g=>g.role)).size===v.grants.length &&
  new Set(v.grants.map(g=>g.operationId)).size===v.grants.length, 'Atribuições duplicadas.');
const scopeGrant = grantSchema.extend({
  geographicScope: z.enum(['organization','polo']),
  poloId: z.string().uuid().transform(v=>v.toLowerCase()).nullable(),
}).strict().refine(g=>{
  const director=g.role==='director_general'||g.role==='director_pedagogical';
  return director ? g.geographicScope==='organization' && g.poloId===null
    : g.geographicScope==='polo' && g.poloId!==null;
},'Escopo institucional inválido.');
const scopedCommandSchema = z.object({
  mode:z.literal('institutional_assign_scoped'), userId:z.string().uuid().transform(v=>v.toLowerCase()),
  reason:z.string().trim().min(5).max(500), grants:z.array(scopeGrant).min(1).max(6),
}).strict().refine(v=>new Set(v.grants.map(g=>JSON.stringify([g.role,g.geographicScope,g.poloId]))).size===v.grants.length &&
  new Set(v.grants.map(g=>g.operationId)).size===v.grants.length,'Atribuições duplicadas.');
export const IdentityAssignmentCommandSchema = z.union([legacyCommandSchema,scopedCommandSchema]);
export type IdentityAssignmentCommand = z.infer<typeof IdentityAssignmentCommandSchema>;
type Client = {rpc(name:string,args:Record<string,unknown>):PromiseLike<{data:unknown;error:{code?:string}|null}>};
const uuid = z.string().uuid();
export class IdentityAssignmentError extends Error {
  readonly status: number;
  constructor(status: number) { super('IDENTITY_ASSIGNMENT_FAILED'); this.status = status; }
}
export async function assignIdentityRoles(client:Client,schoolId:string,command:IdentityAssignmentCommand) {
  const scoped=command.mode==='institutional_assign_scoped';
  const grantsPayload=command.mode==='institutional_assign_scoped'
    ? command.grants.map(g=>({role:g.role,operation_id:g.operationId,valid_until:g.validUntil,geographic_scope:g.geographicScope,polo_id:g.poloId}))
    : command.grants.map(g=>({role:g.role,operation_id:g.operationId,valid_until:g.validUntil}));
  const {data,error}=await client.rpc(scoped?'klasse_identity_assign_scoped_batch':'klasse_identity_assign_batch',{
    p_school:schoolId,p_target:command.userId,p_reason:command.reason,p_grants:grantsPayload,
  });
  if(error) throw new IdentityAssignmentError(error.code==='42501'?403:
    ['22023','22007','22008','23505','40001'].includes(error.code??'')?409:503);
  if(!data||typeof data!=='object'||Array.isArray(data))throw new IdentityAssignmentError(503);
  const v=data as Record<string,unknown>;
  if(v.school_id!==schoolId||v.user_id!==command.userId||v.authoritative!==false||
     !Array.isArray(v.grants)||v.grants.length!==command.grants.length)throw new IdentityAssignmentError(503);
  const ids=new Set<string>();
  const grants=v.grants.map((row:unknown,index:number)=>{
    if(!row||typeof row!=='object'||Array.isArray(row))throw new IdentityAssignmentError(503);
    const g=row as Record<string,unknown>, expected=command.grants[index];
    const id=uuid.safeParse(g.assignment_id);
    if(g.role!==expected.role||g.operation_id!==expected.operationId||!id.success||ids.has(id.data))
      throw new IdentityAssignmentError(503);
    const base={role:expected.role,operationId:expected.operationId,assignmentId:id.data};
    ids.add(id.data);
    if(command.mode==='institutional_assign_scoped'){
      const scope=command.grants[index];
      if(g.geographic_scope!==scope.geographicScope||g.polo_id!==scope.poloId)
        throw new IdentityAssignmentError(503);
      return {...base,geographicScope:scope.geographicScope,poloId:scope.poloId};
    }
    return base;
  });
  return {schoolId,userId:command.userId,grants,authoritative:false as const};
}
