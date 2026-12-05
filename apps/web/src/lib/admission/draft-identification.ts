import { readStudentRecord, type StudentRecordForm } from "../student-records/contract";
import { readIntakeContext, type IntakeContextForm } from "../student-records/intake-context";

export type CandidaturaDraft = {
  nome_candidato?: string | null;
  dados_candidato?: {
    campos_extras?: unknown;
    intake_context_v1?: unknown;
    telefone?: string | null;
    bi_numero?: string | null;
    tipo_documento?: string | null;
    numero_documento?: string | null;
    email?: string | null;
    data_nascimento?: string | null;
    sexo?: string | null;
    nif?: string | null;
    endereco?: string | null;
    naturalidade?: string | null;
    provincia?: string | null;
    pai_nome?: string | null;
    mae_nome?: string | null;
    encarregado_relacao?: string | null;
    responsavel_nome?: string | null;
    responsavel_contato?: string | null;
    encarregado_email?: string | null;
    responsavel_financeiro_nome?: string | null;
    responsavel_financeiro_nif?: string | null;
    mesmo_que_encarregado?: boolean | null;
    agregado_familiar_id?: string | null;
  } | null;
  curso_id?: string | null;
  classe_id?: string | null;
  turma_preferencial_id?: string | null;
  percentagem_desconto?: number | null;
  motivo_desconto?: string | null;
  ano_letivo?: number | null;
  status?: string | null;
  cursos?: { nome?: string | null } | null;
  classes?: { nome?: string | null } | null;
};

export type DraftIdentificacao = {
  studentRecord: StudentRecordForm;
  intakeContext: IntakeContextForm;
  nome_candidato?: string;
  telefone?: string;
  bi_numero?: string;
  tipo_documento?: string;
  numero_documento?: string;
  email?: string;
  data_nascimento?: string;
  sexo?: string;
  nif?: string;
  endereco?: string;
  naturalidade?: string;
  provincia?: string;
  pai_nome?: string;
  mae_nome?: string;
  encarregado_relacao?: string;
  responsavel_nome?: string;
  responsavel_contato?: string;
  encarregado_email?: string;
  responsavel_financeiro_nome?: string;
  responsavel_financeiro_nif?: string;
  mesmo_que_encarregado?: boolean;
  agregado_familiar_id?: string;
};

/** Canonical initialization for empty, legacy and persisted candidate drafts. */
export function createDraftIdentificacao(initialData: CandidaturaDraft | null = null): DraftIdentificacao {
  return {
    studentRecord: readStudentRecord(initialData?.dados_candidato?.campos_extras),
    intakeContext: readIntakeContext(initialData?.dados_candidato?.intake_context_v1),
    nome_candidato: initialData?.nome_candidato ?? "",
    telefone: initialData?.dados_candidato?.telefone ?? "",
    bi_numero: initialData?.dados_candidato?.bi_numero ?? "",
    tipo_documento:
      initialData?.dados_candidato?.tipo_documento ??
      (initialData?.dados_candidato?.bi_numero ? "BI" : ""),
    numero_documento:
      initialData?.dados_candidato?.numero_documento ??
      initialData?.dados_candidato?.bi_numero ??
      "",
    email: initialData?.dados_candidato?.email ?? "",
    data_nascimento: initialData?.dados_candidato?.data_nascimento ?? "",
    sexo: initialData?.dados_candidato?.sexo ?? "",
    nif: initialData?.dados_candidato?.nif ?? "",
    endereco: initialData?.dados_candidato?.endereco ?? "",
    naturalidade: initialData?.dados_candidato?.naturalidade ?? "",
    provincia: initialData?.dados_candidato?.provincia ?? "",
    pai_nome: initialData?.dados_candidato?.pai_nome ?? "",
    mae_nome: initialData?.dados_candidato?.mae_nome ?? "",
    encarregado_relacao: initialData?.dados_candidato?.encarregado_relacao ?? "",
    responsavel_nome: initialData?.dados_candidato?.responsavel_nome ?? "",
    responsavel_contato: initialData?.dados_candidato?.responsavel_contato ?? "",
    encarregado_email: initialData?.dados_candidato?.encarregado_email ?? "",
    responsavel_financeiro_nome: initialData?.dados_candidato?.responsavel_financeiro_nome ?? "",
    responsavel_financeiro_nif: initialData?.dados_candidato?.responsavel_financeiro_nif ?? "",
    mesmo_que_encarregado: Boolean(initialData?.dados_candidato?.mesmo_que_encarregado),
    agregado_familiar_id: initialData?.dados_candidato?.agregado_familiar_id ?? "",
  };
}

/** Local recovery intentionally excludes the new sensitive namespaces. */
export type LocalDraftIdentificacao = Omit<DraftIdentificacao, "studentRecord" | "intakeContext">;

export function toLocalDraftIdentificacao(form: DraftIdentificacao): LocalDraftIdentificacao {
  const local: Partial<DraftIdentificacao> = { ...form };
  delete local.studentRecord;
  delete local.intakeContext;
  return local;
}

/** Older cached drafts may contain nested fields; never hydrate them from storage. */
export function restoreLocalDraftIdentificacao(current: DraftIdentificacao, cached: LocalDraftIdentificacao): DraftIdentificacao {
  return { ...current, ...cached, studentRecord: current.studentRecord, intakeContext: current.intakeContext };
}
