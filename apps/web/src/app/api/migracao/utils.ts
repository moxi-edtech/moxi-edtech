import crypto from "node:crypto";
import { intakeStudentRecord } from "@/lib/crm/student-intake";
import { intakeContextFromSource } from "@/lib/student-records/intake-context";
import { readStudentImportTable } from "@/lib/migracao/student-import-table";

import { buildTurmaCode, normalizeTurmaCode, resolveCourseCode } from "@/lib/turma";
import type { AlunoCSV, AlunoStagingRecord, MappedColumns } from "~types/migracao";

export const MAX_UPLOAD_SIZE = 12 * 1024 * 1024; // 12 MB

// --- CONFIGURAÇÃO DE NORMALIZAÇÃO (Fácil de ajustar) ---
const DATE_FORMATS = [
  { regex: /^(\d{4})-(\d{2})-(\d{2})$/, map: (y: string, m: string, d: string) => `${y}-${m}-${d}` }, // ISO: 2025-01-31
  { regex: /^(\d{2})\/(\d{2})\/(\d{4})$/, map: (d: string, m: string, y: string) => `${y}-${m}-${d}` }, // PT: 31/01/2025
  { regex: /^(\d{2})-(\d{2})-(\d{4})$/, map: (d: string, m: string, y: string) => `${y}-${m}-${d}` }, // PT: 31-01-2025
  { regex: /^(\d{2})\.(\d{2})\.(\d{4})$/, map: (d: string, m: string, y: string) => `${y}-${m}-${d}` }, // PT: 31.01.2025
  { regex: /^(\d{1,2})\/(\d{1,2})\/(\d{2})$/, map: (d: string, m: string, y: string) => `20${y}-${m.padStart(2, '0')}-${d.padStart(2, '0')}` }, // Curta: 1/1/25
];

const SHIFT_MAP: Record<string, string> = {
  'm': 'M', 'manha': 'M', 'manhã': 'M', 'matutino': 'M',
  't': 'T', 'tarde': 'T', 'vespertino': 'T',
  'n': 'N', 'noite': 'N', 'noturno': 'N'
};

// --- FUNÇÕES UTILITÁRIAS ---

export function hashBuffer(buffer: Buffer): string {
  const hash = crypto.createHash("sha256");
  hash.update(buffer);
  return hash.digest("hex");
}

export function normalizeText(value?: string | null): string | undefined {
  if (!value || typeof value !== 'string') return undefined;
  try {
    const cleaned = value
      .normalize("NFD")
      .replace(/\p{Diacritic}/gu, "")
      .trim()
      .replace(/\s+/g, " ");
    return cleaned.toLowerCase();
  } catch (e) {
    return undefined; // Fallback seguro
  }
}

export function normalizeDateString(value?: string | null): string | undefined {
  if (!value) return undefined;
  const normalized = String(value).trim();

  for (const { regex, map } of DATE_FORMATS) {
    const match = normalized.match(regex);
    if (match) {
      try {
        // Validação extra: verificar se é uma data real
        const isoDate = map(match[1], match[2], match[3]);
        const d = new Date(isoDate);
        if (!isNaN(d.getTime()) && d.toISOString().slice(0, 10) === isoDate) return isoDate;
      } catch {
        continue;
      }
    }
  }
  return undefined;
}

export function cleanString(value?: string | null): string | undefined {
  if (!value) return undefined;
  const str = String(value).trim().replace(/\s+/g, " ");
  return str.length ? str : undefined;
}

export function normalizeSexo(value?: string | null): 'M' | 'F' | undefined {
  if (!value) return undefined;
  const v = String(value).trim().toUpperCase();
  return v === 'M' || v === 'F' ? v : undefined;
}

// ------------- NORMALIZADORES ESPECÍFICOS -------------

export function normalizeClasseNumero(value?: string | null | number): number | undefined {
  if (value === null || value === undefined) return undefined;
  
  // Se já vier como número do Excel/JSON
  if (typeof value === 'number') return value;

  const strValue = String(value).trim();
  const digits = strValue.replace(/\D/g, ""); // Remove tudo que não é dígito
  
  if (!digits) return undefined;
  
  const parsed = parseInt(digits, 10);
  // Validar range razoável (ex: 1ª a 13ª classe) para evitar lixo
  return (!Number.isNaN(parsed) && parsed > 0 && parsed <= 13) ? parsed : undefined;
}

