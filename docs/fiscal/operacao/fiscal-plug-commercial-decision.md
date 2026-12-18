# KLASSE Fiscal Plug — decisão comercial (2026-12-17)

Add-on opcional independente dos planos escolares: 10.000 Kz/mês, sem taxa adicional de activação. Essencial + Plug: 90.000 Kz/mês; Profissional + Plug: 150.000 Kz/mês. Primeiro parceiro candidato: Ulemo IBA, sujeito a contrato e homologação. Custo indicativo: 3.000 Kz/mês por comerciante; contribuição antes de outros custos: 7.000 Kz (70%), assumindo um comerciante por escola. Confirmar impostos, limites, SLA, revenda e custos de suporte.

## Fronteiras
Financeiro KLASSE continua fonte canónica de pagamentos e saldos; NIF e recibos operacionais preservados. Fornecedor certificado emite, numera, assina e comunica documentos oficiais. Não confundir recibos operacionais com documentos fiscais. Sem fallback automático entre fornecedores. Activação explícita por empresa fiscal e entitlement comercial separado; isolamento por tenant, credenciais privadas, auditoria e idempotência durável.

## Gates
- Confirmar por escrito com parceiro e AGT o âmbito de certificação da integração (Decreto Presidencial 71/25, art. 22.º n.º 4 como referência a validar), regimes de ensino e obrigações de emissão. Não alegar certificação própria.
- Reconciliar #469 com main; validar CI, PG17, concorrência real, ACL/RLS e compatibilidade incremental sem replay em produção.
- Implementar worker com leases/fencing, reconciliação de resultados incertos, webhooks autenticados, documentos oficiais, notas de crédito, integração atómica com pagamentos e gestão segura de credenciais.
- Homologar sandbox e aprovar contrato antes de qualquer piloto real. Nenhuma activação fiscal, migração hospedada ou deploy autorizado por esta decisão. Preservar motor nativo e trabalho AGT separado (#468); não reactivar interface suspensa pela #710/#714.

Referência comercial a confirmar: https://www.ulemo.ao/parceiros/plano-iba-apis
