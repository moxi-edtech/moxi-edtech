# Handoff — Correcção de matrícula (#984) e saída sem guardar (#981), para o Codex e o Dot

**Data:** 2026-12-30. Confirmar sempre o estado actual antes de agir (AGENTS.md, protocolo de entrada).

## Estado

| Frente | Main | Produção |
|---|---|---|
| #984 Corrigir matrícula | `d24d0a380` | SQL aplicado e verificado por hash. Aplicação publicada (run 52823996017, smoke com sucesso) |
| #981 Saída sem guardar | `d1f43b6ea` | Merge feito. À data deste documento, a publicação (run 52828839210) estava **em fila**: confirmar |

Às 20:00 UTC de 30/12 não havia nenhuma correcção registada em produção. **Falta a prova com contas reais nos balcões.**

## O que mudou na #984

**Causa:** `retificar_classe_matricula` recusava (P1050) qualquer aluno com notas. Os registos de 30/12 mostram 9 prévias e nenhuma aplicação.

**Percurso canónico**

1. `CorrigirMatricula.tsx` é o único ecrã, usado na Secretaria, Direcção e Pedagógico.
2. `GET/POST /api/escolas/[id]/academico/organizacao-turmas`, com `kind=correction`, chama `lib/institutional-access/class-correction.ts`.
3. `klasse_class_correction_preview_v1` devolve a lista de turmas ou o efeito numa turma, com `revision`.
4. `klasse_class_correction_apply_v1` faz tudo numa transacção: arquiva as notas em `internal.course_transfer_reviews_v1`, retira-as da pauta, chama `retificar_classe_matricula` e reavalia as mini-pautas.

`retificar_classe_matricula` continua a ser o único escritor da matrícula entre classes, e o trigger financeiro o único escritor das propinas. Mesma classe (`individual`) e mudança de curso com notas (`course`) mantêm os escritores que já tinham.

**Decisões do responsável:** arquivar as notas da classe errada, sem as converter.

**Permissões:** podem corrigir a classe, mesmo para outro curso, todos os perfis de `klasse_private.class_organization_allowed`. Inclui agora o `diretor_pedagogico`, que não recebe valores de propinas.

**Funções em produção (`md5(pg_get_functiondef)`)**

| Função | Hash |
|---|---|
| `klasse_class_correction_apply_v1` | `ec089777b34686e5b0bfa4aaecac18b8` |
| `klasse_class_correction_preview_v1` | `dc301019c3cc93ca0b4f70d9ab1aec7c` |
| `internal.class_correction_plan_v1` | `9200562af385eb687d366e3cb836047d` |
| `internal.class_correction_student_evidence_v1` | `bfe7e81b5d67935486aaeb5d9544c4e4` |
| `retificar_classe_matricula` (antes `2f77952c…`) | `c173b384d80a7a8375d56bb4a05f8b1d` |
| `klasse_class_organization_history_v1` (antes `42e68661…`) | `66177659b9c6b70db444a01dfb1dfd2f` |

O SQL foi aplicado directamente, fora do histórico de migrações, tal como está em `supabase/ops/candidates/class_correction_archive_v1.sql`. **Não o reaplicar.**

## Para o Codex

1. **Reconciliar a #957 antes de avançar.** O candidato `academic_transfer_different_class_grade_review_v1.sql` trata o mesmo problema com outro desenho (revisão nota a nota, sem aplicar). O preflight espera `klasse_class_organization_history_v1` = `f3f70aff…`, que não é o hash de produção: vai parar com `DIFFERENT_CLASS_REVIEW_BASELINE_CHANGED`. Não basta trocar o hash: decidir com o responsável se essa fase ainda faz falta.
2. **#957 e #962** também alteram `.github/workflows/class-transfer-db.yml`: preservar o passo "Class correction".
3. **#985** altera `BalcaoAtendimento.tsx`, tocado pela #981: preservar as perguntas no ecrã e não voltar a `window.confirm`.
4. **Lacunas por resolver, sem trabalho iniciado:**
   - Não há rota para anular boletins ou declarações. O bloqueio `documento_emitido` não se resolve na aplicação.
   - `excecoes_pauta` é um prazo da turma, mas conta como evidência do aluno em `turma_transfer_academic_evidence_v1`. Continua a impedir trocas na mesma classe no Zinga e no Curtume.
   - Voltar à turma original não repõe as notas arquivadas.
   - O fluxo antigo (`RetificarMatriculaAction`, `BalcaoEnrollmentCorrection`, `TransferForm`) só serve escolas sem organização de turmas. As três escolas em produção já a têm activa; confirmar antes de retirar.
