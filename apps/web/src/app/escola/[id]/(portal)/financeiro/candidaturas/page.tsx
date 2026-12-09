import { redirect } from "next/navigation";
export const dynamic="force-dynamic";
export default async function FinanceiroCandidaturasPage({params,searchParams}:{params:Promise<{id:string}>;searchParams?:Promise<{candidatura?:string}>}) {
  const {id}=await params;
  const filters=await searchParams;
  const query=new URLSearchParams({tipo:"matricula"});
  if(filters?.candidatura)query.set("candidatura",filters.candidatura);
  redirect(`/escola/${encodeURIComponent(id)}/financeiro/recebimentos?${query}`);
}
