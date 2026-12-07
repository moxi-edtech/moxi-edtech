import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { generateFriendlyPassword } from "@/lib/auth/passwords";
import { markTemporaryPassword } from "@/lib/auth/temporary-password";

type Identity = {user_id:string|null; email:string; login:string; nome:string; bound:boolean};
export async function provisionStudentAccess(admin: SupabaseClient<any>, escolaId: string, alunoId: string, resetExistingPassword=false) {
  const context = async (userId:string|null=null):Promise<Identity> => {
    const {data,error}=await admin.rpc("student_access_identity_v1",{p_escola_id:escolaId,p_aluno_id:alunoId,p_user_id:userId});
    if(error||!data?.login||!data?.email) throw new Error(error?.message??"STUDENT_ACCESS_CONTEXT_INVALID");
    return data as Identity;
  };
  let identity=await context();
  let password="";
  let created=false;
  if(!identity.user_id) {
    const candidate=generateFriendlyPassword();
    const result=await admin.auth.admin.createUser(markTemporaryPassword({
      email:identity.email,password:candidate,email_confirm:true,
      user_metadata:{nome:identity.nome},
      app_metadata:{student_access_aluno_id:alunoId,student_access_school_id:escolaId},
    }));
    // Resolve only the server-owned marker. A duplicate email alone is never proof.
    identity=await context();
    if(!identity.user_id) throw new Error("STUDENT_AUTH_CREATE_PENDING_OR_CONFLICT");
    if(!result.error&&result.data.user?.id===identity.user_id) {password=candidate;created=true;}
  }
  const userId=identity.user_id;
  if(!userId) throw new Error("STUDENT_AUTH_UNAVAILABLE");
  const bound=await context(userId);
  if(resetExistingPassword&&!created) {
    const candidate=generateFriendlyPassword();
    const {error}=await admin.auth.admin.updateUserById(userId,markTemporaryPassword({password:candidate}));
    if(error) throw new Error("STUDENT_PASSWORD_RESET_FAILED");
    password=candidate;
  }
  return {userId,login:bound.login,senha:password,created};
}
