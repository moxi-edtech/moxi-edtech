import {identityUuid,parseIdentityDirectory} from "@/lib/institutional-access/identity-admin";
import { NextResponse } from "next/server"
import { createRouteClient } from "@/lib/supabase/route-client"
import { resolveSchoolStaffAccess } from "@/lib/auth/resolve-school-staff-access"
import { hasAnyPermission, normalizePapel } from "@/lib/permissions"
import { applyKf2ListInvariants } from "@/lib/kf2"
import { INSTITUTIONAL_STAFF_ROLES, isInstitutionalStaffRole } from "@/lib/auth/institutional-staff"

export const dynamic = "force-dynamic"

const FUNCIONARIO_PAPEIS = ["admin", "staff_admin", "secretaria", "financeiro", ...INSTITUTIONAL_STAFF_ROLES] as const

export async function GET(req: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const { id: escolaId } = await context.params
    const url = new URL(req.url)
    const q = (url.searchParams.get("q") || "").trim()
    const secretaryOnly = url.searchParams.get("papel") === "secretaria"
    const page = Math.max(1, Number.parseInt(url.searchParams.get("page") || "1", 10) || 1)
    const pageSize = Math.min(50, Math.max(1, Number.parseInt(url.searchParams.get("pageSize") || "20", 10) || 20))

    const supabase = await createRouteClient()
    const { data: userRes } = await supabase.auth.getUser()
    const user = userRes?.user
    if (!user) return NextResponse.json({ ok: false, error: "Não autenticado" }, { status: 401 })

    const authorityPortal=url.searchParams.get("authority");
    if(authorityPortal!==null){
      if(process.env.KLASSE_IDENTITY_ADMIN_READ!=="true" || (authorityPortal!=="operacoes"&&authorityPortal!=="admin"))
        return NextResponse.json({ok:false,error:"Sem permissão"},{status:403});
      const after=url.searchParams.get("after"),member=url.searchParams.get("member");
      if(!identityUuid(escolaId)||(after&&!identityUuid(after))||(member&&!identityUuid(member))||q.length>100)
        return NextResponse.json({ok:false,error:"Consulta inválida"},{status:400});
      const rpc=supabase as unknown as {rpc(name:string,args:Record<string,unknown>):PromiseLike<{data:unknown;error:{code?:string}|null}>};
      const {data,error}=await rpc.rpc("klasse_identity_admin_directory",{p_school:escolaId,p_portal:authorityPortal,p_after:after,p_member:member,p_query:member?null:q||null});
      const directory=error?null:parseIdentityDirectory(data,escolaId,authorityPortal,member??undefined);
      if(!directory)return NextResponse.json({ok:false,error:"Não foi possível consultar os acessos"},{status:error?.code==="42501"?403:503});
      return NextResponse.json({ok:true,directory},{headers:{"Cache-Control":"private, no-store"}});
    }

    const access = await resolveSchoolStaffAccess(supabase,user.id,escolaId)
    if (!access) return NextResponse.json({ok:false,error:"Sem permissão"},{status:403})
    const userEscolaId = access.escolaId
    if (isInstitutionalStaffRole(access.papel)) return NextResponse.json({ok:false,error:"Sem permissão"},{status:403})
    const papelReq = normalizePapel(access.papel)
    if ((!access.globalActor && !hasAnyPermission(papelReq,["criar_usuario","editar_usuario"])) ||
      (secretaryOnly && !access.directorGeneral))
      return NextResponse.json({ok:false,error:"Sem permissão"},{status:403})
    if (!access.globalActor && papelReq === "admin_financeiro") {
      if (!access.directorGeneral) return NextResponse.json({ok:false,error:"Sem permissão"},{status:403})
      // Preserve the explicit legacy secretary-only query. The full directory uses
      // the scoped writer-owned read contract, including proven suspensions.
      if (!secretaryOnly) {
        const { data, error } = await supabase.rpc("director_general_staff_directory_v1", {
          p_school: userEscolaId, p_query: q.slice(0, 120), p_page: page, p_page_size: pageSize,
        })
        if (error) return NextResponse.json({ok:false,error:"Não foi possível consultar os funcionários."},{status:error.code === "42501" ? 403 : 503})
        return NextResponse.json(data, { headers: { "Cache-Control": "private, no-store" } })
      }
    }
    const restrictToSecretaries = secretaryOnly

    const queryClient = supabase as any

    let vinculosQuery = queryClient
      .from("escola_users")
      .select("id, user_id, created_at, papel", secretaryOnly ? { count: "exact" } : {})
      .eq("escola_id", userEscolaId)
      .in("papel", restrictToSecretaries ? ["secretaria"] : FUNCIONARIO_PAPEIS)

    vinculosQuery = applyKf2ListInvariants(vinculosQuery, {
      limit: pageSize,
      offset: (page - 1) * pageSize,
      order: [{ column: 'created_at', ascending: false }, { column: 'id', ascending: false }],
    })

    const { data: vinculos, error: vincErr, count } = await vinculosQuery

    if (vincErr) return NextResponse.json({ ok: false, error: vincErr.message }, { status: 500 })

    const vincList = (vinculos || []) as Array<{
      id: string
      user_id: string
      created_at: string
      papel: string
    }>

    const userIds = vincList.map((row) => row.user_id)
    if (userIds.length === 0) return NextResponse.json({ ok: true, items: [], total: secretaryOnly ? count ?? 0 : 0 })

    const { data: rows, error: rowsErr } = await queryClient
      .rpc("tenant_profiles_by_ids", { p_user_ids: userIds })

    if (rowsErr) return NextResponse.json({ ok: false, error: rowsErr.message }, { status: 500 })

    const list = (rows || []) as Array<{
      user_id: string
      nome: string | null
      email: string | null
      telefone: string | null
      last_login: string | null
      created_at: string | null
    }>

    const scopedList = secretaryOnly ? list.filter(row => userIds.includes(row.user_id)) : list
    const filtered = q && !secretaryOnly
      ? list.filter((row) => {
          const term = q.toLowerCase()
          return [row.nome, row.email, row.telefone]
            .filter(Boolean)
            .some((value) => String(value).toLowerCase().includes(term))
        })
      : scopedList

    filtered.sort((a, b) => {
      const aDate = a.created_at ? Date.parse(a.created_at) : 0
      const bDate = b.created_at ? Date.parse(b.created_at) : 0
      if (aDate !== bDate) return bDate - aDate
      return String(b.user_id).localeCompare(String(a.user_id))
    })

    const from = (page - 1) * pageSize
    const paged = secretaryOnly ? filtered : filtered.slice(from, from + pageSize)
    const vincMap = new Map(vincList.map((row) => [row.user_id, row]))

    const items = paged.map((row) => {
      const vincData = vincMap.get(row.user_id)
      return {
        id: vincData?.id ?? null,
        user_id: row.user_id,
        nome: row.nome,
        email: row.email,
        telefone: row.telefone,
        papel: vincData?.papel ?? null,
        created_at: vincData?.created_at ?? row.created_at,
        last_login: row.last_login ?? null,
      }
    })

    return NextResponse.json({ ok: true, items, total: secretaryOnly ? count ?? 0 : filtered.length })
  } catch (err) {
    return NextResponse.json({
      ok: false,
      error: err instanceof Error ? err.message : String(err),
    }, { status: 500 })
  }
}
