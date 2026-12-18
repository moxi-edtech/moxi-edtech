# KLASSE ID — contrato de autoridade sem papel activo

Status: decisão arquitectural obrigatória, 2026-12-16. Base auditada d78a3b4d2. Este documento complementa identity-core-consolidation-20261214.md; substitui qualquer handoff anterior que proponha selector de funções.

## Invariantes

- Uma identidade autenticada, múltiplas atribuições simultâneas. Não existe activeRole, role switch, cookie de papel, alteração de JWT por navegação ou selector de funções.
- Escola e polo são escopos de recurso, não papéis. A união de capacidades ocorre apenas entre atribuições válidas no contexto exacto. Nunca unir escolas/polos nem promover unclassified ou polo NULL a organização.
- O servidor resolve identidade, vínculo, vigência, sessão e capacidade; autorização de recursos e operações pertence ao guard/RLS/writer canónico. Menus e minhas_areas são projecções de descoberta, nunca autorização.
- A decisão de negócio considera também restrições do recurso, estado, segregação por actor e concorrência. Possuir duas atribuições não permite auto-aprovação. Delegação não concede capacidade de negócio.
- Revogar uma atribuição afecta apenas essa atribuição; suspensão de vínculo e revogação de sessão têm semântica própria. Sem fallback permissivo por JWT, profiles.role, escola_users.papel ou união candidato OR legado.
- Sem alteração dos fluxos não K12 nesta frente. Sem alteração fiscal: motor desactivado, recibos/NIF preservados.
- Uma área disponível: acesso directo. Múltiplas áreas: navegação normal nos workspaces existentes, sem etapa de escolha obrigatória de papel. Reutilizar AppShell e Topbar; omitir destinos sem acesso. Não inventar URLs nem aprovações.

## Evidência e bloqueios existentes

- staff-area-context.ts: contrato shadow, exacto sujeito/escola/polo, sem consumidor activo.
- authority-contract.ts: contrato singular membershipRole e portal; exige dashboard.read e conjuntos específicos de capacidades por papel. Não relaxar parser para aceitar união arbitrária: exige novo contrato versionado e autoridade correspondente.
- resolve-school-staff-access.ts e k12-school-authority.ts: ponte de autorização K12 com papel singular; preservar comportamento legado até cutover do domínio.
- middleware.ts, app/(auth)/redirect/page.tsx, app/escola/[id]/page.tsx, páginas admin/secretaria: destino por papel singular. Migrar depois de comprovar destinos efectivamente autorizados.
- director-routes.ts, authority.server.ts e gates pedagógicos archive/calendar/class/course/teacher/structure: condições por membershipRole. Mapear cada operação e dependência para autoridade efectiva antes da substituição.
- navigation.ts e sidebarNav: composição actual por portal com capacidades e templates exactos; não ampliar templates ou inferir autorização a partir de apresentação.
- Catálogo candidato tem lacunas explícitas (notas, horários, provas, documentos e pessoal). Não inventar capacidades implícitas. O inventário adjacente localiza referências; não certifica consumidores, chamadas indirectas ou catálogo hosted.

## Sequência de implementação e critérios de fecho

| Lote | Superfície | Prova exigida |
| --- | --- | --- |
| 1 | Identidade/sessão, vínculo, escola/polo e catálogo | Contrato versionado, matriz exacta, JWT real, dois tenants e dois polos na mesma escola; sem exposição de helpers privados |
| 2 | Middleware, redirect, layouts, menu e navegação | Mesma sessão acessa áreas autorizadas por URL directa e menu; nenhum papel activo; destinos negados não aparecem; nenhum loop ou perda de contexto; regressões desktop/mobile e utilizador com uma área |
| 3 | Académico/docência, notas, horários, provas, currículo, frequência e documentos | Cada leitor/escritor/RLS/RPC com capacidade e escopo de recurso aprovados; escopo docente canónico; período bloqueado e auditoria preservados |
| 4 | Secretaria, admissões, matrícula, rematrícula e balcão | Isolamento e idempotência; mesmas operações com atribuição composta e isolada; sem duplicação ou auto-aprovação |
| 5 | Financeiro, pagamentos, recibos e documentos | Independência de actor, revogação concorrente, escritor legado protegido; motor fiscal permanece desactivado |
| 6 | Identidades administrativas, delegação, RH, Storage e Realtime | Permissões explícitas de actor e destino; sem elevação própria; revogação imediata de leitura/escrita e downloads/canais |
| 7 | Instalação/promoção | Manifesto incremental, hashes e índices válidos; comparação hosted das funções/policies/triggers/grants; benchmark representativo; CI e percursos reais aprovados; deploy coordenado |

