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

## Handoff

- Implementado: enumeração serial, filtro USB aprovado, sondagem AT com timeouts e limites, verificação SIM/rede/sinal/capacidade de texto, testes simulados.
- Implementado fase 2: transporte PDU UCS-2 de segmento único (até 70 caracteres BMP), destino E.164, pedido de relatório de entrega, confirmação do modem separada de entrega, reserva SQLite persistente e bloqueio de replay, incluindo concorrência e falhas após submissão. API interna Python, não exposta à UI nem à cloud.
- Pendente P0: homologar modem e SIM Unitel/Africell, porta PDU dedicada, envio de teste explícito autorizado, recepção/correlação de relatórios, GSM-7 e concatenação, consulta de saldo específica da operadora. Não há retries automáticos. Uma falha antes do payload é not_sent, após o payload é uncertain, +CMGS e OK é accepted. O ledger é por agente, não garante deduplicação entre dispositivos nem após eliminação do ficheiro. Fingerprints não são anonimização; guardar o DB em pasta de acesso restrito. Uma reserva órfã permanece uncertain. A cloud deve preservar o mesmo ID e nunca redistribuir automaticamente um resultado ambíguo.
- CI anterior: 2/4; corrigido relógio simulado que expirava antes de consumir AT. Nova execução necessária.
- Pendente P0 cloud: pairing de utilização única, credencial revogável por gateway, heartbeat derivado do servidor e expiração; nenhum service_role no cliente. RLS e operações atómicas de claim/ack, isolamento por escola, limites e consentimento. Não confiar em escola_id enviado pelo agente.
- Pendente: integrar campanhas e modelos existentes (financeiro/cobrancas), preservar estados reais e impedir que uma cobrança registada como enviada sem disparo físico seja tratada como comprovativo de SMS. Não alterar os fluxos actuais nesta fase.
- Pendente: instalador Windows assinado, arranque automático, fila durável, recuperação e reconexão; monitorização no Super Admin e UI de configuração da escola.
- Gate antes de merge: testes automatizados, revisão de segurança e execução física em ambiente piloto. Nenhuma automação de cobrança activa nesta fase.
