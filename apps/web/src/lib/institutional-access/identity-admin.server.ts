import "server-only";
import {supabaseServer} from "@/lib/supabaseServer";
import {parseIdentityDirectory,parseIdentityOverview,type IdentityAdminPortal} from "./identity-admin";
import {notFound} from "next/navigation";

export const identityAdminEnabled=()=>process.env.KLASSE_IDENTITY_ADMIN_READ==="true";

export async function identityAdminClient(){
 if(!identityAdminEnabled()) notFound();
 const db=await supabaseServer();
 // SQL independently validates the live session/rotation and membership.
 const {data:{user},error}=await db.auth.getUser();
 if(error||!user) notFound();
 return db as unknown as {rpc(name:string,args:Record<string,unknown>):PromiseLike<{data:unknown;error:{code?:string}|null}>};
}
export type IdentityAdminClient=Awaited<ReturnType<typeof identityAdminClient>>;

export async function readIdentityOverview(db:IdentityAdminClient){
 const {data,error}=await db.rpc("klasse_identity_admin_overview",{});
 if(error?.code==="42501") notFound();
 if(error) return null;
 return parseIdentityOverview(data);
}

export async function readIdentityDirectory(db:IdentityAdminClient,school:string,portal:IdentityAdminPortal,after?:string,member?:string,query?:string){
 const {data,error}=await db.rpc("klasse_identity_admin_directory",{p_school:school,p_portal:portal,p_after:after??null,p_member:member??null,p_query:query??null});
 if(error?.code==="42501") notFound();
 if(error) return null;
 return parseIdentityDirectory(data,school,portal,member);
}
