# PostgREST/Warp — backlog de execução e handoff

Branch `fix/postgrest-warp-performance`; PR #797 (Draft). Não fazer merge/deploy até certificação. Produção intacta.

## Evidência e diagnóstico

Amostra de 19/12: 866 logs Warp de timeout (não equivalem a 866 falhas HTTP); 44.464 pedidos REST, 44.343 2xx e 2 5xx. RPC `pedagogical_joint_coordinated_v1`: 10 pedidos, p95 69,9 s, máximo 125,217 s, um 5xx. Não está demonstrada causalidade com saturação CPU. Realtime WAL e refresh de MVs são hipóteses separadas.

## Estado e próximos blocos

- [x] 01 — reconciliar main (3f1e8c0e2); voltar a verificar divergência antes de integrar.
- [x] 02 — paginação financeira (6e5a3cce6); testes simulados de >1000 linhas, cap 700 e falha página 2. Pendentes testes persistentes, filtro ano/session legado, escolha determinística da matrícula, collation, consistência entre páginas e homologação real.
- [x] 03 — SWR concorrente (ba88c80a7); testes simulados de deduplicação, abort e resposta obsoleta. Pendentes testes persistentes, HTTP não-2xx, isolamento por sessão, limite de lastAt, reset TabHome e semântica de refresh/throttle; typecheck/browser.
- [ ] 04 — candidato SQL c558c84be preserva checks de integridade e ano. CI PG17 run 50521600421, step 10 aprovado (plan antes/depois, apply, ACL helper, active slots). Isto comprova apenas os cenários executados, não equivalência universal.
- [ ] 05 — optimização RPC: medir e rever plano; confirmar hashes predecessores, owner/EXECUTE do helper e equivalência do snapshot/revision com leitor oficial. Não flexibilizar RLS.
- [ ] 06 — índices: verificar duplicação, selectividade, locks de instalação e convenção das migrações; plano de instalação incremental seguro, sem replay.
- [ ] 07 — Realtime: auditar seis tabelas sem listener, confirmar consumidores e impacto antes de retirar publicação.
- [ ] 08 — crons: auditar nove refreshes */10, dependências, freshness e custo; não alterar cadência sem evidência.
- [ ] 09 — CI/homologação: investigar falha Exportação de listas nominais (run 50521600573), distinguir regressão da branch de falha preexistente; repetir CI na base reconciliada, validar sessões reais e isolamento.
- [ ] 10 — deploy coordenado: aprovação explícita, contratos incrementais, rollback, deploy único Cloudflare, telemetria antes/depois e validação HTTP autenticada.

## Gate 04-A — matriz negativa (P0)

Executar predecessor e candidato com fixtures idênticas, sessões autenticadas e claims válidos. Comparar SQLSTATE, resposta e ausência de mutações. Cobrir Director Geral e Pedagógico (mesma capacidade académica), professor/secretaria sem capacidade requerida, anon, sessão expirada, tenant cruzado, turma fora do polo permitido, turma encerrada, ano inactivo/arquivado/inconsistente, turno inválido, disciplina duplicada, limites 500/501, revisão/token obsoleto ou de outro actor/tenant. Testar ACL de todas as funções privadas, owner efectivo e acesso público apenas authenticated. Registar diferenças intencionais explicitamente. Não alterar permissões para fazer testes passar.

## Gate 04-B — concorrência (P0)

Duas conexões independentes PG17 com barreira determinística, mesma turma/professor/slot e revisão inicial. Testar apply/apply, apply/publicação, apply/atribuição, revisão alterada entre preview/apply e operações disjuntas. Verificar serialização ou rejeição canónica, ausência de deadlock inesperado, grupos duplicados, perda de actualização e escrita parcial. Comparar estado persistido antes/depois, locks e SQLSTATE. Testes repetíveis com timeout e cleanup em DB descartável.

## Gate 04-C — performance (P0)

