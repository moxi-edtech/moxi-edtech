"use client";

import { useMemo } from "react";
import { usePathname } from "next/navigation";
import AppShell from "@/components/layout/klasse/AppShell";
import { getProfessorNavItems } from "@/lib/professorNav";
import { ProfessorBottomNav } from "@/components/professor/layout/ProfessorBottomNav";
import { ProfessorDirectionProvider, useProfessorDirection } from "./ProfessorDirectionContext";
import { buildPortalHref, getEscolaParamFromPath } from "@/lib/navigation";

export default function ProfessorPortalLayout({ children }: { children: React.ReactNode }) {
  const pathname = usePathname() ?? "";
  const escolaParam = getEscolaParamFromPath(pathname);

  return <ProfessorDirectionProvider escola={escolaParam}><ProfessorPortalShell escolaParam={escolaParam} pathname={pathname}>{children}</ProfessorPortalShell></ProfessorDirectionProvider>;
}

function ProfessorPortalShell({ children, escolaParam, pathname }: { children: React.ReactNode; escolaParam: string | null; pathname: string }) {
  const { state } = useProfessorDirection();
  const canDirect = state.status === "ready" && state.items.length > 0;
  const mobileNavItems = useMemo(
    () =>
      getProfessorNavItems(canDirect).map((item) => ({
        ...item,
        href: buildPortalHref(escolaParam, item.path),
      })),
    [escolaParam, canDirect],
  );

  return (
    <div className="klasse-portal-theme klasse-academic-mobile">
      <AppShell
        mobileNav={escolaParam ? <ProfessorBottomNav items={mobileNavItems} activePath={pathname} /> : null}
        canDirectClass={canDirect}
        hideSidebarOnMobile
      >
        {children}
      </AppShell>
    </div>
  );
}
