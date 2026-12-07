"use client";

import { useMemo } from "react";

import { Input } from "~/components/ui/Input";
import { Label } from "~/components/ui/Label";
import { Select } from "~/components/ui/Select";

import type { MappedColumns } from "~types/migracao";
import { normalizeHeader, suggestIntakeMapping } from "~/lib/crm/student-intake";

interface ColumnMapperProps {
  headers: string[];
  mapping: MappedColumns;
  onChange: (next: MappedColumns) => void;
}

type FieldKey = Extract<keyof MappedColumns, string>;

type FieldOption = {
  key: FieldKey;
  label: string;
  required?: boolean;
  hint?: string;
};

const PERSONAL_FIELDS: FieldOption[] = [
  { key: "nome", label: "NOME_COMPLETO", required: true, hint: "Nome do estudante" },
  { key: "numero_processo", label: "NUMERO_PROCESSO", hint: "Texto ou número; se vazio fica NULL" },
  { key: "data_nascimento", label: "DATA_NASCIMENTO", required: true, hint: "Formato: DD/MM/AAAA" },
  { key: "sexo", label: "GENERO (M/F)", required: true, hint: "Aceita M ou F" },
  { key: "bi_numero", label: "BI_NUMERO", hint: "Será limpo e upper" },
  { key: "nif", label: "NIF", hint: "Opcional" },
  { key: "telefone", label: "TELEFONE", hint: "Telefone do aluno" },
  { key: "email", label: "EMAIL", hint: "E-mail do aluno" },
  { key: "encarregado_nome", label: "NOME_ENCARREGADO", hint: "Opcional; será TRIM" },
  { key: "encarregado_telefone", label: "TELEFONE_ENCARREGADO", hint: "Mantém dígitos e +" },
  { key: "encarregado_email", label: "EMAIL_ENCARREGADO", hint: "lowercase" },
  { key: "turma_codigo", label: "TURMA_CODIGO", hint: "Se já existir, usamos este valor como fonte principal" },
  { key: "curso_codigo", label: "CURSO_CODIGO", hint: "Ex.: EP, ESG, TI, CFB" },
  { key: "classe_numero", label: "CLASSE_NUMERO", hint: "Ex.: 7, 10, 12 ou 7ª Classe" },
  { key: "turno_codigo", label: "TURNO_CODIGO", hint: "Ex.: M, T, N ou Manhã/Tarde/Noite" },
  { key: "turma_letra", label: "TURMA_LETRA", hint: "Ex.: A, B, C, AA" },
];

const COMPLEMENTARY_FIELDS: FieldOption[] = [
  { key: "naturalidade", label: "Naturalidade" },
  { key: "provincia", label: "Província" },
  { key: "pai_nome", label: "Nome do pai" },
  { key: "mae_nome", label: "Nome da mãe" },
  { key: "encarregado_relacao", label: "Parentesco" },
  { key: "encarregado_profissao", label: "Profissão do encarregado" },
  { key: "documento_data_emissao", label: "Data de emissão" },
  { key: "documento_data_validade", label: "Validade" },
  { key: "documento_local_emissao", label: "Local de emissão" },
  { key: "escola_proveniencia", label: "Escola de proveniência" },
  { key: "modalidade_ingresso", label: "Modalidade de ingresso" },
  { key: "situacao_classe", label: "Situação nesta classe" },
  { key: "lingua_estrangeira", label: "Língua estrangeira declarada" },
  { key: "disciplina_opcional", label: "Opção declarada" },
  { key: "dependencias_declaradas", label: "Dependências declaradas" },
  { key: "processo_individual", label: "Processo individual declarado" },
];

const intakeFieldsForMigration: Partial<Record<string, string>> = {
  nome: "nome", numero_processo: "processo", data_nascimento: "nascimento",
  sexo: "genero", bi_numero: "bi", encarregado_nome: "encarregado",
  encarregado_telefone: "telefone_encarregado", encarregado_email: "email_encarregado",
  turma_codigo: "turma", curso_codigo: "curso", classe_numero: "classe", turno_codigo: "turno",
};

export function suggestStudentMigrationMapping(headers: string[]): MappedColumns {
  const suggestions = suggestIntakeMapping(headers);
  const fields = [...PERSONAL_FIELDS, ...COMPLEMENTARY_FIELDS];
  const normalized = headers.map(normalizeHeader);
  const mapping: MappedColumns = {};
  const used = new Set<string>();
  const ambiguous = new Set<string>();

  for (const { key, label } of fields) {
    const fieldNames = [normalizeHeader(label), normalizeHeader(key)];
    const exact = normalized.flatMap((value, index) =>
      fieldNames.includes(value) ? [index] : []);
    if (exact.length === 1) {
      mapping[key] = headers[exact[0]];
      used.add(headers[exact[0]]);
    } else if (exact.length > 1) {
      ambiguous.add(key);
    }
  }

  for (const { key } of fields) {
    const alias = intakeFieldsForMigration[key] ?? key;
    const index = suggestions[alias as keyof typeof suggestions];
    if (mapping[key] || ambiguous.has(key) || index === undefined || used.has(headers[index])) continue;
    // In this wizard a turma letter and a complete class code are separate fields.
    if (key === "turma_codigo" && normalized[index] === "turma letra") continue;
    mapping[key] = headers[index];
    used.add(headers[index]);
  }
  return mapping;
}

