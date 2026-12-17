import { resolvePeriodComponents } from "./avaliacao-utils";

export type EffectiveComponent = { code: string; peso: number };
export type EffectivePeriod = { periodo: number; componentes: EffectiveComponent[] };
export type EffectiveOffer = {
  id: string; turmaId: string; turma: string; cursoId: string; curso: string;
  classeId: string; classe: string; disciplina: string; published: boolean;
  snapshot: unknown; periodos: number[] | null; escalas: number[];
  instrumentos?: string[];
};
export type EffectiveGroup = {
  key: string; curso: string; classe: string; tipo: string;
  estado: "em_utilizacao" | "regra_anterior" | "por_configurar";
  periods: EffectivePeriod[]; escalas: number[]; instrumentos: string[];
  turmas: { id: string; nome: string }[]; ofertas: number;
  disciplinas: string[];
};
function object(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
}
function components(value: unknown): EffectiveComponent[] {
  const raw = Array.isArray(value) ? value : object(value).componentes;
  if (!Array.isArray(raw)) return [];
  if (raw.some(c => !c || typeof c !== "object" || Array.isArray(c))) return [];
  const parsed = raw.filter(c => c.ativo !== false);
  if (parsed.some(c => typeof c.code !== "string" || !c.code.trim() || typeof c.peso !== "number" || !Number.isFinite(c.peso) || c.peso <= 0 || c.peso > 100)) return [];
  const result = parsed.map(c => ({ code: c.code.trim(), peso: c.peso }));
  if (new Set(result.map(c => c.code)).size !== result.length) return [];
  return result;
}
export function describeEffectiveOffer(offer: EffectiveOffer): Pick<EffectiveGroup, "tipo"|"estado"|"periods"> {
  const snapshot = object(offer.snapshot), formula = object(snapshot.formula), regras = object(snapshot.regras);
  const tipo = typeof snapshot.tipo === "string" ? snapshot.tipo : "indefinido";
  const pending = { tipo, estado: "por_configurar" as const, periods: [] };
  if (!offer.published || snapshot.version !== 1 || !["resolvido","configuracao_legada"].includes(String(snapshot.estado))) return pending;
  const terms = offer.periodos ?? (tipo === "trimestral" ? [1,2,3] : [1]);
  if (!terms.length || terms.some(t => !Number.isInteger(t) || t<1 || t>3) || new Set(terms).size !== terms.length) return pending;
  try {
    const marked = formula.raa_106_26_periods !== undefined;
    const direct = components(formula.componentes ?? formula.components ?? snapshot.componentes);
    const periods = [...terms].sort().map(periodo => ({
      periodo,
      componentes: marked ? components(resolvePeriodComponents({ tipo, componentes: direct, regras, formula }, periodo)) : direct,
    }));
    if (periods.some(p => !p.componentes.length || p.componentes.reduce((sum,c)=>sum+c.peso,0)!==100)) return pending;
    return { tipo, estado: snapshot.estado === "resolvido" ? "em_utilizacao" : "regra_anterior", periods };
  } catch { return pending; }
}
export function groupEffectiveOffers(offers: EffectiveOffer[]): EffectiveGroup[] {
  const groups = new Map<string, EffectiveGroup>();
  const seen = new Set<string>();
  for (const offer of offers) {
    if (seen.has(offer.id)) throw new Error("Oferta curricular duplicada.");
    seen.add(offer.id);
    const model = describeEffectiveOffer(offer);
    const escalas = [...new Set(offer.escalas.filter(n => Number.isFinite(n) && n > 0))].sort((a,b)=>a-b);
    const instrumentos = [...new Set(offer.instrumentos ?? [])].sort();
    const key = JSON.stringify([offer.cursoId,offer.classeId,model,escalas,instrumentos]);
    const group = groups.get(key) ?? { key, curso:offer.curso, classe:offer.classe,...model,escalas,instrumentos,turmas:[],ofertas:0,disciplinas:[] };
    group.ofertas++;
    if (!group.turmas.some(t=>t.id===offer.turmaId)) group.turmas.push({id:offer.turmaId,nome:offer.turma});
    if (!group.disciplinas.includes(offer.disciplina)) group.disciplinas.push(offer.disciplina);
    groups.set(key,group);
  }
  return [...groups.values()].map(g=>({...g,disciplinas:g.disciplinas.sort((a,b)=>a.localeCompare(b,"pt")),turmas:g.turmas.sort((a,b)=>a.nome.localeCompare(b.nome,"pt"))})).sort((a,b)=>a.curso.localeCompare(b.curso,"pt")||a.classe.localeCompare(b.classe,"pt",{numeric:true})||a.key.localeCompare(b.key));
}
