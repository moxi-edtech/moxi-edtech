# School provisioning integrity — P0

Initial application hardening, based on main 1523ea319c4bd97c9c3bb0623bec1ff0cc080c67.

- Manual school creation requires a valid NIF and principal administrator; existing email or reused NIF must not silently mutate accounts or school plan.
- CRM uses its existing create-and-provision RPC; the manual form links to onboarding instead of discarding the selected request.
- Shared identity finalizer checks every DB write, never implicitly reassigns an existing identity, avoids access emails on failure, and uses cryptographic randomness.
- Manual creation reports a persisted school with pending admin instead of claiming success.

## Remaining release gates (not production-ready)
- Reconcile all direct SQL callers of create_escola_with_admin and the CRM RPC: remove implicit NIF reuse, legacy profile changes and stale authorization; verify actual DB constraints and concurrency under PostgreSQL 17.
- Define a durable resumable operation using existing provisioning/authorization mechanisms; Auth creation and separate DB writes are still not atomic. Do not retry by creating a new tenant; do not delete partially provisioned users without evidence.
- Confirm CRM UI handles adminProvisioned/adminError and curriculum/logo outcomes; reconcile selected plan and subscription, including commercial terms.
- Investigate active K12 school without administrator registry entry before any repair. Existing repair-admins endpoint must be audited first; it may silently ignore write errors.
- Add automated tests: duplicate NIF and email, unauthorized/stale actor, failure at each write, email failure, concurrent requests, explicit recovery, CRM linked retry, password rotation, RLS. Run CI and isolated HTTP homologation; no production migration or activation.


## Continuidade CRM → escola → assinatura (correcção incremental)
- A criação manual não deve truncar identificadores fiscais. Preservar 9 dígitos legados e aceitar 10 dígitos, sem afirmar que a validação de formato equivale à validação fiscal. O NIF completo declarado deve ser conferido no documento da escola.
- O escritor `school_provisioning_begin` recusa a criação directa quando há um pedido CRM não vinculado e não cancelado com NIF exacto ou e-mail institucional coincidente. Nunca vincular automaticamente por nome aproximado.
- O `provisionar_escola_from_onboarding` chama `saas_billing_start_from_onboarding` dentro da transacção canónica. As rotas reutilizam o resultado; apenas instalações antigas e retomas sem resultado mantêm a chamada idempotente de compatibilidade. A operação permanece idempotente e a revisão explícita de pagamentos anteriores mantém-se obrigatória.
- Candidato SQL: `supabase/ops/patches/school_provisioning_commercial_link_integrity.sql`. Aplicação condicionada à comparação do esquema e ACL instalados, testes PostgreSQL 17, RLS, concorrência e regressão do provisionamento. Não reaplicar o patch histórico.
- Recuperação de escola existente: verificar NIF completo, nome, vínculo do administrador, pedido único, aceite comercial e ausência de contrato concorrente. A vinculação comercial deve ser independente do treinamento, configuração académica e go-live: não marcar etapas não realizadas como concluídas. Operação candidata implementada no Super Admin (ver abaixo), ainda sem homologação ou migração; não usar criação de nova escola para isso.
- Pagamentos CRM permanecem intactos. O mecanismo actual requer mensalidades integralmente alocadas; valores divergentes devem ser conferidos pelo operador com evidência documental antes da inicialização financeira. Não inventar pagamento, saldo, recibo ou dívida; não modificar retroactivamente o valor contratado.
- Testes requeridos: NIF completo preservado; NIF legado sem alteração; pedido coincidente bloqueia a criação directa; CRM sem pagamentos prévios gera calendário contratado; CRM com pagamento anterior requer conciliação explícita; retry não duplica contrato/cobrança; outras escolas permanecem isoladas.

### Recuperação comercial de escola existente
- Candidato incremental: `supabase/ops/patches/school_existing_commercial_recovery.sql`. A nova aridade explícita de `provisionar_escola_from_onboarding` (cinco argumentos, sem defaults) reaproveita `saas_billing_start`, exigindo aceite comercial, identidade institucional, NIF completo confirmado pelo operador, validação técnica concluída e ausência de contratos/pagamentos concorrentes. Mantém a implantação no estado actual. Restrita inicialmente a contratos mensais com taxa de activação isenta, sem pagamentos CRM anteriores ou com um único pagamento integral da primeira mensalidade explicitamente confirmado. Outros casos continuam sujeitos a revisão. Não altera nem elimina pagamentos CRM.
- A página existente de onboarding abre a modalidade "Vincular escola existente e iniciar assinatura" sem seleccionar uma escola por defeito. A API existente /provision distingue recuperação comercial da preparação académica. Não chama o instalador curricular nem finaliza etapas.
- Caso de regressão: escola criada directamente com NIF truncado a nove dígitos, pedido CRM convertido com NIF de dez dígitos, administrador coincidente, pagamento incorrecto anulado e pagamento integral corrigido. O teste deve demonstrar recuperação atómica, 12 cobranças para contrato de 12 meses, primeira liquidada, renovação seguinte, preservação do estado de implantação, retry idempotente, ausência de duplicação e rejeição de identidade/valor divergentes. Testar também ausência de pagamentos, pagamentos múltiplos, NIF errado e escola de outro pedido. Não aplicar o SQL em produção sem homologação.

### Reconciliação dos escritores (#570)
- Eliminada a RPC pública candidata `reconcile_existing_school_commercial`; nunca foi instalada. As aridades originais de `provisionar_escola_from_onboarding` permanecem compatíveis e a recuperação usa uma aridade explícita da mesma operação. Nenhum segundo endpoint de provisionamento.
- O bloco original de criação/reutilização da assinatura, plano e comissão foi extraído para `klasse_private.ensure_onboarding_subscription`, SECURITY INVOKER, sem EXECUTE para anon/authenticated/service_role/PUBLIC. Ambos os modos usam esse bloco, dentro do contexto autorizado do provisionador, com validação de vínculo e actor. A assinatura é criada uma única vez; os valores e pagamentos continuam a depender do snapshot publicado e de `saas_billing_start`.
- A inicialização automática sem pagamentos prévios fica no provisionador canónico; a rota consome o estado retornado e mantém fallback somente para versões anteriores e retomas que não o retornam. Pagamentos prévios ambíguos exigem revisão; não são automaticamente atribuídos a mensalidades.
- Gate: comparar com as funções efectivamente instaladas e suas ACLs, homologar a extração (incluindo comissão de activação, fluxo legado, retry e rollback), as duas modalidades e chamadas PostgREST com papéis reais/sintéticos; não aplicar os patches históricos. A alteração de recuperação comercial é candidata, não aplicada em produção.
