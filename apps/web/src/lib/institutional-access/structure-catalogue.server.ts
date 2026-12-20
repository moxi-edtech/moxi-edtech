import "server-only";
import { NextResponse } from "next/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "~types/supabase";
import { z } from "zod";
import { readInstitutionalAuthority, hasLiveGlobalSchoolAccess } from "./authority.server";

type Client = SupabaseClient<Database>;
/** Class/course definitions are shared school metadata, not pupil/teacher or polo statistics. */
export async function resolveStructureCatalogueActor(db:Client,school:string,actor:string) {
  const authority=await readInstitutionalAuthority(db,school,actor);
  if(authority?.membershipRole==="diretor_pedagogico")return process.env.KLASSE_INSTITUTIONAL_PORTAL==="true"&&
    authority.capabilities.includes("classes.read")&&authority.capabilities.includes("curriculum.read")?"pedagogical" as const:"denied" as const;
  if(authority)return "legacy" as const;
  // Never let a disabled/revoked institutional membership fall through to the broad legacy helper.
  const member=await db.from("escola_users").select("papel,tenant_type").eq("escola_id",school).eq("user_id",actor).maybeSingle();
  if(member.error||member.data?.papel==="diretor_pedagogico"||(member.data&&!member.data.papel))return "denied" as const;
  if(member.data)return "legacy" as const;
  return await hasLiveGlobalSchoolAccess(db,school,actor)?"legacy" as const:"denied" as const;
}
const uuid=z.string().uuid();
export async function readPedagogicalStructurePage(db:Client,school:string,kind:"classes"|"courses",course:string|null,cursor:string|null,limit:number|undefined) {
  if((course!==null&&!uuid.safeParse(course).success)||(cursor!==null&&!uuid.safeParse(cursor).success)||
    (limit!==undefined&&(!Number.isInteger(limit)||limit<1||limit>50)))return NextResponse.json({ok:false,error:"Página inválida."},{status:400});
  const {data,error}=await db.rpc("klasse_pedagogical_structure_page_v1" as never,{p_school:school,p_kind:kind,p_course:course,p_cursor:cursor,p_limit:limit??50} as never);
  const page=data as unknown as {data?:unknown[];next_cursor?:string|null}|null;
  if(error?.code==="42501")return NextResponse.json({ok:false,error:"Sem permissão."},{status:403});
  if(error||!page||!Array.isArray(page.data)||page.data.length>(limit??50)||
    (page.next_cursor!==null&&!uuid.safeParse(page.next_cursor).success))return NextResponse.json({ok:false,error:"Não foi possível consultar a oferta académica."},{status:503});
  return NextResponse.json({ok:true,data:page.data,next_cursor:page.next_cursor},{headers:{"Cache-Control":"no-store"}});
}
