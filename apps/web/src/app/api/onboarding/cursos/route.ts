import { NextResponse } from "next/server";
import { supabaseRouteClient } from "@/lib/supabaseServer";
import { catalogCourseIdSchema } from "@/lib/crm/onboarding-courses";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const id = new URL(request.url).searchParams.get("curso");
  if (id !== null && !catalogCourseIdSchema.safeParse(id).success) {
    return NextResponse.json({ error: "Curso inválido." }, { status: 400 });
  }
  const db = await supabaseRouteClient();
  if (id === null) {
    const { data, error } = await db.from("curriculum_presets").select("id, name").order("name").limit(150);
    if (error) return NextResponse.json({ error: "Não foi possível carregar os cursos." }, { status: 503 });
    return NextResponse.json({ cursos: data ?? [] });
  }
  const [preset, subjects] = await Promise.all([
    db.from("curriculum_presets").select("id, name").eq("id", id).maybeSingle(),
    db.from("curriculum_preset_subjects").select("grade_level, name").eq("preset_id", id).eq("is_active", true).order("name").limit(750),
  ]);
  if (preset.error || subjects.error) return NextResponse.json({ error: "Não foi possível carregar as disciplinas." }, { status: 503 });
  if (!preset.data) return NextResponse.json({ error: "Curso não encontrado." }, { status: 404 });
  const groups = new Map<string, Set<string>>();
  for (const row of subjects.data ?? []) {
    const grade = row.grade_level?.trim();
    const name = row.name?.trim();
    if (!grade || !name) continue;
    if (!groups.has(grade)) groups.set(grade, new Set());
    groups.get(grade)?.add(name);
  }
  const collator = new Intl.Collator("pt", { numeric: true });
  const classes = [...groups].sort(([left], [right]) => {
    if (left === "Pré-Escolar") return right === left ? 0 : -1;
    if (right === "Pré-Escolar") return 1;
    return collator.compare(left, right);
  }).map(([classe, items]) => ({ classe, disciplinas: [...items].sort(collator.compare) }));
  return NextResponse.json({ curso: { nome: preset.data.name, preset_id: preset.data.id, classes } });
}