Por operação: registar rota/consumidor, capacidade, escopo, guard actual, writer/RPC/RLS, caminhos alternativos, testes positivos/negativos e modo de transição. Sem linha validada, a operação não está certificada. Usar inventário como fila, reconciliar com catálogo hosted, dependências e chamadas indirectas. Não efectuar replay histórico. Shadow nunca concede acesso; manter modo legado até substituição explícita por domínio, com paridade de leitores, escritores, RLS e autorização real. Não declarar cutover integral por CI verde.

## Distribuição

ChatGPT: matriz de autoridade e migração por domínio, testes efectivos e promoção. Claude: instalador incremental/CI sem mudar autoridade ou UI. Muse: navegação e interfaces, sem selector ou novo guard. Dot: auditoria independente das fronteiras, regressões e evidências. Não editar os mesmos ficheiros em paralelo. A aprovação deste contrato não é aprovação de instalação hosted ou produção.

## Gates adicionais — execução de sistema e critérios automáticos (2026-12-16)

- Actor humano obtido exclusivamente de auth.uid(), sessão válida; nunca aceitar actor do cliente. Identificador de destinatário não é actor. Capacidade + recurso canónico (turma, disciplina, obrigação, documento, etc.) + escola/polo.
- Execução de sistema: inventariar Inngest, cron, Workers e jobs service_role. Cada operação necessária tem entrada explícita restrita a principal de serviço, ACL sem PUBLIC/anon/authenticated, escopo de escola/recurso verificado, origem e identificador estáveis do job, idempotência e auditoria transaccional. Não simular auth.uid(), usar UUID humano fictício ou criar bypass genérico. Job iniciado por pessoa mantém identidade de origem verificada e revalida autoridade conforme contrato; processo autónomo regista actor de sistema distinto. Service_role não é autorização de negócio por si só. Separação de funções humanas nunca pode ser contornada pelo job.
- SECURITY DEFINER: search_path vazio (nomes qualificados), owner restrito conforme contrato, revogar EXECUTE de PUBLIC e roles não autorizadas; ACL explícita por assinatura, helpers privados não expostos. Teste de catálogo em cada instalação incremental, incluindo funções novas ou substituídas, com chamadas negativas por anon/authenticated/service_role conforme classificação. Actor de sistema não usa caminho humano.
- Suspensão: estado institucional vence qualquer atribuição ainda vigente; testar estado suspenso com grants intactos, mesma sessão, outro vínculo escolar preservado. Não confundir revogação de atribuição, suspensão de vínculo e suspensão global.
- Segregação: comparar user_id/identidade do actor real e proveniência persistida, nunca role_code/assignment_id. Testar dupla função, tentativas por caminhos alternativos e concorrentes, alteração de metadados, replay, serviço e segundo actor legítimo; regra no writer/trigger transaccional, não na UI.
- Sem papel activo: gate estático de regressão nos novos consumidores (código/policies/routines), sem novos comparadores directos de papel fora da resolução central e pontes legadas explicitamente inventariadas. Não proibir comparações legítimas na administração de atribuições, actor global ou produto não K12. Registo de excepções exactas, proprietário e prazo de remoção; nenhuma autorização por user_metadata. Não usar grep como prova de cobertura integral: confrontar pg_policies (USING e WITH CHECK), funções, triggers, grants, views, Storage/Realtime e chamadas indirectas.
- Uma fonte de autoridade por operação: matriz executável por domínio com modo legado ou novo mutuamente exclusivo, nunca OR; divergências shadow bloqueiam promoção, não concedem acesso. Testar paridade de menu/guard/RLS/writer para composição válida, recurso indevido, papel legado discordante e revogação na chamada seguinte. O inventário existente e o scanner são descoberta/regressão, não substituem testes efectivos.
- Escopo mínimo: reutilizar escola_users/assignments, catálogo SQL pequeno já existente, sem expansão de delegação, infraestrutura adicional ou registo dinâmico de módulos; performance apenas para prevenir regressões críticas no RLS.

Teste inicial independente: supabase/ops/tests/identity_no_active_role_acceptance.sql, executar apenas no PostgreSQL descartável após fixture e Identity Core. Cobre ACL/search_path, suspensão com atribuição ainda válida e falta de sessão; não prova todos os gates acima nem cria caminho de sistema. Integração CI e matriz integral continuam obrigatórias.

Gate estático inicial: `python3 scripts/ci/check-identity-role-regressions.py` (self-test com `--self-test`). Compara linhas adicionadas com o baseline fixado d78a3b4d2; detecta padrões comuns de papel activo, comparadores e guards legados. É conservador, não parser completo; resultados legítimos precisam de revisão explícita, nunca retirar guard para satisfazer scanner. Não certifica comparações anteriores, aliases, expressões multilinha ou políticas hosted. Executar na CI após coordenação com Claude; não alterar o workflow em paralelo.
