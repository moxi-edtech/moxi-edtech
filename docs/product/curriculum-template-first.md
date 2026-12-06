# Personalização curricular — Template-First

## Contrato de produto

A escola selecciona um modelo do catálogo KLASSE e confirma a matriz herdada.
Só edita diferenças; não inicia um currículo existente em branco. Curso sem modelo
requer modelo central validado. O catálogo global não é alterado pela escola.

- Catálogo: curriculum_presets / curriculum_preset_subjects (só activos para novas instalações).
- Matriz efectiva: curso_curriculos + curso_matriz, por escola, curso, classe e ano.
- Proveniência: preset_subject_id deve sobreviver à criação de rascunho e republicação.
  Uma disciplina adicionada pela escola não necessita de inventar uma origem global.
- Escolhas de turma: integrar a frente feat/curricular-cohort-integrity.
- Turma: turma_disciplinas como projecção da matriz publicada e das opções resolvidas.
  A instalação não deve voltar a aplicar o catálogo sobre personalizações existentes.

## Incremento inicial nesta branch

1. Reutilização do helper ensureEditableCurriculoForClass pelas entradas existentes.
   Validar a classe no tenant e curso, validar o ano no tenant e impedir edição
   de uma classe vinculada explicitamente a outro ano.
2. Preservação da proveniência, excepção de avaliação e metadados de avaliação/horário
   ao clonar a matriz publicada (helper e instalador legado).
3. Filtrar sujeitos inactivos do catálogo no instalador legado.
4. Testes de regressão e extensão do workflow existente.

## Próximos incrementos / gates bloqueantes

- Inventariar escritores directos e efectivos: instalação orquestrada, apply-preset,
  onboarding, editor por turma/classe, edição de disciplinas, publicação, virada e
  importação. A existência de helper partilhado não prova SSOT.
- Materializar rascunho e cópia em transacção única. Hoje a sequência REST permite
  um rascunho visível antes de a cópia terminar; não tratar uma cópia parcial como válida.
  Consolidar mecanismo existente, sem criar publicadores concorrentes.
- Reinstalação deve detectar currículo escolar existente antes de escrever; nunca
  repor silenciosamente disciplinas desactivadas, cargas ou modelos adaptados.
- Resolver classificação, alternativas e facultativas; integrar escolhas da turma
  com a frente curricular-cohort-integrity, sem reintroduzir ofertas excluídas.
- Revisar curriculo_publish_atomic_v2, curriculo_sync_published_offerings,
  curriculo_rebuild_turma_disciplinas, gerar_turmas_from_curriculo e tg_fill_turma_disciplinas.
  Actualização incremental, preservando IDs referenciados, docentes, horários,
  avaliações, notas e resultados publicados; conflitos devem bloquear só a mutação insegura.
- Editor único: seleccionar modelo, comparar com matriz escolar, ajustar só diferenças,
  adicionar/remover, editar carga e opções, prévia de impacto e confirmação. Abrir
  o mesmo editor a partir de Cursos, Disciplinas, Turmas e onboarding.
- Validar em ambiente isolado, com PostgreSQL 17, concorrência, RLS, rollback,
  idempotência, ano lectivo e isolamento entre escolas. Homologar também
  cursos CEJ, CFB e CCH do Zinga e o modelo Comunicação Social quando validado.

Este incremento não certifica sincronização automática nem SSOT integral. Sem
migração aplicada, merge ou alteração de dados de produção.
