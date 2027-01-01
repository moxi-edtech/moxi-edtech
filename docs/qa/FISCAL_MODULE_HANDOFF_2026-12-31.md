# Handoff vigente — módulo fiscal KLASSE (#985)

**Actualizado: 2027-01-01, 00:50 UTC.** (Release 31/12; correcções de retoma após revisão.) Este documento substitui o estado anterior de `FISCAL_MODULE_HANDOFF_CODEX_DOT.md` sem apagar as suas evidências históricas.

## 1. Estado e decisões do dono

**Produção: código publicado, fiscal desactivado.** **NO-GO para emissão fiscal oficial e para ligar o processador hospedado.** São decisões distintas: merge e deploy do produto não são activação da funcionalidade nem certificação AGT.

- David autorizou a homologação exclusivamente sintética e, após aprovação do pagamento/recibo/estorno e prova de fiscal activo em transacção revertida, autorizou publicar **sem activar o fiscal**, bem como **os dois SQL operacionais e #985** (31/12, 20:01 BRT).
- Não autorizou instalar os restantes candidatos fiscais em produção, activar quaisquer flags sandbox, ligar um fornecedor real, criar credenciais do processador, fazer replay histórico, afectar dados reais ou assumir custos adicionais.
- As escolas devem continuar a cobrar, emitir/imprimir recibos operacionais e estornar normalmente. Não chamar «fiscal activo», «plug» ou termos de compliance na UI escolar; linguagem portuguesa e sem fricção. O fiscal permanece opcional comercialmente; este release não instala cobrança de subscrição.
- Manter o isolamento multi-escola, RLS, idempotência, referências e auditoria. Não contornar uma recusa de pagamento ou introduzir uma chave `service_role` no Worker para fazer passar testes.
- O ramo #469 está incorporado no código de #985. Não o integrar independentemente; conferir comparação antes de o arquivar como substituído.

## 2. Código, deploy e base de dados

