# KLASSE ID — uma identidade, múltiplas funções

Estado: incremento 1 — contrato de apresentação isolado e discovery de integração. Não autoriza instalação, alteração de dados ou deploy.
Base de planeamento: main 5e946b3d08ef5c4885c4e9efe1bcc0024570afa1. Dependências: PR #550 (Institutional Access Foundation, head observado 01d2054a73a6df6bc604c0ba81eeac75d9f3bb95) e PR #666 (credenciais, reset e alteração voluntária). Antes de implementar, reconciliar com os heads efectivamente integrados; não criar autoridade concorrente.

## Problema e evidência
- apps/auth/lib/getUserTenants.ts devolve um role por tenant e elimina duplicados por tenantId; select-context escolhe tenantId, não atribuição.
- apps/auth/app/select-context/choose/route.ts grava um contexto contendo role e tenant e actualiza current_escola_id. Contexto é navegação, não autorização.
- resolve-school-staff-access.ts lê papel único via maybeSingle em escola_users.
- create_or_update_professor_academico e endpoint docente actual protegem o provisionamento de uma nova identidade com marcador servidor e rejeitam colisões. Não retirar essas protecções para reutilizar contas existentes.
- Produção, consulta read-only em 12/12/2026: zero linhas teachers ligadas a escola_users com papel administrativo na mesma escola para os papéis admin, admin_escola, staff_admin, admin_financeiro, admin_secretaria, secretaria, diretor, diretor_pedagogico e financeiro. Isso não mede pessoas duplicadas nem prova ausência de outros tipos de vínculo.
- #550 já propõe catálogo, atribuições múltiplas, escopos, delegação e lifecycle. Ainda draft, sem instalação hosted/cutover; deve ser a fundação única.

## Decisão proposta
Uma pessoa = um auth.users.id, um profiles.user_id, credencial única.
Um vínculo institucional por pessoa/escola/produto; N atribuições explícitas e revogáveis por vínculo, no modelo #550. teachers/professores são extensões docentes, não uma segunda identidade.
Professor + secretaria, professor + director pedagógico ou professor + outro cargo autorizado: mesmo perfil; direitos por atribuição e escopo. Não criar papel composto professor_secretaria, não concatenar permissões, não duplicar linhas de escola_users para simular funções.
Não alterar profiles.role, app_metadata.role ou user_metadata a cada troca de portal. Compatibilidade legada apenas durante migração com fronteira explícita, nunca fallback que reintroduza privilégio revogado.
Escolha do portal é UX; autorização real depende do vínculo, atribuição viva, escopo, sessão e rotação. Avaliar isolamento do contexto activo no backend; não confiar em cookie, URL ou header do cliente. Nunca reduzir segregação financeira nem ampliar competência docente sobre turmas não atribuídas.

## UX
- Cadastro: procurar identidade existente no tenant com autorização; associar função docente ou administrativa explicitamente; exibir confirmação e preservar a credencial. Não expor existência de contas externas por e-mail/BI.
- Topbar e shell: separadores de áreas disponíveis (não selector de papéis), apenas quando houver mais de uma área. A URL identifica o contexto, reutilizando as rotas existentes. Troca sem novo login; limpar caches/drawers/dados sensíveis do contexto anterior. Uma área: fluxo directo. A escola e o polo são contextos distintos, validados no servidor. URLs directas e dois separadores não podem misturar dados.
- Uma senha, MFA e recuperação por pessoa. Revogar um papel não revoga automaticamente outros papéis. Suspender vínculo não suspende outras escolas; desactivar a conta global bloqueia tudo.
- Reset por escola de identidade partilhada exige política específica: não permitir tomada de conta de outro cargo ou tenant. Reutilizar recuperação pessoal/autoridade global; preservar o limite de reset de professor exclusivo da #666 até revisão explícita.

