import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import type { CSSProperties } from "react";
import { supabaseServerRole } from "@/lib/supabaseServerRole";
import { resolveEscolaParam } from "@/lib/tenant/resolveEscolaParam";
import { resolvePublicSchoolTheme } from "@/lib/school-public-theme";
import StatusInquiryForm from "./StatusInquiryForm";

export const dynamic = "force-dynamic";

export default async function ConsultarPage(props: { params: Promise<{ escolaSlug: string }> }) {
  const { escolaSlug } = await props.params;
  const db = supabaseServerRole();
  const { escolaId, slug } = await resolveEscolaParam(db, escolaSlug);
  if (!escolaId) notFound();
  const [school, palette] = await Promise.all([
    db.from("escolas").select("nome,cor_primaria").eq("id", escolaId).maybeSingle(),
    db.from("school_website_theme").select("primary_color,accent_color,footer_color").eq("escola_id", escolaId).maybeSingle(),
  ]);
  if (school.error || palette.error) throw new Error("Não foi possível carregar a identidade da escola.");
  if (!school.data) notFound();
  const theme = resolvePublicSchoolTheme(school.data.cor_primaria, palette.data);
  const style = { "--school-primary": theme.primary, "--school-primary-fg": theme.primaryForeground, "--school-accent": theme.accent, "--school-accent-fg": theme.accentForeground } as CSSProperties;
  return (
    <main className="mx-auto max-w-4xl px-4 py-8 md:py-12" style={style}>
      <Link href={"/escolas/" + encodeURIComponent(slug || escolaSlug)} prefetch={false} className="mb-5 inline-flex items-center gap-2 text-sm font-medium text-foreground"><ArrowLeft size={16} /> {school.data.nome}</Link>
      <StatusInquiryForm escolaSlug={slug || escolaSlug} />
    </main>
  );
}
