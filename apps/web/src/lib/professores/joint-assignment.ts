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

export type JointRepairPlan = {
  confirmation: string;
  alteracoes: Array<{ turma:string; disciplina:string; dia_antes:number; dia_depois:number; inicio_antes:string; inicio_depois:string; fim_depois:string }>;
};

export function jointRepairPlan(value: unknown): JointRepairPlan | null {
  if (!value || typeof value !== "object") return null;
  const { confirmation, alteracoes } = value as Partial<JointRepairPlan>;
  const validDay = (day: unknown) => typeof day === "number" && Number.isInteger(day) && day >= 1 && day <= 7;
  const validTime = (time: unknown) => typeof time === "string" && /^\d{2}:\d{2}(:\d{2})?$/.test(time);
  if (typeof confirmation !== "string" || !/^[a-f0-9]{32}$/.test(confirmation) ||
      !Array.isArray(alteracoes) || !alteracoes.length || alteracoes.length > 12 ||
      !alteracoes.every(row => row && typeof row.turma === "string" && typeof row.disciplina === "string" &&
        validDay(row.dia_antes) && validDay(row.dia_depois) && validTime(row.inicio_antes) &&
        validTime(row.inicio_depois) && validTime(row.fim_depois))) return null;
  return { confirmation, alteracoes: alteracoes.map(row=>({...row,turma:assignmentTurmaLabel(row.turma)})) };
}