## Incrementos
1. Inventário read-only: constraints, índices, FKs, consumidores de profiles.role/escola_users.papel, JWT, RLS, Storage, Realtime, cache, auth redirect e escritores. Comparar com #550, matriz e conflitos de funções; mapear casos sem inferir identidade por nomes.
2. Reconciliar #550 e #666; homologar fundação incremental e autoridade de atribuições; não replay histórico. Validar grants, locks, idempotência, revogação, compatibilidade de leitores, EXPLAIN e custo das policies.
3. Acrescentar variante explícita de associação de função no provisionamento canónico: identidade verificada, operador autorizado, papel delegável, mesma escola, não auto-elevação; operação transaccional com auditoria. Não alterar credenciais, não criar conta nova e não enfraquecer guarda de criação de conta docente. Preservar IDs de professores e registos académicos.
4. Contextos/Topbar: lista server-side das atribuições disponíveis e troca de contexto; reconciliar auth redirect, AppShell, layouts aluno/professor e chave de cache por utilizador, escola e escopo. Proteger chamadas API/RPC directas e múltiplos separadores.
5. Reconciliação de duplicados (opcional, separada): relatório de impacto e identificação forte, confirmação humana, plano de dependências de FK e preservação de histórico/auditoria, backup e revogação segura. Nenhuma fusão automática por nome, e-mail ou BI. Não apagar contas em massa. Não reescrever actor histórico.
6. Homologação com JWT real, dois tenants e contas descartáveis. Activação opt-in num tenant piloto após CI integral, evidência de isolamento e rollback definido. Nenhum dado real alterado nesta fase.

## Aceitação mínima
- professor + secretaria: uma conta, dois portais, mesma senha, dados docentes preservados.
- inverso (administrativo existente recebe função docente) sem substituir o papel anterior.
- cargo simples não ganha selector obrigatório; docente só vê turmas autorizadas.
- tentativa de auto-elevação, papel proibido, escola externa, perfil eliminado, sessão antiga, rotação pendente e alteração do contexto cliente: negadas.
- remoção de uma função afecta apenas essa função; sessão/cache antigos não restauram acesso; duas escolas e dois separadores sem fuga.
- RLS/RPC/Storage/Realtime e operações financeiras verificadas com JWT real, concorrência, requests repetidos e mudança de contexto durante pedido em curso.
- senha/MFA/recuperação comuns; reset institucional não pode controlar identidade partilhada fora da sua autoridade.
- CI, testes negativos, medição de performance e homologação incremental antes de merge/deploy.

## Contrato aprovado e gates de integração (12/12/2026)
- Fonte única: reutilizar assignments, role_capabilities, membership_state e delegations privados da #550, ligados ao vínculo escola_users.id. Não criar uma tabela concorrente atribuicoes. Catálogo versionado com artefactos gerados ou verificados entre SQL e TS; PostgreSQL é autoridade efectiva. A navegação não é um grant.
- Polo: a #550 só suporta escopo escola/docência/direcção de turma. Antes de suportar polos, reconciliar o modelo institucional real, FKs escola/polo, vigência e recursos. Null não equivale a todos os polos automaticamente; só atribuição institucional explícita pode cobrir polos. Até esse gate, nenhum rollout multi-polo.
- A futura RPC minhas_areas deve devolver contexto autenticado (subject_id, school_id, polo_id, version) e identificadores de áreas permitidas; contadores independentes da autorização. Projecção de áreas não pode usar o preview shadow da #550 como grant. Escritas validam competência, área e recurso concretos na mesma transacção. RLS protege acessos directos, mesmo sem área no cliente.
- Segregação: reusar eventos/actor estável e locks de domínio para impedir auto-aprovação e concorrência; não confundir duas atribuições com duas pessoas. Aprovação fiscal, de pagamentos e de matrículas exige validar regras de negócio e obrigações aplicáveis antes de obrigar segunda pessoa.
- Transição: comparação em shadow sem OR entre autoridades; domínio/tenant tem uma única autoridade efectiva. Revogação respeitada na chamada seguinte após commit; sem cache de grants que prolongue acesso.
- Perf: medir funções dependentes da linha e índices; não assumir que SELECT torna qualquer predicado uma avaliação por consulta.

