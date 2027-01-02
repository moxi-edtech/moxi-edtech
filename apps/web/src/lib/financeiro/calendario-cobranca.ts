export type TurmaCalendario = { id: string; nome: string; classe: string | null; numero: number | null; curso: string | null; isClasseExame: boolean; months: string[] };
export type LinhaCalendario = { chave: string; classe: string; curso: string | null; exame: boolean; meses: string[]; turmas: { id: string; nome: string }[] };

const semAcentos = (texto: string) => texto.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
const comparar = (a: string, b: string) => a.localeCompare(b, "pt", { numeric: true, sensitivity: "base" });

/** Turmas da mesma classe que pagam os mesmos meses são uma só linha; uma que seja diferente fica à parte. */
export function agruparCalendario(turmas: TurmaCalendario[], procura = "", tipo: "todas" | "exame" | "regulares" = "todas"): LinhaCalendario[] {
  const palavras = semAcentos(procura).split(/\s+/).filter(Boolean);
  const grupos = new Map<string, LinhaCalendario & { numero: number }>();
  for (const turma of turmas) {
    if (tipo !== "todas" && turma.isClasseExame !== (tipo === "exame")) continue;
    const alvo = semAcentos([turma.nome, turma.classe, turma.curso].filter(Boolean).join(" "));
    if (!palavras.every((palavra) => alvo.includes(palavra))) continue;
    const classe = turma.classe ?? "Sem classe";
    const chave = JSON.stringify([turma.curso, classe, turma.isClasseExame, turma.months]);
    const grupo = grupos.get(chave) ?? { chave, classe, curso: turma.curso, exame: turma.isClasseExame, meses: turma.months, turmas: [], numero: turma.numero ?? Number.MAX_SAFE_INTEGER };
    grupo.turmas.push({ id: turma.id, nome: turma.nome });
    grupos.set(chave, grupo);
  }
  return [...grupos.values()]
    .sort((a, b) => a.numero - b.numero || comparar(a.classe, b.classe) || comparar(a.curso ?? "", b.curso ?? "") || comparar(a.chave, b.chave))
    .map(({ numero: _numero, ...linha }) => ({ ...linha, turmas: linha.turmas.sort((a, b) => comparar(a.nome, b.nome)) }));
}
