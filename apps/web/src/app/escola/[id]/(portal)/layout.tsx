import AppShell from "@/components/layout/klasse/AppShell";
import { requireSchoolActive } from "@/lib/auth/requireSchoolActive";

export default async function PortalLayout({
  children,
  modal,
  params,
}: {
  children: React.ReactNode;
  modal: React.ReactNode;
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const { canManageConnect, canManageSecretaries, canPrepareClasses, showAcademicYearRollover, showPreviousAcademicYear, directionScope } = await requireSchoolActive(id, true);

  return (
    <AppShell key={directionScope?.userId ?? "school-portal"} canManageConnect={canManageConnect} canManageSecretaries={canManageSecretaries} canPrepareClasses={canPrepareClasses} showAcademicYearRollover={showAcademicYearRollover} showPreviousAcademicYear={showPreviousAcademicYear} directionScope={directionScope}>
      {children}
      {modal}
    </AppShell>
  );
}
