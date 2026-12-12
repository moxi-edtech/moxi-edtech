# #662 — Contratos das operações pedagógicas existentes

## Execução aprovada — 11/12/2026

Aprovação `d6620000-0000-4000-8000-000000000001` recebida e registada no commit
`11534d902`, antes do apply. Código na branch existente da PR #662, sem nova PR.
O candidato de 343 linhas corresponde ao diff aprovado; SHA-256:
`c4f85c5c5f1e5eebf715cd8d6e4ddeee527b969938c1a47455c72e156ee3e2f2`.

| Superfície | Resultado local | Limite actual |
|---|---|---|
| Autoridade | Bridge por operação com um snapshot fresco, actor/escola verificados; DP por competência, legado por vínculo verificado | Nenhum alias administrativo ou cache de permissões |
| Alunos | Duas listagens existentes usam a projecção académica no mesmo serviço, antes de RPC/enriquecimento misto; pesquisa, turma, classe, turno, ano e paginação <=50 | Sem novas concessões de exportação, documentos de identidade, contactos, credenciais ou financeiro |
| Planos | API e filas existentes com lessons.review; CAS obrigatório para DP, transição enviado→decisão e trigger que preserva conteúdo/identidade | Auditoria de produção completa ainda não exercida com JWT real |
| Frequência | GET antes 501 agora consulta evidência e resumos persistidos; valida matrícula/período/ano, ordenação determinística, páginas <=50 | Escrita de evidência e resumo de fecho continua fechada |
| Calendário | Leitura académica sem consultar events mistos para DP; avaliação por read/manage distintos; mesmos triggers e RPC de publicação, invoker e locks | Escrita MED/genérica e histórico auditado completo do DP não abertos |
| Relatório | gerar_mapa_aproveitamento_turma mantém o mesmo corpo de cálculo e assinatura; cap reports.academic, turma/polo e período no mesmo ano | Fixture usa projecção de notas e classificação reduzidas; outros relatórios não homologados |
| Carga lectiva | Mesmos get/configure e apply_teacher_workload_internal; NULL não apaga contrato para DP; todas as atribuições actuais têm de caber no seu âmbito | Não permite alterar ou devolver a carga contratual; exige docente com atribuição actual verificável |
| Regimes | Três RPCs existentes mantêm CAS, locks e escritores internos; regime.manage e âmbito activo antes da alteração | Percursos completos de monodocência/misto/trocas com todos os triggers e propostas ainda requerem homologação |
| Documentos | Leitura de cabeçalhos/status de quatro tipos académicos, escopo por ano persistido e todos os itens; ano gravado nos novos jobs e verificado pelo worker | Sem backfill; jobs sem ano/mistos/sem itens ocultos; emissão, download, cancelamento e reprocessamento do DP continuam fechados |
| Fechos e provas | Não ampliados por esta implementação | Fecho, autoria/distribuição/impressão e emissão oficial são pendências explícitas, não conclusão |

O segundo candidato `pedagogical_remaining_domain_writers.sql` reconcilia seis
funções já existentes, mantendo assinaturas públicas, owners, ACLs, definer/invoker
e volatilidade. Não altera RLS. Preflight fixa os hashes dos seis escritores e
dos quatro escritores internos efectivamente lidos em produção; não presume a #655.
Os helpers novos são privados, sem EXECUTE para clientes. A carga contratual é
consultada só dentro do escritor para preservação/validação, nunca devolvida ao DP.

### Verificação

- 24 testes de execução de guards, serviços e APIs; 80 regressões anteriores; 62
  testes de calendário/listagem e 22 de regressão CI: 188 testes Node aprovados.
- PG17 descartável: autoridade real, helpers de polo e corpos nativos de calendário,
  relatório/carga/regimes; gates false, tenant/ano/polo, acesso directo, transições,
  publicação atómica, imutabilidade contratual, owner/ACL/volatilidade e RLS inalterados
  no segundo candidato; preflight/replay rejeitados.
- Duas sessões PostgreSQL no papel authenticated, sobre o mesmo plano enviado:
  exactamente uma decisão gravada; a segunda actualização afecta zero linhas.
- As fixtures são reduzidas: auth.uid e sessão são sintéticos, sem GoTrue/JWT assinado.
  Não reproduzem todos os triggers, Storage, MED, regras de promoção, propostas
  docentes ou o worker completo. Não são prova de exploração nem homologação hospedada.
- Typecheck continua bloqueado apenas pelos seis imports já ausentes: mathlive,
  @tiptap/react, @tiptap/starter-kit, @tiptap/pm/state, @tiptap/pm/view e katex.
  Nenhum erro restante nos ficheiros alterados; lint dirigido sem erros, com sete
  avisos any anteriores nos serviços de alunos e lista nominal.
