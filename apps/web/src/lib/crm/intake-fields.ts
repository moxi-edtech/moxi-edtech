/** Lightweight mapping contract shared by the CRM preview and the workbook parser.
 * Keep XLSX and server processing out of this module. */
export const intakeFields = {
  nif:"NIF", telefone:"Telefone", email:"E-mail", encarregado:"Encarregado de educação", telefone_encarregado:"Telefone do encarregado", email_encarregado:"E-mail do encarregado", nome: "Nome completo", processo: "Número de processo", bi: "BI", nascimento: "Nascimento", genero: "Género", curso: "Curso", classe: "Classe", turma: "Turma", turno: "Turno", bolsa: "Bolseiro", percentagem: "Percentagem da bolsa", vigencia: "Início da bolsa",
  naturalidade:"Naturalidade", provincia:"Província", pai_nome:"Nome do pai", mae_nome:"Nome da mãe", encarregado_relacao:"Parentesco", encarregado_profissao:"Profissão do encarregado", documento_data_emissao:"Emissão do documento", documento_data_validade:"Validade do documento", documento_local_emissao:"Local de emissão", escola_proveniencia:"Escola de proveniência", modalidade_ingresso:"Modalidade de ingresso", situacao_classe:"Situação nesta classe", lingua_estrangeira:"Língua estrangeira declarada", disciplina_opcional:"Opção declarada", dependencias_declaradas:"Dependências declaradas", processo_individual:"Estado documental declarado",
} as const;
export type IntakeField = keyof typeof intakeFields;
export type IntakeMapping = Partial<Record<IntakeField, number>>;
export type IntakeCategory = "alunos" | "bolseiros";
