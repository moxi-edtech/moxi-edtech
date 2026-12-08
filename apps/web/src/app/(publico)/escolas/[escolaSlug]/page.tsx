import { cache, type CSSProperties } from "react";
import { resolvePublicSchoolTheme } from "@/lib/school-public-theme";
import { readWebsiteContent, websiteGalleryPath } from "@/lib/school-website-content";
import { notFound } from "next/navigation";
import Link from "next/link";
import type { Metadata } from "next";
import { ArrowRight, BookOpen, ClipboardList, GraduationCap, LogIn, MessageCircle, School, Search, MapPin, Mail, Phone, Menu, CalendarDays } from "lucide-react";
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
  return school ? { title: school.nome + " | Portal da escola", description: "Conheça a instituição, a oferta formativa e os serviços de " + school.nome + "." } : { title: "Escola não encontrada" };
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
  const hasAbout = Boolean(content.mission || content.values || content.facilities);
  const cover = photos.find(photo => photo.file === content.coverFile);
  const hasContacts = Boolean(content.address || content.email || content.phone || whatsapp);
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
  const navigation = [
    { label: "Início", href: "#inicio" },
    { label: "O colégio", href: "#instituicao" },
    ...(offer.length ? [{ label: "Ensino", href: "#oferta" }] : []),
    ...(photos.length ? [{ label: "Vida escolar", href: "#galeria" }] : []),
    ...(content.news.length ? [{ label: "Notícias e eventos", href: "#noticias" }] : []),
    ...(hasContacts ? [{ label: "Contactos", href: "#contactos" }] : []),
    { label: "Serviços", href: "#servicos" },
  ];
  const sectionTitle = "text-2xl font-bold tracking-tight text-[var(--school-heading)] sm:text-3xl";
  const heroTitle = content.heroTitle || school.nome;
  return (
    <div className="min-h-screen bg-card text-foreground" style={brandStyle}>
      <a href="#inicio" className="sr-only focus:not-sr-only focus:absolute focus:z-50 focus:rounded-xl focus:bg-card focus:p-3">Saltar para o conteúdo</a>
      <header className="border-b border-border bg-card">
        <div className="mx-auto flex max-w-7xl items-center justify-between gap-3 px-5 py-4 sm:px-8">
          <Link href={"/escolas/" + encodeURIComponent(escolaSlug)} className="flex min-w-0 items-center gap-3">
            <span className="flex h-12 w-12 shrink-0 items-center justify-center overflow-hidden rounded-xl bg-card">
              {logo ? <img src={logo} alt="" className="h-full w-full object-contain" referrerPolicy="no-referrer" /> : <School className="h-7 w-7 text-[var(--school-heading)]" aria-hidden="true" />}
            </span>
            <span className="min-w-0 break-words text-sm font-bold sm:text-base">{school.nome}</span>
          </Link>
          <nav aria-label="Navegação principal" className="hidden flex-wrap items-center justify-end gap-x-5 gap-y-2 text-sm font-medium lg:flex">
            {navigation.map(item => <a key={item.href} href={item.href} className="hover:underline">{item.label}</a>)}
            <Link href="/redirect" prefetch={false} className="inline-flex items-center gap-2 rounded-xl border border-border px-3 py-2 text-[var(--school-heading)]"><LogIn size={16} aria-hidden="true" /> Área reservada</Link>
          </nav>
          <details className="relative shrink-0 lg:hidden">
            <summary className="flex cursor-pointer list-none items-center gap-2 rounded-xl border border-border px-3 py-2 text-sm font-medium"><Menu size={18} aria-hidden="true" /> Menu</summary>
            <nav aria-label="Navegação móvel" className="absolute right-0 top-full z-20 mt-2 grid w-56 max-w-[calc(100vw-2.5rem)] gap-1 rounded-xl border border-border bg-card p-2 shadow-sm">
              {navigation.map(item => <a key={item.href} href={item.href} className="rounded-xl px-3 py-2 text-sm hover:bg-muted">{item.label}</a>)}
              <Link href="/redirect" prefetch={false} className="rounded-xl px-3 py-2 text-sm font-medium">Área reservada</Link>
            </nav>
          </details>
        </div>
      </header>
      <main id="inicio">
        <section className="bg-[var(--school-primary)] text-[var(--school-primary-fg)]">
          <div className={"mx-auto grid max-w-7xl items-stretch " + (cover ? "lg:grid-cols-[1fr_1.1fr]" : "md:grid-cols-[1fr_auto]")}>
            <div className="flex min-w-0 flex-col justify-center px-5 py-14 sm:px-8 sm:py-24 lg:py-28">
              <span className="mb-5 h-1 w-14 rounded-full bg-[var(--school-accent)]" />
              <p className="mb-4 text-sm font-semibold uppercase tracking-widest">Website institucional</p>
              <h1 className="break-words text-4xl font-bold leading-tight tracking-tight sm:text-5xl lg:text-6xl">{heroTitle}</h1>
              {content.heroTitle && <p className="mt-3 text-lg font-medium">{school.nome}</p>}
              <p className="mt-5 max-w-xl whitespace-pre-line break-words text-base leading-relaxed sm:text-lg">{content.heroIntro || "Conheça a nossa escola, a oferta formativa e a vida escolar."}</p>
              <div className="mt-8 flex flex-wrap items-center gap-3">
                <a href="#instituicao" className={primary}>Conheça o colégio <ArrowRight size={16} aria-hidden="true" /></a>
                <a href="#servicos" className="inline-flex min-h-12 items-center rounded-xl border border-current px-5 py-3 text-sm font-medium">Serviços escolares</a>
              </div>
            </div>
            {cover ? <figure className="relative min-w-0"><img src={cover.url} alt={cover.caption || "Fotografia da escola"} fetchPriority="high" decoding="async" referrerPolicy="no-referrer" className="aspect-[16/10] h-full max-h-[640px] w-full object-cover lg:aspect-auto" /></figure> : <div className="hidden items-center justify-center px-12 md:flex">{logo ? <div className="rounded-xl bg-card p-8"><img src={logo} alt="" referrerPolicy="no-referrer" className="h-36 w-36 object-contain lg:h-48 lg:w-48" /></div> : <School size={112} strokeWidth={1} aria-hidden="true" />}</div>}
          </div>
        </section>
        <div className="mx-auto max-w-7xl space-y-16 px-5 py-12 sm:px-8 sm:py-20">
          <section id="instituicao" className="scroll-mt-8 border-b border-border pb-10">
            <p className="text-xs font-semibold uppercase tracking-widest text-muted-foreground">A instituição</p>
            <h2 className={"mt-3 " + sectionTitle}>{school.nome}</h2>
            {content.about ? <p className="mt-5 max-w-3xl whitespace-pre-line break-words text-base leading-relaxed text-foreground">{content.about}</p> : <p className="mt-4 max-w-3xl text-base leading-relaxed text-muted-foreground">{offer.length ? "Explore os cursos e classes da nossa oferta formativa." : "Encontre aqui os serviços escolares e as informações disponibilizadas pela instituição."}</p>}
          </section>
          {hasAbout && <section id="sobre" className="scroll-mt-8">
            <h2 className={sectionTitle}>O nosso colégio</h2>
            <div className="mt-6 grid gap-4 md:grid-cols-2">{([["Missão",content.mission],["Valores",content.values],["Instalações e vida escolar",content.facilities]] as const).filter(([,value]) => value).map(([title,value]) => <article key={title} className="min-w-0 rounded-xl bg-muted p-6"><h3 className="text-lg font-semibold text-[var(--school-heading)]">{title}</h3><p className="mt-3 whitespace-pre-line break-words text-sm leading-relaxed">{value}</p></article>)}</div>
          </section>}
          {offer.length > 0 && <section id="oferta" className="scroll-mt-8">
            <p className="text-xs font-semibold uppercase tracking-widest text-muted-foreground">Ensino</p>
            <h2 className={"mt-2 " + sectionTitle}>Oferta formativa</h2>
            <div className="mt-6 grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
              {offer.map((course, i) => <article key={i} className="min-w-0 overflow-hidden rounded-xl border border-border"><div className="flex min-h-24 items-center bg-[var(--school-primary)] p-5 text-[var(--school-primary-fg)]"><BookOpen size={34} strokeWidth={1.5} aria-hidden="true" /></div><div className="p-5"><h3 className="break-words text-lg font-semibold">{course.name}</h3><p className="mt-2 break-words text-sm text-muted-foreground">{course.classes.join(" · ")}</p></div></article>)}
            </div>
          </section>}
          {photos.length > 0 && <section id="galeria" className="scroll-mt-8">
            <p className="text-xs font-semibold uppercase tracking-widest text-muted-foreground">Vida escolar</p>
            <h2 className={"mt-2 " + sectionTitle}>A escola em imagens</h2>
            <div className="mt-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {photos.map((photo,i) => <figure key={photo.file} className="overflow-hidden rounded-xl bg-muted"><img src={photo.url} alt={photo.caption || "Fotografia da escola " + (i+1)} loading="lazy" decoding="async" referrerPolicy="no-referrer" className="aspect-[4/3] w-full object-cover" />{photo.caption && <figcaption className="break-words p-3 text-sm text-muted-foreground">{photo.caption}</figcaption>}</figure>)}
            </div>
          </section>}
          {content.news.length > 0 && <section id="noticias" className="scroll-mt-8">
            <h2 className={sectionTitle}>Notícias e eventos</h2>
            <div className="mt-6 grid gap-5 sm:grid-cols-2">{content.news.map((item,i) => <article key={i} className="min-w-0 rounded-xl border border-border p-6"><span className="inline-flex items-center gap-2 text-xs font-medium text-muted-foreground">{item.kind === "event" ? <CalendarDays size={16} aria-hidden="true" /> : <BookOpen size={16} aria-hidden="true" />}{item.kind === "event" ? "Evento" : "Notícia ou comunicado"}</span><h3 className="mt-4 break-words text-lg font-semibold text-[var(--school-heading)]">{item.title}</h3><p className="mt-3 whitespace-pre-line break-words text-sm leading-relaxed text-muted-foreground">{item.body}</p></article>)}</div>
          </section>}
          {hasContacts && <section id="contactos" className="scroll-mt-8">
            <h2 className={sectionTitle}>Contactos e localização</h2>
            <div className="mt-6 grid gap-4 rounded-xl bg-muted p-6 sm:grid-cols-2">
              {content.address && <div className="min-w-0"><div className="flex items-center gap-2 font-semibold"><MapPin size={18} aria-hidden="true" /> Morada</div><p className="mt-2 whitespace-pre-line break-words text-sm">{content.address}</p><a className="mt-2 inline-block text-sm underline" href={"https://www.google.com/maps/search/?api=1&query="+encodeURIComponent(school.nome+", "+content.address)} target="_blank" rel="noopener noreferrer">Ver localização no mapa</a></div>}
              {content.email && <div className="min-w-0"><div className="flex items-center gap-2 font-semibold"><Mail size={18} aria-hidden="true" /> E-mail</div><a className="mt-2 block break-all text-sm underline" href={"mailto:"+content.email}>{content.email}</a></div>}
              {content.phone && <div><div className="flex items-center gap-2 font-semibold"><Phone size={18} aria-hidden="true" /> Telefone</div><a className="mt-2 block text-sm underline" href={"tel:"+content.phone.replace(/[^+0-9]/g, "")}>{content.phone}</a></div>}
              {whatsapp && <div><a href={whatsapp} target="_blank" rel="noopener noreferrer" className={secondary}><MessageCircle size={16} aria-hidden="true" /> Contactar secretaria</a></div>}
            </div>
          </section>}
          <section id="servicos" className="scroll-mt-8 border-t border-border pt-10">
            <p className="text-xs font-semibold uppercase tracking-widest text-muted-foreground">Serviços digitais</p>
            <h2 className={"mt-2 " + sectionTitle}>Serviços escolares</h2>
            <div className="mt-6 grid gap-3 md:grid-cols-3">
              {[
                { title: "Admissões", description: "Inicie a sua candidatura à escola.", icon: ClipboardList, href: application },
                { title: "Consultar candidatura", description: "Acompanhe o estado do seu processo.", icon: Search, href: admission + "/consultar" },
                { title: "Área reservada", description: "Alunos, professores e funcionários.", icon: GraduationCap, href: "/redirect" },
              ].map(({ title, description, icon: Icon, href }) => <Link key={title} href={href} prefetch={false} className="flex items-center gap-3 rounded-xl border border-border p-4 hover:border-[var(--school-accent)]"><Icon size={22} className="shrink-0 text-[var(--school-heading)]" aria-hidden="true" /><div className="min-w-0 flex-1"><h3 className="font-semibold">{title}</h3><p className="mt-1 text-sm text-muted-foreground">{description}</p></div><ArrowRight size={16} className="shrink-0" aria-hidden="true" /></Link>)}
            </div>
          </section>
        </div>
      </main>
      <footer className="bg-[var(--school-footer)] text-[var(--school-footer-fg)]">
        <div className="mx-auto max-w-7xl px-5 py-10 sm:px-8"><div className="flex flex-wrap justify-between gap-6"><div><p className="text-lg font-semibold">{school.nome}</p>{content.address && <p className="mt-2 max-w-md break-words text-sm">{content.address}</p>}</div><nav aria-label="Rodapé" className="flex flex-wrap gap-4 text-sm">{navigation.filter(item => item.href !== "#inicio").map(item => <a key={item.href} href={item.href} className="hover:underline">{item.label}</a>)}</nav></div><div className="mt-8 flex flex-wrap items-center justify-between gap-3 border-t border-current pt-5 text-xs"><span>{school.nome}</span><span>Powered by <strong>KLASSE</strong></span></div></div>
      </footer>
    </div>
  );
}