5. **Regras do ecrã:** nunca janela sobre janela, sem texto de conformidade, actualizar no lugar sem remontar.

## Para o Dot

Homologação `klasse-homologacao`. As funções estão instaladas, mas:

- `pedagogical_class_organization_enabled` e `pedagogical_students_enabled` estão **desligados** na escola Alfa. Sem o primeiro, aparece o fluxo antigo.
- O 1.º trimestre está fechado e a escola não tem o perfil do calendário oficial. Sem isso não se lançam notas.
- `klasse_class_organization_history_v1` tem outro hash (`1056dbc9…`), porque a versão de partida era diferente. Não usar ali o script de reversão sem comparar primeiro.

**Percurso com login real, em 390 px e desktop**

| Caso | Esperado |
|---|---|
| Secretaria, Direcção e Pedagógico: aluno com notas para outra classe | Mostra notas, mini-pautas e vagas. Ao confirmar, a ficha muda no lugar |
| Pedagógico | Não vê valores de propinas, nem no ecrã nem na resposta da API |
| Propinas pagas, parciais e por pagar | Pagas e parciais iguais; por pagar com o preço da nova classe |
| Histórico de alterações de turma | Mostra as notas arquivadas |
| Lançar notas na nova turma e concluir a mini-pauta | Funciona; a pauta antiga já não tem o aluno |
| Clicar duas vezes, ou perder a rede ao confirmar | Uma só correcção |
| Duas pessoas para a última vaga | Uma passa, a outra recebe aviso |
| Dados mudam entre a prévia e a confirmação | Recusa e pede nova prévia |
| Pauta oficial, documento emitido, exame, falta, turma ou período fechado, sem preço, sem vagas, pagamento em curso | Bloqueado, com motivo e quem resolve |
| Outro curso na mesma classe, com notas, pela Secretaria | "A mudança de curso é feita pela Direcção" |
| Professor, aluno, financeiro e outra escola | 403, sem escritas |
| #981: fechar, trocar aluno e recuar com dados por guardar | Pergunta no balcão; cancelar mantém os dados |
| #981: recarregar com dados por guardar | Sem aviso. Durante um pagamento, o aviso mantém-se |

Não corrigir alunos reais para testar. Em produção, só ler.

**Consulta de controlo:** `audit_logs.action = 'MATRICULA_CORRIGIDA'` e `internal.course_transfer_reviews_v1` com `result->>'kind' = 'correction'`. `klasse_private.class_organization_nonce_v1` deve estar sempre vazia.

## Já verificado

- PostgreSQL 16 descartável: perfis, outra escola, sessão terminada, 10 bloqueios, prévia desactualizada, falha a meio, duplo clique e última vaga. As tabelas são reduzidas e o trigger financeiro é simulado.
- Homologação por SQL, revertida: triggers reais; Secretaria, Direcção, Admin financeiro, Admin e Pedagógico passam; professor e aluno recusados. O calendário oficial foi simulado e, num dos ensaios, o estado "pago" foi preparado sem passar pelo checkout.
- Produção, só leitura: plano calculado para 15 alunos por escola. Zinga e Curtume sem bloqueios; KLASSE 5 livres e 10 bloqueados por pauta oficial e período fechado.
- Browser com dados simulados: 50/50 com as duas PR juntas. Unitários e `tsc` sem erros.

## Prazos

Os alunos com notas só podem ser corrigidos até ao fecho do 1.º trimestre: **Zinga, fim de 3 de Janeiro**; **Curtume, 10 de Janeiro às 20:00** (Luanda). Depois é preciso reabertura. Na Escola KLASSE já fechou.

## Reverter

1. `git revert d24d0a380`, e esperar pela publicação.
2. Só depois, `supabase/ops/candidates/class_correction_archive_v1_rollback.sql`. As notas arquivadas mantêm-se, mas as correcções deixam de aparecer no histórico.

A #981 reverte sozinha com `git revert d1f43b6ea`; não tem SQL.

Merge em main publica em produção. Merge e SQL em produção precisam de autorização explícita do responsável.
