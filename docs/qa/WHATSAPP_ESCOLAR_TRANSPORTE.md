# WhatsApp escolar plug-and-play — WAHA ou WhatsApp Business

Cada escola envia por **um** transporte activo: WAHA ou WhatsApp Business
(Meta), com a conta e o número da própria escola. A conta institucional
KLASSE nunca é credencial escolar.

## Fluxo (Super Admin → Configurações → WhatsApp → escola)

1. Escolher **WAHA** ou **WhatsApp Business**.
2. Configurar: WAHA (sessão/limites) ou Meta (ID da conta, ID do número,
   chave de acesso e segredo da aplicação para o webhook). Guardar não
   activa nada; rodar a credencial desactiva o transporte Meta e invalida
   a verificação anterior.
3. **Testar ligação** (Meta): confirma que o número pertence à conta, está
   registado para envio e que existe pelo menos um modelo **Utility
   aprovado**. Não envia mensagem nem pede a chave outra vez.
4. **Activar** com motivo. O outro transporte fica inactivo na mesma
   operação. **Desactivar** deixa as mensagens na fila, sem trocar de
   transporte.

## Modelos Meta

A escola cria os modelos na sua conta Meta com o **mesmo nome** dos modelos
internos (`school_general_notice`, `student_access_activation`,
`finance_friendly_reminder`, …), categoria Utility, parâmetros na ordem das
variáveis do modelo interno. Texto livre não é convertido em modelo: com
WhatsApp Business activo, mensagens sem modelo são recusadas à entrada.
Opt-out (STOP/PARAR/SAIR) bloqueia envios seguintes; destinatário manual
sem opt-in registado não recebe por Meta.

A Meta recusa modelos que comecem ou acabem numa variável. O texto na Meta
pode ter mais palavras do que o modelo interno; o que conta é o nome e a
ordem das variáveis.

## Despacho

O ciclo de cinco minutos existente acorda o envio só quando há mensagens
prontas. Fora do horário da escola (por omissão, 07:00–20:00 de Luanda) a
mensagem espera pela manhã seguinte.

## Teste com conta real

Pré-requisitos: escola sintética com um aluno fictício cujo contacto do
encarregado é o telemóvel de quem testa; número próprio para a escola, nunca
o institucional; chave permanente com `whatsapp_business_messaging` e
`whatsapp_business_management`; aplicação Meta subscrita na conta WhatsApp.

Modelo a criar na Meta: nome `school_general_notice`, categoria Utility,
português (Portugal), com este corpo:

> Olá, {{1}}. Comunicado da escola {{2}}: {{3}} Para mais informações, contacte a secretaria.

1. Definir `SCHOOL_WHATSAPP_META_WEBHOOK_VERIFY_TOKEN` e
   `WHATSAPP_CLOUD_PHONE_NUMBER_ID` (número institucional) na aplicação web.
2. Guardar os dados na escola sintética e **Testar ligação**. Esperado:
   «Ligação verificada», com o número e o modelo.
3. Na Meta, configurar o webhook e subscrever o campo `messages`.
4. **Activar** com motivo.
5. Em Comunicação → WhatsApp, escolher o aluno fictício, escrever uma linha
   de texto **sem escolher template** e usar **Comunicado**.
6. Esperar até cinco minutos. Esperado: uma só mensagem no telemóvel; estado
   enviado, depois entregue e lido.
7. Responder PARAR e criar outro comunicado. Esperado: não sai
   (`META_CONSENT_MISSING`).
8. **Desactivar** com motivo.

Parar se chegar mais de uma mensagem, se sair por outro número ou se um
envio ficar por confirmar.

## Webhook

URL: `/api/jobs/whatsapp-meta-webhook`, token de verificação
`SCHOOL_WHATSAPP_META_WEBHOOK_VERIFY_TOKEN`. Assinatura HMAC verificada com
o segredo da aplicação da escola; eventos deduplicados; estados
enviado/entregue/lido/falhou monotónicos; categoria de custo registada por
escola.

## Envio incerto

Se a Meta não responder de forma fiável, a mensagem fica **por confirmar**:
nunca é reenviada automaticamente nem cai para WAHA. Aparece em
Configurações → WhatsApp da escola para reconciliação manual auditada.

## Instalação (ordem, uma vez cada, com homologação)

1. `school_whatsapp_meta_credentials_v1.sql` (#1049, produção)
2. `school_whatsapp_meta_provider_type.sql` (#1049)
3. `school_whatsapp_meta_connection_configuration_v1.sql` (#1050, QA)
4. `school_whatsapp_transport_v1.sql` (este candidato)

Variáveis: `SCHOOL_WHATSAPP_META_KEY_V1` (chave de cifra, já prevista),
`SCHOOL_WHATSAPP_META_WEBHOOK_VERIFY_TOKEN`. Escolas WAHA ligadas mantêm-se
activas após o passo 4; nenhuma escola Meta fica activa sem activação
explícita. Rollback: `school_whatsapp_transport_v1_rollback.sql` (recusa
apagar evidência Meta).
