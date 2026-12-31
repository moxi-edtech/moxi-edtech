# Fiscal #985 – runner autenticado de homologação

Este PR contém só ferramentas de teste, **não** integra a #985 nem qualquer SQL fiscal. O runner aceita apenas o novo head 1f87fe60 e o deploy mais recente de homologação, comprovado e posterior à corrida 52989978993, a rede Access e as contas sintéticas Alfa/Beta que já existem. Não recebe chaves de deploy, de serviço, ou credenciais de fornecedores.

## Corridas

1. `confirm_fiscal_qa=true`, `confirm_active_stage=true`: leitura e prova negativa com as sessões existentes. Não autoriza qualquer escrita de negócio. Sem a credencial sintética do Super Admin o runner declara a falta explicitamente.
2. O segredo **apenas no ambiente protegido cloudflare-homologacao-qa** `FISCAL_QA_SUPERADMIN_JSON` (e-mail fixo qa.fiscal.superadmin@classe.invalid e senha temporária) permite testar a hidratação, selecção das escolas e leitura das duas centrais. Não colocar segredo em input da corrida, log ou ficheiro.
3. `confirm_unsubscribed_payment_baseline=true` é opção adicional, com o Super Admin e ambas escolas sem vínculo nem subscrição. Faz uma propina em cada escola usando a Secretaria, repete a mesma chave, verifica um recibo operacional e que o pagamento fica exclusivamente no balde sem cobertura; em `finally` reverte apenas o pagamento exacto da corrida, relê dívida e relatório. Em caso de dúvida, não repetir uma escrita ou contornar a regra. O pagamento/reversão deixam histórico de auditoria sintético.

Consultar as versões activas e a ocupação de QA antes de confirmar o input. Qualquer alteração de candidato ou deploy mais recente bloqueia este teste. Desactivar o Super Admin temporário e revogar apenas as suas sessões após concluir a fase, sem mudar as contas QA permanentes.

## Matriz: cobertura deste incremento

| Caso | Estado previsto pelo runner (não é evidência até correr) |
|---|---|
| 1 | Pagamento, recibo, repetição, estorno e relatório sem subscrição, fase opcional |
| 2 | Apenas autenticação, hidratação da Central Fiscal e do Módulo Fiscal e controlo sem subscrição |
| 10 | Contrato da leitura do aluno, ausência de campos privados; ainda sem documento emitido nem encarregado |
| 11 | Recusa de administração fiscal pela Secretaria, e leitura de outro aluno/escola; não aceitar 401 (sessão ausente) como autorização recusada |
| 15 | Reconciliação quantitativa/monetária do relatório sem subscrição, fase opcional |
| 3–9, 12–14 e restante 2,10,15 | Ainda não certificados na UI. Exigem fixtures fiscais marcadas, operação de emissão mock e restauro verificado. |

`QA_PARTIAL_PHASE_COMPLETE` significa que **apenas** a fase indicada acabou. Não equivale à certificação dos quinze casos. O worker em runtime continua desligado, portanto o script não tenta enviar eventos ou executar um fornecedor. Os casos locais PG17 e a evidência anterior de 220 verificações permanecem distintas do teste autenticado.

## Retoma após 52989978993
A prova real dos 24 pedidos Alfa/Beta passou. O Super Admin autenticou; a navegação excedeu o tempo antes de qualquer pagamento. A conta/segredo foram limpos. A nova revisão executa primeiro as APIs de leitura fiscal autenticada e depois abre a Central pelo botão **Diagnóstico técnico** do dashboard e pela tab Fiscal. Fases e erros de carregamento são categorizados sem imprimir dados. A opção resume_sa só reutiliza os seis marcadores de prova anteriores se o log exacto confirmar a falha anterior à baseline; o novo candidato corrige apenas a falha síncrona nas leituras opcionais do dashboard. Não exige chave de serviço.
