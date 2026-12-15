import { redirect } from "next/navigation";

// Fiscal is not part of school activation or the active school product.
// Keep the existing pages and fiscal documents/API contracts intact.
// Both the module and its nested rectification UI are suspended.
export default async function FiscalLayout({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  redirect(`/escola/${encodeURIComponent(id)}/financeiro`);
}
