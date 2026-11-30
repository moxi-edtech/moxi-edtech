# KLASSE Connect — critérios de libertação do piloto

Estado: candidato, não activado. Não executar SQL de candidato directamente no projecto de produção.

## Gate 1 — banco e segurança

- [ ] Replay de todas as migrações existentes em PostgreSQL 17/Supabase descartável, sem dados pessoais.
- [ ] Formalizar migrações do Connect no ledger pela ordem das dependências: gateway, queue, central, integrations, automations, operational automations, admission e demais adaptadores na ordem documentada no README/test_operational_automations.sql. Confirmar cada dependência e gerar tipos. Não substituir políticas RLS existentes.
- [ ] Validar ACL de todas as funções, isolamento de escola, revogação do gateway, recusa de destinatário, limites concorrentes, revalidação de eventos e ausência de telefone/conteúdo nos diagnósticos globais.
- [ ] Executar workflow KLASSE Connect — full schema and web contract e validar manifesto SHA256 da migração compilada antes de a integrar no ledger.
- [ ] Homologar paridade de elegibilidade da rematrícula SQL/TS, inclusive RAA, janela, histórico, preço zero, dívida e candidatura; simular mutações concorrentes com START.
- [ ] Aprovar política de comunicações da escola, base jurídica, retenção de PII e procedimento de recusa. Não inventar consentimento individual.

## Gate 2 — Windows e equipamento

Requisito: internet própria da escola por Wi-Fi/cabo, sem rota padrão pelo modem. Preferir modo só-serial sem interface de dados, quando suportado. Homologar a configuração por modelo/firmware; não aplicar comandos AT genéricos nem desactivar o dispositivo USB completo (a porta COM deve permanecer disponível).

### Checklist de rota segura (sem SMS, presença apenas)

- [ ] Medir velocidade e latência na internet da escola com o modem desligado, usando os mesmos destinos e método em todas as medições.
- [ ] Ligar o modem e repetir as medições; verificar diferenças, consumo do SIM e continuidade da conexão.
- [ ] Executar `route print` e `ipconfig /all` localmente: confirmar a rota padrão IPv4 no Wi-Fi/cabo e verificar DNS; comparar métricas e confirmar que nenhuma rota padrão móvel fica como recurso. Inspeccionar IPv6 e rotas específicas manualmente. Não anexar saídas brutas que contenham IPs, MAC ou dados pessoais.
- [ ] Identificar adaptadores de rede criados pelo modem, documentar por modelo se devem permanecer desactivados ou ter métrica ajustada por TI autorizado. Preferir desactivar apenas a interface de dados quando possível, preservando a porta COM. O probe apenas observa, nunca modifica.
- [ ] Manter o agente de presença em heartbeat por uma hora, com associação e endpoint piloto previamente autorizados; registar heartbeats esperados/recebidos, perdas, latência e mudança de rota. Sem executar worker de envio, sem `--enable-pilot-send`, sem SMS, sem activar flags nesta tarefa. Teste físico futuro, não executado nesta rodada.

- [ ] Obter pacote CI da revisão exacta; validar hash e aprovação de distribuição do piloto. Assinatura comercial opcional; documentar fabricante desconhecido.
- [ ] Instalar em conta Windows dedicada de privilégio limitado; execução agendada no login é a capacidade actual. Serviço antes do login e recuperação automática ainda exigem homologação; não copiar credencial DPAPI entre contas/máquinas.
- [ ] Identificar VID:PID e porta AT de modem dedicado com probe.py; validar fingerprint, SIM, registo de rede e transporte PDU. Não sondar USB desconhecido.
- [ ] Associar uma escola, um modem, dois computadores com códigos separados e confirmar eleição, desconexão, reconexão, mudança de host, expiração e revogação.
- [ ] Executar SMS de teste explicitamente autorizado para número controlado da operadora em Angola. Verificar no telefone receptor e registar resultado, sem número completo em logs. Separar accepted de delivered; testar Unitel e Africell independentemente.
- [ ] Simular crash antes/depois de START e ACK perdido; nunca reenviar automaticamente resultado incerto. Confirmar persistência de SQLite, DPAPI, exclusão mútua e ausência de segredos em logs.

