# Conclusão do módulo fiscal — incremento sandbox

> **Actualização de release:** #985 foi publicada com fiscal desactivado em 31/12/2026, com dois SQL operacionais apenas. O motor fiscal continua fora da produção e a emissão oficial não está autorizada. Ver [handoff vigente, decisões, provas e backlog](../../qa/FISCAL_MODULE_HANDOFF_2026-12-31.md). O texto que segue é o estado histórico antes da publicação.

Estado: **NO-GO para emissão oficial.** O SQL está instalado só em homologação (ver abaixo); o código está atrás de flags desligadas. Em produção não houve merge, SQL fiscal, deploy nem activação. Nenhum fornecedor externo foi chamado. Parte da auditoria de [2026-12-30](fiscal-end-to-end-audit-2026-12-30.md), sobre a main `3bc55ca82`.

## Homologação (2026-12-30)

Com autorização, os dez candidatos foram instalados no projecto de homologação por SQL directo, em três transacções. **Não estão registados em `schema_migrations`**: as versões `20280326000100`–`000400` já lá existem com outro conteúdo. Não repetir a instalação.

- **Igual ao repositório:** 43 funções, 173 colunas, 139 restrições, 51 índices, 16 triggers e as permissões têm a mesma impressão digital da base local de teste.
- **Pré-requisitos:** pagamento, estorno e livro-razão são iguais aos de produção.
- **Percurso testado** com utilizadores sintéticos e os papéis `authenticated` e `service_role`, em transacção desfeita: escola sem subscrição, retenção e libertação, emissão simulada, venda com IVA, estorno antes, depois e com resultado incerto, resposta perdida, número repetido, suspensão, portal, emissor único, isolamento de outra escola e relatório que soma com os pagamentos.
- **Tempo:** 150 vendas seguidas, 6,53 ms sem o módulo e 7,44 ms com ele, por venda; relatório com 310 pagamentos em 9,7 ms. Uma só sessão: não mede carga simultânea.
- **Estado final:** nenhuma empresa, ligação, subscrição ou pedido. Nenhuma escola está ligada.
- **Por testar aí:** ecrãs com sessão autenticada, worker da aplicação e carga simultânea. Exigem publicar este ramo na aplicação de homologação.
- **Efeito conhecido:** a assinatura antiga de `registrar_venda_avulsa` deixou de existir; a venda de artigos da aplicação hoje publicada em homologação falha até esta versão ser publicada. O ecrã está escondido.

## O que uma escola passa a ter (quando for autorizado)

| Situação | Resultado |
|---|---|
| Sem subscrição do módulo | Pagamento e recibo operacional iguais. Nenhum pedido fiscal. |
| Com subscrição e regra de imposto | O pagamento liquidado cria um pedido fiscal na mesma transacção. |
| Com subscrição, sem regra ou sem serviço identificado | O pagamento conclui-se. O documento fica **retido**, com motivo, até um Super Admin classificar e libertar. |
| Pagamento estornado antes do envio | O pedido é cancelado; não há nota de crédito. |
| Pagamento estornado depois da emissão | É pedida uma nota de crédito, única, ligada ao original. |
| Estorno com resultado do fornecedor desconhecido | A nota de crédito espera pela reconciliação do original. |
| Subscrição suspensa | Param as novas emissões; as notas de crédito e o histórico continuam. |

## De onde vem o serviço de cada pagamento

Uma só fonte: os catálogos da escola (`servicos_escola` e `financeiro_itens`). `fiscal_payment_service_sandbox` lê apenas **identificadores** do pagamento e procura-os na mesma escola e no mesmo aluno. Nomes e códigos enviados pelo ecrã são ignorados. As regras de imposto só aceitam chaves de `fiscal_service_catalog_sandbox`, a mesma lista que o Super Admin vê.

