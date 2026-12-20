import { rgb } from "pdf-lib";
import { createInstitutionalPdf } from "@/lib/pdf/documentTemplate";
import { buildPublishedPdfGrid } from "./published-pdf-grid";
import { lerTerritorioEscola } from "@/lib/documentos/escolaTerritorio.server";

type SupabaseLike = any;

export class HorarioPdfError extends Error {
  constructor(message: string, readonly status: number) { super(message); }
}
const unavailable = () => new HorarioPdfError("Não foi possível consultar o horário. Tente novamente.", 503);

type TurmaRow = {
  id: string;
  escola_id: string;
  nome: string | null;
  turma_codigo?: string | null;
  sala: string | null;
  turno: string | null;
  ano_letivo: number | null;
  curso_id: string | null;
  classe_id: string | null;
};

type SlotRow = {
  id: string;
  dia_semana: number | null;
  inicio: string | null;
  fim: string | null;
};

function sanitizeFilename(value: string) {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-zA-Z0-9._-]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 80) || "horario";
}

async function resolvePublishedVersionId(
  supabase: SupabaseLike,
  escolaId: string,
  turmaId: string,
  requestedVersionId?: string | null
) {
  // Versão pedida explicitamente só é aceite se for publicada desta turma
  // nesta escola; rascunho, outra turma ou outra escola são recusados sem
  // revelar qual dos casos é.
  let query = supabase
    .from("horario_versoes")
    .select("id")
    .eq("escola_id", escolaId)
    .eq("turma_id", turmaId)
    .eq("status", "publicada");
  if (requestedVersionId) query = query.eq("id", requestedVersionId);
  const { data, error } = await query
    .order("publicado_em", { ascending: false })
    .order("id", { ascending: false })
    .limit(1)
    .maybeSingle();

  if (error) throw unavailable();
  if (!data?.id) {
    throw new HorarioPdfError(
      requestedVersionId
        ? "A versão indicada não é o horário publicado desta turma."
        : "Esta turma ainda não tem horário publicado.",
      409,
    );
  }
  return data.id;
}

async function readAllExact(supabase: SupabaseLike, table: string, columns: string, apply: (q: any) => any) {
  const rows: any[] = [];
  let expected: number | null = null;
  for (let from = 0; ; from += 500) {
    const { data, error, count } = await apply(
      supabase.from(table).select(columns, { count: "exact" }),
    ).order("id", { ascending: true }).range(from, from + 499);
    if (error || !data || count === null) throw unavailable();
    if (expected === null) expected = count;
    if (count !== expected) throw unavailable();
    rows.push(...data);
    if (rows.length >= (expected as number)) break;
    if (data.length === 0) throw unavailable();
  }
  if (rows.length !== expected) throw unavailable();
  return rows;
}

function disciplinaLabel(nome?: string | null) {
  const value = String(nome ?? "").trim();
  return value.slice(0, 3).toUpperCase() || "DISC";
}

/**
 * Abreviaturas únicas a partir do nome canónico da disciplina:
 * 3 letras, estendidas só quando duas disciplinas colidem
 * (ex.: Física/Filosofia). Nunca inventa sigla fora do nome.
 */
export function abreviaturasDisciplinas(nomes: readonly string[]) {
  const limpo = (nome: string) => nome.replace(/[^\p{L}\p{N}]/gu, "").toUpperCase();
  const resultado = new Map<string, string>();
  const usadas = new Set<string>();
  for (const nome of [...nomes].sort((a, b) => a.localeCompare(b, "pt"))) {
    const base = limpo(nome) || "DISC";
    let tamanho = Math.min(3, base.length);
    let sigla = base.slice(0, tamanho);
    while (usadas.has(sigla) && tamanho < base.length) {
      tamanho += 1;
      sigla = base.slice(0, tamanho);
    }
    if (usadas.has(sigla)) sigla = `${sigla}${resultado.size + 1}`;
    usadas.add(sigla);
    resultado.set(nome, sigla);
  }
  return resultado;
}

/** Nome curto legível na célula: primeiro + último nome. */
export function nomeCurtoProfessor(nome?: string | null) {
  const partes = String(nome ?? "").trim().split(/\s+/).filter(Boolean);
  if (partes.length <= 2) return partes.join(" ");
  return `${partes[0]} ${partes[partes.length - 1]}`;
}

