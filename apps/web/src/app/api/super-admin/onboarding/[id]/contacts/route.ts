import { NextResponse } from "next/server";
import { z } from "zod";
import { requireCrmRoute } from "@/lib/auth/requireCrmRoute";
import { schoolContactsSchema } from "@/lib/crm/school-contacts";

export const dynamic = "force-dynamic";
const schema = z.object({ contacts: schoolContactsSchema, updated_at: z.string().datetime({offset:true}).nullable() });
const json = (data: unknown, status = 200) => NextResponse.json(data,{status,headers:{"Cache-Control":"no-store"}});
export async function PATCH(req: Request, {params}: {params:Promise<{id:string}>}) {
  if (req.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !== "application/json") return json({error:"Pedido inválido."},415);
  const auth = await requireCrmRoute();
  if (!auth.ok) return auth.response;
  if (auth.area !== "admin") return json({error:"Sem permissão."},403);
  const {id} = await params;
  if (!z.string().uuid().safeParse(id).success) return json({error:"Escola inválida."},400);
  const parsed = schema.safeParse(await req.json().catch(()=>null));
  if (!parsed.success) return json({error:"Confira os contactos. Use um e-mail individual por pessoa."},400);
  const db = auth.supabase as any;
  const {data: row,error} = await db.from("onboarding_requests").select("utilizadores,updated_at,status").eq("id",id).maybeSingle();
  if (error) return json({error:"Não foi possível carregar os dados."},500);
  if (!row) return json({error:"Pedido não encontrado."},404);
  if (row.status === "cancelado") return json({error:"Pedido cancelado."},409);
  if (row.updated_at !== parsed.data.updated_at) return json({error:"Os dados foram alterados. Actualize a ficha."},409);
  const current = row.utilizadores && typeof row.utilizadores === "object" && !Array.isArray(row.utilizadores) ? row.utilizadores : {};
  let query = db.from("onboarding_requests").update({utilizadores:{...current,contactos_primeiro_acesso:parsed.data.contacts},updated_at:new Date().toISOString()}).eq("id",id).neq("status","cancelado");
  query = row.updated_at ? query.eq("updated_at",row.updated_at) : query.is("updated_at",null);
  const {data: saved,error: saveError} = await query.select("utilizadores,updated_at").maybeSingle();
  if (saveError) return json({error:"Não foi possível guardar os contactos."},500);
  if (!saved) return json({error:"Os dados foram alterados. Actualize a ficha."},409);
  return json({ok:true,...saved});
}