export function normalizeAnoLetivo(value?: string | null | number): number | undefined {
  if (!value) return undefined;
  const strValue = String(value).trim();
  
  // Aceita "2025", "2025-2026", "2025/2026"
  const match = strValue.match(/(\d{4})/);
  if (!match) return undefined;
  
  const year = parseInt(match[1], 10);
  // Validação de sanidade (ex: entre 2000 e 2100)
  return (!Number.isNaN(year) && year > 2000 && year < 2100) ? year : undefined;
}

export function normalizeTurnoCodigo(value?: string | null): string | undefined {
  if (!value) return undefined;
  const trimmed = String(value).trim().toLowerCase();
  
  // 1. Tenta mapa exato
  if (SHIFT_MAP[trimmed]) return SHIFT_MAP[trimmed];

  // 2. Fallback: Primeira letra se for M, T ou N
  const firstChar = trimmed.charAt(0).toUpperCase();
  if (['M', 'T', 'N'].includes(firstChar)) return firstChar;

  return undefined;
}

export function normalizeTurmaLetra(value?: string | null): string | undefined {
  if (!value) return undefined;
  const trimmed = String(value).trim().toUpperCase();
  
  // Aceita apenas letras simples ou combinadas curtas (ex: "A", "B", "T1")
  // Remove caracteres especiais para evitar injeção ou lixo
  const clean = trimmed.replace(/[^A-Z0-9]/g, "");
  
  return clean.length > 0 ? clean : undefined;
}

export function normalizeCursoCodigo(value?: string | null): string | undefined {
  if (!value) return undefined;
  const resolved = resolveCourseCode(String(value));
  return resolved || undefined;
}

function isCanonicalTurmaCode(value?: string | null): boolean {
  if (!value) return false;
  return /^[A-Z0-9]{2,8}-\d{1,2}-(M|T|N)-[A-Z0-9]{1,3}$/.test(value);
}

// ------------- CSV PARSER -------------

export function csvToJsonLines(csv: string): AlunoCSV[] {
  return readStudentImportTable(csv).rows.map(row => row.values);
}

// ------------- MAPPER PRINCIPAL -------------

