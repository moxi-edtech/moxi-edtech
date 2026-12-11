# KLASSE ID — reconciliação de 11/12/2026

Baseline main inicial e4237a89; atualização durante o merge 81a0b193 (#658).
PR #550 permanece draft, NO-GO para deploy/cutover. Nenhuma migração histórica
ou candidato pedagógico já homologado alterado; nenhuma operação hosted.

- Preservar os papéis instalados `diretor` e `diretor_pedagogico`, o
  provisionador e as apresentações de #658; não introduzir um novo papel
  persistido `diretor_geral`. O catálogo futuro de capacidades continua shadow.
- Preservar o leitor pedagógico privado e os hashes da cadeia de candidatos.
  A RPC pública de um argumento permanece com o mesmo contrato, com uma
  fence de negação após validar o predecessor; o novo contexto explícito
  `klasse_institutional_membership_context` não devolve capacidades nem
  substitui os escritores de negócio. Não instalar antes de validar a cadeia
  completa e a dependência dos guards.
- Preservar o mecanismo de convites digitais/impressos, deduplicação, limites
  e os escritores canónicos dos alunos da main, com autorização no tenant alvo.
- Separar a fence de lifecycle gerido dos escritores já homologados, por
  candidato incremental e preflight de hashes; sem alteração do predecessor.
- Preservar dashboard, notas, provas, turmas, docência, horários e o shell
  pedagógico actual, com entradas de Identity Admin sob flag e autorização SQL.
- PG17 local: contratos de contexto institucional, Identity Core/lifecycle/
  revogação/admin/concurrency e fence pedagógica passaram. Web 51/51 e Auth
  5/5 antes da incorporação da #658. Repetir testes e CI no HEAD final.
- A #621, homologação HTTP real e integração integral das novas fences com
  a cadeia hosted, inventário de consumidores directos e benchmark permanecem
  gates. Não activar flags. Não afirmar paridade transversal nem deploy pronto.