## Gate 3 — activação controlada

- [ ] Staging com flags cloud desligadas por defeito; autorizar somente escola/modem/teste piloto. Aprovação operacional e monitorização da Central/Super Admin.
- [ ] Testar consumo sem quota comercial, limite opcional definido pela escola, deduplicação por evento/contacto/dia, expansão gradual, volume/latência e critérios de expiração. Medir a capacidade do modem e saldo do SIM; avisos colectivos podem não cobrir todos os destinatários dentro da validade.
- [ ] Activar somente eventos individualmente homologados. Oito adaptadores candidatos permanecem indisponíveis até gate específico.
- [ ] Runbook de incidentes: desligar flags cloud e automações da escola por operador autorizado, revogar gateway comprometido, preservar IDs e ledger; nunca reencaminhar job já autorizado. Não eliminar histórico/credenciais sem política de retenção e investigação.
- [ ] Registar versão, evidências de CI, escola, hardware, operadora, resultados e responsável técnico. Aprovar merge e deploy separadamente.

## Excepção de escopo — PR #517

Por decisão do proprietário, replay histórico não é requisito desta rodada de estabilização de CI. Os jobs full-schema ficam fora da execução automática exclusivamente na PR #517, disponíveis manualmente. Manter a migration verificada e os contratos incrementais PostgreSQL 17, ACL, JWT/PostgREST e web. Esta excepção não equivale a homologação real de esquema, não activa adaptadores e não autoriza produção.

## Consistência estrutural — rodada de fencing

- A fila PostgreSQL continua a ser SSOT; `lease_id` é o token opaco de capacidade vinculado ao epoch persistido. O contrato HTTP não muda.
- Uma mudança de autoridade incrementa o epoch sob lock do modem lógico. Um envio autorizado bloqueia a eleição durante a janela de cinco minutos; expiração nunca prova não submissão.
- ACK tardio do agente original autenticado pode resolver um orphan; não autoriza START, não reabre fila e não altera a autoridade actual. Um resultado incerto sem evidência não gera polling infinito.
- Transições de estado/epoch são auditadas sem telefone, mensagem ou credencial. A tabela não é exposta à escola; agregação e retenção no Super Admin ainda precisam de homologação.
- Testes de regressão em PostgreSQL 17 foram adicionados ao contrato existente. CI e teste físico com suspensão, USB removido e dois computadores continuam gates. Não há garantia exactly-once física, nem reenvio automático, nem activação de produção.

## P0 — concorrência, suspensão, evidência e observabilidade

- Testes PostgreSQL 17 com sessões concorrentes: ACK tardio versus transferência, START versus expiração de reserva, START versus revogação e recusa de ACK revogado. O vencedor da corrida não é presumido.
- Janela local de 20s iniciada antes de START, com relógio de uptime incluindo suspensão no Windows/Linux e verificação de relógio civil/monotónico. Separação de escrita PDU e Ctrl-Z; nova verificação antes do terminador. Não há atomicidade entre a última verificação e I/O físico: suspensão nesse intervalo e comportamento do driver/modem exigem ensaio físico.
- Evidência tardia tipada persistida para orphan incerto; primeiro diagnóstico não é substituído por repetição. Se uma confirmação posterior conclusiva alterar o estado, o diagnóstico anterior permanece no histórico de transições.
- Super Admin: até 50 transições por escola nas últimas 24h, com ID de SMS, ID de transição, agente, epoch, estado anterior/actual e causa/código. Sem corpo, destino, token ou lease. A retenção de longo prazo e a leitura de relatórios de entrega continuam pendentes.
- CI, homologação de equipamento e validação visual ainda são gates; não activar produção.

## P0 — recuperação, segurança e retenção (rodada incremental)