### Incremento isolado
`apps/web/src/lib/institutional-access/staff-area-context.ts` valida um envelope de apresentação vinculado a sujeito/escola/polo, rejeita áreas desconhecidas ou duplicadas, gera apenas caminhos existentes e não oferece selector para zero/uma área. `staff-area-context.spec.ts` cobre seis contratos. Não há RPC, integração de shell, autorização, cache ou mudança de rota activa. Administração fica fora da primeira projecção porque o caminho admin/dashboard já é pedagógico e exige reconciliação explícita. Os polos não são transportados nas rotas legadas; o contrato de contexto não estabelece suporte funcional.

### Dependência bloqueante
HEAD remoto #550: 01d2054a73a6df6bc604c0ba81eeac75d9f3bb95; base main observada: 5e946b3d08ef5c4885c4e9efe1bcc0024570afa1. Ensaio git merge-tree sem alterar refs revelou 14 conflitos: workflow school-staff-authority-http, currículo/status, funcionários API e duas páginas, super-admin/users/update, AppShell, UsuariosListClient, auth-admin-job, resolve-school-staff-access, disciplinas, authority.server, director-routes e institutional-access-foundation.spec. Não fazer checkout ours/theirs indiscriminado. Reconciliar a fundação #550 com a main, preservando #665 e as protecções mais recentes, depois integrar com esta branch. #666 deve ser revista antes de habilitar associação/reset de identidade partilhada.

## Fora do escopo do primeiro incremento
Instalação hosted, migrações activas, backfill, alteração de senhas reais, fusão de contas, mudança de guards, rollout e merge em main. O contrato de apresentação não autoriza operações.


## Reconciliação local da fundação #550 — segundo incremento
Integração do head 01d2054a73a6df6bc604c0ba81eeac75d9f3bb95 sobre main 5e946b3d08ef5c4885c4e9efe1bcc0024570afa1 e o contrato dd238f862. Os 14 conflitos foram resolvidos preservando o guard curricular de #665, a projecção pedagógica e o provisionamento existente. O observador shadow compara a decisão efectiva sem a substituir. A gestão de acessos experimental tem superfície separada, com o flag e guard SQL existentes; não substitui a lista operacional de funcionários. O transporte Auth Admin mantém despacho local e destino externo configurado exclusivamente pelo servidor; confirmar configuração hosted e consumidores antes de promover. O resolvedor de staff K12 conserva requireGlobal e directorGeneral, mas requer o novo RPC de contexto, sem fallback permissivo.

Evidência local: 64/64 testes TS dirigidos; suites PG17 Identity Core (incluindo concorrência, lifecycle, revogação e atribuição atómica) e Institutional Membership Authority aprovadas em clusters descartáveis com fixtures e pré-requisitos seleccionados, sem replay integral nem ligação hosted. O teste de guarda K12 usa mock dos dois contratos RPC e marker server-only do Next, não substitui testes com JWT real.

NO-GO para main/produção: typecheck integral e CI do head reconciliado por confirmar; a instalação incremental precisa validar os hashes dos predecessores SQL efectivamente instalados após #665, dependências, matriz de domínios, e GoTrue/PostgREST; não aplicar candidatos sobre ambiente real nesta fase. Os contratos de polo, minhas_areas, RLS por capacidade, segregação e associação de identidades continuam pendentes. Nenhuma flag activada. A #550 original mantém-se independente até decisão de integração.

## Modelo institucional de polos — terceiro incremento

Evidência: a migration CC-003 `20271022142000_cc003_canonical_polo_rls.sql` já define `public.escola_polos`, `public.escola_user_polos` e `public.escola_turma_polos`. Consulta read-only a homologação confirmou as três relações com RLS e as chaves compostas de escola, polo e turma/ano. Não havia tabela `klasse_identity.assignments` instalada nesse catálogo. Não criar outra estrutura de polos nem inferir atribuições dos vínculos antigos.

