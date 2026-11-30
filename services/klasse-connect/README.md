# KLASSE Connect — fases 1 e 2: qualificação e transporte SMS

Prova de conceito local, isolada do monorepo web. Requer Python 3.10+ e um modem com interface serial AT. Windows primeiro; não é ainda um instalador nem um serviço permanente.

```sh
python -m pip install -r requirements.txt
python probe.py --list
python probe.py --port COM5
python probe.py --usb-id 1234:5678
python -m unittest -v
```

O VID:PID acima é ilustrativo; usar os identificadores reais verificados no modo list. A descoberta automática só sonda IDs previamente aprovados, para não enviar comandos a impressoras, leitores ou outros dispositivos serial. Um modem composto pode apresentar mais de uma porta. A porta AT correcta deve ser homologada antes da distribuição.

Estados: absent (nenhum candidato aprovado); unverified (porta ocupada, desligada ou sessão inconclusiva); not_ready (modem respondeu, requisitos incompletos); ready_for_test (SIM pronto, registo CS ou EPS e suporte declarado ao modo texto). Este último NÃO significa que o SMS foi entregue, nem confirma saldo ou suporte SMS sobre LTE.

O probe não envia mensagens, desbloqueia SIM, muda configuração do modem ou recolhe IMEI/IMSI/ICCID. Nenhum segredo Supabase é necessário. A saída é local, não é publicada em produção.

## Fase 3 — emparelhamento e presença (piloto, desactivado por defeito)

A gestão usa a RPC autenticada `klasse_connect_manage` com `p_school` e `p_action` (`issue`, `list`, `revoke`); `issue` recebe `p_label`, `revoke` recebe `p_gateway`. A RPC verifica vínculo administrativo K12 activo no banco. O código de associação tem 10 minutos e é consumido atomicamente. O agente utiliza um token aleatório de 32 bytes em hexadecimal, gerado e guardado pelo operador no gestor de segredos do serviço, injectado via `KLASSE_CONNECT_TOKEN` (não usar argumentos, logs ou histórico de shell). Executar `python agent.py --pair --usb-id VID:PID`; nas próximas execuções omitir `--pair`. A API HTTPS fixa não aceita redirects, usa apenas outbound e não recebe escola_id. Heartbeat nominal de 60s, offline após 3 min; estado de modem é auto-reportado, não certifica entrega nem saldo. Revogação invalida o token imediatamente no banco. A fila usa a mesma rota com flag independente e credencial de dispositivo.

SQL candidato em `db/gateway.sql`, ainda não registado no ledger. A rota responde 404 salvo `KLASSE_CONNECT_ENABLED=true`; não habilitar antes de migração formal, tipos gerados, rate limiting distribuído, testes de integração com esquema real, homologação e armazenamento de credencial pelo instalador. Nesta fase não há UI de associação, nem serviço Windows permanente. Não aplicar a produção.

## Fase 4 — fila central (candidata, não activa)

SQL em db/queue.sql após gateway.sql. Produtor interno service-only, chave de idempotência por escola, payload imutável e validade explícita. Claim retorna apenas ID e lease, com FOR UPDATE SKIP LOCKED; lease 45s pode expirar e ser transferida antes de start. Start atómico retorna o conteúdo uma única vez e torna a mensagem permanentemente vinculada ao gateway. ACK exige mesma escola/gateway/lease, terminal e idempotente. Perda da resposta de start ou crash após autorização nunca autoriza novo envio. Estado sending órfão precisa reconciliação; nunca reencaminhar a outro modem. Accepted significa aceite pelo modem, não entregue. O worker HTTP tem uma segunda flag KLASSE_CONNECT_QUEUE_ENABLED, desligada por defeito. Não expor enqueue a utilizadores nem integrar cobranças sem autorização/consentimento/limites. Worker piloto: usar exclusivamente um modem dedicado homologado, um único processo por gateway, ledger persistente em pasta restrita e opção explícita --enable-pilot-send. A cada ciclo há heartbeat e claim; reconciliação após 5 minutos consulta o ledger, sem envio. A execução do worker está condicionada à flag cloud e à opção local. Testes incluem duas sessões PG concorrentes, start duplicado, expiração antes de start, ACK repetido e bloqueio cross-tenant. Pendente: política de retenção de PII, reconciliação de gateway revogado, visibilidade operacional, integração real de produtores e homologação com esquema completo.

## Handoff

- Implementado: enumeração serial, filtro USB aprovado, sondagem AT com timeouts e limites, verificação SIM/rede/sinal/capacidade de texto, testes simulados.
- Implementado fase 2: transporte PDU UCS-2 de segmento único (até 70 caracteres BMP), destino E.164, pedido de relatório de entrega, confirmação do modem separada de entrega, reserva SQLite persistente e bloqueio de replay, incluindo concorrência e falhas após submissão. API interna Python, não exposta à UI nem à cloud.
- Pendente P0: homologar modem e SIM Unitel/Africell, porta PDU dedicada, envio de teste explícito autorizado, recepção/correlação de relatórios, GSM-7 e concatenação, consulta de saldo específica da operadora. Não há retries automáticos. Uma falha antes do payload é not_sent, após o payload é uncertain, +CMGS e OK é accepted. O ledger é por agente, não garante deduplicação entre dispositivos nem após eliminação do ficheiro. Fingerprints não são anonimização; guardar o DB em pasta de acesso restrito. Uma reserva órfã permanece uncertain. A cloud deve preservar o mesmo ID e nunca redistribuir automaticamente um resultado ambíguo.
- CI fase 3: gateway-db verde; Python falhou por Mock sem __enter__; corrigido para MagicMock nesta rodada, novo CI pendente.
- CI fase 2: 4/4 verdes em 5af2969, incluindo Windows e Linux.
- Fase 3 codificada: pairing de utilização única, credencial revogável, heartbeat, listagem administrativa e agente outbound. SQL candidato e testes ainda precisam homologação; P0 cloud restante: registar migração, rate limiting distribuído, armazenamento protegido automático, UI, limites e consentimento. Claim/start/ack implementados na fase 4; validação pendente. Não confiar em escola_id enviado pelo agente.
- Pendente: integrar campanhas e modelos existentes (financeiro/cobrancas), preservar estados reais e impedir que uma cobrança registada como enviada sem disparo físico seja tratada como comprovativo de SMS. Não alterar os fluxos actuais nesta fase.
- Pendente: instalador Windows assinado, arranque automático, fila durável, recuperação e reconexão; monitorização no Super Admin e UI de configuração da escola.
- Gate antes de merge: testes automatizados, revisão de segurança e execução física em ambiente piloto. Nenhuma automação de cobrança activa nesta fase.