| Pagamento | Ligação usada | Chave |
|---|---|---|
| Mensalidade | `mensalidade_id` | `propina` |
| Boletim, certificado, declaração, histórico e outros documentos (balcão, portal com comprovativo, AppyPay) | `pagamento_intent_id` → pedido → catálogo | `servico:DOC_…` |
| Serviços no balcão, confirmação de matrícula, serviços na admissão | linha do carrinho (`batch_index` + `id`) → catálogo | `servico:<codigo>` |
| Taxa de matrícula na admissão | linha do carrinho → matrícula do aluno | `servico:SERV_MATRICULA` |
| Venda de artigo | `lancamento_id` → `financeiro_lancamentos.item_id` | `artigo:<id>` |
| Conciliação ou outro sem serviço | nenhuma | retido: `SERVICE_UNIDENTIFIED` |

Uma linha que não se resolve nunca herda o pedido partilhado do carrinho: fica retida.

## Venda de artigos

`supabase/ops/candidates/financeiro_venda_itens.sql` é uma correcção do financeiro, independente do módulo fiscal. A venda era gravada como «paga» sem criar pagamento: não entrava no fecho de caixa e deixava dívida no livro-razão do aluno. Agora há um só escritor, `registrar_venda_avulsa`, que na mesma transacção reduz o stock, cria a cobrança e chama `financeiro_registrar_pagamento_secretaria`. O preço vem do catálogo; a chave de idempotência impede vender duas vezes.

- TPA e transferência ficam pendentes até à conciliação. Só depois a cobrança passa a paga e o documento é pedido.
- «Entregar agora, por pagar» cria só a cobrança. **Ainda não existe forma de receber essa dívida mais tarde**, nem factura (FT).
- Um estorno anula o pagamento e trata do documento fiscal, mas não repõe o stock.
- As vendas antigas não são convertidas.
- A rota antiga `escolas/[id]/financeiro/vendas/avulsa`, sem utilizadores, escrevia pagamentos directamente e foi removida.
- **Ordem obrigatória:** aplicar este SQL e publicar a rota em conjunto. A assinatura anterior deixa de existir e não há caminho alternativo. Reversão: repor a função de `20260718124000`; as três colunas novas podem ficar.
- O ecrã continua fora da navegação: `/financeiro/vendas` redirecciona para o financeiro desde `0ad30f31d`. Voltar a mostrá-lo é decisão de produto e só depois do SQL.

## Estornos no livro-razão

A função instalada em produção já reabre a dívida nos estornos novos (`voided`). O repositório não a tem: veio das migrações remotas `20260927153607` e `20261223153014`. Os testes usam a cópia `apps/web/tests/fixtures/financeiro-ledger-producao.sql`; **não reaplicar a versão de `20260510000011`**, que é anterior e perderia essa correcção.

