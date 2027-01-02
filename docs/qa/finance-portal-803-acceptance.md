# #803 — homologação isolada de Financeiro e SWR

Não se usa o Worker público do laboratório visual de Identidade nem o Supabase de produção. O workflow
[Financeiro e SWR, autenticação isolada](../../.github/workflows/finance-roster-803-auth-http.yml)
constrói um Supabase descartável de loopback em PostgreSQL 17, sem replay do ledger.
Os utilizadores Auth, as duas escolas e todas as respectivas matrículas, turmas e propinas
são inteiramente fictícios. O runner encerra o serviço sem cópia no final.

- **Financeiro:** chama a rota real por HTTP, com o leitor canónico de escola e ano. O
  adaptador de teste passa cookies ao cliente SSR fora do runtime Next; autenticação é
  validada pelo GoTrue e dados são lidos pelo PostgREST real. Cap verificado em 700. O
  ensaio exige 1.450 alunos distintos, ordenação com nomes empatados, 17 propinas
  vencidas por aluno (uma propina paga excluída), matrícula sem sessão com ano compatível
  e exclusão de outra sessão do mesmo ano. Valida também a primeira página directa,
  o total de cada escola e a rejeição fora da escola ou sem sessão.
- **Portal do aluno:** Chromium monta o hook e o cliente Auth reais numa página de
  fixture. Um endpoint só de loopback confirma o cookie junto ao GoTrue. Duas sessões
  reais para o mesmo actor exercitam troca com pedido atrasado, cancelamento, coalescência,
  403/recuperação, troca do aluno e saída. O corpo da leitura é sintético; não se consultam
  notas, pagamentos ou dados de alunos reais.

Este ensaio substitui os transportes simulados por Auth/REST reais, mas não prova que as
políticas do banco hospedado ou o middleware do Worker estejam homologados. Não publica
a aplicação nem altera a configuração de produção. Uma falha deve bloquear a promoção,
não ser reduzida a aviso nem transformar os casos negativos em mocks.
