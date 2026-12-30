import { formatTurmaNomeHumano } from "../../utils/formatters";

export type JointAssignmentItem = { item_id: string; slot_id: string; peer_item_id: string; peer_turma_id: string; turma: string;
  dia: number; inicio: string; fim: string; versao: "draft" | "publicada"; sala_id: string | null; publish_revision?: string };

export function jointAssignmentItems(value: unknown): JointAssignmentItem[] | null {
  if (!Array.isArray(value) || !value.length || value.length > 30) return null;
  return value.every(item => item && typeof item === "object" &&
    ["item_id", "slot_id", "peer_item_id", "peer_turma_id", "turma", "inicio", "fim"].every(key => typeof item[key] === "string") &&
    (item.publish_revision === undefined || (typeof item.publish_revision === "string" && /^[a-f0-9]{32}$/.test(item.publish_revision))) &&
    (item.sala_id === null || typeof item.sala_id === "string") && Number.isInteger(item.dia) && (item.versao === "draft" || item.versao === "publicada")) ? value : null;
}

export type JointAssignmentLabels = Record<string,string>;

export function assignmentTurmaLabel(name: string | null | undefined): string {
  const isCode=typeof name==="string"&&/^[A-Z0-9]+(?:[-_][A-Z0-9]+)+$/.test(name);
  const label = formatTurmaNomeHumano({nome:name,turma_codigo:isCode?name:null});
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(label) ? "Nome não definido" : label;
}

export function jointAssignmentGroups(items: JointAssignmentItem[], labels: JointAssignmentLabels = {}) {
  const days = ["", "Seg", "Ter", "Qua", "Qui", "Sex", "Sáb", "Dom"];
  const groups = new Map<string,{label:string;slots:Map<string,{day:number;start:string;text:string}>}>();
  for (const item of items) {
    const label = labels[item.peer_turma_id] || assignmentTurmaLabel(item.turma);
    const group = groups.get(item.peer_turma_id) ?? {label,slots:new Map()};
    const start=item.inicio.slice(0,5), end=item.fim.slice(0,5);
    group.slots.set(`${item.dia}:${start}:${end}`,{day:item.dia,start,text:`${days[item.dia] ?? ""} ${start}–${end}`.trim()});
    groups.set(item.peer_turma_id,group);
  }
  return [...groups].map(([id,{label,slots}])=>({id,label,times:[...slots.values()].sort((a,b)=>a.day-b.day||a.start.localeCompare(b.start)).map(s=>s.text).join(" · ")}));
}

type Move = { operacao?: "mover" | "juntar" | "separar"; dia_antes: number; inicio_antes: string;
  dia_depois: number; inicio_depois: string; fim_depois: string };
type Add = { operacao: "adicionar"; dia_depois: number; inicio_depois: string; fim_depois: string };
type Remove = { operacao: "retirar"; dia_antes: number; inicio_antes: string };
export type JointRepairChange = { turma: string; disciplina: string } & (Move | Add | Remove);

export type JointRepairPlan = {
  confirmation: string;
  alteracoes: JointRepairChange[];
};

export function jointRepairPlan(value: unknown): JointRepairPlan | null {
  if (!value || typeof value !== "object") return null;
  const { confirmation, alteracoes } = value as Partial<JointRepairPlan>;
  const validDay = (day: unknown) => typeof day === "number" && Number.isInteger(day) && day >= 1 && day <= 7;
  const validTime = (time: unknown) => typeof time === "string" && /^([01]\d|2[0-3]):[0-5]\d(:[0-5]\d)?$/.test(time);
  const validChange = (row: unknown): row is JointRepairChange => {
    if (!row || typeof row !== "object") return false;
    const { turma, disciplina, operacao, dia_antes, inicio_antes, dia_depois, inicio_depois, fim_depois } = row as Record<string, unknown>;
    if (typeof turma !== "string" || !turma.trim() || typeof disciplina !== "string" || !disciplina.trim()) return false;
    const before = validDay(dia_antes) && validTime(inicio_antes);
    const after = validDay(dia_depois) && validTime(inicio_depois) && validTime(fim_depois);
    if (operacao === "adicionar") return after;
    if (operacao === "retirar") return before;
    return (operacao === undefined || operacao === "mover" || operacao === "juntar" || operacao === "separar") && before && after;
  };
  if (typeof confirmation !== "string" || !/^[a-f0-9]{32}$/.test(confirmation) ||
      !Array.isArray(alteracoes) || alteracoes.length > 500 || !alteracoes.every(validChange) ||
      (alteracoes.length > 12 && alteracoes.some(row => row.operacao === undefined))) return null;
  return { confirmation, alteracoes: alteracoes.map(row=>({...row,turma:assignmentTurmaLabel(row.turma)})) };
}
