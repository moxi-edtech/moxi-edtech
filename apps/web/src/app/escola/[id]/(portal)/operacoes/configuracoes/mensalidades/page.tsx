import { redirect } from "next/navigation";
export const dynamic="force-dynamic";
export default async function Page({params,searchParams}:{params:Promise<{id:string}>;searchParams:Promise<Record<string,string|string[]|undefined>>}){
 const [{id},incoming]=await Promise.all([params,searchParams]);
 const query=new URLSearchParams();
 for(const [key,value] of Object.entries(incoming)){if(Array.isArray(value))value.forEach(v=>query.append(key,v));else if(value!==undefined)query.set(key,value);}
 redirect(`/escola/${encodeURIComponent(id)}/operacoes/financeiro/tabelas-mensalidade${query.size?"?"+query:""}`);
}