export function mapAlunoFromCsv(
  entry: AlunoCSV,
  columnMap: MappedColumns,
  importId: string,
  escolaId: string,
  explicitAnoLetivo: number,
  rowNumber?: number
): AlunoStagingRecord {
  
  // Inicializa objeto seguro
  const mapped: AlunoStagingRecord = {
    import_id: importId,
    escola_id: escolaId,
    row_number: rowNumber,
    raw_data: entry,
    // Inicializa com undefined para garantir que a chave existe no objeto final
    nome: undefined,
    data_nascimento: undefined,
    telefone: undefined,
    bi: undefined,
    bi_numero: undefined,
    nif: undefined,
    email: undefined,
    encarregado_nome: undefined,
    encarregado_telefone: undefined, // NOVO
    encarregado_email: undefined,
    sexo: undefined,
    numero_processo: undefined, // NOVO
    profile_id: undefined,
    curso_codigo: undefined,
    classe_numero: undefined,
    turno_codigo: undefined,
    turma_letra: undefined,
    turma_codigo: undefined, // NOVO
    ano_letivo: explicitAnoLetivo, // Usa o ano letivo explícito do body
    numero_matricula: undefined
  };

  // Helper para pegar valor cru de forma segura
  const getVal = (key?: string) => key && entry[key] ? String(entry[key]) : null;

  const supplementary = Object.fromEntries([
    "naturalidade","provincia","pai_nome","mae_nome","encarregado_relacao",
    "encarregado_profissao","documento_data_emissao","documento_data_validade","documento_local_emissao",
    "escola_proveniencia","modalidade_ingresso","situacao_classe","lingua_estrangeira",
    "disciplina_opcional","dependencias_declaradas","processo_individual",
  ].map(key => [key, getVal(columnMap[key])?.trim() ?? ""]));
  const context = intakeContextFromSource(supplementary);
  if (!context.success) throw new Error(`Linha ${rowNumber ?? "?"}: confira os dados declarados de ingresso.`);
  const record = intakeStudentRecord(supplementary);
  if (!record.success) throw new Error(`Linha ${rowNumber ?? "?"}: confira os dados complementares do documento/encarregado.`);
  // Keep original source under its own key; only mapped fields can become cadastro.
  mapped.raw_data = { ...entry, ...supplementary, student_record_v1: record.data, intake_context_v1: context.data } as AlunoStagingRecord["raw_data"];

  // --- DADOS PESSOAIS ---
  mapped.nome = cleanString(getVal(columnMap.nome));
  mapped.data_nascimento = normalizeDateString(getVal(columnMap.data_nascimento));
  mapped.sexo = normalizeSexo(getVal(columnMap.sexo));
  
  mapped.encarregado_nome = cleanString(getVal(columnMap.encarregado_nome));
  // Telefone: mantemos apenas números e o sinal + (caso exista no CSV)
  const rawTel = getVal(columnMap.telefone);
  mapped.telefone = rawTel ? rawTel.replace(/[^\d+]/g, "") : undefined;
  
  // Encarregado Telefone: mantemos apenas números e o sinal +
  const rawEncarregadoTel = getVal(columnMap.encarregado_telefone);
  mapped.encarregado_telefone = rawEncarregadoTel ? rawEncarregadoTel.replace(/[^\d+]/g, "") : undefined;

  const rawBiNumero = getVal(columnMap.bi_numero)?.trim() || getVal(columnMap.bi)?.trim();
  mapped.bi_numero = rawBiNumero ? rawBiNumero.replace(/\s+/g, "").toUpperCase() : undefined;

  const rawNif = getVal(columnMap.nif)?.trim();
  mapped.nif = rawNif ? rawNif.toUpperCase() : undefined;

  mapped.email = getVal(columnMap.email)?.trim().toLowerCase();
  mapped.encarregado_email = getVal(columnMap.encarregado_email)?.trim().toLowerCase();
  mapped.profile_id = getVal(columnMap.profile_id)?.trim();
  const rawNumeroProcesso = getVal(columnMap.numero_processo)?.trim();
  // BUGFIX: Previne que numero_processo seja mapeado para a mesma coluna que o nome (bug na UI de mapeamento)
  if (columnMap.numero_processo && columnMap.numero_processo === columnMap.nome) {
    mapped.numero_processo = undefined;
  } else {
    mapped.numero_processo = rawNumeroProcesso ? rawNumeroProcesso : undefined;
  }

  // --- DADOS ACADÊMICOS (Normalizados) ---
  mapped.curso_codigo = normalizeCursoCodigo(getVal(columnMap.curso_codigo));
  mapped.classe_numero = normalizeClasseNumero(getVal(columnMap.classe_numero));
  mapped.turno_codigo = normalizeTurnoCodigo(getVal(columnMap.turno_codigo));
  mapped.turma_letra = normalizeTurmaLetra(getVal(columnMap.turma_letra));

  const rawTurma = getVal(columnMap.turma_codigo);
  let turmaCodigo = normalizeTurmaCode(rawTurma ?? "");

  if (
    (!turmaCodigo || !isCanonicalTurmaCode(turmaCodigo)) &&
    mapped.curso_codigo &&
    mapped.classe_numero &&
    mapped.turno_codigo &&
    mapped.turma_letra
  ) {
    try {
      turmaCodigo = buildTurmaCode({
        courseCode: mapped.curso_codigo,
        classNum: mapped.classe_numero,
        shift: mapped.turno_codigo,
        section: mapped.turma_letra,
      });
    } catch {
      // Mantém o valor original se a composição falhar; a RPC dará erro acionável.
    }
  }

  mapped.turma_codigo = turmaCodigo || undefined;
  const anoLetivoFromCsv = normalizeAnoLetivo(getVal(columnMap.ano_letivo));
  mapped.ano_letivo = anoLetivoFromCsv ?? explicitAnoLetivo;
  mapped.numero_matricula = getVal(columnMap.numero_matricula)?.trim();

  return mapped;
}

export function summarizePreview(rows: AlunoStagingRecord[], limit = 20): AlunoStagingRecord[] {
  return rows.slice(0, limit);
}
