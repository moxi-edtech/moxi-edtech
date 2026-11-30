# KLASSE Connect — fase 1: qualificação do modem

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
- Pendente P0: homologar modem e SIM Unitel/Africell, envio de teste explícito com destinatário autorizado, codificação GSM/PDU e relatório de entrega; sem retries automáticos após resultado incerto.
- Pendente P0 cloud: pairing de utilização única, credencial revogável por gateway, heartbeat derivado do servidor e expiração; nenhum service_role no cliente. RLS e operações atómicas de claim/ack, isolamento por escola, limites e consentimento. Não confiar em escola_id enviado pelo agente.
- Pendente: integrar campanhas e modelos existentes (financeiro/cobrancas), preservar estados reais e impedir que uma cobrança registada como enviada sem disparo físico seja tratada como comprovativo de SMS. Não alterar os fluxos actuais nesta fase.
- Pendente: instalador Windows assinado, arranque automático, fila durável, recuperação e reconexão; monitorização no Super Admin e UI de configuração da escola.
- Gate antes de merge: testes automatizados, revisão de segurança e execução física em ambiente piloto. Nenhuma automação de cobrança activa nesta fase.
