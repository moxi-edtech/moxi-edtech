import "server-only";
import type { InstitutionalAuthority } from "./authority-contract";
/** Rollout gate, not an authorization grant. Keep off until SQL/HTTP homologation. */
export function canUsePedagogicalClassDefinitions(authority:InstitutionalAuthority|null){
  return process.env.KLASSE_INSTITUTIONAL_PORTAL==="true"&&process.env.KLASSE_PEDAGOGICAL_CLASS_DEFINITIONS_ENABLED==="true"&&
    authority?.membershipRole==="diretor_pedagogico"&&
    (["classes.read","classes.create","classes.edit","curriculum.manage"] as const).every(cap=>authority.capabilities.includes(cap));
}