- Limitador distribuído reutiliza a RPC canónica do KLASSE, com IP de origem fornecido pela Vercel, orçamento por gateway e faixa de ACK independente. Credenciais desconhecidas não criam chaves por token. Limites candidatos: 30 pedidos/min por gateway por faixa de trabalho/ACK, 10 de pairing, IP 600/min trabalho/ACK e 30/min pairing. Medir CGNAT e carga; protecção WAF upstream e testes de saturação ficam pendentes.
- Fallback durável de captura para eventos que passaram os gates e falharam ao gravar o sinal: identidade e instante originais, até 10 recuperações por drain, backoff e máximo 5 tentativas, sem recriar sinal já existente. Revalida preferência, validade e fonte através do produtor/START. Falhas anteriores à entrada no capture_sms_signal (por exemplo versão/audiência), indisponibilidade total do banco e rollback integral continuam sem recuperação garantida. Super Admin mostra pendentes/esgotados.
- Prioridade determinística na drenagem dos sinais: limite de faltas, falta, pagamento, recibo, admissão/matrícula e restantes. Não aumenta quota; não resolve sozinho prioridade de produtores síncronos/cron/audiência nem cobertura colectiva. Medir capacidade física e rever política de quota antes de aumentar.
- RPC de manutenção técnica, serviço apenas, 500 registos por tabela por execução: 90 dias para histórico técnico (preserva jobs não resolvidos) e 7 dias para rate limits Connect; não elimina outbox, tombstones ou sinais. Agendamento automático e política de retenção de PII/hold exigem aprovação. Não activar ou executar em produção.
- Oito adaptadores e paridade real de rematrícula continuam gates, sem levantar flags. Não executar replay histórico nesta rodada; homologação física e CI pendentes.

## P0 — prioridade da fila e recuperação de ocorrências versionadas

- Uma política de prioridade (sms_signal_priority) alimenta a drenagem e, por trigger privado na ligação da origem, a fila central de todos os produtores. Índice por escola/prioridade/data; FIFO dentro da prioridade; nenhuma preempção de lease/START. Mensagens manuais/teste ficam na prioridade normal. A quota diária e deduplicação continuam intactas; não é uma reserva de capacidade para eventos futuros.
- O fallback recupera também falha de INSERT da ocorrência versionada de bolsas/admissões: conserva UUID, entidade, versão e instante originais; uma transição posterior remove a recuperação obsoleta antes de invalidar a ocorrência. Revalidação canónica e START continuam obrigatórios. O caminho attendance.limit recupera também um sinal anteriormente processado quando não existe outbox e a captura é mais recente.
- Regressões: falha injectada de ocorrência, negócio preservado, substituição de versão, recuperação exacta sem duplicação, prioridade transversal e lease não preemptível. Falhas de invalidação, de resolução antes de determinar versão, criação de audiência/atribuição docente e indisponibilidade total do banco ainda são gates. Sem alteração de flags, produção ou replay histórico.

## P0 — audiências, docentes, orçamento e saturação

- Recuperação exacta para falha de INSERT de lote colectivo ou ocorrência docente: mesmo UUID, data, versão e contexto académico, com a mesma fila de recuperação e backoff. Cancelamento/alteração invalida a recuperação anterior; recuperação reconsulta a fonte. Opt-out, escopo e START continuam a ser revalidados. Falhas anteriores à determinação da versão, falhas de invalidação ou indisponibilidade total do banco não são automaticamente reconstruídas.
- Reserva opcional de prioridade de 0–50% do orçamento diário de automações, exclusivamente configurável por serviço; default 0% (sem mudança implícita de política). Classes 0–2 (faltas/limite/pagamento) podem consumir o total; restantes só a capacidade não reservada. Consumo prioritário já realizado satisfaz a reserva. Mesmo lock escolar e contador de reservas, incluindo canceladas. Aplicado a todos os produtores, drenagem, rematrícula e audiências; orçamento normal esgotado não avança cursor de audiência. Não altera quotas específicas de SMS manual/teste, limite por contacto nem capacidade física. Super Admin recebe reserva e capacidade normal.
- Saturação concorrente: 40 sessões disputam 30 permissões por dispositivo, corrida IP próxima do tecto 600, ACK separado, dispositivo de outra escola, credencial desconhecida. Teste exercita RPC real e limitador real extraído da migration existente, não HTTP/Vercel. Medição de latência ponta a ponta, CGNAT e WAF permanecem gates.
- CI anterior 22/22 executados; nova revisão pendente. Mantidas flags, oito adaptadores bloqueados e dispensa de replay. Não aplicar produção.

