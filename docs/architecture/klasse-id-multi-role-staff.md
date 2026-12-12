# KLASSE ID — uma identidade, múltiplas funções

Estado: proposta / discovery. Não autoriza instalação, alteração de dados ou deploy.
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
- Topbar: selector de funções disponíveis (escola e papel), com rótulo do portal activo. Troca sem novo login; limpar caches/drawers/dados sensíveis do contexto anterior. Um papel: fluxo directo. Múltiplas escolas: selector existente evolui para escola + atribuição. URLs directas e dois separadores precisam de comportamento definido, sem mistura de dados.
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

## Fora do escopo desta branch inicial
Código funcional, migrações, backfill, reset de senhas reais, fusão de utilizadores, rollout, PR de produção. Branch criada a partir da main exclusivamente para documentar a proposta; implementação deverá partir da base reconciliada.
