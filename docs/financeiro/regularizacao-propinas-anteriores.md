# Regularização de propinas anteriores à entrada no KLASSE

Decisão: o histórico de propinas não integra a recolha obrigatória do CRM. A secretaria regulariza as propinas efectivamente pagas antes da adesão, depois de importadas as matrículas, aplicadas as bolsas e geradas as mensalidades. Os documentos históricos de onboarding permanecem consultáveis. O pagamento comercial da escola ao KLASSE é independente.

## Experiência pretendida
- Secretaria > Recebimentos > Regularizar propinas anteriores.
- Escolher ano lectivo, turma e meses; mostrar apenas mensalidades elegíveis da escola.
- Seleccionar alunos individualmente ou em massa, visualizar o saldo calculado pelo servidor e excluir excepções. Confirmar a data anterior à adesão quando conhecida e a referência documental/justificação obrigatória. Se a data histórica for desconhecida, registar essa condição em vez de inventar uma data.
- Pré-visualização com total de mensalidades, alunos, montante e conflitos. A confirmação não recebe dinheiro.
- O histórico distingue pagamento recebido no KLASSE de regularização histórica; a anulação é uma operação auditada e compensatória.

## Contratos obrigatórios de implementação
- Definir a data de corte por escola com autorização financeira; apenas competências anteriores ao corte, sem reaproveitar a data da criação do utilizador.
- Usar a autoridade financeira e o ledger canónico. Não simular recebimento em dinheiro, transferência ou outro método, nem usar isenção/bolsa para representar pagamento.
- Liquidar apenas o saldo realmente confirmado. No primeiro lote suportar apenas liquidação integral de mensalidades ainda não pagas; pagamentos parciais, pendências em conciliação, transferências de turma, bolsas em revisão ou duplicidades vão para revisão individual.
- Não actualizar directamente status/valor_pago_total sem integrar a evidência no mecanismo financeiro canónico.
- A operação de abertura histórica deve produzir crédito no saldo académico-financeiro, mas não novo recebimento no caixa, emissão de recibo, SMS, email de pagamento nem novo documento fiscal. Preservar os relatórios históricos sem imputar receita nova.
- Autorização da secretaria no contexto da escola, com controlo de autorização financeira, password rotation e isolamento de todas as mensalidades; actor derivado da sessão. Idempotência por lote, locks determinísticos, transacção atómica, validação dos valores e revalidação das selecções na execução.
- Auditar reversão, extrato do aluno, cobrança/rematrícula, fechos, relatórios, conciliação e integrações. Nunca desactivar triggers ou RLS para implementar esta operação.

## Estado
Especificação da funcionalidade, ainda não implementada. Em produção existem guardas sobre os campos de pagamento das mensalidades e triggers de ledger, fiscalização, fecho de caixa, SMS e comprovativos nos pagamentos. A via comum de recebimento não é uma alternativa segura. Exigir homologação incremental PostgreSQL 17 (sem replay histórico) e teste de concorrência com recebimentos, bolsas, alterações de matrícula e fecho diário, antes de publicar.
