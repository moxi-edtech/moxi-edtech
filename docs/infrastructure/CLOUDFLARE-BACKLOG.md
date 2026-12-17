# KLASSE — Cloudflare migration backlog

**Fonte canónica de acompanhamento** | 2026-12-05 | PR [#553](https://github.com/moxi-edtech/moxi-edtech/pull/553) (Draft) | baseline auditado `da536c3165f3819634e0ee1c85a18735b8fd3357`.

Os documentos anteriores preservam o histórico e os detalhes técnicos; em caso de divergência de **estado**, prevalece este backlog. Actualizar este arquivo na mesma PR que fecha cada item. Não confundir implementação, compilação, teste local, CI, homologação remota e autorização de produção.

## Decisão arquitectural e invariantes

- Substituir **hosting Vercel** por Cloudflare Workers (Landing, Auth, App); manter o mesmo Supabase de produção (PostgreSQL, Auth, Storage, Realtime, RLS, RPC e transacções). Não migrar para D1 nem introduzir acesso privilegiado directo por Hyperdrive.
- Produção continua na Vercel. Sem alteração de DNS, rotas, segredos, jobs, dados escolares ou conta de produção antes de aprovação expressa. Sem alterações a FEXA/WAHA ou aos registos de e-mail.
- **US$ 0 de custo incremental**: não activar Workers Paid, Containers, R2 pago ou qualquer recurso facturável. Se um requisito não couber nas quotas gratuitas, documentar o impedimento; manter workload na Vercel ou rever arquitectura com autorização explícita. Não reduzir segurança, validação fiscal ou qualidade para cumprir preço.
- Homologação Supabase separada: `hjmcxqchhqrjxdwrootk`, PostgreSQL 17.12; produção `wjtifcpxxxotsbmvbgoq`, PostgreSQL 17.6. Apenas dados sintéticos e configuração de referência revista. Sem cópia de Auth, Storage, Vault, credenciais, dados pessoais ou jobs de produção.
- Preservar pipeline Next.js e rollback Vercel; nenhuma obrigação de migrar todos os workloads se paridade ou custo não forem demonstrados.

## Estado executivo verificado

| Componente | Estado | Evidência |
|---|---|---|
| Inventário | Concluído | [Inventário e DNS](cloudflare-migration.md), sem cutover |
| Workers reservados | Concluído (infraestrutura apenas) | [Staging](cloudflare-staging.md): 3 placeholders 503, sem bindings de aplicação; workers.dev/previews desactivados na última verificação |
| Adaptador vinext | Parcial | 1.4.7; scanner landing 86%, auth 96%, web 87% → 91%; 453 páginas, 719 handlers, 29 layouts web; dependências React/Vite pré-release a homologar |
| Builds locais anteriores | Parcial | Instalação frozen bem-sucedida; KB 5/5; três builds anteriores à integração nativa reportados; preview landing e auth HTTP 200, app sem validação funcional. Repetir contra head actual |
| TypeScript Next | Parcial (evidência local) | [Extensões e TypeScript](cloudflare-staging-extensions.md): web/auth exit 0; landing exit 0 reportado na sessão local. Repetir em CI com head actual; não equivale a typecheck Worker |
| Processador nativo | Parcial | [Commit 450cb6abb](https://github.com/moxi-edtech/moxi-edtech/commit/450cb6abb4c45a353cecaff882c5d11464c3fec3), 6/6 testes locais sintéticos; sem deploy nem build Docker comprovado |
| Exportação e reconciliação | Concluído (preparação) | [Reconciliação](cloudflare-schema-reconciliation.md), 4 archives schema-only, exit 0, 8.519 entradas no archive da aplicação, nenhum item de dados |
| Restauro/paridade | Concluído | 63/63 grupos e 25 pares exactos revistos; 13.932 objectos, zero divergências antes e após COMMIT. 405 tabelas vazias, 0 Auth/Storage dados; consulta read-only independente em 2026-12-05 |
| CI | Bloqueado | Consulta GitHub Actions no baseline da PR: 9 workflows success, 4 failure; ver B08. Nenhum run push encontrado para esse SHA |
| Deploy funcional/cutover | Pendente | Não autorizado. Vercel permanece activa |

### Registo de evidências do banco

- Produção: 405 tabelas em 9 schemas da aplicação, 357 em public, 402 com RLS, 62 FORCE RLS; 814 políticas da aplicação, 37 Storage; 4 triggers personalizadas Auth; 8 memberships na publicação de aplicação Realtime.
- Captura read-only local mais recente reportada: 63 grupos canónicos, 596 relações (inclui views e sequências), 6.467 colunas, 2.034 constraints, 1.653 índices, 1.176 rotinas nos schemas de aplicação, 914 triggers não internas, 173 views (118 normais + 55 materializadas), 18 sequências, 22 grupos enum, 7 grupos de ACL default, 851 políticas incluindo Storage. As métricas de triggers do TOC e catálogo não usam a mesma contagem; reconciliar antes do restauro. Hashes incluem definições e ACLs normalizadas; não constituem prova de segurança funcional.
- Arquivos locais preparados: `restore-guard.sql`, `apply-app.sql`, `apply-managed.sql`, `restore-publication.sql`, `restore-verify.sql`, `fresh-source-fingerprints.csv` no directório privado do Mac `/tmp/klasse-schema-retry-7o1olqrm`. Não estão no Git; não considerar /tmp persistente. Confirmar disponibilidade e checksums antes de retomar; reproduzir de forma segura se necessário.
- O pedido de execução remota foi bloqueado antes de iniciar. O teste manual apresentou falha de senha; a ligação guardada foi posteriormente validada em read-only. O utilizador informou que repetiu o comando; a consulta daquela tentativa ainda estava vazia. A sequência de diagnósticos e a conclusão posterior estão registadas em B03. Não contornar o bloqueio nem dividir em migrações que percam atomicidade.

## Backlog — ordem de execução

P0 = bloqueador de segurança/viabilidade ou integridade; P1 = requisito funcional/operacional obrigatório para saída da Vercel; P2 = fase subsequente ou cutover, nunca implícito. Prioridade não substitui dependências.

| ID | Prioridade | Trabalho | Estado | Depende de |
|---|---|---|---|---|
| B01 | P0 | Credenciais, identidade, TLS e isolamento staging | Parcial | — |
| B02 | P0 | Exportar/reconciliar estrutura Supabase | Concluído (preparação) | B01 |
| B03 | P0 | Restauro transaccional e fingerprints antes do COMMIT | Concluído | B01, B02 |
| B04 | P0 | Fixtures, buckets e materialized views de staging | Parcial | B03 |
| B05 | P0 | Auth, RLS, Storage, Realtime e cache multi-tenant | Pendente | B04, B09 |
| B06 | P0 | Integridade académica e financeira sob concorrência | Pendente | B04, B05, B09 |
| B07 | P0 | Dependências nativas e contratos fiscais/documentais | Parcial | B01 |
| B08 | P0 | CI e builds de ambas as plataformas | Bloqueado | B07; pode começar em paralelo |
| B09 | P0 | Workers privados, ambiente, segredos e deploy funcional | Pendente | B03, B07, B08 |
| B10 | P0 | Viabilidade Free: bundle, CPU, memória, tráfego, custo | Pendente | B08, B09 |
| B11 | P1 | Paridade de rotas, RSC, middleware, UI e mobile | Parcial | B08, B09 |
| B12 | P1 | Integrações, scheduler e notificações | Pendente | B04, B05, B09 |
| B13 | P1 | Observabilidade e benchmark Vercel/Workers | Pendente | B05, B06, B09, B10, B11 |
| B14 | P2 | Downloads/Formação e workloads residuais | Pendente | B09, B10 |
| B15 | P2 | Cutover faseado, rollback e aceitação de produção | Bloqueado | B05–B14 + aprovação explícita |

### B01 — Identidade e ambiente isolado
**Aceitação:** validar project refs, TLS verify-full, contas e ambientes build/runtime separados; segredos somente em armazenamento autorizado; cookies próprios de homologação, redirects e callbacks exclusivamente staging; nenhuma escrita de teste em produção. Confirmar protecção dos subdomínios, TLS e acesso autenticado; manter previews públicos desactivados. Manter credenciais fora do repo e logs.
**Evidência:** preflights PostgreSQL read-only passaram; quatro extensões btree_gin 1.3, btree_gist 1.7, pg_trgm 1.6 e unaccent 1.1 instaladas apenas em staging. Vault gerido 0.3.2 vs 0.3.1, não fazer downgrade; pg_cron diferido. Falta validação de credenciais/runtime dos Workers, isolamento dos cookies e Access.

### B02 — Exportação e reconciliação
**Aceitação já satisfeita para preparação:** quatro archives schema-only com TOC/SQL legíveis, ausência de entradas de dados, owners/ACLs preservados, selecção de objectos geridos identificada, estrutura de produção sem alterações.
**Evidência:** [da536c3](https://github.com/moxi-edtech/moxi-edtech/commit/da536c3165f3819634e0ee1c85a18735b8fd3357), archive principal 6.364.009 bytes, exportação principal 384,2s. Timeout externo anterior 240s → limite 1800s; locks 5s; sem bloqueios detectados durante amostragem. Não afirmar que a captura é uma única snapshot partilhada entre archives; reconfirmar ausência de drift no B03.

### B03 — Restauro e paridade
**Aceitação:** validar destino vazio e comparar fonte actual à captura; uma transacção com ON_ERROR_STOP e rollback automático perante qualquer erro ou diferença não aprovada; preservar objectos geridos Auth/Storage/Realtime e owners; aplicar apenas 37 políticas Storage, 4 triggers Auth, 8 memberships Realtime, ACLs e correcção de default grants de funções. Não sobrescrever schemas geridos nem mudar owners para contornar permissões. A publicação gerida de mensagens ausente em staging exige validação separada do Supabase. 55 matviews WITH NO DATA. Validar 63 grupos de fingerprint/contagens esperadas actualizadas, ACL efectiva (incluindo PUBLIC), RLS/FORCE, funções SECURITY DEFINER, índices, constraints, triggers e zero linhas de aplicação/Auth/Storage antes do COMMIT. Revalidar catálogos após COMMIT; demonstrar rollback negativo.
**Evidência exigida:** exit 0 do cliente autorizado, resultado do gate `FINGERPRINT_AND_EMPTY_DATA_GATES_PASSED`, diferenças explicitamente revistas, relatório pós-commit e teste rollback. Guardas/SQL locais ainda não homologados integralmente; contagens não bastam. Não usar o conector para dividir a restauração: limite por chamada incompatível com arquivo único de ~5,4 MB.

#### B03 — Evidência adicional: primeira tentativa integral, 2026-12-05

O utilizador executou o restauro transaccional via psql. DDL e verificação chegaram a `COPY 63` / `SELECT 63`; o gate abortou antes do COMMIT com 7 diferenças (56/63 grupos coincidiram): klasse_connect_private:constraint 130/130; public:constraint 1828/1828; public:index 1489/1488; public:relation 489/489; public:routine 919/919; public:trigger 905/905; public:view 119/119. Consulta posterior à homologação confirmou 0 public tables, 0 public policies, 0 storage policies, 0 auth users e 0 storage objects. Rollback comprovado; B03 permanece Bloqueado, não repetir commit sem reconciliar diferenças.

Causa confirmada para a omissão do índice: consulta read-only de produção encontrou `public.idx_matriculas_escola_ano_status` em `public.matriculas (escola_id, ano_letivo, status)`, indisvalid=false, indisready=true, indislive=true, não unique/primary. Ausente no TOC e DDL exportados. Não criar índice inválido em staging para igualar hash, não reparar produção sem análise/PR e autorização específica. Investigar impacto e causa histórica; se reconstrução válida em staging for aprovada, validar definição, validade, performance e registar diferença intencional objecto-a-objecto; manter exigência de igualdade para todos os outros índices. Não excluir todo o grupo de índices do gate.

Diagnóstico granular preparado no Mac (directório privado já documentado): `capture-source-objects.sql`, `source-objects.csv` (5.879 definições dos sete grupos capturadas em uma transacção read-only, 0600), `diagnostic-rollback.sql` (BEGIN, mesmos arquivos de restauro, exporta catálogos de staging para CSV local, ROLLBACK obrigatório, nunca COMMIT), `compare-schema-objects.py` (comparação por nome/tipo e definição/atributos, JSON privado com nomes, campos alterados e hashes). O diagnóstico staging ainda não foi executado; não alterar o gate original. Rever exactamente os seis grupos restantes, distinguir drift do snapshot, ACL/flags, mudanças de expressão e normalização legítima pelo PostgreSQL/pg_dump; corrigir ou aprovar explicitamente apenas diferenças comprovadamente equivalentes. Revalidar fingerprints da fonte antes da próxima tentativa de COMMIT. Os arquivos de diagnóstico não contêm dados escolares, mas definições privadas permanecem fora do Git.

#### B03 — Diagnóstico por objecto e candidato v2, 2026-12-05

Utilizador executou diagnóstico com `DIAGNOSTIC_ROLLED_BACK`: 5.879 objectos source / 5.878 staging, 328 diferenças. Análise das definições locais confirmou 195 relações e 108 rotinas com ACLs excedentes (303 objectos, 2.737 privilégios directos adicionais, nenhuma concessão esperada em falta); os 108 incluem um overload de fn_ledger_insert_once cujo identificador de apresentação estava truncado. A hipótese de simples serialização não explica as ACLs. Não aceitar estes desvios. A RLS não restringe todas as operações (por exemplo, TRUNCATE), e grants de EXECUTE adicionais alteram a superfície RPC.

Restantes 25 diferenças: 17 CHECK constraints (15 casts de array varchar para text por elemento, 2 associações AND), quatro WHEN triggers (associação OR), duas views (alias explícito da mesma expressão), uma rotina audit_request_context() (CRLF→LF somente, ACL/owner/security settings iguais), e um índice de produção inválido omitido. As 24 equivalências são objecto-a-objecto, exactas, verificadas a partir das definições observadas; não usar normalização genérica de SQL. O candidato cria o índice de matrículas válido exclusivamente em staging, decisão de melhoria intencional a aceitar expressamente na execução manual. Não efectuar DDL de produção nesta PR sem autorização e análise independente; registar reparação de produção como follow-up.

Preparados localmente (0600, fora do Git): `restore-acl-and-index.sql` com 489 REVOKE específicos (RESTRICT, sem grants adicionais, com assinatura completa verificada para overloads) e CREATE INDEX staging; `reviewed-equivalence.csv` com 25 pares exactos source/staging e motivo; `restore-verify-v2.sql` exige cada par exactamente uma vez, índice válido/ready/live, igualdade dos 63 grupos canónicos após equivalências explícitas e zero linhas. O gate original permanece intacto. Não exclui grupos ACL/índices/rotinas. A geração passou as asserções locais; DDL e gate v2 ainda não executados. Revalidar contra o destino vazio, executar apenas com psql autorizado, na mesma transacção, e confirmar o COMMIT com consulta independente. Se qualquer diferença adicional aparecer, rollback e investigar. Os artefactos e fingerprints locais devem ser tratados como sensíveis e não publicados no repo.

#### B03 — Tentativa v2: 62/63 grupos, ACLs de coluna, 2026-12-05

O utilizador executou a restauração com `restore-acl-and-index.sql` e `restore-verify-v2.sql`. O gate chegou a SELECT 63, com uma única divergência: public:column 5644/5644. Os 62 restantes grupos passaram, incluindo ACLs de relação/rotina, índice reconstruído e equivalências exactas. Rollback novamente confirmado pelo conector Supabase: 0 public tables, 0 public/storage policies, 0 auth users, 0 storage objects. B03 continua bloqueado, não confundir 62/63 com certificação de segurança ou COMMIT.

Causa fortemente sustentada: PostgreSQL 17 [REVOKE](https://www.postgresql.org/docs/17/sql-revoke.html) revoga também privilégios correspondentes de coluna ao revogar o privilégio da tabela. Captura read-only de 5644 colunas públicas via `capture-source-columns.sql` / `source-columns.csv` (privado, 0600), fingerprint recalculado e comparado com o baseline original: hash exactamente igual, sem drift nesse grupo. Existem 26 concessões explícitas de coluna, todas de postgres a authenticated sem grant option (7 INSERT, 19 UPDATE), todas atingidas pelos REVOKE de tabela do candidato. Distribuição: aluno_falta_justificacoes (7 INSERT + 4 UPDATE), exame_resultados (2 UPDATE), exame_sessoes (3 UPDATE), raa_indisciplina_eventos (5 UPDATE), reapreciacao_pedidos (5 UPDATE). A versão anterior à revogação já passava o grupo column; portanto a regressão é consistente com a revogação automática.

Preparado `restore-column-acl.sql` (0600) com seis GRANTs exclusivamente ao nível das colunas, reproduzindo as 26 ACLs exactas da fonte. Aplicar **depois** de `restore-acl-and-index.sql`, **antes** de `restore-verify-v2.sql`, na mesma transacção autorizada de staging. Nenhum GRANT de tabela, nenhum grant option, nenhuma modificação de RLS nem do gate v2. A geração e comparação do fingerprint passaram localmente; ainda não há verificação pós-aplicação. Exigir 0 diferenças, mensagem FINGERPRINT_AND_EMPTY_DATA_GATES_PASSED, COMMIT exit 0 e consulta independente de paridade/ausência de dados. Caso falhe, rollback e diagnóstico `diagnostic-columns-rollback.sql` (preparado, não executado). Não modificar produção. Custo incremental zero.

#### B03 — Conclusão: restauro transaccional e verificação pós-COMMIT, 2026-12-05

O utilizador executou o restauro com `restore-column-acl.sql` após `restore-acl-and-index.sql` e antes do gate v2. Resultado reportado: COPY 25, SELECT 13932, SELECT 63, (0 rows) no relatório de divergências, FINGERPRINT_AND_EMPTY_DATA_GATES_PASSED. A persistência após COMMIT foi confirmada por consultas independentes ao projecto de homologação hjmcxqchhqrjxdwrootk, sem escrita adicional.

Verificação read-only pós-COMMIT no Mac, processo 12865, exit 0: {"groups":63,"read_only":"on","differences":[],"exact_pairs":25,"raw_objects":13932}; POSTCOMMIT_STRUCTURAL_PARITY_CONFIRMED. Comparação integral contra o baseline capturado e os 25 pares exactos revistos (24 equivalências de representação, um índice reconstruído válido); nenhum grupo excluído. Consulta independente pelo conector Supabase: 405 tabelas de aplicação, 357 public, 402 com RLS, 62 FORCE RLS, 814 políticas de aplicação, 37 Storage, 55 matviews (0 populadas), 118 views, 18 sequências, 4 triggers Auth personalizadas, 8 memberships Realtime de aplicação, 0 Auth users, 0 Storage objects, índice de matrículas válido/ready/live. Verificação adicional de todas as 405 tabelas confirmou ausência de linhas e 26 ACLs de coluna restauradas. Rollback negativo já demonstrado nas tentativas anteriores.

**B03 concluído:** paridade estrutural com as diferenças intencionais documentadas, não certificação de segurança funcional, nem paridade de serviços geridos. B04 está desbloqueado: preparar fixtures sintéticas, buckets revistos e inicializar matviews necessárias; não importar dados, segredos ou jobs de produção. B05/B06 ainda exigem testes adversariais e funcionais. B07/B08 continuam em paralelo. Não há autorização de cutover ou serviços pagos. Produção inalterada.

### B04 — Dados de teste e serviços geridos
**Aceitação:** duas escolas sintéticas independentes, perfis e vínculos realistas, calendários, matrículas, pagamentos e recibos fictícios; buckets vazios de allowlist com configuração/regras revistas; inicialização de matviews necessárias após fixtures; jobs/outbound e webhooks desactivados ou sandbox explícito. Nenhum envio a contactos reais ou seed de dados de produção.
**Evidência exigida:** seed reproduzível/idempotente, inventário de buckets/matviews, testes e contagem de tenants isolados.

#### B04 — Dois tenants sintéticos criados, 2026-12-05

Escrita exclusivamente no projecto de homologação `hjmcxqchhqrjxdwrootk`, por transacção atómica com advisory lock e guardas de ambiente vazio, sem Auth users, Storage objects, cron.job ou Vault secrets. Criadas duas raízes tenant K12 sintéticas, ambas premium para isolar efeitos de diferenças de plano, sem NIF, sem contactos reais e sem finalizar onboarding. Identificadores:
- KLASSE Homologação Alfa — slug klasse-homologacao-alfa, sigla KHA, ID 4089c237-b2f8-4317-b2d5-8a9db07284af.
- KLASSE Homologação Beta — slug klasse-homologacao-beta, sigla KHB, ID bc4c3a28-d60d-43e7-b8f7-24604fe3dfce.

Consulta independente após a escrita confirmou dois tenants, uma configuração pedagógica e um evento de auditoria de criação por escola. Criação via seed administrativo restrito a staging (não via fluxo de onboarding autenticado, que exige actor super_admin real). Nenhuma alteração de RLS, funções, triggers ou configuração produtiva. `needs_academic_setup=true`, `onboarding_finalizado=false`, portal aluno ainda desactivado. Zero alunos, profiles, anos lectivos, Auth users e Storage objects.

Bloqueador académico identificado por inspeção das funções existentes `internal.guard_med_year_activation()` e `internal.bootstrap_new_school_med_terms()`: activar ano >=2026 exige calendário oficial MED publicado, versão e perfil canónicos consistentes e três trimestres completos. `calendarios_oficiais_anos` está vazia no staging. Instalar dados de referência por mecanismo canónico revisto (sem importar dados escolares e sem criar calendário supostamente oficial inventado); não desactivar guards. Criar identidades de teste pela API Auth autorizada e provisionar papéis pelos mecanismos existentes; não inserir manualmente auth.users, falsificar JWT ou contornar autorizações. A ligação de administração disponível permite SQL, mas ainda não demonstrou acesso suportado ao Auth Admin. Faltam turmas/disciplinas, alunos/matrículas, professores, utilizadores dos diferentes papéis, dados financeiros sintéticos, buckets e inicialização selectiva das 55 matviews. B04 parcial; B05/B06 não homologados.

#### B04 — Referências MED instaladas e anos iniciais activos, 2026-12-05

Fonte: referências globais publicadas já existentes no KLASSE de produção, conferidas em read-only com o contrato versionado [ACADEMIC_MED_YEAR_PROFILES_ROLLOVER](../ACADEMIC_MED_YEAR_PROFILES_ROLLOVER.md) e [migração canónica 20271029235922](../../supabase/migrations/20271029235922_canonical_med_calendar_offering_profiles.sql). A fonte de produção é a referência operacional; não houve validação independente do documento ministerial original, cuja URL está nula no catálogo. Não inventar calendários futuros.

Instalação selectiva em `hjmcxqchhqrjxdwrootk` por transacção atómica com advisory lock, guardas dos dois tenants exactos, ausência de Auth users, Storage objects, Vault secrets, cron.job, cursos/ofertas e anos iniciais. Apenas colunas de referência explícitas; sem copiar actores Auth, timestamps de auditoria ou dados escolares. Preservados IDs originais dos perfis e itens, FKs, estados, versão, datas, pesos e filtros por subsistema/nível/ciclo/classe/público. Triggers existentes permaneceram activos; nenhum DDL, replay de migrações ou alteração de RLS.

Resultado `MED_REFERENCE_INSTALL_VERIFIED`, confirmado posteriormente por consulta independente:
- `calendarios_oficiais_anos`: 1, ano 2026, 01/09/2026–31/08/2027, PUBLICADO, FINAL-ACTUALIZADO.
- `calendario_templates`: 4 (REGULAR_ADULTOS 32 itens, PRE_ESCOLAR 20, TECNICO_PROFISSIONAL 22, SECUNDARIO_PEDAGOGICO 23).
- `calendario_template_items`: 97 itens, incluindo 12 trimestres de referência (três por perfil). Datas/pesos comuns: 01/09–18/12/2026 (30), 04/01–09/04/2027 (30), 26/04–18/06/2027 (40).
- Fingerprints MD5 das projecções explícitas JSONB ordenadas: calendário `4e42bfb90e83543efe3b8ad3e8ef650d`, perfis `d3bf0f5ac98d98c17ecb3f9067f90f4c`, itens `e27bb0c6af0c351223c0fd7110240e99`; fonte e destino iguais antes do commit. Hashes não incluem created_at/updated_at/updated_by. Primeiras tentativas de captura foram interrompidas antes da escrita por parsing/limite de chamadas; instalação final comprovada.

Após instalação e leitura independente, activados os dois anos iniciais numa transacção guardada, através dos INSERTs em anos_letivos com triggers canónicos existentes (sem inserir períodos manualmente nem desactivar guardas). Resultado pós-COMMIT:
- Alfa: ano `610d003e-3a7e-444e-a7b5-245fc8a8edad`, activo, `internal.med_year_readiness` READY; 3/3 períodos com source_template_id/source_item_id, datas e pesos conferidos.
- Beta: ano `fb45935f-5caf-4526-8ec4-ea987f48bd0d`, activo, READY; 3/3 períodos conferidos.
- READY refere-se ao estado inicial sem cursos: offering_count/profile_count/official_events=0 em ambas. Não é prontidão completa de oferta/currículo. `curriculum_presets` e `curriculum_preset_calendar_contract` estão vazias; instalar referências globais aprovadas e usar instalação canónica dos cursos/ofertas, perfil anual e eventos antes de homologação de matrículas. Não reclassificar automaticamente presets para SECUNDARIO_PEDAGOGICO. Reexecutar readiness após instalação das ofertas. Auth users, alunos, Storage objects, Vault secrets=0; cron ausente.

B04 continua Parcial: catálogos curriculares e restantes fixtures, Auth, buckets e matviews por preparar. Produção, DNS, Workers e billing intactos.

#### B04 — Catálogo curricular global instalado, 2026-12-05

Inspecionadas as quatro tabelas globais e dependências, triggers de auditoria, `curriculo_install_orchestrated` e `ensure_k12_course_offering` no esquema restaurado. Captura em uma transacção REPEATABLE READ READ ONLY de produção, apenas colunas de referência explicitamente autorizadas (sem timestamps/actores de auditoria, escolas, utilizadores ou históricos de alterações). As quatro tabelas estavam vazias em staging antes da instalação.

Instalação no projecto `hjmcxqchhqrjxdwrootk`, psql processo 15537 exit 0, transacção única com ON_ERROR_STOP, guardas dos dois tenants, isolamento de Auth/Storage/Vault/cron, ano lectivo e perfis MED, advisory lock, quatro fingerprints e verificação de resolução única do perfil MED antes do commit. Triggers e RLS originais preservados; nenhum DDL/replay histórico. Resultado CURRICULUM_REFERENCE_GATES_PASSED. Reconsulta independente pós-COMMIT pelo Supabase confirmou:

| Referência global | Linhas | Fingerprint MD5 das colunas projectadas |
|---|---:|---|
| curriculum_presets | 34 | 7859213b6024ffc3decf1cb9040ab8b1 |
| curriculum_preset_subjects | 1204 (1142 activas, 62 inactivas) | 31b9a516f04d942aa172e60ef3ca5de7 |
| curriculum_preset_subjects_expected | 1257 | 0d736056cdce26d4ee1047e2940995a3 |
| curriculum_preset_calendar_contract | 34 | 18030effe8ffefeb0a981f4b144cc6b3 |

Todos os quatro hashes coincidem com o snapshot fonte, incluindo versões, IDs, regras de avaliação, classificação MED e flags de actividade. Nenhum vínculo de disciplina/expected/contrato órfão. Distribuição original: PRE_ESCOLAR 1 preset/6 disciplinas activas; REGULAR_ADULTOS PRIMARY 1/44, SECONDARY 5/167; TECNICO_PROFISSIONAL SECONDARY 27/925. SECUNDARIO_PEDAGOGICO tem perfil MED publicado, mas nenhum preset classificado na fonte; não inventar classificação.

Consulta pós-commit das duas escolas: Alfa READY, 34 correspondências únicas preset/perfil para 34 presets; Beta READY, 34/34 igualmente. Este é o teste de resolução dos dados, não execução autenticada da RPC nem criação real de oferta. Cursos, ofertas, Auth users e alunos continuam a zero. `ensure_k12_course_offering` exige auth.uid() e papel autorizado na escola; `curriculo_install_orchestrated` exige tenant e papel. Próximo passo: criar contas de teste pela API Auth autorizada, vincular papéis pela fonte canónica, exercitar instalação/publicação, vínculo anual MED e aplicação de eventos, e validar novamente readiness (incluindo ofertas/eventos). Sem falsificar claims, inserir Auth manualmente, criar RPCs paralelas ou desactivar guards.

Artefactos privados locais (0600, não versionados): `curriculum-reference-2026.json` 691589 bytes SHA256 2ec22d945d05509ae002cb83e56081650317872d208cb884f0c9e3e7cad901b0; `install-curriculum-reference.sql` 648821 bytes SHA256 82e888a0052b7b170047b5612018622c4271d956507f0484d20206632ccb0bad. Instalação preparada para execução idempotente enquanto o ambiente permanece no estado de bootstrap; qualquer divergência aborta. Não aplicar em produção. B04 continua Parcial, restantes referências eventualmente exigidas pelos fluxos, Auth, turmas, fixtures financeiros, buckets e matviews ainda pendentes.

#### B04 — Auth e instalação curricular autenticada: pré-requisitos, 2026-12-05

Inspecção de `handle_new_user` (cria profile inicial encarregado), `sync_user_role_to_auth`, `user_has_role_in_school` (consulta escola_users), `current_tenant_escola_id`, triggers de rotação de senha e guards de profiles. Criar utilizadores pelo Auth Admin suportado, com emails de teste de domínio reservado, sem enviar email, e atribuir papéis e vínculos exclusivamente na homologação via fluxo autorizado. Confirmar consistência entre Auth app_metadata, profile e membership. Não confiar em role de user_metadata, não inserir em auth.users, não falsificar JWT nem desactivar guards.

Fluxos a reutilizar: [ensureStaffUser](../../apps/web/src/lib/escolas/create-school.ts), Auth Admin job, [instalação curricular](../../apps/web/src/app/api/escola/[id]/admin/curriculo/install-preset/route.ts) com `curriculo_install_orchestrated` e `ensure_k12_course_offering`, aplicação canónica MED no onboarding. O helper histórico contém operações cujo erro pode ser ignorado; homologar resultados por escrito e não reutilizar seeds com senhas fixas ou envio de email. Começar com um administrador distinto de cada escola, depois secretaria, financeiro, professor e aluno; testar rotação obrigatória e sessões reais. Separar instalação de currículo/oferta e conferir READY com oferta/eventos, antes da geração de massa de alunos.

Bloqueador: o conector Supabase disponível expõe SQL e publishable keys, não Auth Admin createUser. O CLI instalado no Mac (2.72.7) tem comando oficial projects api-keys; consulta projects list filtrada pelo ref de homologação não confirmou acesso ao projecto. Necessária autorização pelo proprietário na conta/organização moxi-edtech via `supabase login`, ou criação inicial de contas por fluxo Auth suportado no Dashboard. Não recolher chaves de produção ou solicitar secrets no chat; segredos apenas no ambiente local autorizado. Nenhum utilizador ou curso criado nesta etapa. A homologação ainda necessita configuração de runtime autenticado para teste ponta-a-ponta dos portais. B04 permanece Parcial.

### B05 — Segurança e Auth
**Aceitação:** login/SSO, logout, recuperação, alteração de senha inicial/temporária, revogação de JWT antigo e refresh; validar cookies, CSRF, CORS, redirects, APIs, RLS e RPC em todos os papéis, incluindo negativos de leitura/escrita entre A/B e utilizadores da mesma escola. Storage upload/download/signed URL/upsert; Realtime subscribe/reauthorize e revogação; testar cache autenticada por utilizador/escola, sem cache de dados privados, signed URLs ou cookies. Verificar rate limits por múltiplos isolates, trusted IP, logs sem PII, Supabase advisors e superfície SECURITY DEFINER, grants e views. Não considerar paridade com eventuais falhas existentes como certificação de segurança.
**Evidência exigida:** matriz de papéis/recursos por tenant, respostas HTTP reais, testes adversariais com resultados esperados/observados, nenhuma fuga de dados.

### B06 — Financeiro e académico
**Aceitação:** matrícula, troca de classe e turma, atribuição docente, notas, frequência, provas, documentos e CRM/onboarding; propinas/serviços, validação de comprovativos, recibos, bolsas, transferências, fecho de caixa e desbloqueio de documentos. Testar idempotência, concorrência real em duas sessões, falhas injectadas e rollback; reconciliar totais e vínculos, impedir pagamento/recibo duplicado e autorização indevida; paridade de transacções/RPC.
**Evidência exigida:** testes integrados autenticados, logs redigidos, reconciliação SQL e comparação Next/Vercel vs Worker com os mesmos fixtures.

### B07 — Native runtime
**Aceitação:** logo sharp, SAF-T xmllint com rejeição de DTD e fail-closed, pautas geral/anual, PDFs fiscais, boletins/certificados, admissões, horários/relatórios, nominal roster e ZIP/lote. Auditar fs/archiver, @react-pdf/renderer, pdf-lib, xlsx, AWS KMS, postgres, web-push, Inngest, Sentry e dependências Node-only; testar cada caminho real. Serviço nativo isolado/autenticado, sem segredos de banco, limites de tamanho/concorrência/timeout e tratamento de erro; nunca fallback Node incompatível dentro do Worker. Manter os workloads incompatíveis numa alternativa já disponível de custo zero se não houver opção Free validada. Containers Cloudflare não aprovados.
**Evidência parcial:** commit 450cb6abb, testes locais 6/6 para logo, XML/DTD, duas pautas, auth; Docker/deploy não comprovados. Verificar cliente remoto obrigatório, caminho nativo DTD e todos os restantes consumidores. Exigir testes de integração reais e paridade de conteúdo, não só HTTP 200.

### B08 — CI, builds e dependências
**Aceitação:** frozen lockfile; build Next e vinext/Worker nas 3 apps com Node 24 compatível; typecheck Next e declarações Cloudflare isoladas; lint, testes integrais e segurança, sem enfraquecer asserções/fixtures. Validar efeitos de React 19.3.1/ESM/dependências rc, route manifest e Sentry; confirmar schema real de `defineWorker` para settings de privacidade; comparar OpenNext se bloqueios vinext persistirem.
**Evidência:** scanner e testes locais históricos em [Compatibility](cloudflare-compatibility-report.md), [Staging](cloudflare-staging.md) e [Extensions](cloudflare-staging-extensions.md). CI no baseline da PR: 9 sucessos e 4 falhas, todos completed.
**Falhas a investigar (não assumir causa):**
- KLASSE IA Usability Gate
- Balcao Performance Budgets
- Portal Visual Fixture Screenshots
- Balcao Nice-to-have Regression

Sucessos observados: Next.js Route Segment Integrity, Vercel Monorepo Deployment Guard, KF2 Search Audit, Theme Switcher Guard, KLASSE IA Clean Chat Browser, Balcao academic operations, Command Center Contextual, Provas pedagógicas — segurança e impressão, Command Center Explorer. Consultar [Checks da PR](https://github.com/moxi-edtech/moxi-edtech/pull/553/checks). Após alterações, exigir evidências do novo SHA, não reutilizar sucesso anterior. Sem merge com falhas relevantes.

### B09 — Worker staging funcional
**Aceitação:** substituir os 3 placeholders `klasse-landing-homologacao`, `klasse-auth-homologacao`, `klasse-app-homologacao` por builds verificados; credenciais de deploy autorizadas para conta KLASSE; ambiente e bindings exclusivos de staging. Verificar settings workersDev/previewUrls segundo versão instalada, Access ou mecanismo equivalente, TLS e domínios de homologação; fail closed para pedidos sem autorização. Variáveis de auth, K12, formação e cookies apontam somente para destinos staging. Nenhum cron, produção ou domínio público activado implicitamente.
**Evidência exigida:** versões dos Workers, relatório de configuração sem segredos, 200/401/403 esperados, chamadas autenticadas reais, prova de ausência de acesso não autorizado. Hoje só placeholders, não deploy funcional.

### B10 — Limites gratuitos
**Aceitação:** confirmar limites oficiais actuais (não usar valores históricos como garantia), tamanho comprimido e descomprimido de upload, startup, CPU, memória, requests diários agregados da conta, logs, bandwidth e quotas Supabase; medir tráfego concorrente representativo. Validar plano/billing e ausência de despesas incrementais; detectar risco de saturação e definir fallback. Medições locais não substituem deploy real. Limites Free não devem ser contornados ou tratados como upgrade autorizado.
**Evidência parcial:** [Free Gates](cloudflare-free-staging-gates.md); artefactos anteriores sem mapas de 1,43 / 1,42 / 29,44 MiB (landing/auth/app), não são tamanhos finais de upload. Containers exigiam plano pago na verificação anterior. Quotas exactas e métricas reais por obter. [Limites oficiais](https://developers.cloudflare.com/workers/platform/limits/).

### B11 — Paridade funcional
**Aceitação:** manifest de rotas, redirects/rewrites/headers, middleware matchers, SSR/RSC, Server Actions, streaming, uploads, assets e downloads; testes de navegação mobile/desktop, acessibilidade, rotas 404/500 e fluxo dos portais; UI e experiência sem regressões. Verificar analytics Vercel/alternativa, imagens/Draco e loaders sem editar assets vendorizados por pressuposto. Comparar efeitos de adaptação ESM.
**Evidência parcial:** mudança de _document para src/pages corrigiu detecção App Router; KB 5/5 local; landing e auth previews 200 com configuração fictícia. App funcional e cobertura autenticada não comprovados.

### B12 — Jobs e integrações
**Aceitação:** mapear produtores, consumidores, autorização, locks, outbox, retries e idempotência; validar Inngest, web push, e-mail, integrações e callbacks em sandbox. Schedules existentes UTC: `/api/jobs/outbox` 05 06, `/api/jobs/subscriptions/reminders` 00 08, `/api/cron/ai/calendar-alerts` 00 07. Preservar Vercel como único owner em produção até switch coordenado; testar falha, retry, deduplicação e recuperação de execuções perdidas. Sem jobs duplicados nem notificações reais durante staging.
**Evidência exigida:** inventário de jobs, teste de exclusão mútua/dedup, plano de handover e rollback de scheduler.

### B13 — Observabilidade e desempenho
**Aceitação:** baseline Vercel e Cloudflare com workloads equivalentes, p50/p95/p99, erros, cold starts, CPU/memória, cache, latência Supabase e rede representativa de Angola quando viável. Traces/telemetria com correlação e redacção; testar limites, alertas e resposta a falhas. Definir limiares mensuráveis de aceitação antes do teste, sem inventar resultados; desempenho pelo menos equivalente ao baseline nos fluxos críticos acordados.
**Evidência exigida:** relatório comparativo reproduzível, resultados reais de Worker, limiares aprovados e sem regressão de segurança/custo.

### B14 — Downloads, Formação e workloads residuais
**Aceitação:** confirmar repositórios, projectos, domínios, dependências e custos de downloads.klasse.ao / formacao.klasse.ao; reproduzir comportamento ou registar permanência justificada na Vercel. Verificar todos os workloads residuais antes de anunciar saída total. Não alterar serviços fora do escopo.
**Evidência exigida:** inventário actualizado, testes por workload, decisão explícita de migração ou retenção e custo.

### B15 — Cutover e rollback
**Aceitação:** B05–B14 aprovados conforme aplicabilidade; B01–B04 fechados; aprovação expressa do utilizador, snapshot DNS/TTL, runbook com reversão testada de rotas, DNS, TLS, jobs e releases. Primeiro landing pública, depois Auth/App de forma coordenada; preservar Vercel e banco original. Monitorizar erros, Auth, dados, pagamentos e custos na janela acordada; rollback se limites forem ultrapassados. Não apagar projectos Vercel até estabilidade confirmada e verificação de workloads restantes.
**Evidência exigida:** aprovação, checklist assinada, IDs de deploy, DNS antes/depois, smoke tests, métricas, confirmação sem duplicação de jobs e relatório de observação. Não considerar merge da PR autorização de cutover.

## Regra de encerramento e manutenção

Cada item só muda para **Concluído** quando os critérios de aceitação forem verificados e a evidência incluir data, SHA ou versão, ambiente/project ref, comando/teste e resultado real (link de CI/deploy ou registo redigido). Se não houver evidência, usar Pendente/Parcial/Bloqueado; se houver divergência histórica, preservar o registo e corrigi-lo aqui. Não incluir credenciais, PII, arquivos SQL privados ou logs sensíveis no repositório.

**Próxima sequência:** B04 (fixtures sintéticas, buckets, matviews) após B03 concluído; B07/B08 em paralelo sem interferir na produção; B09 após dependências; B05/B06/B10/B11/B12; B13/B14; B15 somente com aprovação. Prioridades e dependências propostas para orientar execução, não autorização de mudanças de produção.

## Referências históricas
- [Inventário e plano](cloudflare-migration.md)
- [Relatório de compatibilidade](cloudflare-compatibility-report.md)
- [Implementação de staging](cloudflare-staging.md)
- [Free staging gates](cloudflare-free-staging-gates.md)
- [Extensões e TypeScript](cloudflare-staging-extensions.md)
- [Fingerprints iniciais](cloudflare-schema-fingerprints.json) — não são os 63 grupos canónicos da captura local posterior.
- [Reconciliação](cloudflare-schema-reconciliation.md)

Esses arquivos são evidências históricas, não listas concorrentes de estado. O backlog canónico é este documento.
