import { cache, type CSSProperties } from "react";
import { resolvePublicSchoolTheme } from "@/lib/school-public-theme";
import { readWebsiteContent, websiteGalleryPath } from "@/lib/school-website-content";
import { notFound } from "next/navigation";
import Link from "next/link";
import type { Metadata } from "next";
import { ArrowRight, BookOpen, ClipboardList, GraduationCap, LogIn, MessageCircle, School, Search } from "lucide-react";
import { supabaseServerRole } from "@/lib/supabaseServerRole";
import { getAnoLetivoAdmissoesFromConfig, getAnoLetivoFormaisAbertasFromConfig, getModoPortalAdmissoesFromConfig } from "@/lib/admissoes/reserva";

export const dynamic = "force-dynamic";

type Props = { params: Promise<{ escolaSlug: string }> };

// Request-local memoization only: a suspended school must not remain published
// in a shared cache. Never pass the service-role result to a client component.
const getSchool = cache(async (slug: string) => {
  if (!slug || slug.length > 150 || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug)) return null;
  const db = supabaseServerRole();
  const { data, error } = await db.from("escolas")
    .select("id, slug, nome, logo_url, cor_primaria, config_portal_admissao")
    .eq("slug", slug).eq("status", "ativa").maybeSingle();
  if (error) throw error;
  return data;
});

function safeLogo(value: string | null) {
  if (!value) return null;
  if (value.startsWith("/") && !value.startsWith("//") && !value.includes("\\")) return value;
  try { const url = new URL(value); return url.protocol === "https:" ? url.href : null; } catch { return null; }
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const school = await getSchool((await params).escolaSlug);
  return school ? { title: school.nome + " | Portal da escola", description: "Serviços escolares e admissões de " + school.nome + "." } : { title: "Escola não encontrada" };
}

