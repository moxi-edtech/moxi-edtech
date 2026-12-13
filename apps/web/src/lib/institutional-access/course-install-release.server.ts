import "server-only";
import type { InstitutionalAuthority } from "./authority-contract";
/** Server-only rollout switch. SQL still checks actor, scope, current year and official preset. */
export function canUsePedagogicalCourseInstall(authority:InstitutionalAuthority|null){
  return process.env.KLASSE_INSTITUTIONAL_PORTAL==="true"&&
    process.env.NEXT_PUBLIC_KLASSE_CURRICULUM_SELF_SERVICE==="true"&&
    process.env.KLASSE_PEDAGOGICAL_COURSE_INSTALL_ENABLED==="true"&&
    authority?.membershipRole==="diretor_pedagogico"&&
    (["classes.read","classes.create","classes.edit","curriculum.read","curriculum.manage"] as const).every(cap=>authority.capabilities.includes(cap));
}