Benchmark predecessor/candidato em PG17 descartável com mesma fixture, distribuição e índices controlados; separar ganho dos índices do ganho SQL. Medir preview e apply (rollback/reset entre iterações), casos 2/3+ turmas, slots históricos e volume representativo, warm/cold cache documentado, concorrência 1/2/5 sessões. Registar amostras, p50/p95/p99, EXPLAIN (ANALYZE, BUFFERS) dos leitores internos, locks e erros; comparar resultados normalizados e estado persistido. Não usar produção para carga. Não afirmar ganho sem medições; definir orçamento de latência com responsável antes de aprovar release. O p95 histórico de 69,9 s é referência observacional, não baseline controlada.

## Restrições

Sem service_role como bypass, sem enfraquecer RLS, sem replay histórico, sem merge/deploy automático. Corrigir em blocos pequenos e anexar evidência reproduzível de cada gate à PR. CI verde não substitui homologação nem benchmark.

## 04-A.2 — Auditoria de paridade académica (2026-12-19)

Estado: BLOQUEADO. PR #797, commit 34bc63cef, CI 11 success / 11 failure.
Evidência: https://github.com/moxi-edtech/moxi-edtech/actions/runs/50524676758 (job 155897506594). A etapa Coordinated joint lesson repair falhou com JOINT_REPAIR_FORBIDDEN (42501), no guard inicial do contrato predecessor. O candidato optimizado não foi atingido nessa execução.

### Achados estáticos
- `pedagogical_joint_coordinated_plan_v1.sql`: guard inicial exige role authenticated, auth.uid, sessão live, tenant corrente, pedagogical_domain_restricted e as capacidades teachers.assign, schedules.manage, schedules.sync_assignments.
- `pedagogical_assignment_authority.sql`: definição original da autoridade institucional distribui capacidades assimetricamente; pedagogical_assignment_allowed exige membership_role diretor_pedagogico, além de tenant, capacidade, ano activo, turma aberta e polo.
- `pedagogical_domain_fence.sql`: pedagogical_domain_restricted identifica o principal pedagógico e participa em políticas RLS restritivas financeiras. NÃO alargar esta função ao director geral indiscriminadamente.
- Limitação: as redefinições posteriores ainda precisam ser reconciliadas com a ordem efectiva de instalação PG17. O predicado individual responsável pelo erro ainda não foi demonstrado em execução.

### Backlog bloqueante
- [ ] 04-A.2a: extrair definições efectivas após instalação; diagnosticar cada predicado do guard separadamente com identidades DG e DP independentes.
- [ ] 04-A.2b: unificar capacidades académicas na autoridade canónica, preservando gates institucionais e restrições financeiras/administrativas. Não conceder acesso por excepção na RPC.
- [ ] 04-A.2c: separar autorização académica positiva da restrição negativa de domínio; reconciliar consumidores de horários, atribuições e aulas conjuntas.
- [ ] 04-A.2d: certificar leitura, confirmação, publicação oficial, persistência, histórico e atribuições para DG e DP em sessões independentes; verificar professor/secretaria sem capacidades, anon, sessão expirada/revogada, tenant e polo alheios.
- [ ] 04-A.2e: reconciliar as restantes falhas do CI; não avançar para merge/deploy sem evidência verde.

Testes já publicados: 10789bead (papéis e sessões) e 34bc63cef (publicação por ambos os directores). Os testes actuais alternam o papel da mesma identidade numa transacção descartável; não constituem prova de sessões independentes. Nenhuma alteração de autorização, RLS ou produção foi aplicada nesta auditoria.

## Reconciliação com a main (2026-12-19)

