# #662 — Contratos das operações pedagógicas existentes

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
