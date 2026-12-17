import {DirectorIdentityPage} from "@/components/identity-admin/DirectorIdentityPage";
export const dynamic="force-dynamic";
export default async function Page({params}:{params:Promise<{id:string}>}){
 return <DirectorIdentityPage id={(await params).id} portal="operacoes"/>;
}
