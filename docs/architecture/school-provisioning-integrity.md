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
- A criação pelo pedido chama `saas_billing_start_from_onboarding` dentro da transacção canónica. A operação permanece idempotente e a revisão explícita de pagamentos anteriores mantém-se obrigatória.
- Candidato SQL: `supabase/ops/patches/school_provisioning_commercial_link_integrity.sql`. Aplicação condicionada à comparação do esquema e ACL instalados, testes PostgreSQL 17, RLS, concorrência e regressão do provisionamento. Não reaplicar o patch histórico.
- Recuperação de escola existente: verificar NIF completo, nome, vínculo do administrador, pedido único, aceite comercial e ausência de contrato concorrente. A vinculação comercial deve ser independente do treinamento, configuração académica e go-live: não marcar etapas não realizadas como concluídas. Falta implementar e homologar a operação explícita de recuperação no Super Admin; não usar criação de nova escola para isso.
- Pagamentos CRM permanecem intactos. O mecanismo actual requer mensalidades integralmente alocadas; valores divergentes devem ser conferidos pelo operador com evidência documental antes da inicialização financeira. Não inventar pagamento, saldo, recibo ou dívida; não modificar retroactivamente o valor contratado.
- Testes requeridos: NIF completo preservado; NIF legado sem alteração; pedido coincidente bloqueia a criação directa; CRM sem pagamentos prévios gera calendário contratado; CRM com pagamento anterior requer conciliação explícita; retry não duplica contrato/cobrança; outras escolas permanecem isoladas.
