import { onboardingCoursesSchema } from "@/lib/crm/onboarding-courses";
import { missingCourseSchema } from "@/lib/crm/missing-course";
import { schoolContactsSchema } from "@/lib/crm/school-contacts";
import { NextResponse } from "next/server";
import { supabaseRouteClient } from "@/lib/supabaseServer";
import { parseQuoteStudents, premiumMonthlyQuote } from "../../../../../../packages/commercial-pricing.mjs";
import { validarTerritorioEscola } from "@/lib/documentos/escolaTerritorio";

export const dynamic = "force-dynamic";

const TRACKING_ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";

function createTrackingToken(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(12));
  const code = Array.from(bytes, (byte) => TRACKING_ALPHABET.charAt(byte & 31)).join("");
  return `${code.slice(0, 4)}-${code.slice(4, 8)}-${code.slice(8)}`;
}

type PublicOnboardingPayload = {
  escola_nome?: string;
  escola_nif?: string;
  escola_abrev?: string;
  escola_codigo?: string;
  escola_morada?: string;
  escola_municipio?: string;
  escola_provincia?: string;
  escola_provincia_codigo?: string;
  escola_municipio_codigo?: string;
  escola_tel?: string;
  escola_email?: string;
  director_nome?: string;
  director_tel?: string;
  ano_letivo?: string;
  curso_personalizado?: unknown;
  cursos_curriculares?: unknown;
  classes?: unknown;
  turnos?: unknown;
  faixa_propina?: string;
  total_alunos?: string | number;
  plano_interesse?: string;
  utilizadores?: {
    contactos_primeiro_acesso?: unknown;
    principal?: {
      nome?: string;
      tel?: string;
      nivel_exp?: string;
    };
  };
  parceiro_ref?: string;
};

const VALID_PLANS = new Set(["essencial", "profissional", "premium"]);

function text(value: unknown, max = 240) {
  return typeof value === "string" ? value.trim().slice(0, max) : "";
}

function integer(value: unknown, fallback: number, options?: { min?: number; max?: number }) {
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) return fallback;
  const min = options?.min ?? Number.MIN_SAFE_INTEGER;
  const max = options?.max ?? Number.MAX_SAFE_INTEGER;
  return Math.min(max, Math.max(min, Math.round(parsed)));
}

function planLabel(plan: string) {
  if (plan === "profissional") return "Profissional";
  if (plan === "premium") return "Premium";
  return "Essencial";
}

function normalizeClasses(classes: unknown) {
  return Array.isArray(classes) ? classes : [];
}

function normalizeTurnos(turnos: unknown) {
  return Array.isArray(turnos) ? turnos : [];
}

function inferNiveisEnsino(classes: unknown[]) {
  const activeClasses = classes.filter((item) => {
    if (!item || typeof item !== "object") return false;
    return (item as { activa?: unknown }).activa !== false;
  });
  const niveis = new Set<string>();
  for (const item of activeClasses) {
    const nivel = String((item as { nivel?: unknown }).nivel ?? "").toUpperCase();
    const id = String((item as { id?: unknown }).id ?? "");
    if (nivel === "EP") niveis.add("primario");
    if (nivel === "ESG") {
      const numericId = Number(id);
      if (numericId >= 7 && numericId <= 9) niveis.add("ciclo1");
      if (numericId >= 10) niveis.add("puniv");
    }
  }
  return Array.from(niveis);
}