## P0 — retenção automática e homologação incremental dos oito candidatos

- Retenção técnica passa a ter pg_cron horário (minuto 17, máximo 500 por tabela), sem Vercel cron adicional. Singleton serializa execução, último resultado e pausa global exclusiva do serviço. Mantém 90 dias de telemetria e 7 dias de limites, preserva idempotência, mensagens e evidências incertas. Política PII/hold por escola não implementada; pausa global para investigação. Sem execução na produção.
- Esquema instalado PG17 consultado em leitura: colunas dos seis eventos de audiência, atribuição docente, rematrícula, preços e autorização RAA confirmadas; pg_cron schedule e guardas reais disponíveis. Descoberta crítica: o RAA histórico ratificado exige auth.uid e tenant humano, logo convite automático para matrícula override_admin é suprimido, sem fabricar JWT. Não alterar o resolvedor legal nem a decisão da escola. Portal/Secretaria continuam a avaliar no seu contexto autorizado.
- Paridade: RPC de verificação agora permite Secretaria autorizada no tenant actual, com perfil activo e papéis explícitos, além do titular do portal; normalização numérica do ano contextual, NULL de candidatura, preço não finito e fallback canónico de regime. Não afirmar equivalência integral do RAA histórico; exige refactor separado do resolvedor legal com autorização explícita. 
- Oito adaptadores: fixtures passam a exercer START positivo real da RPC, repetição recusada e revogação da preferência antes de START, sem envio físico. Todos continuam bloqueados no catálogo candidato; fixture apenas. Homologação com dados sintéticos do esquema instalado ainda requer staging independente, sem replay histórico.


## Fase 30 — paridade estrutural RAA histórica (candidata)

- Leitura apenas do catálogo PG17 instalado. A RPC pública `resolve_raa_progression_for_matricula` e as guardas de titularidade, equipa/tenant e projecção de notas ficam intactas. Extracção única dos predicados de percurso histórico e hash de revisão de notas em dois helpers internos invoker sem EXECUTE para anon/authenticated/service_role; wrappers antigos conservam ACL e guarda humana. O resolvedor RAA canónico usa esses predicados também para service_role confiável sem auth.uid, não fabrica JWT nem altera decisões, notas, matrículas ou locks. Todos os oito corpos de referência têm preflight MD5 que aborta a migration candidata se houver drift. Impacto explícito: os consumidores autorizados do RAA em service_role passam a poder receber a decisão documental ratificada existente.
- Elegibilidade SMS continua a consumir o mesmo RAA. `override_admin` só permite convite quando o próprio RAA devolve `fonte_decisao=historico_documental_ratificado`; demais guardas (janela, dívida, preço, classe, pedido, tenant, preferência, START) mantidas. Sem duplicar regra legal. Portal mantém gate de comparação TS/SQL desligado e projecção actual; a equivalência integral de todas as regras da rematrícula e mutações concorrentes ainda necessita staging.
- Fixture independente usa os corpos exactos de RAA e hash revistos, com tabelas sintéticas e stubs das dependências externas ao refactor. Reproduz divergência antes, testa serviço/humano/portal, aprovado/reprovado/finalista/6→7, ausência de ratificação, evidência de notas alterada, ACL e tenant. Suite Connect preserva teste de override não ratificado e adiciona positivo. CI desta revisão pendente; replay histórico continua dispensado. Sem produção, flags ou activação dos oito adaptadores.

## Gate 2 complementar — experiência de instalação