- **Estornos antigos: acerto feito em produção em 2026-12-30**, com autorização: 11 lançamentos, 4 alunos, uma escola, 39 000 Kz (`metadata.acerto_historico`). Verificado depois: nenhum estorno por corrigir. `supabase/ops/reconcile_ledger_estornos.sql` fica como registo e para outros ambientes; sem parâmetros só mostra os totais.
- **Serviços pagos sem cobrança** (medido em produção, só leitura, 2026-12-30): 614 pagamentos, 513 alunos, 2 escolas, 1 385 100 Kz a abater na dívida de propinas. **Aplicada em produção em 2026-12-30:** `supabase/migrations/20261230173728_financeiro_ledger_cobranca_servico.sql` acrescenta a cobrança aos **novos** pagamentos; não substitui a função instalada nem mexe no histórico. Ensaiada antes sobre os 614 (transacção desfeita): cobra todos e o estorno repõe o saldo; nenhum saldo mudou ao aplicar. Um pagamento sem serviço identificado continua só a crédito.
- **Mensalidades pagas sem pagamento** (252, 249 alunos, 949 000 Kz): 245 (804 500 Kz) são de Setembro de 2026, marcadas em lote em 19 e 28 de Outubro e 4 de Novembro com a nota `CURTUME_SET2026_CONFIRMADO_20261019` («recebimento em numerário confirmado pela direção», 30/09/2026), sem linha em `pagamentos`. 6 (142 000 Kz) são da Escola KLASSE, anteriores ao livro. 1 (2 500 Kz) tem o pagamento anulado em 16 de Outubro, mas a mensalidade continua paga e o recibo válido.
- **Acerto do histórico: gravado em produção em 2026-12-30**, com autorização (`supabase/ops/reconcile_ledger_servicos_setembro.sql`): 614 cobranças de serviços (1 385 100 Kz) e 245 créditos de Setembro (804 500 Kz), 589 alunos. Verificado depois: o livro coincide com as propinas em aberto em 935/935 alunos do Zinga, 786/789 de Curtume e 16/24 da Escola KLASSE; os movimentos de caixa não mudaram.
- Restam 3 alunos em Curtume: um pagamento de 2 500 Kz anulado com a mensalidade ainda paga; 3 000 Kz pagos por uma mensalidade depois isenta; e 8 mensalidades dadas como pagas por 4 000 Kz com pagamentos de 3 000 Kz.
- Os créditos de Setembro ficam só no livro: não entram no fluxo de caixa, no fecho nem no «Total pago» do portal, porque não se criaram pagamentos.
- O «Total pago» do portal passa a descontar pagamentos estornados.
- Se `valor_pago` for corrigido depois de liquidado (reclassificação de turma), o livro não é ajustado e um estorno posterior reverte o valor novo. Sem casos nos 11 acima.

## Peças

- `supabase/ops/candidates/fiscal_module_authority_sandbox.sql`: subscrição por escola, regras de imposto versionadas por empresa e serviço, pagamentos retidos, decisões append-only e emissor exclusivo (o motor nativo recusa emitir enquanto existir ligação externa activa).
- `supabase/ops/candidates/fiscal_module_lifecycle_sandbox.sql`: catálogo de documentos externos, notas de crédito, reconciliação com o ledger, leitura do portal e contagem para o SAF-T.
- `apps/web/src/lib/fiscal/providers/school-payment.ts`: validação do contrato `school-payment-v1` em inteiros, sem recalcular nem corrigir valores.
- `apps/web/src/inngest/functions/fiscal-provider-sandbox.ts`: um lote por pedido de um Super Admin. Sem cron. Serve os adaptadores instalados (hoje só o simulador) e recusa correr se a sessão não for `service_role`.
- `/api/super-admin/fiscal/modulo` e `FiscalModuleTab`: subscrição, regras, relatório, retidos, notas de crédito pendentes e histórico, em Saúde → Fiscal.
- `/api/aluno/financeiro` e `FiscalDocumentsSection`: documentos no portal, sem nome nem NIF do adquirente.

Caminho nativo: deixou de assumir IVA de 14% nos três locais onde estava fixo. Sem classificação explícita a emissão é recusada com `FISCAL_TAX_CLASSIFICATION_REQUIRED` e o recibo operacional sai na mesma. "Submeter" passou a "Registar envio" e diz que nada foi transmitido à AGT. O SAF-T nativo falha se o período tiver documentos oficiais de fornecedor externo, em vez de os omitir.

Ligar um fornecedor: [guia](fiscal-plug-guide.md). O catálogo `fiscal_provider_plugs` substitui as referências fixas ao simulador em toda a base.

## Flags (todas desligadas por omissão)

| Variável | Efeito com o valor `1` |
|---|---|
| `FISCAL_ADMIN_SANDBOX` | Central fiscal e módulo no Super Admin (já existia) |
| `FISCAL_PROVIDER_WORKER_SANDBOX` | Permite pedir e correr um lote simulado |
| `FISCAL_PORTAL_SANDBOX` | Mostra documentos fiscais no portal e a referência fiscal no recibo operacional |

Não ligar nenhuma sem os candidatos instalados nesse ambiente. As flags não autorizam emissão oficial: a base e o registry continuam a recusar produção.

## Registo mínimo (AGENTS.md)