- Um teste estático ainda exigia requireRoleInSchool no calendário: actualizado
  para o bridge canónico. Correcções de tipagem e de testes foram repetidas antes
  da publicação; não houve alteração remota a reverter.

### Publicação e pendências

A suite geral do workflow KLASSE Portal Consolidation passa a incluir os testes
*.spec.cjs; um job PG17 descartável executa a nova bateria SQL como utilizador
postgres num container, sem chaves ou bases remotas. [Job PG17 aprovado](https://github.com/moxi-edtech/moxi-edtech/actions/runs/48887920002/job/150346568613)
no commit 673086668; os candidatos SQL não mudaram depois desse run.
As sete falhas da suite global anterior foram corrigidas: import antecipado de
guard em helpers puros e expectativas antigas de guard/paginação/títulos. Nenhum
guard foi removido: a exportação autenticada continua a chamá-lo em cada pedido,
com teste de execução positivo/negativo. Suite global do novo HEAD por confirmar.

O falso positivo do pré-push incidiu numa asserção negativa já existente. Foi
dividida em duas verificações equivalentes, com sete testes do contrato novamente
aprovados. Verificador e allowlist permanecem inalterados; nenhum segredo foi
encontrado nessa linha. Commits locais não publicados foram reconstruídos, com
backup preservado, sem force-push ou reescrita da branch remota.

Nenhum candidato foi instalado remotamente; nenhum gate foi activado. A leitura
actual do catálogo de produção ainda encontrou 11 colunas de rollout, zero das
15 fences de escrita directa desta sequência e a autoridade antiga
`0d02524144fef548de6987d36c6181c8`. SQL remoto foi exclusivamente SELECT.

Os candidatos continuam fora de `supabase/migrations`. A promoção futura deve
homologar a sequência incremental, aplicar o schema/ano do job **antes** de
publicar consumidores que o seleccionam, e só então habilitar competências por
escola. Não se autoriza deploy com schema antigo nem activação geral dos gates.

Não há PASS global: `can_merge: false`. Permanecem #662/DP662-WRITERS,
DP662-HOSTED, DP662-TYPES e DP662-SCAN. Antes da promoção: reconciliar fecho
transaccional sem escrita livre de resumos, provas e emissão/Storage; completar
os percursos docentes; provar JWT real, isolamento, auditoria e regressões dos
perfis existentes; CI integral e p95. Não houve merge, deploy ou dados reais alterados.

## Inventário original da proposta — histórico

Base inspeccionada: 61f8ff84a3780358bd63cd4f7637e70247a33da9. Consulta de catálogo
de produção apenas de leitura: políticas, colunas, triggers, signatures e hashes.
Nenhuma alteração de aplicação, função, RLS, dado ou gate foi executada neste run.

## Fronteiras de operação

| Domínio | Competência exacta | Implementação canónica existente | Reconciliação necessária |
|---|---|---|---|
| Alunos | students.read | secretaria/alunos, escolas/[id]/admin/alunos; alunos.service.ts | Projecção académica antes da consulta; excluir enriquecimentos financeiro/documental e credenciais; escola, turma/ano/polo, pesquisa e paginação <=50. |
| Planos | lessons.review | secretaria/planos-aula PATCH | Preservar a API, acrescentar CAS enviado→decisão, trigger transaccional com conteúdo imutável e actor servidor; SELECT/RLS por turma/ano/polo. |
| Frequência | attendance.read | frequencia_resumo_periodo; frequencia_status_periodo | GET por matrícula ainda devolve 501; implementar leitura real, parâmetros validados e scope de matrícula, turma, período e ano. Nenhuma mutação de evidência. |
| Fechos | academic.close | fechar_periodo_academico; turma_set_status_fecho | Autoridade exacta dentro das RPCs; manter janela MED/RAA, fecho, locks e auditoria. Não converter a RPC invoker em definer para resolver permissões. |
| Calendários | calendar.read / calendar.manage | calendario_avaliacoes_validate, publicar_calendario_avaliacoes, calendario_avaliacoes_realizacao_guard | RLS scoped e autorização dos mesmos escritores; preservar lotes, locks, CAS, exclusão de horários, realização e auditoria. Calendário MED permanece protegido. |
| Relatórios | reports.academic | secretaria/relatorios/mapa-aproveitamento; gerar_mapa_aproveitamento_turma | Substituir configurar_escola pela competência estreita; validar dentro da RPC sessão e turma/ano/período/polo antes da projecção. |
| Carga lectiva | teachers.workload.manage | get_teacher_workload_config; configure_teacher_workload_atomic; apply_teacher_workload_internal | Ocultar carga contratual de RH e preservar o valor contratual ao editar limites lectivos; validar no escritor, não apenas no POST. |
| Regimes | teachers.regime.manage e competências de substituição aplicáveis | assign_teacher_regime_atomic; replace_teacher_titular_atomic; replace_teacher_subjects_atomic | Autorizar cada operação, conservar expected/locks/conflitos/matriz publicada e sincronização de horários. Não ampliar authorizeTeacherManage para identidade/Auth. |
| Provas | exams.read/review/approve/author/distribute/print | provaAccess; provas_mutar; provas_destinatarios; agendamento/impressão existentes | Eliminar flags fixas para DP somente após reconciliar cada writer privado, destinatário, turma/ano/polo, versão e conteúdo. Consulta não implica autoria/distribuição. |
| Documentos | documents.academic.read / documents.academic.issue | publishClassPauta; balcao_resolver_academico; balcao_concluir_publicacao; lotes e worker existentes | Separar fechar, publicar, ler, cancelar e reprocessar; ano persistido no job, todos os itens autorizados e whitelist académica; preservar planos/fiscal/propinas/idempotência. |

Os catálogos de intenção e os menus não são fonte de autoridade. Cada API deve
consultar a identidade/vínculo/capacidade canónica e cada escritor deve revalidar
a operação e o objecto dentro da transacção, com o mesmo actor autenticado.

## Evidência que exige aprovação antes de continuar

- `secretaria/matriculas/[matriculaId]/frequencia/route.ts:27-30` responde 501.
  Trocar um guard não implementaria a consulta em falta.
- Produção: `calendario_avaliacoes_gestao` é ALL e enumera apenas papéis legados.
  Os triggers validate/realizacao e publicar_calendario_avaliacoes também os exigem.
  A nova competência só no HTTP deixaria a operação bloqueada no banco.
- `secretaria/planos-aula` actualiza a tabela directamente; a fence aprovada antes
  nega UPDATE ao DP. A proposta restringe a alteração a uma decisão de um plano
  enviado e torna o restante conteúdo imutável para esse actor.
- O fecho de período pode chamar publicação de pauta automaticamente. academic.close
  não concede documents.academic.issue. As duas decisões devem permanecer separadas.
- `pautas_lote_jobs` não tem ano_letivo_id no catálogo lido; os itens têm só turma_id.
  A proposta adiciona o ano nullable, sem backfill; jobs sem ano verificável não
  ganham acesso para DP por inferência. A visibilidade dos outros perfis é preservada.
- A carga lectiva actual inclui contratual_minutos; não pode ser exposta/editada
  pelo DP através de uma simples ampliação do guard administrativo.
- `provaAccess` hoje fixa author=false e distribute=false para DP; mudar só esses
  flags não altera os contratos dos writers SQL nem a distribuição nominal.

Estas são observações de contrato e catálogo; não são exploits reproduzidos.
Este documento não é um scan global e não emite findings sem a evidência formal.

## Proposta SQL exacta deste passo

O diff está em `agents/outputs/PENDING_APPROVAL.md`, run
`d6620000-0000-4000-8000-000000000001`. Contém:

- helper booleano por competência, derivado da autoridade existente; escola nativa;
- helpers privados de lookup para turma/ano/polo, planos, matrícula/período e lote;
  devolvem só booleanos e evitam recursão de RLS, não concedem SELECT de negócio;
- dezasseis policies novas e alteração da fence UPDATE de planos, preservando os
  outros actores e as policies de evidência/financeiro existentes;
- trigger de revisão de plano: enviado→aprovado/devolvido/arquivado, sem editar
  conteúdo/identidade, actor/data de aprovação calculados no servidor;
- os três escritores/triggers de calendário existentes com competência estreita,
  mantendo SECURITY INVOKER, owner, assinatura, locks e validações;
- ano_letivo_id nullable no job oficial, sem updates de dados históricos.

Não é o diff completo de implementação dos dez domínios. É o passo de RLS/schema
que o AGENTS.md manda submeter antes de qualquer apply. Não abre escrita de notas,
frequências, teachers, RH, matrículas ou jobs do DP e não habilita gates.

## Continuação após aprovação

1. Executar exactamente o candidato num PG17 descartável com os predecessores
   aprovados; provar default deny, tenant/polo/ano, CAS, rollback, auditoria e legado.
2. Reconciliar as APIs/serviços e RPCs da matriz, incluindo os bloqueios ainda
   existentes nos fechos, workload/regimes, provas e emissão. A escrita do resumo
   de fecho mantém as policies fsp_insert_admin_only/fsp_update_admin_only até ter
   um contrato transaccional controlado; esta proposta não as amplia.
3. Novas alterações de RLS/contrato SQL exigem os respectivos diffs, conforme o
   AGENTS.md. Homologar com JWT real, sem dados reais ou emissão efectiva de documentos,
   antes de promover e habilitar qualquer gate.

Metas: leitores p95 <=500ms, dashboard <200ms por derivados. Não medidas neste run.
Não foram executados novos testes funcionais; a proposta só terá execução após
aprovação. Sem merge, deploy, SQL remoto, replay histórico ou nova PR.