Base incorporada: `a4ed2cefc` (inclui #794 e #799). As quatro sobreposições foram reconciliadas preservando a autorização e a publicação da #794, a geração de documentos da main e as optimizações e verificações da #797.

O candidato `pedagogical_joint_coordinated_perf_v1.sql` ainda exige os três predecessores anteriores à #794. O workflow põe a experiência antiga num banco PG17 descartável separado. No banco principal de testes, instala a autoridade da #794, executa os dois perfis e confirma que o candidato antigo é recusado pelo seu próprio guarda. O candidato não foi declarado compatível nem instalado em produção. Não interpretar este teste de recusa como aprovação da optimização.

Próximo passo para 04-A.2/05: portar a optimização sobre as definições posteriores à #794 preservando as decisões da autoridade académica; repetir a matriz com identidades e sessões independentes, confirmar comparação sem mutações inesperadas, concorrência e benchmark. Sem merge em main, deploy ou replay.

## Warp pós-#794 — primeira fatia de código

`pedagogical_joint_moves_perf_after_authority_v1.sql` altera **só** o planeador de movimentos: evita materializar o conjunto geral e filtra turma, disciplina e docente antes de resolver os tempos activos. Confere o predecessor instalado após a #794, exige uma ocorrência por fragmento, valida o corpo final e recusa alteração de owner, ACL, modo de segurança, configuração ou volatilidade. Não muda escritor, verificação de sessão, revisão, autorização, locks de negócio nem leitor oficial.

O workflow compara o JSON integral dos planos novo e anterior sobre as mesmas linhas, antes de confirmar a publicação de três tempos nos cenários da Direcção-Geral e Pedagógica. O candidato antigo mantém-se isolado e não é instalável depois da #794. Nenhum SQL executado em produção.

Ainda não medido: benchmark com distribuição realista e concorrência. **A substituição do editor inteiro por um leitor leve não faz parte desta fatia**: primeiro é preciso reutilizar as verificações do editor, incluindo autorização, ordem das rejeições e limites 500/501, sem duplicar ou enfraquecer o contrato. O PG17 verifica casos sintéticos; comparação entre sessões independentes e certificação integral continuam pendentes.

## 04-A.2 — identidades distintas (fixture PG17)

No head `ea921b6`, o [PG17 aprovou](https://github.com/moxi-edtech/moxi-edtech/actions/runs/50531667856) a comparação integral do plano optimizado e a publicação nos dois perfis. O CI geral continuou vermelho (12/22 workflows); o typecheck acusa a paginação financeira em `api/financeiro/alunos/route.ts`. Não confundir o gate PostgreSQL com certificação do release.

O ensaio agora usa sujeitos, vínculos e linhas de sessão distintas para Direcção-Geral e Pedagógico, com publicação exercitada em invocações separadas de psql. Compara o conteúdo dos planos sem a confirmação, que deve permanecer vinculada ao actor. Inclui negação de confirmação por outra identidade, professor, secretaria, anónimo, sessão expirada e revogada; após as negativas, a proposta original continua igual. São fixtures descartáveis, não sessões reais de produção. Ainda não prova concorrência entre os dois directores. Nenhuma alteração da autoridade ou instalação em produção neste bloco.

## 09 — Desbloqueio dos checks (19/12)

- As asserções legadas foram alinhadas ao polling visível (15 s, cancelamento e sem pedidos concorrentes) e à verificação de `teachers.assign` restrita à escola/actor/atribuição. Sem mudanças no runtime.
- Os dois jobs full-schema observaram SQLSTATE 42P13: o replay de Novembro troca o nome de saída de `tenant_profiles_by_ids(uuid[])`; Março e o leitor final usam `numero_processo_login`. Só o staging descartável conserva o nome de saída, sem trocar a função, ACL, filtro ou corpo. A migração versionada e a produção não são alteradas.
- Validação local: asserções corrigidas verificadas na fonte, com mutações negativas; staging isolado altera uma única linha e recusa um segundo staging. CI completo ainda por confirmar. Isto não certifica concorrência, latência nem instalação.

### 04-C — medição inicial do leitor de movimentos

O PG17 compara 100 pares úteis por perfil (DG e DP), com cinco pares de aquecimento e ordem alternada, sobre o mesmo snapshot. O log `WARP_PLANNER_BENCH` publica as amostras, mínimo, p50, p95, p99 e máximo de cada variante, e o teste exige o mesmo plano em cada par. Sem limiar de CI para medições de runner partilhado. É um ensaio do leitor isolado, de fixture pequena, cache quente e uma sessão; não encerra 04-C. Faltam volume, cache fria, RPC completa, índices, aplicação com rollback e carga concorrente.

### 04-B — primeira corrida real no escritor

O novo teste cria um clone PG17 descartável com a fixture aprovada, abre sessões independentes da Direcção-Geral e Pedagógica e obtém duas confirmações válidas ligadas aos respectivos actores. O vencedor executa a publicação sem fechar a transacção; o outro escritor deve receber PT409. Um terceiro leitor verifica que não houve estado parcial. Após o commit, verifica um único resultado, as três aulas, os horários arquivados e a edição não relacionada que ficou no rascunho. Uma nova tentativa com a confirmação antiga também não pode gravar. Implementado; execução de CI pendente. Não substitui apply/publicação, apply/atribuição, nem concorrência entre escolas.

### 07–08 — auditoria de catálogo e custos (19/12, ~21:57 UTC)

- A publicação `supabase_realtime` contém oito tabelas. A branch tem subscrições confirmadas para `admin_activity_events` (feed e badge) e `notificacoes`. Para `aula_eventos`, `aulas`, `atividade_entregas`, `atividades_pedagogicas`, `outbox_notificacoes` e `planos_aula` não se encontrou subscrição directa na branch. O `AulasOperacionaisPanel` usa polling condicionado. Candidatas a revisão, não a remoção automática: confirmar consumidores externos e código efectivamente publicado. Os contadores acumulados do catálogo somam 29/922 mutações nessas seis tabelas; não medem bytes WAL nem CPU, nem constituem uma janela de 24 horas.
- Em 24 h, os três refreshes activos de 10 min encontrados no catálogo (turmas para matrícula, contagem de admissões e turmas sem preço) tiveram 144 execuções cada e zero falhas, somando 25,8 s, 16,9 s e 13,8 s de duração, respectivamente. Top cursos usa fila suja (144/0; 12,8 s), não refresh integral. A reparação periódica da outbox não é refresh de MV. A lista histórica de nove não descreve a cadência instalada.
- O boletim horário domina a duração observada (24/0, 119,7 s total, p95 19,952 s). Já ignora estado limpo e serve RAA e fecho académico. Não alterar a cadência: medir primeiro o caminho com alterações pendentes numa fixture e preservar o limite de desactualização. O leitor financeiro novo não usa a vista antiga, mas a vista tem consultas autenticadas no histórico de `pg_stat_statements`; faltam deltas recentes para dizer que já não é usada. Duração de cron não prova carga de CPU nem causa dos timeouts.

A auditoria foi somente de leitura (`pg_catalog.pg_publication_tables`, `cron.job`, `cron.job_run_details`, `pg_stat_user_tables` e `pg_stat_statements`). Nenhum cron, publicação nem dado de produção alterado.

### Correcção isolada: não montar o ecrã inteiro para ler a revisão

**Decisão:** retirar o planeador de movimentos anterior do plano de rollout. A
mediana e o p95 do microbenchmark pioraram 39–42%. O novo candidato não altera
esse planeador. No perfil da operação inteira, o editor foi chamado 4 vezes na
prévia e 7 na aplicação, por operação. Em tempo inclusivo acumulado, o editor
representou cerca de 89% da prévia no Pedagógico e 60% na Direcção-Geral. O
planeador isolado representou cerca de 7% e 28%, respectivamente. Tempos
inclusivos podem conter outros leitores e não se somam entre si.

**Fronteira:** `pedagogical_joint_editor_projection_v1.sql` extrai um corpo
canónico para uma função privada invoker. O editor público continua a devolver
os mesmos dados; só o coordenador e o aplicador deixam de calcular candidatos
visuais e histórico de versões quando precisam apenas do snapshot canónico. A
autorização, ano/turno, integridade, limites, confirmação e locks mantêm-se.
Não modifica a atribuição inicial, cujo corpo instalado difere do da fixture.
Os três predecessores e donos foram conferidos em leitura no catálogo; o
candidato recusa definições diferentes, reaplicação e alterações de metadados
das funções existentes. A função privada não é executável pelos papéis da API.
Sem alteração de interface, serviço, cron, quota ou dados de produção.

**Perfil local PG17.12**, mesma base sintética, cache quente, 5 aquecimentos
descartados e 30 amostras por configuração/papel/fase, execução em blocos
separados (ordem dos papéis invertida), publicação com verificação dos
constraints diferidos e rollback por amostra. p50/p95 em ms:

| Perfil/operação | Anterior | Candidato |
| --- | ---: | ---: |
| Pedagógico — prévia | 135,4 / 204,3 | 41,9 / 60,2 |
| Pedagógico — publicação | 297,2 / 387,3 | 110,1 / 157,1 |
| Direcção-Geral — prévia | 28,8 / 44,7 | 22,6 / 36,2 |
| Direcção-Geral — publicação | 117,1 / 169,5 | 86,6 / 128,3 |

O ensaio regista amostras, mínimo/máximo, quantis e tempo inclusivo/exclusivo por
função em `WARP_RPC_PROFILE` (activar com `-v profile_warp_rpc=true -v
joint_authority_installed=true` no teste de plano, após preparar o PG17
incremental). Compara a via SQL autenticada, não o HTTP PostgREST nem o tempo
de commit. Dados pequenos, sem cache fria ou concorrência no benchmark; não
extrapolar percentagens para escolas reais nem tratar a medição como causa
demonstrada dos timeouts em produção.

**Verificação e reprodução:** sobre a fixture incremental, aplicar só o
candidato num clone descartável e correr
`pedagogical_joint_coordinated_plan_assert.sql` nos dois papéis. O ensaio de
paridade `pedagogical_joint_editor_projection_parity.py` exige dois clones da
mesma fixture com `joint_seed_only=true`:
`setup_resolution_warp_concurrency_fixture` (anterior) e
`setup_resolution_warp_profile_fixture` (candidato), e verifica igualdade
integral do editor e da prévia, 500/501 salas, nos dois papéis. Correr também
`pedagogical_joint_coordinated_concurrent.py` com a fixture do candidato na
base de corrida descartável. Sem replay histórico.

**Release:** candidato, não migração aplicada. Sem merge, deploy ou cargas em
produção. Antes de instalar: repetir numa fixture de volume representativo e
com HTTP autenticado, verificar locks em carga controlada, e resolver de forma
explícita os dois gates full-schema sem fingir que a validação incremental os
substitui. Manter a #797 em rascunho.

## Homologação incremental de 20/12

Consultar [procedimento de promoção e telemetria](postgrest-warp-797-release.md).
O escopo proposto não muda nenhuma migração histórica, gate de replay ou
script de compatibilidade histórica. Os dois índices experimentais de horário
e notificações não fazem parte da instalação do leitor. Os runs antigos de
schema integral permanecem falhados; o erro está na reconstrução do histórico,
não nos testes da patch. Na revisão nova, o diff líquido contra a main não tem
paths que disparem esses dois workflows. O workflow incremental executa a
compatibilidade/autorização e paridade da projecção em clones separados.

- **PG17.12, execução local da sequência incremental:** passou. Mesma resposta
  completa do editor e da prévia com ambos os directores, inclusive com 500
  salas; 501 recusado pelo mesmo contrato. A conferência usa cópia da mesma
  base sintética, não horários reais.
- **Matriz negativa do coordenador:** prévia e confirmação, em conexões
  separadas: outro tenant, sessão ausente, expirada, revogada ou de outro
  actor, anon, docente e Secretaria sem a capacidade. A guarda de sessão
  consulta as linhas reais do fixture em `auth.sessions` (claims sintéticos,
  sem JWT HTTP). Antes e depois não mudam quadros, versões e vínculos. A suíte
  incremental também cobre o âmbito escola/ano/polo no escritor e editor.
- **Concorrência:** apply/apply e leitura durante apply não confirmado. Apply
  concorrente do DG é recusado; o vencedor DP grava apenas uma vez, preserva o
  arquivo e o rascunho não relacionado. Novo ensaio contra publicador e
  atribuidor reais, enquanto o vencedor mantém os seus locks, recusa ambos
  sem alteração parcial. Ainda não simula duas escolas em edição simultânea
  neste RPC; não é ensaio de disponibilidade de produção.
- **Financeiro e cache:** testes de cursor, paginação, filtros de matrícula e
  cache por sessão. O handler Financeiro retorna 1.450 alunos e as 17
  mensalidades vencidas de cada, em fixture com cap REST de 700; prova
  recusa de sessão ausente, tenant externo e erro tardio sem dados parciais.
  Transporte, fornecedor de auth e dados são simulados. A lista usa matrícula
  da sessão pedida primeiro e aceita ano numérico só quando a sessão antiga
  está vazia. A versão do Top de Incumprimento baseada em outra vista fica
  fora: o catálogo confirma que o Radar actual aplica papéis financeiros
  específicos e a vista substituta tem contrato diferente de âmbito e
  agregação. A rota de Radar publicada deve ficar como está até provar
  equivalência de autorização, valores e actualidade.
- **Cache SWR:** resposta HTTP não-2xx não é cacheada como dados; encerramento
  ou troca de sessão cancela leituras, invalida mistura de dados e reidrata
  a página pelo novo contexto. Revalidação com token actualizado da mesma
  sessão preserva leituras válidas. Homologação autenticada com o fornecedor
  e verificações de browser real continuam separadas da fixture.

### Volume histórico e concorrência na RPC inteira

Executar `supabase/ops/tests/run_pedagogical_joint_rpc_performance_matrix_pg17.sh`
sobre a base local incremental, com clones independentes e sem replay. O ensaio
concentra 5.901 itens em três turmas, sendo 5.885 arquivados; é um cenário de
stresse de histórico, não a distribuição do tráfego real. Perfil completo por
actor e fase: 5 chamadas de aquecimento, 30 medidas; o apply passa pelo
publicador, força checks diferidos e é revertido para repetir o mesmo estado.
Os ensaios de carga da prévia usam 1/2/5 conexões em paralelo; os ensaios de
concorrência de escrita que verificam persistência estão na suíte incremental.
Sem HTTP, disco frio ou latência de commit, e sem causalidade comprovada para os
timeouts Warp. O teste de UI do hook foi montado com React e DOM simulado:
comprovou troca de sessão, resposta obsoleta ignorada, 403 e recuperação, não
homologação em browser real. O handler e a camada SWR integram a bateria
focada de 29 testes TypeScript, toda aprovada.

Comparação no perfil de histórico (p50/p95, ms):

| Configuração | DP prévia | DP apply | DG apply |
| --- | ---: | ---: | ---: |
| Predecessor | 143,0 / 182,9 | 387,5 / 470,9 | 369,9 / 435,3 |
| Só projecção | 129,2 / 180,5 | 379,9 / 481,7 | 401,6 / 507,2 |
| Só índices de horários | 195,7 / 274,8 | 594,2 / 719,3 | 557,0 / 635,5 |
| Projecção e índices | 211,6 / 433,5 | 653,5 / 1.132,3 | não usado para a decisão |

Com cinco conexões concorrentes do DP (70 prévias por variante), p50/p95 de
245,5/471,5 para 200,0/260,4 ms com a projecção. É um ensaio curto, por blocos
de ordem fixa; não certifica o ganho global. A mediana de publicação muito menor
na base pequena não se repetiu e o p95 de DG piorou na base de stresse. A
instalação da projecção ou do pacote de índices fica retida: primeiro repetir
em ordem alternada, com distribuição de versões mais representativa, e
confirmar resultados no fluxo HTTP com sessão. A instalação das notificações
não é pré-requisito e não teve benefício comprovado.

No perfil da prévia do Pedagógico sob histórico, a primeira atribuição
(`pedagogical_joint_first_assignment_v1`) ocupou cerca de 124 dos 148 ms
inclusivos da RPC base. A projecção baixou a família de chamadas do editor de
cerca de 20 para 8 ms, mas deixou a primeira atribuição em cerca de 123 ms.
Na publicação, o escritor e o publicador também são substanciais. A próxima
medição deve abrir os planos dessas rotinas sobre a definição instalada,
sem eliminar validações ou reduzir o tempo limite para esconder lentidão.
