# #797: instalação incremental e observação

**Estado:** procedimento preparado, não é ordem de instalação. Sem replay, sem
aplicar candidatos automaticamente e sem utilização de dados de alunos em ensaios.

## Alcance e gates

A entrega reutiliza o editor canónico, o coordenador e o escritor dos horários.
A apresentação do editor mantém a resposta integral; só o coordenador e o
escritor usam a projecção interna. A autorização efectiva permanece nas funções
existentes. Em separado, o Financeiro mantém a leitura vinculada à escola e ao
ano, e a UI não deve apresentar dados de outra sessão durante a revalidação.
Não há novo serviço nem aumento de plano.

Os dois runs de esquema integral de #797 falharam antes de testar a entrega
(`42P01`, `public.horario_versoes`). O escopo desta revisão não contém alterações
ao ledger nem ao auxiliar de replay: removemos da promoção duas propostas de
índice ainda não instaladas e mantivemo-las como ensaios operacionais. Não se
alteram os workflows de esquema integral, os respectivos gates nem o estado
dos runs anteriores. Eles continuam aplicáveis quando houver alterações ao seu
escopo. Se o branch protection exigir um resultado desses jobs mesmo fora do
escopo, a promoção fica bloqueada; não marcar como verde nem forçar merge.

## Ordem operacional (só após aprovação)

1. Fixar SHA da aplicação e confirmar CI incremental no mesmo SHA. Validar HTTP
   autenticado com DG e DP em sessões distintas, falhas de autorização e
   concorrência, e comparar Financeiro e SWR com contas de teste. Não usar o Zinga
   para semear concorrência. Guardar baseline de 24 h das métricas abaixo.
2. Publicar primeiro a aplicação compatível que emite telemetria para a RPC antiga
   e para a optimizada. Só prosseguir com o deploy verificado. Não há nova RPC
   pública, tabela, permissões ou flags a ligar.
3. No catálogo de destino, confirmar owner, assinatura, ACL, hash dos três corpos
   precedentes e inexistência do helper. Comparar também a dependência de
   `current_user` e o `search_path`. Exportar, em acesso restrito, os três
   `pg_get_functiondef` exactos do predecessor e guardar as ACLs para conferência.
   Mudou um hash? Parar, reconciliar e ensaiar sobre o novo predecessor.
4. Aplicar apenas `pedagogical_joint_editor_projection_v1.sql` numa sessão
   identificada como o destino correcto. Uma transacção, lock de 4 s; nenhum
   `supabase db push`, sem replay. Aguardar confirmação do commit, conferir no
   catálogo que as assinaturas e ACLs são as mesmas e que os três papéis comuns
   não têm EXECUTE no helper. Fazer consulta autenticada de prévia com contas de
   homologação e confirmar escrita e leitura de volta em escola de teste, sem
   tocar em horários reais. Não repetir se o resultado for incerto: consultar
   catálogo e estado antes de qualquer nova tentativa.
5. Os dois candidatos antigos de planeador não entram. Os índices são uma
   decisão independente do leitor. Só instalar os índices com benefício medido,
   um de cada vez, fora de bloco transaccional, via `CREATE INDEX CONCURRENTLY`.
   Conferir índices equivalentes, espaço, locks e transacções longas antes de
   começar; após cada comando verificar `indisvalid`, `indisready` e definição.
   Um índice inválido não é instalação concluída. Não repetir por cima: verificar
   definições e só remover o artefacto inválido da tentativa com operação
   concorrente autorizada.

## Telemetria e critério de interrupção

- Cloudflare: evento `academico.aula_conjunta.rpc` (fase, sucesso/erro, duração
  e código SQLSTATE permitido). Agrupar por fase e janela, comparar contagem,
  p50/p95/p99, `57014` (cancelamento/timeout), `40001`/conflitos de revisão
  e 5xx HTTP. Usar `request_id` para unir a métrica da RPC e o resultado HTTP
  existente, não contar fases internas como falhas distintas. Um 409 funcional
  previsto não é falha de infra. Eventos não contêm argumentos, mensagens do
  banco, nomes, tokens ou identificadores de turma/professor.
- Supabase: observar variação de chamadas e de tempo de execução total no
  `pg_stat_statements` quando activo, sem reset; guardar timestamp de reset,
  não tratar média do total como percentil. Cruzar erros com SQLSTATE e horário,
  e medir espera/locks apenas durante o incidente. No índice, comparar planos,
  buffers e custo de manutenção, não apenas `idx_scan` cumulativo.
- Conferir nos primeiros 15 min, após 1 h e em 24 h. Reportar sempre o tamanho
  da amostra; com menos de 30 por fase publicar contagem e dispersão, sem
  concluir sobre p95 de produção. Regressão sustentada de p95 (>20% em duas
  janelas com amostra suficiente) ou aumento de timeouts pede investigação;
  autorização indevida, diferença funcional ou estado parcial pede interrupção
  imediata e rollback. Não confundir pouco tráfego com ausência do problema.

## Reversão da projecção

Restaurar os três DDL capturados acima numa única transacção, com lock de 4 s,
somente depois de conferir que o instalado ainda é a revisão promovida
(não sobrepor mudança posterior). Restaurar primeiro coordenador e escritor,
depois o editor, e só então remover o helper privado sem CASCADE. Conferir ACL,
catálogo, paridade e leitura autenticada. Índices criados independentemente
podem ser retirados com `DROP INDEX CONCURRENTLY` após conferência de uso.
A aplicação é retrocompatível com o predecessor: reverter o SQL não precisa
reverter outras entregas da main.
