import { requireRoleInSchool } from "@/lib/authz";
import { K12_ADMIN_SECRETARIA_ROLE_GROUP } from "@/lib/roles";
import { NextResponse } from "next/server";
import { readInstitutionalAuthority } from "@/lib/institutional-access/authority.server";
import { canUsePedagogicalArchive } from "@/lib/institutional-access/archive-release.server";

/**
 * Arquivo académico é READ; não exige permissão de escrita em turmas.
 * A autorização é verificada pela pertença efectiva a cada escola, em vez
 * de comparar com profiles.escola_id (que pode ser a escola padrão do actor).
 */
export async function authorizeAcademicArchiveRead(
  supabase: any,
  escolaId: string,
) {
  const authority=await readInstitutionalAuthority(supabase,escolaId);
  if(authority?.membershipRole==="diretor_pedagogico") {
    const allowed=await canUsePedagogicalArchive(supabase,authority,escolaId);
    return {user:null,pedagogical:true,error:allowed?undefined:NextResponse.json({ok:false,error:"O arquivo académico ainda não está disponível para este âmbito."},{status:403,headers:{"Cache-Control":"private, no-store"}})};
  }
  const legacy=await requireRoleInSchool({
    supabase, escolaId,
    roles: [
      ...K12_ADMIN_SECRETARIA_ROLE_GROUP,
      "diretor", "secretaria_financeiro", "admin_secretario",
    ],
  });
  return {...legacy,pedagogical:false};
}
