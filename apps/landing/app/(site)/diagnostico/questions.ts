export type Option = {
  label: string
  /** O que esta resposta quer dizer no dia-a-dia da escola. */
  reading: string
  /** O que a escola pode fazer já, com ou sem o KLASSE. */
  action?: string
}

export type Question = {
  id: 'matriculas' | 'financeiro' | 'pautas' | 'comunicacao' | 'controlo'
  topic: string
  /** Como o tema entra na frase "Comece …". */
  start: string
  title: string
  /** Da situação mais trabalhosa à que já funciona: a posição (1 a 4) é o valor gravado. */
  options: [Option, Option, Option, Option]
}

export const QUESTIONS: Question[] = [
  {
    id: 'matriculas',
    topic: 'Matrículas',
    start: 'pelas matrículas',
    title: 'No início do ano, como são feitas as matrículas?',
    options: [
      { label: 'Em fichas de papel', reading: 'Os dados do aluno são copiados à mão mais do que uma vez.', action: 'Conte quantas vezes o nome de um aluno é escrito até ele ter turma.' },
      { label: 'Em ficheiros Excel', reading: 'Podem existir várias listas, e nem sempre dizem o mesmo.', action: 'Escolha um ficheiro oficial e uma só pessoa para o actualizar.' },
      { label: 'Num sistema, mas ainda com papéis pelo meio', reading: 'Uma parte do processo continua fora do sistema.', action: 'Faça a lista dos papéis que ainda pede e risque os que já tem registados.' },
      { label: 'Num sistema, do pedido até à turma', reading: 'O processo está todo no mesmo lugar.' },
    ],
  },
  {
    id: 'financeiro',
    topic: 'Propinas',
    start: 'pelas propinas',
    title: 'Hoje, consegue dizer quem ainda não pagou a propina deste mês?',
    options: [
      { label: 'Só quando o mês fecha', reading: 'Quando descobre o atraso, o mês já passou.', action: 'Marque um dia fixo por semana para fechar a lista de quem falta pagar.' },
      { label: 'Sim, mas demora dias a conferir depósitos', reading: 'A equipa gasta dias a ligar cada depósito ao aluno certo.', action: 'Peça que cada comprovativo traga sempre o nome e a turma do aluno.' },
      { label: 'Sim, numa lista feita à mão', reading: 'A resposta depende de quem mantém a lista em dia.', action: 'Garanta que uma segunda pessoa sabe actualizar essa lista.' },
      { label: 'Sim, vejo na hora', reading: 'Pode falar com a família cedo, com o valor certo.' },
    ],
  },
  {
    id: 'pautas',
    topic: 'Notas',
    start: 'pelas notas',
    title: 'No fim do trimestre, como chegam as notas à secretaria?',
    options: [
      { label: 'Em papel, e a secretaria digita', reading: 'Cada nota é escrita duas vezes, e pode mudar pelo caminho.', action: 'Antes de fechar a pauta, peça ao professor que confirme as notas digitadas.' },
      { label: 'Em Excel, por e-mail ou pen', reading: 'É fácil trabalhar sobre a versão errada do ficheiro.', action: 'Use o mesmo modelo para todos e aceite só uma entrega por disciplina.' },
      { label: 'Num sistema, mas a pauta é montada à mão', reading: 'As notas chegam bem, mas a pauta ainda dá trabalho.', action: 'Veja que contas a secretaria ainda refaz e porquê.' },
      { label: 'O professor lança e a pauta sai pronta', reading: 'A secretaria confere, em vez de copiar.' },
    ],
  },
  {
    id: 'comunicacao',
    topic: 'Avisos',
    start: 'pelos avisos às famílias',
    title: 'Como avisa os encarregados de uma reunião?',
    options: [
      { label: 'Com um bilhete na mochila', reading: 'Não há forma de saber quem leu.', action: 'Peça o bilhete assinado de volta e anote quem não devolveu.' },
      { label: 'Num grupo de WhatsApp', reading: 'O aviso perde-se entre as outras mensagens.', action: 'Crie um grupo só para avisos, onde apenas a escola escreve.' },
      { label: 'Por telefone, um a um', reading: 'Funciona, mas ocupa a secretaria durante horas.', action: 'Guarde as chamadas para os casos urgentes e anote cada contacto.' },
      { label: 'Num canal da escola, com registo', reading: 'Fica escrito o que foi enviado e a quem.' },
    ],
  },
  {
    id: 'controlo',
    topic: 'Caixa',
    start: 'pela caixa',
    title: 'Fora da escola, consegue saber quanto entrou hoje na caixa?',
    options: [
      { label: 'Não, tenho de lá estar', reading: 'Quando se ausenta, fica sem ver o movimento.', action: 'Peça o fecho da caixa todos os dias à mesma hora, mesmo que seja curto.' },
      { label: 'Peço um relatório e espero', reading: 'Decide com números de ontem, ou da semana passada.', action: 'Escolha três números que quer receber todos os dias.' },
      { label: 'Alguém me manda por WhatsApp', reading: 'Recebe o valor, mas é difícil confirmá-lo depois.', action: 'Peça sempre a fotografia do fecho assinado, não só o valor.' },
      { label: 'Sim, vejo eu mesmo', reading: 'Acompanha a escola sem depender de um recado.' },
    ],
  },
]

export type Answers = Partial<Record<Question['id'], number>>

/** O tema com a resposta mais baixa; em caso de empate, o primeiro. Nulo se tudo já funciona. */
export function priority(answers: Answers): Question | null {
  let found: Question | null = null
  let lowest = 4
  for (const question of QUESTIONS) {
    const value = answers[question.id]
    if (value !== undefined && value < lowest) { lowest = value; found = question }
  }
  return found
}
