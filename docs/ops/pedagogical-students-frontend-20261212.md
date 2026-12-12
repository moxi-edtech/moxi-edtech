# Alunos no frontend pedagógico — 12/12/2026

Branch local: `fix/pedagogical-interface-parity`, base `f889e29fb`.
Estado: implementação e validação local deste percurso; sem homologação autenticada ou publicação.
O diff anterior da branch foi preservado. Este documento descreve apenas o incremento de Alunos.

## Problema e composição canónica

A área `alunos` exigia um identificador de aluno e devolvia 404 quando aberta como listagem.
O cartão académico não oferecia destino para a lista. A navegação agora reutiliza
`AlunosListClient` e `AlunoPerfilPage`; não foi criado um segundo módulo de alunos.
Menu, atalho e indicador apontam para o mesmo percurso existente.

O modo académico da listagem conserva pesquisa por nome/processo, ordenação,
filtros de turma/classe/turno/matrícula/ano, paginação e consulta da ficha.
O URL da ficha e o regresso à lista transportam os filtros académicos.
A tabela torna-se uma lista de cartões a 390 px, com a acção Consultar visível,
sem duplicar as linhas ou os dados. O painel de filtros cabe no viewport.

## Autoridade e dados

A composição continua dependente da identidade/vínculo fresco, de `students.read`
e do contrato de leitura instalado. Quando o contrato está indisponível, a página
apresenta o estado e permite repetir; não monta a listagem nem a ficha.
A API e os leitores SQL existentes conservam a autoridade final.

No modo académico não são apresentados BI, login, contactos, finanças ou controlos
de criação, arquivo, prioridade, pagamento, gestão de acessos e exportação administrativa.
O modo administrativo conserva estes controlos existentes. A exportação académica
não é concedida neste incremento: o contrato administrativo actual não a autoriza.
Nenhuma API, migração, permissão, writer ou dado real foi alterado nesta intervenção.

## Recuperação, consultas e custos

A listagem aceita o cursor existente e também nextOffset, necessário em Nome A-Z.
Pedidos substituídos são cancelados e respostas antigas são ignoradas. A alteração
de filtros deixa de disparar os dois efeitos redundantes anteriores.
Falhas têm mensagem e retry, sem serem apresentadas como zero alunos.
A mudança de ano recompõe os filtros no servidor, preservando pesquisa e ordem.

As opções usam leituras existentes com escola/ano explícitos: até 50 anos e
50 turmas (51 para detectar truncagem); uma indisponibilidade/truncagem é indicada.
O modo académico não consulta a API administrativa de opções de turma.
Não houve dependência, serviço, polling ou cache novo. p95 não foi medido.

## Verificação executada

| Verificação | Resultado |
|---|---|
| Novos testes de navegação, projecção e regressão administrativa | 5/5 |
| Regressões dirigidas de alunos, exportação, dashboard, portal e layout | 42/42 |
| TypeScript do web | exit 0 |
| ESLint dirigido nos cinco ficheiros de código | zero erros |
| git diff --check | sem erros |
| Navegador 1280 px | tabela e filtros dentro do viewport |
| Navegador 390 px | cartões, acção de 44 px e filtros sem recorte/scroll horizontal |
| Paginação | 30 → 60 linhas, com os filtros preservados |
| Erro 503 e retry | indisponibilidade explícita e recuperação observadas |
| Respostas fora de ordem | resposta antiga não substitui a pesquisa nova |
| Director-Geral | controlos e filtros administrativos presentes no modo original |

A regressão de inset administrativo detectada nos testes foi revertida; o espaçamento
padrão anterior foi preservado. O recorte mobile detectado no browser foi corrigido
e reinspeccionado: painel entre x=16 e x=374 no viewport de 390 px.

Os testes de navegador usaram os componentes reais com Auth, navegação e respostas
HTTP simuladas, sem acesso à produção. A abertura autenticada da ficha completa,
RLS/Storage e a publicação não foram homologadas por estes testes.
O Remote Desktop Commander foi usado para verificar o diff no dispositivo autorizado.

## Ficheiros deste incremento

- `apps/web/src/components/escola-admin/AlunosListClient.tsx`
- `apps/web/src/app/escola/[id]/direccao/page.tsx`
- `apps/web/src/components/institutional-access/DirectorAcademicDashboard.tsx`
- `apps/web/src/lib/institutional-access/director-routes.ts`
- `apps/web/src/lib/aluno/academic-list-navigation.ts`
- `apps/web/tests/unit/pedagogical-student-list-ui.spec.cjs`

Sem commit, push, merge ou deploy neste incremento. Os bloqueios de backend
continuam independentes desta preparação do frontend; não há declaração de paridade integral.