1. **Fluxo canónico reutilizado:** escritores de pagamento e `reverter_pagamento_realizado` publicados, outbox, leases e fila de operações paradas da PR #469, `_aluno_documento_autorizar`, `requireSuperAdminRoute`. O recibo operacional continua em `emitir_recibo`. Lacuna demonstrada: não existiam subscrição, regra de imposto, nota de crédito nem reconciliação.
2. **Autoridade:** o financeiro é dono do pagamento; o fornecedor será dono do número e da assinatura; o KLASSE guarda a referência. Mutações só por RPC de Super Admin, com actor da sessão, motivo e resultado. Nenhuma tabela nova é acessível a `anon`, `authenticated` ou `service_role`.
3. **Experiência:** um só painel no separador fiscal existente. Zero e indisponível são distintos. Uma resposta perdida é recuperada com a mesma chave.
4. **Custo:** sem cron, polling, Realtime ou serviço novo. Um pagamento de escola não subscrita acrescenta apenas consultas indexadas no trigger. O portal só faz a consulta extra com a flag ligada. Latência e carga **não foram medidas**.
5. **Testes:** ver abaixo. **Rollout: não autorizado.**

## Testes

- `supabase/ops/tests/fiscal_module_pg17_run.sh`: PostgreSQL 17 descartável, com as migrações fiscais, os escritores de pagamento e o estorno publicados. Cobre permissões, canais, retenção, impostos, estornos, exclusividade de emissor e estorno contra worker em duas sessões reais, reconciliação, portal e SAF-T. As tabelas escolares à volta são modelos mínimos.
- `fiscal-module-pg.spec.ts` e `fiscal-module-school-payment.spec.ts`: worker, notas de crédito, número repetido e valores incoerentes.
- `fiscal_module_pg17_sources_assert.sql` e `fiscal-module-sources-pg.spec.ts`: cada origem de pagamento da tabela acima. O segundo chama as rotas HTTP verdadeiras (balcão, rematrícula, documentos, venda) sobre PostgreSQL 17; só a sessão, o calendário lectivo, a auditoria e o recibo são substituídos.
- `fiscal-provider-plugs.spec.ts`: conformidade dos adaptadores e um segundo fornecedor, inventado, que funciona sem alterar o módulo.
- As suites anteriores da PR #469 continuam no mesmo workflow.
- Os ecrãs foram vistos num browser com respostas simuladas da API, não com uma sessão autenticada.

## O que continua bloqueado e porquê

| Falta | Depende de |
|---|---|
| Adaptador real, credenciais, webhook, PDF oficial | Escolha e contrato de um fornecedor certificado |
| Comunicação e aceitação AGT; autorização de séries | Fornecedor e protocolo oficial |
| Trigger `financeiro_materialize_intent_payment` e coluna `pagamentos.pagamento_intent_id` | Existem em produção, mas a sua criação não está nas migrações do repositório. Os testes usam a cópia de leitura já guardada. |
| `mensalidades/estornar` (`estornar_mensalidade`) | Rota antiga, sem ecrã que a mostre: reabre a mensalidade sem anular o pagamento, por isso o livro-razão não muda. O estorno a usar é `pagamentos/[id]/reverter` |
| Taxas, códigos de isenção e bases legais reais | Validação por especialista fiscal. As regras dos testes são fictícias. |
| Nota de crédito parcial, nota de débito | O ledger actual só anula o pagamento inteiro |
| Regras por escola em empresa partilhada | Decisão de produto e fiscal; hoje fica bloqueado |
| Ecrã fiscal na escola | [Suspensão de produto](../../product/FISCAL_SCHOOL_ACTIVATION_SUSPENSION.md) em vigor |
| Cobrança da subscrição | Decisão comercial; a subscrição é registada, não cobrada |
| Corte de escolas com emissão nativa anterior | Plano de transição por empresa |
| Replay do esquema completo | Falha anterior em `20261128020002` (42P13) |
| Carga, E2E autenticado, retenção e contingência legal | Ambiente de homologação |
