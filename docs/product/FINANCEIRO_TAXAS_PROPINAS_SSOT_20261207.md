# Taxas e propinas — fonte única de configuração

## Contrato
- Página canónica: /escola/[id]/financeiro/tabelas-mensalidade, com rewrite contextual de Operações. Aliases preservam query params. Uma entrada de preços no menu de Operações.
- PropinasPrecosClient, CalendarioCobrancaClient, GerarMensalidadesModal, ReaplicarPrecoModal e catálogo de serviços existentes são reutilizados. Política financeira continua separada.
- A fonte de preço é financeiro_tabelas, por escola, ano, curso e classe (incluindo null). Criar é INSERT explícito, editar é PATCH. Criação de regras gerais/curso/classe valida escola, sessão e valores; não sobrescreve regras anteriores. API legada mantém GET e delega edição identificada ao PATCH canónico; criação incompleta e DELETE legado são rejeitados. Validar clientes antigos antes de integração.
- servicos_escola permanece fonte de serviços e documentos. GET compatível com Admissão, catálogo sob demanda; lote de preços de serviços continua individual e informa falhas, sem atomicidade de lote.

## Auditoria read-only de produção — 2026-12-07
- 87 regras; 2 grupos duplicados, 29 regras envolvidas (27 Escola Graciano/2025 e 2 Escola KLASSE/2026). Nenhuma mensalidade referencia directamente estas 29 regras; FK conhecida mensalidades.tabela_id ON DELETE SET NULL. Nenhuma referência cruzada encontrada.
- Graciano: 18 regras 15.000/2.500 Kz, 7 regras 14.998/5.000 Kz, 2 regras 3.500/2.500 Kz; todas vencimento dia 5. Escola KLASSE: 2 regras de 0/0 Kz, vencimentos 5 e 10. Política corrente dia 5 em ambas. NÃO inferir preço autorizado por frequência, timestamps ou política actual. Ambas as sessões estão activas. Necessária confirmação da regra mantida e digest actual.
- 0 referências inválidas curso/classe/sessão não nula; 77 regras sem session_id, todas com correspondência única por escola/ano. Nenhuma referência cruzada mensalidade/regra.
- tabelas_mensalidade vazia; nenhum escritor SQL instalado identificado na pesquisa de funções. Permissões DML concedidas aos três papéis API. Leitores legados ainda existem; manter SELECT. Não eliminar tabela.
- Escritores SQL instalados localizados: clone_academic_structure_v1 (ON CONFLICT DO NOTHING), klasse_onboarding_finance_v1 (já rejeita duplicados gerais), financeiro_reaplicar_preco_v1 (actualiza por ID). A unicidade proposta conserva nome e colunas do árbitro ON CONFLICT. Revalidar cópia de ano, instalação curricular e todos os caminhos directos; FKs de curso/classe usam SET NULL e exigem validação de remoção de destinos.
- O resolvedor legado pode recorrer a outro ano ou à tabela antiga. Preservado neste PR até homologar os consumidores (admissão, rematrícula, cobrança); não declarar equivalência temporal ainda.

## Candidato incremental e runbook
1. Exportar snapshots completos de cada grupo para armazenamento restrito, confirmar regra correcta com escola/autoridade, registar justificação e digest da composição. Não escolher automaticamente. 
2. Iniciar transação operacional; criar manifesto temporário conforme supabase/ops/financeiro_precos_scope_reconciliation_v1.sql, uma decisão por grupo. Script bloqueia alterações concorrentes, rejeita digest desactualizado e regras removendas referenciadas; preserva ID sobrevivente e auditoria DML. Nenhum lançamento, recibo ou pagamento é alterado. Guardar manifesto aprovado como evidência.
3. Na MESMA transação executar supabase/migration_candidates/financeiro_precos_scope_unique_v1.sql: verifica ausência de duplicados e legado vazio, preenche session_id apenas por correspondência única, instala UNIQUE NULLS NOT DISTINCT, revoga DML legado mantendo leitura. Verificar resultados, referências, snapshots/auditoria e só então COMMIT. Antes de execução real promover candidato a migration incremental reconciliada (sem replay).
4. Gate do frontend bloqueia edições em anos ambíguos. Escritas explícitas de criação dependem da constraint instalada; não publicar antes disso. O backfill actualiza metadados de auditoria, não valores. Não impor NOT NULL a session_id ou alterar FKs ainda sem validar todos os escritores históricos.

## Evidência de homologação
- PG 17.12: fixture temporária passou nos quatro âmbitos, isolamento de chaves por escola/ano, ON CONFLICT preservando matrícula.
- Candidato DDL validado com rollback na tabela real de homologação.
- Reconciliação + candidato final executados juntos em transação descartável com duas regras sintéticas divergentes e manifesto explícito: manteve ID e valores escolhidos, auditou exclusão, vinculou sessão, instalou unicidade e revogou escrita legada. PASS. Consulta posterior comprovou zero regras, constraint e grants originais restaurados.
- Ainda não executados testes concorrentes com duas sessões, RLS/HTTP autenticados por perfil, compatibilidade de todos os escritores/consumidores e CI completo. Não houve migração persistente, exclusão nem alteração de cobrança em produção.
- Release bloqueado até decisões de negócio para dois grupos, reconciliação e migração incremental autorizadas, homologação autenticada, concorrência e CI verdes. Nenhum merge/deploy nesta frente.
