"use client";

import { useMemo } from "react";
import { usePathname } from "next/navigation";
import AppShell from "@/components/layout/klasse/AppShell";
import { professorNavItems } from "@/lib/professorNav";
import { ProfessorBottomNav } from "@/components/professor/layout/ProfessorBottomNav";
import { buildPortalHref, getEscolaParamFromPath } from "@/lib/navigation";

export default function ProfessorPortalLayout({ children }: { children: React.ReactNode }) {
  const pathname = usePathname() ?? "";
  const escolaParam = getEscolaParamFromPath(pathname);

  const mobileNavItems = useMemo(
    () =>
      professorNavItems.map((item) => ({
        ...item,
        href: buildPortalHref(escolaParam, item.path),
      })),
    [escolaParam],
  );

  return (
    <div className="klasse-portal-theme klasse-academic-mobile">
      <AppShell
        mobileNav={escolaParam ? <ProfessorBottomNav items={mobileNavItems} activePath={pathname} /> : null}
        hideSidebarOnMobile
      >
        {children}
      </AppShell>
    </div>
  );
}
