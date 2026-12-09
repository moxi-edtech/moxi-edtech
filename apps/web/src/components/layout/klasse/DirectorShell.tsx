import Link from "next/link";
import type {ReactNode} from "react";
import Sidebar from "./Sidebar";
import SignOutButton from "@/components/auth/SignOutButton";
import type {NavItem} from "@/lib/sidebarNav";

export function DirectorShell({title,schoolId,items,children}:{title:string;schoolId:string;items:NavItem[];children:ReactNode}){
 return <div className="min-h-screen bg-background md:flex">
  <div className="hidden md:block"><Sidebar items={items} portalTitle={title}/></div>
  <main className="min-w-0 flex-1">
   <header className="flex items-center justify-between gap-3 border-b border-border px-4 py-3 md:px-6">
    <Link href={`/escola/${schoolId}/direccao`} className="text-lg font-semibold text-klasse-green">{title}</Link><SignOutButton/>
   </header>
   <div className="mx-auto max-w-6xl space-y-4 p-4 md:p-6">{children}</div>
  </main>
 </div>;
}
