# Completude operacional automática — candidato 31/12/2026

Base auditada: main `9dffcac2c9698e7546d337999daef68d1dbdc48e`. Contrato AGENTS.md, Graciosidade e P0_CHECKLIST lidos. Sem merge, deploy ou aplicação SQL em produção.

## Decisão de domínio

O leitor canónico `klasse_private.school_grade_progress_impl_v2` (#918, #946 e exclusão de turmas arquivadas) exige actualmente recibo em `pauta_conclusoes` para classificar uma oferta aberta com zero componentes em falta como concluída. O portal professor chama o GET de `/api/professor/notas/concluir`, cujo leitor `teacher_completion_v2` fazia a mesma exigência; a UI ainda fazia OR com um estado anterior, tornando a conclusão irreversível no ecrã até sair. O POST usa `concluir_pauta_trimestral`, cujo recibo e trigger notificam. O recibo **não** é homologação oficial. A emissão, reserva, locks e publicação em `pautas_oficiais`, `pauta_lote_publicacao_v1` e escritores de documentos não são alterados.

Aplicar o delta mínimo ao leitor, não fabricar recibos:
- oferta aberta, não ambígua, modelo disponível, roster válido e não vazio, zero componentes obrigatórios em falta = concluída operacionalmente;
- nota zero e isenção conforme a regra existente; MAC/NPT, MAC/NPP/NPT e PT alias continuam no mesmo leitor; nenhuma regra curricular duplicada;
- `concluido_em` preserva exclusivamente o timestamp do recibo explícito válido; null não invalida conclusão operacional;
- `por_concluir` permanece no contrato para compatibilidade, mas não é produzido para ofertas abertas completas no candidato;
- turmas fechadas, arquivadas e documentos emitidos seguem a regra histórica existente; não afirmar completude retroactiva de um arquivo sem evidência;
- confirmação antiga continua consultável, writer, RLS, ACL, eventos e publicação permanecem intactos. O portal não exige mais POST de confirmação. Consequentemente não produz o evento de recibo manual nem notificação por cada conclusão automática; não há tempestade de notificações/backfill. Os relatórios/alertas de prazo que usam o leitor canónico passam a contar completude operacional. Uma futura notificação automática teria de ter um contrato próprio de transição, não falsificar o recibo.

## Revalidação e reconciliação

Estado derivado numa leitura STABLE/MVCC, sem persistir um segundo estado: qualquer nota removida, nova matrícula, mudança curricular ou transferência é reflectida no próximo snapshot. O professor consulta apenas a oferta exacta e trimestre após o batch, inclusive erro parcial, mudança de contexto, reload e retorno online; a revisita em até 30 segundos usa o cache efémero do drawer (escopo de identidade existente), invalidado após batch, erro parcial, reload e desconexão; não usa rascunho nem confirmação optimista. A mesma regra calcula agregados da escola e jobs de prazo. Nenhum trigger novo, refresh de MV, polling, cron, backfill DML, worker, índice ou serviço pago. Não existe atualização automática de outras abas sem nova leitura (deliberado, não introduzir Realtime).
O parâmetro de pesquisa existente aceita UUID exacto, com restrição da oferta **antes** do cálculo do roster; professores continuam sujeitos às verificações de sessão, escola, atribuição e polo já existentes. A leitura de todo o roster dessa oferta é necessária para não declarar completa uma lista parcial. Não retorna alunos ou notas pelo GET de conclusão, apenas booleano. Mantém-se a semântica de aulas conjuntas: cada oferta/roster de origem independente.

## Evidência executada

- Produção, somente leitura, 31/12 às 13h36 Angola: Zinga 272 ofertas, 115 concluídas, 128 completas por confirmar, 28 pendentes, 1 indisponível. Projecção do delta: 243 concluídas operacionalmente (89,3% de 272); sem alterar notas, recibos, eventos ou emissão.
- Fingerprints do predecessor iguais em homologação e produção: reader `c122df14fa938d95fadefea0740c5311`, teacher `771dcea28b6fdc0447c3441620d165e9`.
- Homologação, escola sintética [QA] Aula conjunta Estevão: candidato + prova + inverso dentro de uma transacção ROLLBACK. A primeira tentativa recusou por janela expirada (guard funcionou); na execução seguinte foi prorrogado **somente** o período sintético dentro da transacção. Teste verificou zero válido, conclusão sem recibo/data, filtros, outra turma conjunta inalterada, leitura de professor autorizado por sessão sintética, recusa cross-school/anónima/revogada, retorno a pendente ao retirar valor, nova matrícula com dois componentes em falta, contagens de recibos/documentos/eventos preservadas e inverso exacto. Os hashes originais foram retornados após rollback.
- Unitários locais indicados no PR; testes estáticos de contrato não substituem browser, JWT HTTP real ou carga concorrente.

## Gate de promoção (can_merge: false até validar)

1. CI completo e typecheck no HEAD exacto. Teste visual mobile/desktop e HTTP real para professor, secretaria, DG/DP, dois tenants e atribuição conjunta real. Validar alterações concorrentes de roster/notas, reload, sessão revogada, dois separadores e retry; a leitura não grava nem ganha locks adicionais de negócio. Medir p95 do endpoint exacto e agregado com carga representativa, comparar antes/depois (não medido aqui).
2. Homologar instalação e inverso, sem replay histórico. Candidatos com fingerprints e ACL/owner verificados. Instalar SQL antes da UI; se rollback, reverter UI antes do SQL para conservar a acção antiga enquanto a regra antiga estiver instalada. Não promover um lado isolado. Sem migração automática: seguir processo existente de SQL incremental explicitamente autorizado.
3. Validar relatórios e e-mails de prazo com 0 `por_concluir`, sem mensagens de homologação falsa; rever efeito da retirada de notificação de recibo manual com a escola antes da promoção.
4. Não autoriza alteração em produção, merge nem deploy. A reconciliação de atribuições docentes sem professor directo é uma frente separada; este delta não altera docentes nem inventa responsável.


## Follow-up após hotfix autorizado e primeira corrida de CI

- CI anterior: 6/8 workflows; full-unit-suite falhou por assert antigo que exigia `gradeCompleteness(pauta,...)` e POST manual. O teste agora preserva navegação de pendências e exige notas confirmadas, resposta boolean do backend, sem POST manual. Visual falhou por GET redundante (11 vs 10) ao fechar a selecção: a PR tinha contornado o cache de leituras contextual. Reutilizado `navigation.read` (TTL 30s, isolamento por drawer/identidade), com invalidação explícita em batch inclusive falha parcial, pull refresh, reload de conflito e offline. Sem outros pedidos ao fechar ou revisitar dentro do TTL. Teste visual mantém o orçamento e exige exatamente duas leituras de conclusão, uma por trimestre, e o estado confirmado.
- Produção 13h48 Angola: hotfix autorizado limitado à escola Zinga e primeiro trimestre; 115→243 concluídas; 128→0 por confirmar; 28 pendentes, 1 indisponível. Recibos 115→115, oficiais 1→1, eventos 123→123. A PR continua sem aplicar SQL global em produção.
- Candidato agora aceita exclusivamente um par integral de fingerprints: baseline original ou hotfix Zinga (`6087d39afcf842d2e2e56c4a2560b11c`, `f3aeca804d3d91926be9827521ecd65e`). Par misto/desconhecido aborta. Ambos convergem aos mesmos hashes globais; escolher rollback de acordo com a baseline pré-instalação (original: `_revert.sql`; produção Zinga: `_revert_to_zinga.sql`). Nunca executar o rollback para baseline original numa instalação que partiu do hotfix Zinga.
- Prova PG17 em homologação (transacção revertida): original → global → Zinga-only → global → teste sintético de roster/permissões/revalidação → original → ROLLBACK. Hashes originais confirmados depois. 28 testes unitários direccionados executados localmente. CI completo e browser por confirmar no novo HEAD; não equivale a HTTP real em homologação ou carga p95.
