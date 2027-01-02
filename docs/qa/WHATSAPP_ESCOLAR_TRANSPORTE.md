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
