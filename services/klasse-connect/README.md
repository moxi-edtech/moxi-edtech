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

## Fase 5 — Single Modem, Multi-Host (candidata)

Um fingerprint USB derivado de VID/PID/serial é associado uma única vez à escola por administrador via `klasse_connect_manage(p_action='bind_modem', p_label=<fingerprint>)`. Cada computador tem credencial própria. Um único registo school_modem por escola, owner activo eleito transaccionalmente e um único SMS leased/sending por escola. Host saudável retém a autorização; outro assume quando o antigo reporta ausência ou fica sem heartbeat válido por 90s. A reserva pré-start pode ser transferida; start nunca é repetido. Mensagem sending de host anterior só é encerrada como uncertain após 5 minutos, nunca reenviada. O ACK original pode reconciliar antes desse encerramento. O fingerprint USB não é autenticação nem prova criptográfica de hardware, e modelos sem serial estável não são elegíveis. A troca física de modem (novo fingerprint) requer fluxo administrativo futuro. Flags permanecem desligadas.

Operação piloto: `python agent.py --identify --usb-id VID:PID` obtém fingerprint local sem dados brutos; administrador associa o hash uma vez, e cada host recebe o mesmo fingerprint de configuração e credencial individual. `python worker.py --usb-id VID:PID --fingerprint HASH --ledger CAMINHO --enable-pilot-send` descobre a porta COM a cada ciclo, sem configuração fixa. Não executar presence-only e worker simultaneamente. Polling 15–18s em espera, heartbeat de estado alterado imediato no próximo ciclo; expiração de owner 90s. O start deve chegar e o payload ser submetido dentro de 20s contados localmente desde o pedido; não é fencing físico criptográfico, suspensão arbitrária do processo/host ou clonagem do USB exigem homologação e controlos de instalação. Não prometer exact-once nem failover instantâneo. Testes físicos em dois PCs com o mesmo modem ainda pendentes.

## Fase 6 — Windows piloto

O CI Windows gera dois executáveis PyInstaller (configuração interactiva e background sem consola), scripts Install/Uninstall e hashes. Artefacto privado de CI, não assinado nem release. Instalação por utilizador em LocalAppData, sem elevação; Task Scheduler ao login da mesma conta, não serviço de arranque antes do login. Usar apenas pacote CI verificado. Instalar via Install.ps1 -AllowUnsignedPilot, executar KLASSE-Connect.exe configure, informar fingerprint, VID:PID e código descartável, iniciar tarefa indicada pelo instalador. Credencial aleatória protegida pelo DPAPI CurrentUser antes da associação, recuperação se a resposta se perder, sem token em argumentos ou variável de ambiente do worker empacotado. Ledger e configuração permanecem após desinstalação; revogar no portal antes de descomissionar. Lock local impede segundo processo gerido pela mesma conta. Não partilhar conta/perfil de Windows entre agentes; uma conta autorizada por PC. Flags de SMS continuam desligadas. Pendente: assinatura Authenticode, teste de instalação/reinício/desinstalação em PC real, configuração guiada e serviço Windows dedicado para execução sem sessão iniciada. Não distribuir executáveis sem assinatura como produção.

## Fase 7 — Central de SMS

Portal administrativo em Comunicação > Central de SMS; reutiliza ModalShell, Card, Button, tokens e inset do portal. A rota humana resolve a escola pela sessão e usa RPC autenticada, sem service role. `db/central.sql` deve seguir gateway.sql e queue.sql. Projecção de 50 mensagens recentes sem conteúdo ou número completo; polling de 30s enquanto a página está visível, sem Realtime. Wizard de associação: fingerprint do agente, nome do computador, código descartável; revogação com confirmação. SMS de teste fixo para número angolano autorizado, chave de idempotência, limite de 1/min e 3/24h por escola, configuração DB pilot_test_enabled=false por defeito (alterável somente por operação privilegiada), e flags HTTP desligadas. A flag DB é obrigatória mesmo para RPC directa. Ainda não existe descarga pública do instalador, configuração guiada no Windows, substituição de modem, consentimento comprovável por destinatário ou integração com mensagens reais de módulos. Homologar UI, permissões no esquema real e envio físico. Não activar produção.

## Handoff

- Implementado: enumeração serial, filtro USB aprovado, sondagem AT com timeouts e limites, verificação SIM/rede/sinal/capacidade de texto, testes simulados.
- Implementado fase 2: transporte PDU UCS-2 de segmento único (até 70 caracteres BMP), destino E.164, pedido de relatório de entrega, confirmação do modem separada de entrega, reserva SQLite persistente e bloqueio de replay, incluindo concorrência e falhas após submissão. API interna Python, não exposta à UI nem à cloud.
- Pendente P0: homologar modem e SIM Unitel/Africell, porta PDU dedicada, envio de teste explícito autorizado, recepção/correlação de relatórios, GSM-7 e concatenação, consulta de saldo específica da operadora. Não há retries automáticos. Uma falha antes do payload é not_sent, após o payload é uncertain, +CMGS e OK é accepted. O ledger é por agente, não garante deduplicação entre dispositivos nem após eliminação do ficheiro. Fingerprints não são anonimização; guardar o DB em pasta de acesso restrito. Uma reserva órfã permanece uncertain. A cloud deve preservar o mesmo ID e nunca redistribuir automaticamente um resultado ambíguo.
- CI fase 6: 10/11; pacote Windows e testes Python verdes. Fixture queue em sessão independente sem auth.uid e delimitadores DO corrompidos; corrigidos nesta rodada. CI novo pendente.
- CI fase 5: 9/10; TypeScript e Python verdes, SQL falhou por expansão de substituição textual; gateway.sql reconstruído a partir de base válida, novo CI pendente.
- CI fase 4: 9/10 em 47df90e; suites Connect verdes; falha TS2339 na rota corrigida nesta fase. Novo CI pendente.
- CI fase 2: 4/4 verdes em 5af2969, incluindo Windows e Linux.
- Fase 3 codificada: pairing de utilização única, credencial revogável, heartbeat, listagem administrativa e agente outbound. SQL candidato e testes ainda precisam homologação; P0 cloud restante: registar migração, rate limiting distribuído, armazenamento protegido automático, UI, limites e consentimento. Claim/start/ack implementados na fase 4; validação pendente. Não confiar em escola_id enviado pelo agente.
- Pendente: integrar campanhas e modelos existentes (financeiro/cobrancas), preservar estados reais e impedir que uma cobrança registada como enviada sem disparo físico seja tratada como comprovativo de SMS. Não alterar os fluxos actuais nesta fase.
- Pendente: instalador Windows assinado, arranque automático, fila durável, recuperação e reconexão; monitorização no Super Admin e UI de configuração da escola.
- Gate antes de merge: testes automatizados, revisão de segurança e execução física em ambiente piloto. Nenhuma automação de cobrança activa nesta fase.
