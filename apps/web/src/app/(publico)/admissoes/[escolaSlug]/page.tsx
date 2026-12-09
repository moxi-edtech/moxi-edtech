import { redirect } from "next/navigation";

export default async function LegacyPublicAdmissionPage({ params }: { params: Promise<{ escolaSlug: string }> }) {
  const { escolaSlug } = await params;
  redirect("/escolas/" + encodeURIComponent(escolaSlug));
}