| Artefacto | Estado confirmado |
| --- | --- |
| [#985](https://github.com/moxi-edtech/moxi-edtech/pull/985) | Integrada por squash, candidato `b9aee079f685e7278461f210703f911f484697a9`, main `b21e6f0f02ae3c0321fb567dca4623133990e05a` |
| [CI do candidato](https://github.com/moxi-edtech/moxi-edtech/actions/runs/53037359621) | 22/22 workflows, zero falhas |
| [Pipeline de produção](https://github.com/moxi-edtech/moxi-edtech/actions/runs/53053023363) | Validate, build e deploy concluídos; smoke auth/web/landing aprovado duas vezes |
| Cloudflare `klasse-app` | Versão `4c36da06-a85d-4415-8dd1-1942e03ff1b5`, 100% |
| Cloudflare `klasse-auth` | Versão `92d69e67-9e79-4f70-ba9b-9ba6a369220b`, 100% |
| Cloudflare `klasse-landing` | Versão `6f201186-c18e-48a6-b1f5-aff40296ba18`, 100% |
| Flags | Nenhuma binding FISCAL_*_SANDBOX nos três Workers de produção. Jobs cron também sem essas flags na leitura pré-release. |
| Supabase produção | 10/10 funções operacionais iguais às de QA (hash e ACL); dois triggers operacionais activos, zero vínculos fiscais activos, tabela de subscrição sandbox ausente. 5.229 recibos e 6.283 pagamentos antes/depois dos incrementos; não se alterou o histórico. |
| Supabase QA | Candidatos fiscais instalados só em homologação; 0 empresas/vínculos/ligações/subscrições/retidos/pedidos/documentos/notas de crédito na leitura pós-rollback. |

**Ambientes (IDs não são credenciais):** produção `wjtifcpxxxotsbmvbgoq`; homologação `hjmcxqchhqrjxdwrootk`. Nunca inferir pelo nome da branch. Revalidar estado efectivo e SHA antes de agir; os números acima são fotografias, não dados actuais.

### SQL operacionais instalados em produção em 31/12

Aplicados juntos numa transacção com guardas de baseline, `lock_timeout=3s`, paridade QA e sem DML histórico. Antes: 9/9 funções de recibo igual ao baseline, venda antiga hash `a99eac90f9c5f4d55ea11040317601f4`, 0 vendas e artigos activos. Ensaio em produção **instalação + rollback integral** aprovado antes do COMMIT. Schema cache recarregada. Não aplicar de novo nem promover candidatos fora de migrations sem reconciliação do ledger.

1. [operational_receipt_snapshot_v1.sql](../../supabase/ops/candidates/operational_receipt_snapshot_v1.sql), blob `25ba460091bf4071c04c6abef333cfff62be157e`: snapshot canónico no INSERT, pagamentos/alocações, valores, itens, número; wrappers autenticados devolvem `snapshot_complete`; evita enriquecimento privilegiado depois de emitir. Estorno mantém trigger, revoga consulta/QR. Não reescreve recibo histórico.
2. [financeiro_venda_itens.sql](../../supabase/ops/candidates/financeiro_venda_itens.sql), blob `eba37c977ca596eadb6b3dec732ef59eef648532`: escritor único com pagamento canónico, stock/preço e chave idempotente, venda antiga ausente no novo contrato. Três colunas novas em `financeiro_lancamentos` e trigger de liquidação. O endereço de vendas continua fora da navegação normal. Não confundir com activação fiscal.

**Não instalados em produção:** os nove restantes candidatos de provider/outbox/leases/dead resolution/admin/acquirer/checkout/authority/lifecycle. As flags continuam OFF. O schema sandbox não existe em produção; o comportamento não subscrito mantém-se.

### Rollback

> **ATENÇÃO — rollback SQL da venda NÃO está pronto para incidentes.** A [revisão P2 de #1019](https://github.com/moxi-edtech/moxi-edtech/pull/1019#discussion_r5113411789) foi confirmada na leitura do candidato: o `EXISTS` que verifica novas vendas antecede o `DROP TRIGGER`, sem proteger escritores concorrentes. Uma venda em curso pode não ser visível ao primeiro check e confirmar antes da remoção do trigger de liquidação. O ensaio anterior comprova apenas o caso sem concorrência. Não executar esse script até revisão e prova com duas sessões em PG descartável. Isto não altera a conclusão sobre o deploy de #985: não há evidência de defeito activo de produção.

1. Se problema de código: usar rollback/revert do merge `b21e6f0...` e confirmar smoke da versão anterior. Não executar SQL de rollback enquanto a aplicação nova depender de `snapshot_complete` e da assinatura nova de venda.
2. Só se a causa exigir reverter um incremento operacional, usar a definição guardada: [rollback recibos](../../supabase/ops/candidates/operational_receipt_snapshot_v1_rollback.sql), blob `508a8168d1210344f25bfae8cfcc33f730fb597a`; [rollback venda](../../supabase/ops/candidates/financeiro_venda_itens_rollback.sql) (backup original `453250e4da9a74241df4fb6e4b3e870415265991`). Ambos ensaiados dentro da transacção revertida, mas o rollback da venda não foi validado contra escritas concorrentes e está bloqueado conforme o aviso acima. A venda deixa colunas/índice para preservar dados; a guarda só detecta vendas novas já visíveis no momento da leitura ou função alterada. Não reverter recibos/notas/vendas gravados, nem o livro-razão por scripts antigos.
3. Verificar hashes, ACL, triggers, versão activa e logs. Não executar rollback preventivo por demora ou sem diagnóstico.

## 3. Evidências e percurso de homologação

- [Stage exacto #985 53039509052](https://github.com/moxi-edtech/moxi-edtech/actions/runs/53039509052): candidato acima, 220/220 autenticados. App QA `c72787dd-5172-4d63-88b6-ad835cde8f9e`; Auth QA `e4c66dd9-5f1e-4728-9cfb-fe012efc9308`; ambos a 100% na última leitura 22:31 UTC. Flags QA de admin/portal/adquirente, processador OFF; sem service role.
- [CI PostgreSQL 17/provider 53037359344](https://github.com/moxi-edtech/moxi-edtech/actions/runs/53037359344): 3/3 jobs, 84/84 testes de contrato + processador, concorrência SQL duas sessões, checkout canónico, ACL, idempotência, crash depois da emissão, reconciliação sem repetir documento, FR/NC por worker real **em PG17 descartável**.
- [Prova 53049000315](https://github.com/moxi-edtech/moxi-edtech/actions/runs/53049000315): 30/30 assertions (15 por escola) com sessão real, pagamento Alfa 25.000 Kz/Beta 35.000 Kz, recibo único PDF Chromium, validação QR pública, idempotência, estorno, revogação e restituição dos saldos. [Detalhes e prova por SQL](https://github.com/moxi-edtech/moxi-edtech/pull/985#issuecomment-8267184261). Isto é a prova **sem subscrição activa**, não emissão fiscal.
- [Prova activa SQL](https://github.com/moxi-edtech/moxi-edtech/pull/985#issuecomment-8267323771) em QA instalado: criados mock/subscrição numa transacção, propina retida `TAX_RULE_MISSING`, regra fictícia, libertação e replay, FR simulado, estorno antes (sem NC) e depois (NC mesma ligação/original), suspensão e reconciliação. Todas as operações revertidas por ROLLBACK, zero documentos fiscais persistentes. Resposta simulada pelo contrato DB do processador, **não pelo Inngest hospedado**. Não constitui prova de transmissão AGT.
- #1016 (snapshot recibo) integrou inicialmente só no ramo fiscal; #1017/#1018 foram apenas tooling de homologação. O [run anterior 53042069142](https://github.com/moxi-edtech/moxi-edtech/actions/runs/53042069142) parou correctamente por setembro em aberto antes de novembro. #1018 separa identidades de portal de pagamento, exige primeira propina sem histórico. Não seleccionar um mês posterior nem limpar o histórico para passar.
- Super Admin sintético QA `qa.fiscal.superadmin@classe.invalid`: banido e despromovido, senha rodada, zero sessões/vínculos; segredo temporário removido, cinco originais preservados. Reutilizar contas/escolas QA, nunca reais; usar credencial de curta duração apenas quando autorizado; no fim banir/rotacionar, remover segredo, verificar zero sessões.

### Matriz dos 15 casos do handoff original

| Caso | Evidência | Limite pendente |
| --- | --- | --- |
| 1. Sem subscrição | HTTP real nas duas escolas, 30/30 | Nenhum para scope não subscrito |
| 2. Criar/testar/activar mock e subscrição | RPC QA com rollback; UI Central/Módulo autenticada só leitura | Mutação pelo ecrã e processador hospedado |
| 3–4. Propina retida sem regra, libertação idempotente | RPC QA com rollback | UI activa e processamento |
| 5. Venda de 1.140 Kz com IVA 14% fictício | CI PG17 e ensaio SQL anterior | E2E autenticado da venda/stock em QA |
| 6. Serviço/certificado | CI fontes canónicas e ensaio SQL anterior | E2E real do serviço |
| 7. Adquirente recusado/corrigido | CI contrato e recuperação checkout P2 | Percurso de navegador fiscal activo |
| 8–9. Estorno pré/pós-emissão, NC | QA SQL revertido + worker real PG17 descartável | Ponta a ponta do processador hospedado |
| 10–11. Portal/isolamento | Sessões reais de aluno/Secretaria em Alfa/Beta; CI privacidade | Portal com documentos activos e encarregado autenticado |
| 12. Impressão | PDF e QR do recibo operacional nas duas escolas | Nota fiscal simulada no recibo, claro/escuro |
| 13. Suspensão | SQL QA rollback | UI activa e corrida hospedada |
| 14. Concorrência | CI real PG17 duas sessões | Dois operadores de navegador em QA activo |
| 15. Reconciliação | HTTP sem subscrição + SQL QA activo | Ciclo hospedado, contingência real |

## 4. Backlog e próximas decisões

### P0 — antes de ligar o fiscal nas escolas

- **Executor/worker seguro em homologação:** `fiscal-provider-sandbox.ts` exige ligação PostgreSQL e role `service_role`; `/api/super-admin/fiscal/modulo/processar` devolve 503 quando flag/worker ausente. QA não tem `DB_URL`, `DATABASE_URL`, `SUPABASE_DB_URL`, credenciais Inngest nem flag do worker. Desenhar uma solução de acesso mínimo, isolada em QA, com o executor existente se possível, sem chave ampla no Worker, sem novo cron/custo e sem enfraquecer RLS. Provar execução real do handler e worker com mock e os casos da matriz, antes de activar outra coisa.
- **Fornecedor certificado e AGT:** escolher/contratar fornecedor, validar API, autenticação, séries autorizadas, documentos/assinatura/PDF oficiais, webhook/reconciliação durável, contingência, erros e recibos/NC. Confirmar enquadramento de impostos/M21 e adquirente com responsável fiscal; o mock não tem valor fiscal. Não reclassificar taxas antigas nem presumir isenção universal.
- **Rollback operacional da venda:** antes de qualquer uso, definir como drenar os escritores e pagamentos em curso ou serializá-los com o cutover, mantendo a protecção até COMMIT. Provar em duas sessões que uma venda em curso que confirma antes da reversão bloqueia toda a reversão, que o trigger permanece e liquida a venda, que o caso sem vendas funciona, e que timeout/erro não deixa alteração parcial. Não usar bloqueios de produção para ensaiar.
- **Instalação fiscal em produção:** reconciliar ledger remoto com os ficheiros candidatos. [Nota de #1019](https://github.com/moxi-edtech/moxi-edtech/pull/1019#issuecomment-8267828482): versões até `20280326000700` ocupadas; leitura directa posterior do ledger de produção (01/01 00:50 UTC) confirma também `20280326000800` (`devedores_por_papel`) **já aplicada**. `000500`/`000600` são extractos bancários e `000700` é `importar_extracto_atomico`. Não reservar `000900` por inferência: verificar novamente main, PRs concorrentes e ledgers de produção/QA imediatamente antes de escolher um novo ID. Preparar migrações incrementais correctas e rollback, verificar fingerprints/ACL e coexistência nativa (três empresas e 123 documentos nativos em produção na leitura pré-release, zero vínculos activos). Nunca usar `db push`/replay integral para resolver isso. Necessita autorização própria e plano de corte.
- **Recuperação de nota de crédito (critério eliminatório do fornecedor):** Ulemo e Vero Box são candidatos, não decisões nem integrações activas. Antes de contratar, confirmar certificado e escopo da API, preço por empresa/escola e condições de carteira. Exigir ambiente de teste persistente/autorizado: FR original, NC aceite pelo fornecedor, perda da resposta, nova consulta recupera precisamente a mesma NC e vínculo original sem segunda emissão. Se não for possível demonstrar não-emissão ou recuperar a NC, bloquear retry automático e encaminhar para reconciliação manual, como exige o [contrato do worker](../fiscal/operacao/fiscal-provider-worker.md). Mock ou sandbox sem deduplicação persistente não comprova esse cenário. Nenhum contacto, credencial, custo ou activação autorizado por este backlog.
- **Certificação ponta a ponta:** só com mock em QA, executar matriz faltante com users reais sintéticos; testes concorrentes, retries e deduplicação, tempo/memória e falhas do fornecedor. Após integração real, repetir num sandbox oficialmente autorizado do fornecedor. Pedir o GO explícito do dono antes de ligar uma escola.
- **Observabilidade:** verificação pós-deploy realizada 31/12 às 23:35 UTC: 24 eventos PostgreSQL relacionados, nenhum erro financeiro identificado; sem chamadas HTTP relacionadas na amostra, não é uma prova de nova cobrança real. Quatro Workers sem bindings fiscais sandbox, zero vínculos fiscais activos e schema sandbox ausente. Continuar a observar recibos novos, endpoints pagamentos, download e estorno quando a frente for retomada. Só leituras em produção; testes automatizados de escrita apenas QA. Se aparecer falha, reproduzir em QA com aluno novo/primeira propina, comparar hashes e código antes de alterar.

### P1 — produto e robustez

- Receber posteriormente artigo entregue por pagar; factura FT e nota de crédito parcial/nota de débito; regra para estorno e reposição de stock. A venda está fora do menu; antes de reactivar, provar o fluxo de ponta a ponta e não duplicar escritor/ledger.
- UX do adquirente habitual/avulso, identidade, responsabilidade, retenção de NIF e consulta de documentos só do titular/encarregado autorizado. Nenhuma fuga de NIF/nome, nenhum dado real no mock. Não prometer dedução fiscal sem enquadramento validado.
- 4.096 dos 5.221 recibos activos históricos não tinham itens no snapshot antes do deploy; o contrato anterior já recusava enriquecimento tardio sem prova. Não alterar documentos históricos nem gerar valores inventados. A impressão de documentos já emitidos e eventual auditoria/reconciliação histórica são frente separada.
- Revisitar as três excepções históricas de Curtume referidas na auditoria anterior; confirmar dados com escola antes de editar. Não confundir esta release com acertos anteriores de serviços/livro-razão.
- Reavaliar cobrança da subscrição, transição de escolas emissoras nativas, relatórios e SAF-T com o fornecedor; não activar em massa.

## 5. Como retomar

1. Ler este handoff e os comentários de [#985](https://github.com/moxi-edtech/moxi-edtech/pull/985). Verificar main actual e flags/versões, não confiar num estado antigo.
2. Definir qual gate do backlog é autorizado; nenhum merge/SQL/activação real inferido de uma autorização de QA.
3. Branch separada e um escritor por frente. Alterações de código exigem CI do SHA exacto, homologação em Alfa/Beta, prova e limpeza antes de pedir publicação.
4. Testes devem parar no primeiro erro, guardar hora/etapa e causa, verificar efeitos e limpar com as rotas canónicas. Não reaproveitar provas de uma versão diferente.
5. Toda nova decisão, resultado e próxima acção deve ser registada no PR e neste documento (actualizar timestamp), distinguindo demonstração SQL/CI, sessão HTTP real e produção.