export function ColumnMapper({ headers, mapping, onChange }: ColumnMapperProps) {
  const options = useMemo(() => headers.filter(Boolean), [headers]);

  const update = (field: FieldKey, value: string) => {
    onChange({ ...mapping, [field]: value });
  };

  const renderSelect = (field: FieldOption) => (
    <div key={field.key} className="space-y-1.5">
      <div className="flex items-center justify-between gap-2">
        <Label className="text-xs sm:text-sm">
          {field.label}
          {field.required && <span className="ml-1 text-[11px] font-semibold text-red-500">*</span>}
        </Label>
        {field.required && (
          <span className="text-[10px] uppercase tracking-wide text-red-400 font-semibold">
            Importante
          </span>
        )}
      </div>

      <Select
        value={(mapping[field.key] as string) || ""}
        onChange={(event) => update(field.key, event.target.value)}
        className="text-xs sm:text-sm"
      >
        <option value="">-- Selecionar coluna --</option>
        {options.map((header) => (
          <option key={header} value={header}>
            {header}
          </option>
        ))}
      </Select>

      {field.hint && (
        <p className="text-[11px] text-muted-foreground">
          {field.hint}
        </p>
      )}
    </div>
  );

  return (
    <div className="space-y-5">
      {/* Bloco explicativo */}
      <div className="rounded-xl border border-border bg-muted/70 px-3 py-2.5 text-[11px] text-muted-foreground">
        <p className="font-medium text-foreground mb-1">
          Como usar o mapeamento (Template v2.0):
        </p>
        <ul className="list-disc list-inside space-y-0.5">
          <li>
            Mapeie <span className="font-semibold">NOME_COMPLETO</span>, <span className="font-semibold">DATA_NASCIMENTO</span>{" "}
            e <span className="font-semibold">GENERO</span> (obrigatórios).
          </li>
          <li>
            Para matrículas automáticas, pode enviar <span className="font-semibold">TURMA_CODIGO</span>{" "}
            ou separar <span className="font-semibold">CURSO_CODIGO</span>, <span className="font-semibold">CLASSE_NUMERO</span>,{" "}
            <span className="font-semibold">TURNO_CODIGO</span> e <span className="font-semibold">TURMA_LETRA</span>.
          </li>
          <li>
            Se faltar <span className="font-semibold">TURMA_CODIGO</span>, o sistema tenta compor um código canônico sozinho.
          </li>
          <li>
            Os demais campos são opcionais, mas ajudam na qualidade dos dados e na resolução automática.
          </li>
        </ul>
      </div>

      {/* Grupo: Dados pessoais */}
      <div className="space-y-3">
        <div>
          <h3 className="text-xs font-semibold text-foreground">
            Mapeamento (Excel → Banco)
          </h3>
          <p className="text-[11px] text-muted-foreground">
            Alinhe cada coluna do Excel à coluna correspondente no Supabase.
          </p>
        </div>

        <div className="grid gap-3 md:grid-cols-2">
          {PERSONAL_FIELDS.map(renderSelect)}
        </div>
      </div>

      <details className="rounded-xl border border-border bg-card p-4">
        <summary className="cursor-pointer text-sm font-semibold text-foreground">Dados complementares (opcional)</summary>
        <p className="mt-2 text-xs text-muted-foreground">O percurso e as indicações académicas são dados de origem para revisão, não decisões de matrícula.</p>
        <div className="mt-4 grid gap-3 md:grid-cols-2">{COMPLEMENTARY_FIELDS.map(renderSelect)}</div>
      </details>

      {/* Resumo das colunas detectadas no arquivo */}
      <div className="space-y-1.5">
        <Label className="text-xs sm:text-sm">Colunas detectadas no arquivo</Label>
        <Input
          label="Colunas detectadas"
          readOnly
          value={options.join(", ")}
          className="text-xs sm:text-sm bg-muted"
        />
        <p className="text-[11px] text-muted-foreground">
          Confirme se todos os campos importantes do seu modelo (curso/classe/turno/turma/ano)
          aparecem aqui com nomes reconhecíveis.
        </p>
      </div>
    </div>
  );
}