export default async function SchoolPublicPage({ params }: Props) {
  const { escolaSlug } = await params;
  const school = await getSchool(escolaSlug);
  if (!school) notFound();
  const db = supabaseServerRole();
  const { data: years, error: yearError } = await db.from("anos_letivos").select("ano, ativo")
    .eq("escola_id", school.id).order("ano", { ascending: false }).limit(20);
  if (yearError) throw yearError;
  const active = years?.find(y => y.ativo)?.ano;
  const target = getAnoLetivoAdmissoesFromConfig(school.config_portal_admissao, active ?? years?.[0]?.ano ?? null);
  const pre = getModoPortalAdmissoesFromConfig(school.config_portal_admissao) === "pre_candidatura_proximo_ano";
  const formal = getAnoLetivoFormaisAbertasFromConfig(school.config_portal_admissao);
  const available = target !== null && Boolean(years?.some(y => y.ano === target)) &&
    (pre || formal === target || (formal === null && active === target));
  // Only show the offer already exposed by the existing admissions workflow.
  // No room, occupancy, capacity, student or internal identifiers are rendered.
  let offer: { name: string; classes: string[] }[] = [];
  if (available) {
    const [courses, classes] = await Promise.all([
      db.from("cursos").select("id, nome").eq("escola_id", school.id).order("nome"),
      db.from("classes").select("nome, curso_id").eq("escola_id", school.id).order("nome"),
    ]);
    if (courses.error) throw courses.error;
    if (classes.error) throw classes.error;
    offer = (courses.data ?? []).map(course => ({
      name: course.nome,
      classes: [...new Set((classes.data ?? []).filter(c => c.curso_id === course.id).map(c => c.nome))],
    })).filter(course => course.classes.length > 0);
  }
  const config = school.config_portal_admissao;
  const rawPhone = config && typeof config === "object" && !Array.isArray(config) && typeof config.whatsapp_suporte === "string" ? config.whatsapp_suporte : "";
  const phone = rawPhone.replace(/\D/g, "");
  const whatsapp = /^[1-9]\d{7,14}$/.test(phone) ? "https://wa.me/" + phone : null;
  const logo = safeLogo(school.logo_url);
  const { data: palette, error: paletteError } = await db.from("school_website_theme")
    .select("primary_color, accent_color, footer_color, content").eq("escola_id", school.id).maybeSingle();
  if (paletteError) throw paletteError;
  const theme = resolvePublicSchoolTheme(school.cor_primaria, palette);
  const content = readWebsiteContent(palette?.content);
  const photos = content.gallery.flatMap(photo => { const path = websiteGalleryPath(school.id, photo.file); return path ? [{ ...photo, url: db.storage.from("school-branding").getPublicUrl(path).data.publicUrl }] : []; });
  const hasAbout = Boolean(content.about || content.mission || content.values);
  const brandStyle = {
    "--school-primary": theme.primary,
    "--school-primary-fg": theme.primaryForeground,
    "--school-accent": theme.accent,
    "--school-accent-fg": theme.accentForeground,
    "--school-footer": theme.footer,
    "--school-footer-fg": theme.footerForeground,
    "--school-heading": theme.heading,
  } as CSSProperties;
  const admission = "/admissoes/" + encodeURIComponent(escolaSlug);
  const application = admission + "/candidatar";
  const primary = "inline-flex min-h-12 items-center justify-center gap-2 rounded-xl bg-[var(--school-accent)] px-5 py-3 text-sm font-semibold text-[var(--school-accent-fg)] transition hover:brightness-95 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4";
  const secondary = "inline-flex min-h-12 items-center justify-center gap-2 rounded-xl border border-border bg-card px-5 py-3 text-sm font-semibold text-foreground hover:bg-muted focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4";
  return (
    <div className="min-h-screen bg-card text-foreground" style={brandStyle}>
      <header className="border-b border-border bg-card">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-4 px-5 py-4 sm:px-8">
          <Link href={"/escolas/" + encodeURIComponent(escolaSlug)} className="flex min-w-0 items-center gap-3">
            <span className="flex h-12 w-12 shrink-0 items-center justify-center overflow-hidden rounded-xl border border-border bg-card">
              {logo ? <img src={logo} alt="" className="h-full w-full object-contain p-1" referrerPolicy="no-referrer" /> : <School className="h-6 w-6 text-[var(--school-heading)]" aria-hidden="true" />}
            </span>
            <span className="max-w-xs text-sm font-semibold sm:text-base">{school.nome}</span>
          </Link>
          <nav aria-label="Navegação principal" className="flex flex-wrap items-center gap-x-5 gap-y-3 text-sm font-medium">
            {hasAbout && <a href="#sobre" className="hover:underline">Sobre</a>}
            <a href="#servicos" className="hover:underline">Serviços</a>
            {photos.length > 0 && <a href="#galeria" className="hover:underline">Galeria</a>}
            {content.news.length > 0 && <a href="#noticias" className="hover:underline">Comunicados</a>}
            {offer.length > 0 && <a href="#oferta" className="hover:underline">Oferta formativa</a>}
            {whatsapp && <a href="#contactos" className="hover:underline">Contactos</a>}
            <Link href="/redirect" prefetch={false} className="inline-flex items-center gap-2 text-[var(--school-heading)] hover:underline"><LogIn size={16} aria-hidden="true" /> Área reservada</Link>
          </nav>
        </div>
      </header>
      <main className="mx-auto max-w-6xl px-5 py-8 sm:px-8 sm:py-12">
        <section className="overflow-hidden rounded-xl bg-[var(--school-primary)] text-[var(--school-primary-fg)]">
          <div className="h-2 bg-[var(--school-accent)]" />
          <div className="grid gap-8 px-6 py-12 sm:px-12 sm:py-16 md:grid-cols-[1fr_220px] md:items-center">
            <div>
              <p className="mb-4 text-xs font-semibold uppercase tracking-widest text-[var(--school-primary-fg)]">Portal da escola</p>
              <h1 className="text-3xl font-bold leading-tight sm:text-5xl">{school.nome}</h1>
              <p className="mt-5 max-w-xl text-sm leading-relaxed text-[var(--school-primary-fg)] sm:text-base">Conheça a nossa oferta formativa, acompanhe a sua candidatura e aceda aos serviços escolares online.</p>
              <div className="mt-7 flex flex-wrap gap-3">
                <Link href={application} prefetch={false} className={primary}>Iniciar candidatura <ArrowRight size={16} aria-hidden="true" /></Link>
                <Link href="/redirect" prefetch={false} className={secondary}>Área reservada <LogIn size={16} aria-hidden="true" /></Link>
              </div>
            </div>
            {logo && <div className="hidden aspect-square items-center justify-center rounded-xl bg-card p-6 md:flex"><img src={logo} alt="" className="max-h-full max-w-full object-contain" referrerPolicy="no-referrer" /></div>}
          </div>
        </section>
        {hasAbout && <section id="sobre" className="mt-12 scroll-mt-8">
          <h2 className="text-xl font-semibold text-[var(--school-heading)] sm:text-2xl">Sobre a escola</h2>
          {content.about && <p className="mt-4 max-w-3xl whitespace-pre-line text-sm leading-relaxed text-foreground sm:text-base">{content.about}</p>}
          {(content.mission || content.values) && <div className="mt-5 grid gap-4 sm:grid-cols-2">{([["Missão",content.mission],["Valores",content.values]] as const).filter(([,value]) => value).map(([title,value]) => <article key={title} className="rounded-xl border border-border p-5"><h3 className="font-semibold text-[var(--school-heading)]">{title}</h3><p className="mt-2 whitespace-pre-line text-sm leading-relaxed text-muted-foreground">{value}</p></article>)}</div>}
        </section>}
        <section id="servicos" className="mt-12 scroll-mt-8">
          <h2 className="text-xl font-semibold text-[var(--school-heading)] sm:text-2xl">Serviços escolares</h2>
          <div className="mt-5 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {[
              { title: "Admissões", description: "Inicie a sua candidatura à escola.", icon: ClipboardList, href: application },
              { title: "Consultar candidatura", description: "Acompanhe o estado do seu processo.", icon: Search, href: admission + "/consultar" },
              { title: "Área reservada", description: "Acesso de alunos, professores e funcionários.", icon: GraduationCap, href: "/redirect" },
            ].map(({ title, description, icon: Icon, href }) => (
              <Link key={title} href={href} prefetch={false} className="group flex flex-col gap-3 rounded-xl border border-border p-5 hover:border-[var(--school-accent)] focus-visible:outline focus-visible:outline-2">
                <Icon size={24} className="text-[var(--school-heading)]" aria-hidden="true" />
                <h3 className="font-semibold">{title}</h3>
                <p className="text-sm leading-relaxed text-muted-foreground">{description}</p>
                <span className="mt-auto flex items-center gap-2 text-sm font-medium text-[var(--school-heading)]">Aceder <ArrowRight size={16} aria-hidden="true" /></span>
              </Link>
            ))}
          </div>
        </section>
        {offer.length > 0 && <section id="oferta" className="mt-12 scroll-mt-8">
          <h2 className="text-xl font-semibold text-[var(--school-heading)] sm:text-2xl">Oferta formativa</h2>
          <p className="mt-2 text-sm text-muted-foreground">Conheça os cursos e classes apresentados no processo de admissões.</p>
          <div className="mt-5 grid gap-3 sm:grid-cols-2">
            {offer.map((course, i) => <div key={i} className="flex gap-3 rounded-xl border border-border p-5"><BookOpen className="h-5 w-5 shrink-0 text-[var(--school-heading)]" aria-hidden="true" /><div><h3 className="font-semibold">{course.name}</h3><p className="mt-1 text-sm text-muted-foreground">{course.classes.join(" · ")}</p></div></div>)}
          </div>
        </section>}
        {photos.length > 0 && <section id="galeria" className="mt-12 scroll-mt-8">
          <h2 className="text-xl font-semibold text-[var(--school-heading)] sm:text-2xl">Galeria de fotografias</h2>
          <div className="mt-5 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {photos.map((photo,i) => <figure key={photo.file} className="overflow-hidden rounded-xl border border-border"><img src={photo.url} alt={photo.caption || "Fotografia da escola " + (i+1)} loading="lazy" decoding="async" referrerPolicy="no-referrer" className="aspect-[4/3] w-full object-cover" />{photo.caption && <figcaption className="p-3 text-sm text-muted-foreground">{photo.caption}</figcaption>}</figure>)}
          </div>
        </section>}
        {content.news.length > 0 && <section id="noticias" className="mt-12 scroll-mt-8">
          <h2 className="text-xl font-semibold text-[var(--school-heading)] sm:text-2xl">Notícias e comunicados</h2>
          <div className="mt-5 grid gap-4 sm:grid-cols-2">{content.news.map((item,i) => <article key={i} className="min-w-0 rounded-xl border border-border p-5"><h3 className="break-words font-semibold text-[var(--school-heading)]">{item.title}</h3><p className="mt-3 whitespace-pre-line break-words text-sm leading-relaxed text-muted-foreground">{item.body}</p></article>)}</div>
        </section>}
        {whatsapp && <section id="contactos" className="mt-12 flex flex-wrap items-center justify-between gap-4 rounded-xl border border-border p-6">
          <div><h2 className="text-xl font-semibold text-[var(--school-heading)]">Contactos</h2><p className="mt-1 text-sm text-muted-foreground">Fale com a secretaria pelo WhatsApp.</p></div>
          <a href={whatsapp} target="_blank" rel="noopener noreferrer" className={secondary}><MessageCircle size={16} aria-hidden="true" /> Contactar secretaria</a>
        </section>}
      </main>
      <footer className="border-t border-border bg-[var(--school-footer)] text-[var(--school-footer-fg)]">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3 px-5 py-6 text-sm sm:px-8"><span>{school.nome}</span><span>Tecnologia <strong>KLASSE</strong></span></div>
      </footer>
    </div>
  );
}
