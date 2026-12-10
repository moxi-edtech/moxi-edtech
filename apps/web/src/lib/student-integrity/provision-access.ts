import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { generateFriendlyPassword } from "@/lib/auth/passwords";
import { markTemporaryPassword } from "@/lib/auth/temporary-password";

type Identity = {user_id:string|null; email:string; login:string; nome:string; bound:boolean};
async function readIdentity(admin: SupabaseClient<any>, escolaId:string, alunoId:string, userId:string|null=null):Promise<Identity> {
    const {data,error}=await admin.rpc("student_access_identity_v1",{p_escola_id:escolaId,p_aluno_id:alunoId,p_user_id:userId});
    if(error||!data?.login||!data?.email) throw new Error(error?.message??"STUDENT_ACCESS_CONTEXT_INVALID");
    return data as Identity;
}
export async function prepareStudentAccess(admin:SupabaseClient<any>,escolaId:string,alunoId:string) {
  // Notification preparation must not create a password that nobody receives.
  const context=await readIdentity(admin,escolaId,alunoId);
  if(context.bound&&context.user_id)await readIdentity(admin,escolaId,alunoId,context.user_id);
  return {login:context.login};
}
export async function provisionStudentAccess(admin: SupabaseClient<any>, escolaId: string, alunoId: string, resetExistingPassword=false, expectedUserId?:string, chosenPassword?:string) {
  const context=(userId:string|null=null)=>readIdentity(admin,escolaId,alunoId,userId);
  let identity=await context();
  if(expectedUserId&&(!identity.bound||identity.user_id!==expectedUserId))throw new Error("STUDENT_IDENTITY_CONFLICT");
  if(chosenPassword!==undefined && (identity.user_id || resetExistingPassword)) throw new Error('STUDENT_INVITATION_INVALID');
  let password="";
  let created=false;
  if(!identity.user_id) {
    const candidate=chosenPassword ?? generateFriendlyPassword();
    const attributes={
      email:identity.email,password:candidate,email_confirm:true,
      user_metadata:{nome:identity.nome},
      app_metadata:{student_access_aluno_id:alunoId,student_access_school_id:escolaId},
    };
    const result=await admin.auth.admin.createUser(chosenPassword===undefined ? markTemporaryPassword(attributes) : attributes);
    // Resolve only the server-owned marker. A duplicate email alone is never proof.
    identity=await context();
    if(!identity.user_id) throw new Error("STUDENT_AUTH_CREATE_PENDING_OR_CONFLICT");
    if(!result.error&&result.data.user?.id===identity.user_id) {password=chosenPassword===undefined?candidate:'';created=true;}
    if(chosenPassword!==undefined&&!created) throw new Error('STUDENT_INVITATION_INVALID');
  }
  const userId=identity.user_id;
  if(!userId) throw new Error("STUDENT_AUTH_UNAVAILABLE");
  const bound=await context(userId);
  if(resetExistingPassword&&!created) {
    // Reconfirm exact binding immediately before the external password write.
    const confirmed=await context();
    if(!confirmed.bound||confirmed.user_id!==userId)throw new Error("STUDENT_IDENTITY_CONFLICT");
    const candidate=generateFriendlyPassword();
    const {error}=await admin.auth.admin.updateUserById(userId,markTemporaryPassword({password:candidate}));
    if(error) throw new Error("STUDENT_PASSWORD_RESET_FAILED");
    password=candidate;
  }
  return {userId,login:bound.login,senha:password,created};
}