O candidato incremental `supabase/ops/candidates/identity_polo_scope.sql`, fora do ledger, estende as atribuições existentes:
- `scope_kind` continua funcional (school, teaching, class_direction); `geographic_scope` é independente (unclassified, organization, polo).
- `unclassified` preserva os candidatos antigos para comparação legada, nunca constitui autorização organizacional no contexto explícito.
- `organization` exige escola identificada e papel director_general ou director_pedagogical; a capacidade continua limitada pelo catálogo. `polo` exige escola e polo concretos e vínculo canónico ao polo. Outros cargos não recebem âmbito organizacional por omissão. A política para escolas sem polos ainda requer decisão explícita, não auto-backfill.
- FK composta liga assignment/membership à escola exacta e polo à mesma escola; índice parcial NULLS NOT DISTINCT permite o mesmo papel em polos distintos sem duplicar grants não revogados.
- Um único avaliador privado aplica capacidade, vigência, sessão, pertença e âmbito funcional/geográfico. Preview anterior continua compatível (somente unclassified), preview explícito inclui polo_id e continua authoritative=false; nenhuma decisão combina os dois resultados. O contexto de polo valida a turma pelo ano e a disciplina pela turma canónica. Um pedido organizacional explícito de director pode abranger recursos da escola ainda sem polo; um pedido de polo não.
- O executor legado não ganha permissões de inserir/alterar as colunas geográficas nem de superseder grants classificados. Revogação por ID reutiliza escritor e evento canónicos; delegações continuam explicitamente school-wide. Não activar concessão, renovação ou delegação por polo antes de reconciliar o escritor, lifecycle, concorrência e idempotência. Remover vínculo de polo ou desactivar polo nega a avaliação seguinte; futura remoção/reassociação deve revogar os grants vigentes, para não os ressuscitar.
- O predecessor do avaliador é validado por hash/ownership antes da extensão. Nenhuma política RLS de domínio é alterada. A pertença legada ao polo é apenas condição adicional do preview, não fonte autónoma de novas capacidades. RLS CC-003 continua intacto até transição auditada por domínio.
- O read-plane Identity Admin ainda não projecta polo_id nem suporta todos os casos de cardinalidade por papel/polo. Não activar essa UI para grants classificados até reconciliar leitura, paginação e auditoria. Falta ainda derivar escopos não académicos (alunos/matrículas, financeiro, documentos) a partir dos recursos, e nunca apenas do contexto recebido.

Validação local em PG17 descartável: suite integral anterior mais fixture exacta das relações CC-003 e testes de geografia, FK cruzada, duplicidade, director em dois polos, papel distinto por polo, revogação canónica idempotente preservando outro polo, polo inactivo, remoção de vínculo, isolamento docente, turma sem mapa e ACL. Todas as suites passaram. CI candidato actualizado para executar os mesmos testes. Nenhuma instalação hosted, conta real alterada ou rollout. NO-GO para produção: fundação reconciliada ainda não homologada, escritor com geografia explícita, matriz de negócio e JWT real pendentes; confirmar typecheck com instalação de dependências do lockfile.

## Escritor canónico e delegação por polo — quarto incremento

O candidato `supabase/ops/candidates/identity_polo_writer.sql` estende a tabela existente `klasse_identity.delegations` com a mesma dimensão geográfica, escola e polo, chaves compostas e unicidade por papel/âmbito. Não cria novas tabelas de autorização. A delegação é administrativa, não uma competência de negócio: a de organização permite gerir o papel indicado em polos da própria escola, a de polo permite apenas esse papel naquele polo com vínculo activo do delegado. Delegação não classificada só serve o contrato legado. A criação de delegações permanece exclusiva do bootstrap de plataforma existente; não há subdelegação nem nova API pública para conceder autoridade administrativa.

A implementação única `klasse_identity.change_authority_scoped` usa o mesmo executor NOLOGIN/NOBYPASSRLS. A assinatura anterior e a nova RPC `klasse_identity_change_scoped` convergem nesse escritor. O contrato antigo só manipula atribuições não classificadas; a nova RPC exige organization/polo explícito e cobre assign/revoke. O índice de grants distingue também geographic_scope, sem união entre preview legado e geográfico. As operações de ciclo de vida institucional continuam na RPC existente: cada papel/âmbito afectado requer delegação de organização explícita (ou delegação legada para grant não classificado), nunca uma delegação local, e a reactivação não restaura grants. Revogação da delegação continua no lifecycle; não foi criada uma API de emissão/revogação administrativa independente.