- [ ] Abrir KLASSE-Connect-Setup.exe do domínio oficial; validar instalação sem elevação e sem contornar política Windows; validar atalho no Menu Iniciar.
- [ ] Ligar modem, escolher dispositivo, validar identificação e aviso de rota. Nenhuma sondagem desconhecida automática.
- [ ] Copiar código do modem apenas na primeira associação; colar código temporário do computador e solicitar arranque automático após confirmação. Verificar presença real na Central (arranque solicitado não prova ligação).
- [ ] Simular resposta de associação perdida, código inválido/expirado, internet indisponível, modem ambíguo, tarefa falhada, fechar/reabrir assistente e instalação repetida. Confirmar que não se perde credencial, ledger ou associação.
- [ ] Homologar sessão Windows dedicada e login; serviço anterior ao login não implementado nesta fase. Pacote público e testes físicos continuam pendentes; assinatura comercial é opcional no piloto. Nenhuma flag activada.

### Associação autónoma (Fase 37)

- [ ] Publicar instalador piloto aprovado (assinatura comercial opcional), verificar SHA256, disponibilizar release imutável no domínio oficial, configurar metadados no servidor e confirmar download pela Central.
- [ ] Instalar, ligar modem, autorizar computador no portal e colar um único código no assistente. Confirmar vínculo inicial atómico e ausência de cópia de fingerprint.
- [ ] Verificar expiração, revogação do administrador, código reutilizado, outro modem, outro tenant, resposta perdida, segundo computador com o mesmo modem e ausência de SMS sem flags. Homologar antes de publicar.

## 30/11 — instalador único, distribuição oficial do piloto (candidato)
- Domínio downloads.klasse.ao provisionado em projecto Vercel independente, DNS Cloudflare e TLS; página inicial sem ficheiro. Acesso externo confirmado pelo operador.
- Decisão do fundador: certificado comercial, Microsoft Artifact Signing, validação empresarial e Azure/OIDC não são pré-requisitos do piloto. O EXE unsigned pode ser utilizado; Windows pode exibir fabricante desconhecido ou impedir execução por política. Não desactivar SmartScreen, antivírus, AppLocker, WDAC ou execution policy.
- O launcher aceita todos os cinco componentes sem assinatura, ou todos válidos, timestamped e do mesmo publisher; recusa estados inválidos/mistos. Esta verificação não autentica o fabricante de um pacote unsigned; SHA256 e HTTPS não substituem Authenticode. Nenhuma confirmação adicional criada pelo KLASSE.
- Workflow manual sem segredos de assinatura na main, ambiente classe-connect-release; produz EXE e metadata com SHA256, commit e versão. CI PR gera candidato, não publica automaticamente. Operador valida artefacto e acesso à API compatível antes de publicar.
- Publicar em /connect/<version>/KLASSE-Connect-Setup.exe, confirmar HTTPS e hash do ficheiro servido, só depois activar as três envs do portal. Link permanente pode redireccionar para a versão aprovada. Homologar em Windows físico instalação, política, task, pairing, repetição, recuperação e desinstalação. Upgrade entre versões não homologado; recusa diferenças, preserva dados. Sem alterações de produção nesta rodada.

## 30/11 — homologação incremental do EXE
- CI commit 33030be3, run 46523124106: probes Windows e Ubuntu aprovados, PyInstaller e self-test de pacote aprovados. Artefacto 15427978526, EXE 36062620 bytes, SHA256 cca91369c3d8adcbd1cc024afa81ab8b5f324bc0a955f081480b3b6a323cd022; arquivo CI verificado contra digest da API. Candidato interno, sem publicação oficial.
- Gate anterior de automações falhou em test_automations.sql linha 104 (unrelated event suppressed). Fixture de tuition.overdue usava D-2, mas contrato SQL selecciona D-1. Corrigida apenas fixture, sem alteração da política de produção; aguarda novo CI.
- Gate Windows agora executa EXE normal em runner descartável, verifica tarefa limitada, atalho, abertura do assistente, repetição, preservação de sentinela e remoção; não envia SMS, não associa, não modifica política de execução. Runner hospedado não substitui PC escolar, teste de conta não admin real, modem físico e API de staging/produção compatível. Resultado novo pendente. Não publicar ainda.