export async function POST(request: Request) {
  try {
    const body = (await request.json().catch(() => null)) as PublicOnboardingPayload | null;
    if (!body) {
      return NextResponse.json({ ok: false, error: "Payload inválido." }, { status: 400 });
    }

    const courses = onboardingCoursesSchema.safeParse(body.cursos_curriculares ?? []);
    if (!courses.success || new TextEncoder().encode(JSON.stringify(courses.data)).length > 150000) {
      return NextResponse.json({ ok: false, error: "Confere os cursos e as disciplinas por classe." }, { status: 400 });
    }
    const course = missingCourseSchema.nullish().safeParse(body.curso_personalizado);
    if (!course.success || (course.data && new TextEncoder().encode(JSON.stringify(course.data)).length > 32000)) {
      return NextResponse.json({ ok: false, error: "Confere o curso e a lista de disciplinas por classe." }, { status: 400 });
    }
    const contacts = schoolContactsSchema.safeParse(body.utilizadores?.contactos_primeiro_acesso ?? []);
    if (!contacts.success) return NextResponse.json({ok:false,error:"Confira os contactos para os primeiros acessos."},{status:400});
    const year = text(body.ano_letivo, 16) || String(new Date().getFullYear());
    if (!/^\d{4}$/.test(year) || Number(year)<2000 || Number(year)>2100) return NextResponse.json({ok:false,error:"Ano lectivo inválido."},{status:400});
    const escolaNome = text(body.escola_nome);
    const escolaNif = text(body.escola_nif, 32);
    const planoInteresse = VALID_PLANS.has(text(body.plano_interesse, 32))
      ? text(body.plano_interesse, 32)
      : "";
    const totalAlunos = integer(body.total_alunos, 0, { min: 0 });
    const trialDays = 15;
    const taxaAtivacao = 50000;
    const premiumStudents = parseQuoteStudents(body.total_alunos);
    if (planoInteresse === "premium" && premiumStudents === null) {
      return NextResponse.json({ ok: false, error: "Número de alunos inválido para o plano Premium." }, { status: 400 });
    }
    const mensalidadeKz = planoInteresse === "premium" && premiumStudents !== null
      ? premiumMonthlyQuote(premiumStudents)
      : 0;

    if (!escolaNome) {
      return NextResponse.json({ ok: false, error: "Nome da escola é obrigatório." }, { status: 400 });
    }
    if (!escolaNif) {
      return NextResponse.json({ ok: false, error: "NIF da escola é obrigatório." }, { status: 400 });
    }
    if (!planoInteresse) {
      return NextResponse.json({ ok: false, error: "Plano de interesse é obrigatório." }, { status: 400 });
    }

    const classes = normalizeClasses(body.classes);
    const turnos = normalizeTurnos(body.turnos);
    const parceiroRef = text(body.parceiro_ref, 32).toUpperCase();
    const principal = body.utilizadores?.principal ?? {};

    const financeiro = {
      total_alunos: String(totalAlunos || ""),
      plano_interesse: planoInteresse,
      plano_interesse_label: planLabel(planoInteresse),
      origem_campanha: parceiroRef ? "influencer_escola_moderna" : "onboarding_publico",
      onboarding_source: "public_form",
      influencer_codigo: parceiroRef || null,
      trial_days: trialDays,
      taxa_ativacao: taxaAtivacao,
      mensalidade_kz: mensalidadeKz,
      commercial_status: "rascunho",
      curriculum_preset: null,
    };

    // Send the token only after the public insert succeeds. Public callers do not need SELECT.
    const trackingToken = createTrackingToken();
    const supabase = await supabaseRouteClient();
    const presetIds = [...new Set(courses.data.flatMap(item => item.preset_id ? [item.preset_id] : []))];
    if (presetIds.length) {
      const { data: catalog, error: catalogError } = await supabase
        .from("curriculum_presets").select("id, name").in("id", presetIds);
      if (catalogError) return NextResponse.json({ ok: false, error: "Não foi possível confirmar o catálogo. Tenta novamente." }, { status: 503 });
      const names = new Map((catalog ?? []).map(item => [item.id, item.name]));
      for (const item of courses.data) {
        if (!item.preset_id) continue;
        const name = names.get(item.preset_id);
        if (!name) return NextResponse.json({ ok: false, error: "Um dos cursos não está no catálogo. Confere a lista." }, { status: 400 });
        item.nome = name;
      }
    }
    // Território canónico Lei 8/25: códigos validados, nomes derivados
    // do catálogo — nunca "Luanda" por omissão nem texto livre.
    const territorio = validarTerritorioEscola({
      provinciaCodigo: body.escola_provincia_codigo,
      municipioCodigo: body.escola_municipio_codigo,
    });
    if (!territorio.ok || !territorio.territorio.provinciaCodigo || !territorio.territorio.municipioCodigo) {
      return NextResponse.json({ ok: false, error: "Seleccione a província e o município da escola." }, { status: 400 });
    }
    const insertOnboarding = (comCodigos: boolean) => supabase.from("onboarding_requests").insert({
      tracking_token: trackingToken,
      ...(course.data ? { curso_personalizado: course.data } : {}),
      ...(courses.data.length ? { cursos_curriculares: courses.data } : {}),
      escola_nome: escolaNome,
      escola_nif: escolaNif,
      escola_abrev: text(body.escola_abrev, 32),
      escola_codigo: text(body.escola_codigo, 64),
      escola_morada: text(body.escola_morada, 320),
      escola_municipio: territorio.territorio.municipio,
      escola_provincia: territorio.territorio.provincia,
      ...(comCodigos ? {
        escola_provincia_codigo: territorio.territorio.provinciaCodigo,
        escola_municipio_codigo: territorio.territorio.municipioCodigo,
      } : {}),
      escola_tel: text(body.escola_tel, 64),
      escola_email: text(body.escola_email, 160),
      director_nome: text(body.director_nome, 160),
      director_tel: text(body.director_tel, 64),
      ano_letivo: year,
      classes: classes as any,
      turnos: turnos as any,
      faixa_propina: text(body.faixa_propina, 64),
      financeiro: financeiro as any,
      utilizadores: {
        contactos_primeiro_acesso: contacts.data,
        principal: {
          nome: text(principal.nome),
          tel: text(principal.tel, 64),
          nivel_exp: text(principal.nivel_exp, 80),
        },
      } as any,
      status: "pendente",
      notas_admin: `Pedido criado pelo formulário público de onboarding${parceiroRef ? ` com referência ${parceiroRef}` : ""}.`,
      curriculum_preset: null,
      niveis_ensino: inferNiveisEnsino(classes) as any,
      // Contacts are requests for access, not authorization to create accounts.
      contacto_secretaria: null,
      contacto_financeiro: null,
      contacto_pedagogico: null,
    } as any);
    // Pré-SQL as colunas de código ainda não existem: regista nomes
    // canónicos validados e os códigos entram com o candidato aplicado.
    let { error } = await insertOnboarding(true);
    if (error && /escola_(provincia|municipio)_codigo/.test(error.message ?? "")) {
      ({ error } = await insertOnboarding(false));
    }

    if (error) {
      console.error("public onboarding submit failed", error);
      return NextResponse.json({ ok: false, error: "Falha ao registar o pedido de onboarding." }, { status: 500 });
    }

    return NextResponse.json({ ok: true, tracking_token: trackingToken }, {
      headers: { "Cache-Control": "no-store" },
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Erro interno.";
    return NextResponse.json({ ok: false, error: message }, { status: 500 });
  }
}