export async function renderHorarioTurmaPdfBuffer({
  supabase,
  escolaId,
  turmaId,
  versaoId,
  anoLetivoId,
}: {
  supabase: SupabaseLike;
  escolaId: string;
  turmaId: string;
  versaoId?: string | null;
  anoLetivoId?: string | null;
}) {
  const { data: turma, error: turmaError } = await supabase
    .from("turmas")
    .select("id, escola_id, nome, turma_codigo, sala, turno, ano_letivo, ano_letivo_id, curso_id, classe_id")
    .eq("id", turmaId)
    .eq("escola_id", escolaId)
    .maybeSingle();

  if (turmaError) throw unavailable();
  if (!turma) throw new HorarioPdfError("Turma não encontrada", 404);
  if (anoLetivoId && (turma as any).ano_letivo_id !== anoLetivoId) {
    throw new HorarioPdfError("O ano lectivo indicado não corresponde a esta turma.", 409);
  }

  const effectiveVersionId = await resolvePublishedVersionId(supabase, escolaId, turmaId, versaoId);

  const [escolaRes, cursoRes, classeRes, quadroRes, territorio] = await Promise.all([
    supabase.from("escolas").select("nome").eq("id", escolaId).maybeSingle(),
    (turma as TurmaRow).curso_id
      ? supabase.from("cursos").select("nome").eq("id", (turma as TurmaRow).curso_id).eq("escola_id", escolaId).maybeSingle()
      : Promise.resolve({ data: null, error: null }),
    (turma as TurmaRow).classe_id
      ? supabase.from("classes").select("nome").eq("id", (turma as TurmaRow).classe_id).eq("escola_id", escolaId).maybeSingle()
      : Promise.resolve({ data: null, error: null }),
    readAllExact(supabase, "quadro_horarios", "id, slot_id, disciplina_id, professor_id, sala_id, aula_conjunta_turma_id", (q) =>
      q.eq("escola_id", escolaId).eq("turma_id", turmaId).eq("versao_id", effectiveVersionId)),
    lerTerritorioEscola(supabase, escolaId),
  ]);

  if (escolaRes.error || cursoRes.error || classeRes.error) throw unavailable();

  const quadroItems = quadroRes as {slot_id:string;disciplina_id:string;professor_id?:string|null;sala_id?:string|null;aula_conjunta_turma_id?:string|null}[];
  if (quadroItems.length === 0) throw new HorarioPdfError("Esta turma ainda não tem horário publicado.", 409);
  const slotIds = [...new Set(quadroItems.map(item => item.slot_id))];
  // A retired time is still authoritative where this version refers to its ID.
  const slots = (await readAllExact(supabase, "horario_slots", "id, dia_semana, inicio, fim", (q) =>
    q.eq("escola_id", escolaId).in("id", slotIds))) as SlotRow[];

  const disciplinaIds = Array.from(new Set(quadroItems.map((item: any) => item.disciplina_id).filter(Boolean))) as string[];
  const disciplinas = disciplinaIds.length
    ? await readAllExact(supabase, "disciplinas_catalogo", "id, nome", (q) =>
        q.eq("escola_id", escolaId).in("id", disciplinaIds))
    : [];

  const nomeDisciplinaById = new Map<string, string>();
  for (const disciplina of disciplinas ?? []) {
    const nome = String(disciplina.nome ?? "").trim();
    if (nome) nomeDisciplinaById.set(String(disciplina.id), nome);
  }
  const abreviaturaPorNome = abreviaturasDisciplinas([...new Set(nomeDisciplinaById.values())]);
  const disciplinaById = new Map<string, string>();
  for (const [id, nome] of nomeDisciplinaById) {
    disciplinaById.set(id, abreviaturaPorNome.get(nome) ?? disciplinaLabel(nome));
  }
  // Legenda: só disciplinas presentes neste horário publicado.
  const legenda = [...abreviaturaPorNome.entries()]
    .map(([nome, sigla]) => ({ sigla, nome }))
    .sort((a, b) => a.sigla.localeCompare(b.sigla, "pt"));

  // Professor/sala por aula, quando registados; ausência omite,
  // nunca inventa. Falha de leitura destes nomes não derruba o
  // horário publicado: a célula sai só com a disciplina.
  const professorNomeById = new Map<string, string>();
  const salaNomeById = new Map<string, string>();
  try {
    const professorIds = [...new Set(quadroItems.map((i) => i.professor_id).filter(Boolean))] as string[];
    if (professorIds.length) {
      const { data: professores } = await supabase
        .from("professores").select("id, profile_id").eq("escola_id", escolaId).in("id", professorIds);
      const profileByProfessor = new Map<string, string>();
      for (const prof of professores ?? []) {
        if (prof.profile_id) profileByProfessor.set(String(prof.id), String(prof.profile_id));
      }
      const userIds = [...new Set([...profileByProfessor.values(), ...professorIds])];
      const { data: profiles } = await supabase
        .from("profiles").select("user_id, nome").in("user_id", userIds);
      const nomeByUser = new Map<string, string>();
      for (const profile of profiles ?? []) {
        if (profile.nome) nomeByUser.set(String(profile.user_id), String(profile.nome));
      }
      for (const id of professorIds) {
        const nome = nomeByUser.get(profileByProfessor.get(id) ?? "") ?? nomeByUser.get(id);
        if (nome) professorNomeById.set(id, nome);
      }
    }
    const salaIds = [...new Set(quadroItems.map((i) => i.sala_id).filter(Boolean))] as string[];
    if (salaIds.length) {
      const { data: salas } = await supabase
        .from("salas").select("id, nome").eq("escola_id", escolaId).in("id", salaIds);
      for (const sala of salas ?? []) {
        if (sala.nome) salaNomeById.set(String(sala.id), String(sala.nome));
      }
    }
  } catch { /* nomes são enriquecimento; horário continua válido */ }

  const celulaBySlot = new Map<string, { disciplina: string; professor: string; sala: string; conjunta: boolean }>();
  for (const item of quadroItems) {
    celulaBySlot.set(item.slot_id, {
      disciplina: disciplinaById.get(item.disciplina_id) || "DISC",
      professor: item.professor_id ? nomeCurtoProfessor(professorNomeById.get(item.professor_id)) : "",
      sala: item.sala_id ? (salaNomeById.get(item.sala_id) ?? "") : "",
      conjunta: Boolean(item.aula_conjunta_turma_id),
    });
  }
  const professoresLegenda = [...new Set(professorNomeById.values())].sort((a, b) => a.localeCompare(b, "pt"));

  const grid = buildPublishedPdfGrid(slots, quadroItems, disciplinaById);

  const turmaRow = turma as TurmaRow;
  const turmaNome = turmaRow.turma_codigo || turmaRow.nome || "Turma";
  const contexto = [
    { rotulo: "Curso", valor: cursoRes.data?.nome ?? null },
    { rotulo: "Classe", valor: classeRes.data?.nome ?? null },
    { rotulo: "Turma", valor: turmaNome },
    { rotulo: "Turno", valor: turmaRow.turno },
    { rotulo: "Sala", valor: turmaRow.sala },
    { rotulo: "Ano lectivo", valor: turmaRow.ano_letivo ? String(turmaRow.ano_letivo) : null },
  ];

  // Geração no servidor com pdf-lib (mesmo mecanismo institucional do
  // extracto/lista nominal): o React-PDF renderToBuffer falha no
  // runtime do Worker (erro vazio em produção 2026-12-19T17:30Z,
  // 503) embora o mesmo documento renderize em Node. Cabeçalho
  // centrado e rodapé comum vêm do contrato partilhado.
  const buffer = await createInstitutionalPdf({
    title: "Horário da Turma",
    orientation: "landscape",
    school: { name: escolaRes.data?.nome ?? "" },
    cabecalho: {
      provinciaCodigo: territorio.provinciaCodigo,
      municipioCodigo: territorio.municipioCodigo,
      contexto,
      tutela: "ministerio",
      natureza: "oficial",
    },
    rodape: { documento: "Horário da Turma", natureza: "oficial" },
    content: async ({ page, pdfDoc, width, height, margin, contentStartY, font, boldFont }) => {
      const verde = rgb(0.1216, 0.4196, 0.2314);
      const linha = rgb(0.796, 0.835, 0.882);
      const texto = rgb(0.0588, 0.0902, 0.1647);
      const muted = rgb(0.3922, 0.4549, 0.5451);
      const tempoW = 92;
      const colW = (width - margin * 2 - tempoW) / grid.dias.length;
      // Reserva espaço para a legenda; se não couber, ela pagina
      // limpa para a página seguinte (cabeçalho compacto + rodapé
      // comuns tratam da continuação).
      const rowH = Math.min(38, Math.max(26, (contentStartY - 150) / (grid.tempos.length + 1)));
      let y = contentStartY;
      const centrado = (pg: any, x: number, w: number, label: string, baseline: number, size: number, fonte: any, color: any) => {
        let textoFit = label;
        while (textoFit.length > 1 && fonte.widthOfTextAtSize(textoFit, size) > w - 6) {
          textoFit = textoFit.slice(0, -2).trimEnd() + "…";
        }
        pg.drawText(textoFit, {
          x: x + Math.max(3, (w - fonte.widthOfTextAtSize(textoFit, size)) / 2),
          y: baseline, size, font: fonte, color,
        });
      };
      const cell = (x: number, w: number, label: string, header: boolean) => {
        page.drawRectangle({ x, y: y - rowH, width: w, height: rowH, borderColor: linha, borderWidth: 0.5, color: header ? verde : rgb(1, 1, 1) });
        centrado(page, x, w, label, y - rowH / 2 - (header ? 9 : 10) / 2 + 1, header ? 9 : 10, header ? boldFont : font, header ? rgb(1, 1, 1) : texto);
      };
      cell(margin, tempoW, "Tempo", true);
      grid.dias.forEach((dia, i) => cell(margin + tempoW + i * colW, colW, dia, true));
      y -= rowH;
      grid.tempos.forEach((tempo, r) => {
        cell(margin, tempoW, tempo, false);
        grid.dias.forEach((_, c) => {
          const x = margin + tempoW + c * colW;
          const slotId = grid.slotGrid[r]?.[c] ?? "";
          const aula = slotId ? celulaBySlot.get(slotId) : undefined;
          page.drawRectangle({ x, y: y - rowH, width: colW, height: rowH, borderColor: linha, borderWidth: 0.5, color: rgb(1, 1, 1) });
          if (!aula) return;
          const detalhe = [aula.professor, aula.sala ? `Sala ${aula.sala}` : "", aula.conjunta ? "Aula conjunta" : ""]
            .filter(Boolean).join(" · ");
          if (detalhe) {
            centrado(page, x, colW, aula.disciplina, y - rowH / 2 + 3, 10, boldFont, texto);
            centrado(page, x, colW, detalhe, y - rowH / 2 - 9, 6.5, font, muted);
          } else {
            centrado(page, x, colW, aula.disciplina, y - rowH / 2 - 4, 10, boldFont, texto);
          }
        });
        y -= rowH;
      });

      // Legenda das abreviaturas (só disciplinas presentes) e dos
      // professores com nome completo.
      const linhasLegenda: string[] = [];
      if (legenda.length) {
        linhasLegenda.push(`Legenda: ${legenda.map((l) => `${l.sigla} — ${l.nome}`).join("  ·  ")}`);
      }
      if (professoresLegenda.length) {
        linhasLegenda.push(`Professores: ${professoresLegenda.join("  ·  ")}`);
      }
      let pagina = page;
      let ly = y - 18;
      for (const linhaLegenda of linhasLegenda) {
        // Quebra por itens para não cortar nomes a meio.
        const itens = linhaLegenda.split("  ·  ");
        let actual = "";
        const desenhar = (textoLinha: string) => {
          if (ly < 64) {
            pagina = pdfDoc.addPage([width, height]);
            ly = height - 92;
          }
          pagina.drawText(textoLinha, { x: margin, y: ly, size: 8, font, color: muted });
          ly -= 12;
        };
        for (const item of itens) {
          const candidato = actual ? `${actual}  ·  ${item}` : item;
          if (font.widthOfTextAtSize(candidato, 8) <= width - margin * 2) {
            actual = candidato;
          } else {
            if (actual) desenhar(actual);
            actual = item;
          }
        }
        if (actual) desenhar(actual);
      }
    },
  });

  return {
    buffer: Buffer.from(buffer),
    filename: `Horario_${sanitizeFilename(turmaNome)}${turmaRow.sala ? `_Sala-${sanitizeFilename(turmaRow.sala)}` : ""}.pdf`,
  };
}
