# Emissão fiscal na Central

Caminho único: Super Admin → Configurações → Fiscal.

1. **Escolher** quem emite: fornecedor externo ou emissão própria.
2. **Configurar** a API do fornecedor. A chave é só de escrita, cifrada por escola, fornecedor, endereço e empresa.
3. **Testar** a ligação. O KLASSE pergunta ao fornecedor se a chave serve; não emite nada.
4. **Ver o que falta** para activar, calculado pela base de dados (`fiscal_issuer_status_v1`).

Preparar, activar e emitir são passos separados. Nenhum destes passos abre a emissão oficial.

## Regras

- O Fiscal é um adicional da escola. O plano Premium, um cargo ou o Super Admin não o substituem. A base de dados recusa novos documentos nativos sem adicional em vigor; notas de crédito e correcções continuam possíveis.
- Um só emissor por empresa: a regra já existente mantém-se.
- Uma chave só sai para os endereços declarados pelo adaptador (`credentials.hosts`). O teste vale para aquela revisão; mudar a chave, o endereço ou a empresa obriga a testar de novo.
- Sem adaptador revisto, o ecrã diz que o teste ainda não está disponível. Hoje só o simulador tem adaptador.
- O executor usa as funções do serviço (claim, load, complete), sem endereço de base de dados, sem horário e sem Worker novo.

## Instalação (cada passo com autorização própria)

Depois dos candidatos já revistos: `fiscal_provider_hosted_executor_v1.sql`, `fiscal_module_school_portal_sandbox.sql`, `fiscal_provider_api_setup_v1.sql`, `fiscal_unified_activation_v1.sql`. Segredo do servidor: `FISCAL_API_CONFIGURATION_KEY_V1`, próprio de cada ambiente.

Reversão: `fiscal_unified_activation_v1_rollback.sql`. Recusa-se a correr enquanto houver chaves guardadas e não toca em documentos nem pagamentos.
