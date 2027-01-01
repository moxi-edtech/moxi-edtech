# Manual Curto do Portal Financeiro

O Portal Financeiro do KLASSE gerencia todas as cobranças de mensalidades (propinas), recebimentos, controle de fluxo de caixa e a cobrança de propinas em atraso.

## 1. Cobranças
- Acessível em **Financeiro > Cobranças** (rota: `/escola/[schoolId]/financeiro/cobrancas`).
- Abre nos alunos com propinas em atraso. Também mostra quem está em dia ou por pagar.
- Permite filtrar por turma, atraso e situação do contacto, e pesquisar por aluno ou encarregado.
- Em cada aluno pode avisar ou receber. Para avisar vários de uma vez, seleccione-os (até 50) e use **Avisar**.
- Ao abrir um aluno vê as propinas em atraso, regista contactos e muda a situação (Contactado, Prometeu pagar, Com a Direcção, Resolvido).
- O assistente de IA pode analisar as cobranças para ajudar a estruturar e sugerir prioridades de cobrança, mas o usuário deve validar as ações antes de enviá-las.

## 2. Registro de Pagamentos
- Acessível em **Financeiro > Pagamentos** (rota: `/escola/[schoolId]/financeiro/pagamentos`).
- Selecione o aluno, identifique as parcelas em aberto, selecione a forma de pagamento (Dinheiro, TPA, Transferência Bancária, KWIK) e lance o valor.
- O sistema bloqueia lançamentos de pagamentos de mensalidades futuras se houver mensalidades anteriores em aberto, garantindo a ordem cronológica.
- A emissão de recibos oficiais e notas de crédito/débito é realizada e assinada digitalmente de forma automática.

## 3. Planos de Cobrança e Regras de Negócio
- Não é permitida a exclusão ou alteração de dados financeiros consolidados diretamente por IA.
- A IA pode atuar sugerindo rascunhos de planos de cobrança amigáveis ou urgentes.
- Rascunhos devem ser salvos na Central de Ações IA para posterior revisão e ativação pelo administrador financeiro.
