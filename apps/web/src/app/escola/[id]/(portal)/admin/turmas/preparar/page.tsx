import { notFound } from "next/navigation";
import NextYearClassPlan from "@/components/escola-admin/NextYearClassPlan";
import { requireSchoolActive } from "@/lib/auth/requireSchoolActive";

export default async function PrepareClassesPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const { canPrepareClasses } = await requireSchoolActive(id, true);
  if (!canPrepareClasses) notFound();
  return <NextYearClassPlan key={id} escolaParam={id} />;
}
