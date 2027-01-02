# Recebimentos anteriores
Independentemente do caixa operacional, a escola pode registar os montantes que confirma ter recebido antes de começar a cobrar no KLASSE. É um histórico documental por competência, não um conjunto de transacções de caixa nem uma declaração de que todas as propinas estão integralmente liquidadas.

- Financeiro → Recebimentos → Histórico → Anteriores. A opção usa uma consulta paginada por mês ou aluno.
- Importação através de ficheiro normalizado JSON: `{"versao":1,"fonte":"mapa.xlsx","sha256":"<sha256 do original>","competencia_final":"2026-12-01","linhas":[{"processo":"ALFA-0001","competencia":"2026-09-01","valor":1000,"linha":12}]}` (exemplo fictício). O número é o processo legado da escola; a competência é o mês, não uma data de pagamento.
- Pré-visualizar, verificar a quantidade e total e confirmar. O servidor volta a validar a escola, ano, matrícula, competência, valores e duplicações. Um lote repetido e idêntico é idempotente. Não preencher meios/datas desconhecidos.
- Não são emitidos recibos, movimentado caixa, recalculada dívida, enviado SMS ou modificado o início de cobrança. Registos operacionais incompatíveis exigem reconciliação explícita. O início da cobrança não pode sobrepor-se ao intervalo histórico.
- Candidato SQL depende do contrato instalado `financeiro_inicio_cobranca`. Aplicar apenas após validação em ambiente isolado. O rollback só é permitido enquanto não existirem lotes; depois disso exige uma reconciliação documentada.
- Teste local em base descartável: `psql -v ON_ERROR_STOP=1 -f supabase/ops/tests/behavior_historical_receipts.sql` (base vazia); inclui papéis, pré-visualização, idempotência, janela temporal e bloqueio de reabertura.
