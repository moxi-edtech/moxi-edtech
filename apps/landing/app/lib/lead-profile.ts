// Perguntas de qualificação dos pedidos comerciais. Partilhado pelo formulário e pela API.
// Faixas iguais à capacidade dos planos em data/landing.ts (Essencial, Profissional, Premium).
// O valor é o limite da faixa, gravado em crm_leads.alunos_estimados; a faixa escolhida segue no perfil.
export const STUDENT_BANDS = [
  { value: 600, label: 'Até 600' },
  { value: 1500, label: '601 a 1500' },
  { value: 1501, label: 'Mais de 1500' },
] as const
export const SCHOOL_TYPES = [
  { value: 'privada', label: 'Privada' },
  { value: 'comparticipada', label: 'Comparticipada' },
  { value: 'publica', label: 'Pública' },
] as const
export const CONTACT_ROLES = ['Proprietário ou promotor', 'Direcção', 'Secretaria', 'Financeiro', 'Professor', 'Outra'] as const
export const PROVINCES = [
  'Bengo', 'Benguela', 'Bié', 'Cabinda', 'Cuando', 'Cuanza-Norte', 'Cuanza-Sul', 'Cubango', 'Cunene', 'Huambo', 'Huíla',
  'Icolo e Bengo', 'Luanda', 'Lunda-Norte', 'Lunda-Sul', 'Malanje', 'Moxico', 'Moxico Leste', 'Namibe', 'Uíge', 'Zaire',
] as const

/** Só valores conhecidos. Um valor inválido é ignorado: nunca se perde o pedido por isso. */
export function leadProfile(input: Record<string, unknown>): Record<string, string> {
  const result: Record<string, string> = {}
  const type = SCHOOL_TYPES.find(item => item.value === input.segmento)
  const role = CONTACT_ROLES.find(item => item === input.cargo)
  const province = PROVINCES.find(item => item === input.provincia)
  const band = STUDENT_BANDS.find(item => item.value === Number(input.alunos))
  if (type) result.segmento = type.value
  if (role) result.cargo = role
  if (province) result.provincia = province
  if (band) result.alunos_faixa = band.label
  return result
}
