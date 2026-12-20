/** Read-plane presentation contract; never consume as a business authorization. */
export type IdentityAdminPortal = "superadmin" | "operacoes" | "admin";
export type Assignment = {role:string;scope:"school"|"teaching"|"class_direction";status:"active"|"future"|"expired"|"revoked"|"blocked";until:string|null;capabilities:string[];scope_labels:string[]};
export type AuthorityEvent = {action:"assign"|"revoke"|"suspend"|"close"|"reactivate";at:string;role:string|null};
export type IdentityMember = {id:string;user_id:string;name:string;state:"active"|"suspended"|"closed"|"unmanaged";assignments:Assignment[];events:AuthorityEvent[]};
export type IdentityDirectory = {version:1;school_id:string;school_name:string;scope:"all"|"academic";authoritative:false;members:IdentityMember[]};
export type IdentityOverview = {version:1;schools:number;active_identities:number;active_assignments:number;active_delegations:number;suspended_memberships:number;events:(AuthorityEvent&{school:string})[]};
export type IdentityGrantRow = {user_id:string;id:string;school_id:string;school_name:string;state:IdentityMember["state"];assignments:Assignment[]};

const object = (v:unknown): v is Record<string,unknown> => !!v && typeof v==="object" && !Array.isArray(v);
export const identityUuid = (v:unknown): v is string => typeof v==="string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
const text = (v:unknown): v is string => typeof v==="string" && v.length>0 && v.length<=500;
const date = (v:unknown): v is string => typeof v==="string" && Number.isFinite(Date.parse(v));
const oneOf = <T extends string>(v:unknown, values:readonly T[]): v is T => typeof v==="string" && (values as readonly string[]).includes(v);
function assignment(v:unknown):v is Assignment {
 return object(v) && text(v.role) && oneOf(v.scope,["school","teaching","class_direction"]) &&
 oneOf(v.status,["active","future","expired","revoked","blocked"]) &&
 (v.until===null || date(v.until)) && Array.isArray(v.capabilities) && v.capabilities.length<=50 && v.capabilities.every(c=>typeof c==="string" && /^[a-z]+\.[a-z_]+$/.test(c)) && Array.isArray(v.scope_labels) && v.scope_labels.length<=11 && v.scope_labels.every(text);
}
function event(v:unknown):v is AuthorityEvent {
 return object(v) && oneOf(v.action,["assign","revoke","suspend","close","reactivate"]) && date(v.at) && (v.role===null || text(v.role));
}
function member(v:unknown):v is IdentityMember {
 return object(v) && identityUuid(v.id) && identityUuid(v.user_id) && text(v.name) && oneOf(v.state,["active","suspended","closed","unmanaged"]) &&
 Array.isArray(v.assignments) && v.assignments.length<=30 && v.assignments.every(assignment) &&
 Array.isArray(v.events) && v.events.length<=25 && v.events.every(event);
}
export function parseIdentityDirectory(v:unknown, school:string, portal:IdentityAdminPortal, target?:string):IdentityDirectory|null {
 const scope=portal==="admin"?"academic":"all";
 if (!object(v)||v.version!==1||v.school_id!==school||!text(v.school_name)||v.authoritative!==false||
 v.scope!==scope||!Array.isArray(v.members)||v.members.length>26||
 !v.members.every(member)||new Set(v.members.map(m=>m.id)).size!==v.members.length||
 (target && (v.members.length>1 || v.members.some(m=>m.id!==target)))) return null;
 // No caller-supplied user/role or preview flags are accepted by SQL.
 return {version:1,school_id:school,school_name:v.school_name,scope,authoritative:false,members:v.members.map(m=>({id:m.id,user_id:m.user_id,name:m.name,state:m.state,assignments:m.assignments.map(a=>({role:a.role,scope:a.scope,status:a.status,until:a.until,capabilities:[...a.capabilities],scope_labels:[...a.scope_labels]})),events:m.events.map(e=>({action:e.action,at:e.at,role:e.role}))}))};
}
export function parseIdentityOverview(v:unknown):IdentityOverview|null {
 if (!object(v)||v.version!==1||!Array.isArray(v.events)||v.events.length>10||!v.events.every(e=>object(e)&&text(e.school)&&event(e))) return null;
 for(const k of ["schools","active_identities","active_assignments","active_delegations","suspended_memberships"]) if(typeof v[k]!=="number"||!Number.isSafeInteger(v[k])||Number(v[k])<0)return null;
 return {version:1,schools:Number(v.schools),active_identities:Number(v.active_identities),active_assignments:Number(v.active_assignments),active_delegations:Number(v.active_delegations),suspended_memberships:Number(v.suspended_memberships),events:v.events.map(e=>({action:e.action,at:e.at,role:e.role,school:e.school}))};
}
export function parseIdentityGrants(v:unknown,users:readonly string[]):{memberships:IdentityGrantRow[];managed_users:string[]}|null {
 if(!object(v)||v.version!==1||!Array.isArray(v.managed_users)||v.managed_users.length>25||!v.managed_users.every(u=>identityUuid(u)&&users.includes(u))||!Array.isArray(v.memberships)||v.memberships.length>500||!v.memberships.every(m=>object(m)&&identityUuid(m.user_id)&&users.includes(m.user_id)&&identityUuid(m.id)&&identityUuid(m.school_id)&&text(m.school_name)&&oneOf(m.state,["active","suspended","closed","unmanaged"])&&Array.isArray(m.assignments)&&m.assignments.length<=6&&m.assignments.every(assignment)))return null;
 if(new Set(v.memberships.map(m=>m.id)).size!==v.memberships.length)return null;
 return {managed_users:[...new Set(v.managed_users)],memberships:v.memberships.map(m=>({id:m.id,user_id:m.user_id,school_id:m.school_id,school_name:m.school_name,state:m.state,assignments:m.assignments.map((a:Assignment)=>({role:a.role,scope:a.scope,status:a.status,until:a.until,capabilities:[],scope_labels:[]}))}))};
}
export const assignmentScopes = {school:"Toda a escola",teaching:"Disciplinas atribuídas",class_direction:"Turmas dirigidas"} as const;
export const identityStates = {active:"Activo",suspended:"Suspenso",closed:"Encerrado",unmanaged:"Não integrado"} as const;
export const authorityActions = {assign:"Papel atribuído",revoke:"Papel revogado",suspend:"Vínculo suspenso",close:"Vínculo encerrado",reactivate:"Vínculo reactivado"} as const;
export function identityAdminHref(base:string, params:Record<string,string|undefined>) {
 const q=new URLSearchParams();
 for(const [key,value] of Object.entries(params)) if(value) q.set(key,value);
 return base+(q.size?"?"+q.toString():"");
}