O escritor preserva o lock de escola, os locks de membros/delegações, o recheck de validade depois dos locks, a identidade autenticada, eventos imutáveis e o ID de operação. Adiciona locks de polo e vínculo de actor/alvo contra alterações concorrentes, verificação independente pelas políticas RLS do executor, FK de escola, vínculo activo do alvo ao conceder, e correspondência de âmbito na duplicidade, supersession e retry. Revogar o papel de um polo ou renovar um grant expirado não altera os grants de outro polo. Revogar um grant de um polo inactivo/sem vínculo exige delegação organizacional. Não há UPDATE das colunas geográficas pelo executor. ACL de API permanece deny-by-default para as tabelas privadas.

Validação PG17 descartável: 9 suites passaram incluindo o candidato novo; a segunda execução das 7 suites legadas instalou o escritor geográfico ANTES das regressões de core/lifecycle/revogação/instalador/concorrência/admin/batch, todas aprovadas. Teste novo cobre concessão de mesmo papel em dois polos, retry exacto, colisão de âmbito, revogação/renovação isolada, vínculo e tenant, validade, auto-elevação, impossibilidade de legacy wildcard, impossibilidade de suspensão inteira por delegado local, revogação de delegação, ACL, suspensão e reactivação sem restaurar grants.

NO-GO para rollout: emissão de delegações permanece plataforma-only; batch e UI legados não aceitam contexto geográfico. Falta o batch geográfico, a projeção de auditoria/diretório com polo, impedir ressurreição de grants após remover/reassociar vínculos ou reactivar polos, testar concorrência específica do polo, installer real hosted e JWT/PostgREST. Não instalar o candidato ainda. Push dos commits anteriores bloqueado pelo secret scanner em commits históricos incorporados; não modificar allowlist nem ignorar hook nesta frente. Typecheck integral anterior bloqueado por dependências ausentes; não se alterou frontend neste incremento.

## RPC minhas_areas — quinto incremento

Candidato incremental `supabase/ops/candidates/identity_my_areas.sql` acrescenta `workspace_area` ao catálogo privado de papéis existente (não cria uma fonte de grants), com mapeamento explícito dos seis papéis para cinco áreas. A mesma função privada `active_roles_context` resolve vigência, revogação e âmbito para o preview de competências e para a descoberta de áreas; ambos os consumidores resolvem primeiro a membership autenticada e validam a sessão na base. O preview mantém a verificação de recursos do âmbito funcional. A descoberta não exige uma turma para mostrar uma área de docência vazia e não representa autorização para ler ou escrever notas.

`public.minhas_areas(p_school uuid,p_polo uuid)` exige escola e polo explícitos (NULL representa apenas organização); não aceita actor, papel, capacidades ou destinos. Sem membership/sessão válida devolve NULL; sem atribuições classificadas elegíveis devolve areas=[] para a própria escola. Retorna version=1, subject_id, school_id, polo_id, areas sem duplicados, mode=shadow e authoritative=false. Só aparecem áreas de papéis com capacidades em domínios já configurados em shadow. Não converte delegação em cargo, não usa claims de papel nem recupera permissões legadas por fallback. Sem novas políticas de negócio, contadores, dados de outros funcionários ou consultas de agregados operacionais. Os contadores devem ser consultados independentemente e apenas sob os respectivos guards.

O contrato TS exige mode=shadow e authoritative=false, preserva contexto de polo na URL e usa o caminho existente /secretaria/dashboard. Não há caller vivo, menu ou mudança de guard. Antes de o ligar à UI, resolver os blockers anteriores (ressurreição de grants, batch, director/teacher route guards e compatibilidade real dos contextos), reconciliar os contratos de autorização por domínio e testar com JWT real. A lista de áreas nunca autoriza uma operação.

Validação local: 28 asserções SQL novas, 10 suites PG17 aprovadas incluindo o candidato, 11 testes unitários TS dirigidos (7 áreas + 4 Identity Core). CI candidato inclui os testes novos; CI remoto não executado. Sem aplicação em homologação ou produção. Push anterior permanece bloqueado pelo hook de segredos nos commits históricos incorporados; não foi contornado. Typecheck integral continua pendente.
