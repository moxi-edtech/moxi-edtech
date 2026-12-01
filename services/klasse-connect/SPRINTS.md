# KLASSE Connect — Handoff dos sprints 1–4

## Estado actual da PR #517

O diagnóstico de rede, o assistente CLI, o planeador de codificação e a fase 30 de paridade RAA já integram a branch. As secções dos sprints abaixo preservam o histórico da proposta. A homologação integral da rematrícula em staging e a validação física em Windows continuam pendentes.

### Auditoria da Central e do SMS financeiro

As duas rotas passam a validar o tipo MIME e a ler JSON em streaming pelo mesmo leitor. Os limites continuam a ser 2048 e 1024 bytes respectivamente. UTF-8 inválido, incluindo sequências truncadas, devolve 400. Na Central, uma consulta que devolva 401, 403 ou 404 fecha o modal e descarta o código temporário. A primeira submissão de teste volta a verificar a disponibilidade observada. Uma repetição conserva a chave original para consultar o resultado no servidor.

Leitor HTTP validado em Node com seis casos: JSON válido no limite, MIME inválido, excesso de bytes, JSON malformado, UTF-8 truncado e corpo ausente.

Agente verificado na revisão eb82cb47 com 81 testes descobertos em Linux, 79 aprovados e dois casos DPAPI ignorados. Pendente validar a interacção em navegador e o percurso completo com a base de staging.

## Sprint 1 — Fecho estrutural

- Diagnóstico de rede: patch anterior, sem SQL nem alteração das regras de envio. API deve aceitar o campo opcional antes da distribuição do novo agente. Estado é diagnóstico, não gate. A homologação de IPv4/DNS/IPv6 e cmdlets Windows permanece pendente.
- Auditoria em leitura do catálogo PG17 instalado: `public.resolve_raa_progression_for_matricula` autoriza através de `internal.klasse_progression_allowed`, que inclui `internal.klasse_grade_trusted`. O problema é a semântica do resolvedor raw histórico: exige `safe_auth_uid()` e tenant humano, e chama `public.balcao_origem_percurso_elegivel` (também exige ambos) e `public.curtume_2025_notas_conferidas_validas` (exige tenant). Não alterar apenas a guarda superior, não fabricar JWT, não presumir que histórico concluído equivale a transitou. O candidato actual suprime `override_admin` no SMS.
- Próxima alteração DB (não codificada neste patch): extrair predicados privados puros de origem e notas conferidas a partir das definições efectivamente instaladas, mantendo todas as condições, escopo e hashes; wrappers humanos preservam os guardas exactos. Extrair o ramo histórico documental ratificado para resolvedor interno exclusivamente chamado por funções que verificam matrícula/escola e autorização humana ou backend confiável. Reutilizar `internal.klasse_progression_allowed` para a interface existente. Preservar filtros de histórico fechado, lock, membro/coorte, auditoria ratificada, referência documental, notas e regras terminais. Não expor novas funções raw ao PostgREST ou a authenticated/service_role por defeito. Não introduzir políticas específicas de uma escola no Connect. Auditar ainda as dependências transitivas do cálculo de hash e notas, e outras chamadas raw; não substituir por heurística.
- Gate de aceitação: duas escolas, aluno titular, Secretaria autorizada, visitante, utilizador de outra escola e serviço real; comparar a decisão/projecto e resultado booleano com mesma fonte, incluindo histórico aprovado/reprovado/concluído, nota espelho versus notas conferidas, hash inválido, lock aberto, ratificação ausente, coorte expirada, 6ª→7ª e classes terminais, preço zero, candidatura e dívida. Confirmar que serviço não obtém dados de notas via API nova; nenhuma mudança de decisão no Balcão. Testar concorrência de revogação/mudança de origem antes de START. Só retirar a supressão de `override_admin` após paridade validada. Manter oito adaptadores bloqueados.

## Sprint 2 — Experiência de instalação

- Novo assistente CLI `setup_wizard.py` para configuração Windows; enumera candidatos sem AT, pede selecção explícita de VID:PID e autorização de leitura, calcula fingerprint sem entrada manual, rejeita ambiguidade, revalida a identidade antes de abrir COM e informa estado da rota sem bloqueio. Mantém fluxo de associação, credencial DPAPI e recuperação já existentes. Não é ainda wizard gráfico. A Central ainda exige associação do fingerprint e código temporário; não é modificado o contrato cloud.
- Testes: cancelamento sem gravar configuração/associar, identidade ausente/ambígua, USB substituído, múltiplas portas prontas, rota insegura não bloqueia, preservação da credencial durante associação.
- Pendente: instalação/reinstalação/upgrade assinados e UX gráfica; arranque antes de login. O pacote actual instala por utilizador e usa DPAPI CurrentUser; não converter para LocalSystem nem copiar DPAPI/ledger entre contas. Desenhar instalação de serviço privilegiada explicitamente aprovada, conta dedicada de privilégio mínimo, ACL de dados e chave protegida no contexto do serviço, re-associação segura, impedir concorrência com tarefa anterior, preservar ledger e revogar credenciais antigas quando aplicável. Homologar rollback, reinício sem login, suspensão e indisponibilidade. Não marcar tarefa agendada ao login como serviço autónomo.

## Sprint 3 — Maturidade do transporte

- `sms_codec.py`: planeador puro, alfabeto GSM-7 default + extensão, fallback UCS-2 BMP sem transliteração, empacotamento septetos e UDH de 16 bits (IEI 08). Limites unitários 160 septetos/70 unidades UCS-2; multipart 152 septetos/66 unidades por segmento. Extensões são pares indivisíveis. Referência de concatenação obrigatoriamente fornecida pelo futuro chamador; limite de seis segmentos no planeador é candidato, não política efectiva. Nenhum uso no `sms.py`, worker, fila, templates ou flags.
- Próxima integração: reserva atómica de orçamento por segmento; identidade determinística de mensagem e segmento; referência multipart persistida e não reutilizada no horizonte de reassemblagem por destinatário/remetente; payload imutável; ledger por segmento e protecção contra reenvio após Ctrl-Z; estados agregados de mensagem parcial/incerta; autorização por segmento e compatibilidade de agentes/versão de protocolo. A validação central actual de 70 caracteres e quotas por mensagem NÃO pode ser aumentada isoladamente. Actualizar contratos só quando toda a cadeia for testada. Preservar fluxo de uma mensagem de um segmento e a janela de autorização.
- Relatório de entrega: homologar +CDS/PDU ou armazenamento por modelo, captura de SMS-STATUS-REPORT e correlação por agente/modem, MR, destinatário normalizado protegido, timestamp e referência da tentativa. MR é um octeto reutilizável; nunca correlacionar só por MR. Distinguir accepted, delivered confirmado, pendente, falha definitiva, evidência ambígua; não reenviar automaticamente. Guardar evidência mínima e TTL.
- Saldo: adaptador por modelo/operadora com comandos documentados, limites e exclusão mútua com a sessão de envio. Nenhum comando USSD/AT de saldo ou troca de modo presumido. Ausência de saldo confirmado = desconhecido, não zero.
- Referências: ETSI TS 123 038 (3GPP 23.038), ETSI TS 123 040 (3GPP 23.040), 16-bit concatenation reference. Homologação física e vectors externos ainda pendentes.

## Sprint 4 — Observabilidade final (por implementar)

- Reusar heartbeat e `sms_transitions`. Histórico de disponibilidade derivado de transição observada e ausência de heartbeat; distinguir offline inferido, modem ausente, gateway revogado, conexão recuperada e diagnóstico desconhecido. Não gravar cada heartbeat em tabela histórica; persistir somente mudanças e eventos de indisponibilidade deduplicados. Não confundir ausência de telemetria com falha física comprovada.
- Métricas: tempos enqueue→claim, claim→START, START→ACK, recuperação, idade da fila, com percentis e número de amostras por escola/janela; não inferir latência de entrega. Usar timestamps do servidor e distinguir clocks do agente. Expor agregados limitados e indexados; sem novo Realtime/polling, sem dados pessoais.
- Alertas: reutilizar infra de incidentes e manutenção pg_cron existentes; deduplicação por escola/tipo, limiar e janela sustentada, resolução automática após recuperação. Alertas técnicos no Super Admin, não criar tarefa para Secretaria. Sem novo job até auditar recursos existentes.
- Central: estado accionável, motivo e próximo passo mínimo; incidente técnico e histórico detalhado no Super Admin. Não expor SQLSTATE bruto ao operador escolar. Revisão visual desktop/mobile e testes de acessibilidade.
- Gate: relógio e limiar sintéticos, duas escolas, flap, recuperação, revogação, fila vazia e dados insuficientes, atraso de ACK e evidência tardia; carga e retention. Validar API/CI sem replay histórico, conforme decisão desta PR.

## Evidência local

- `python -m unittest -v`: 81 descobertos, 79 aprovados, 2 DPAPI Windows ignorados no Linux, 0 falhas. O teste não abre porta real, não chama cloud real, não executa `--enable-pilot-send`.
- Nenhum ficheiro SQL ou máquina de estados de envio alterado nesta proposta. A última revisão GitHub tem 22/22 checks executados aprovados, dois replay dispensados; essa execução não inclui estes patches. A homologação de Windows real, modem Unitel/Africell, entrega, rede, sessão antes de login e a nova API continuam pendentes. Nenhum commit, PR, deploy ou alteração de flags.

## Integração autorizada

Patches locais de diagnóstico de rede, assistente CLI e planeador de codificação integrados na PR #517 mediante aprovação expressa. Reexecução local: 81 descobertos, 79 aprovados, 2 DPAPI ignorados no Linux. CI da nova revisão pendente. Transporte multipart permanece isolado; sem alterações às flags, SQL ou produção. A API deve preceder a distribuição do agente actualizado.


## Fase 30 — paridade estrutural RAA histórica (candidata)

- Leitura apenas do catálogo PG17 instalado. A RPC pública `resolve_raa_progression_for_matricula` e as guardas de titularidade, equipa/tenant e projecção de notas ficam intactas. Extracção única dos predicados de percurso histórico e hash de revisão de notas em dois helpers internos invoker sem EXECUTE para anon/authenticated/service_role; wrappers antigos conservam ACL e guarda humana. O resolvedor RAA canónico usa esses predicados também para service_role confiável sem auth.uid, não fabrica JWT nem altera decisões, notas, matrículas ou locks. Todos os oito corpos de referência têm preflight MD5 que aborta a migration candidata se houver drift. Impacto explícito: os consumidores autorizados do RAA em service_role passam a poder receber a decisão documental ratificada existente.
- Elegibilidade SMS continua a consumir o mesmo RAA. `override_admin` só permite convite quando o próprio RAA devolve `fonte_decisao=historico_documental_ratificado`; demais guardas (janela, dívida, preço, classe, pedido, tenant, preferência, START) mantidas. Sem duplicar regra legal. Portal mantém gate de comparação TS/SQL desligado e projecção actual; a equivalência integral de todas as regras da rematrícula e mutações concorrentes ainda necessita staging.
- Fixture independente usa os corpos exactos de RAA e hash revistos, com tabelas sintéticas e stubs das dependências externas ao refactor. Reproduz divergência antes, testa serviço/humano/portal, aprovado/reprovado/finalista/6→7, ausência de ratificação, evidência de notas alterada, ACL e tenant. Suite Connect preserva teste de override não ratificado e adiciona positivo. CI desta revisão pendente; replay histórico continua dispensado. Sem produção, flags ou activação dos oito adaptadores.


## 30/11/2026 — cliente Windows: candidato UX Install & Forget

- Identidade verde/dourada, progresso indeterminado do instalador sem confirmação adicional, detecção periódica enquanto não há candidatos, confirmação explícita do hardware antes de sondar AT e submissão do código pelo Enter.
- Estado local atómico e limitado a enum/timestamp, validade de 90 segundos; nunca expõe token, SMS, escola ou identidade USB. Disponibilidade local não certifica saldo, entrega ou flags cloud. Bandeja opcional não controla a vida do worker; falha visual não interrompe transporte. O worker já redetecta o modem autorizado a cada ciclo; não adopta modem diferente automaticamente.
- Mantidos DPAPI CurrentUser, tarefa ao login, ledger, regras de START/ACK e associação idempotente. Não é serviço pré-login. Sem alterações cloud, migrações, flags ou publicação do EXE.
- Gates: CI, build PyInstaller com pystray/Pillow, smoke da bandeja e instalador no Windows real, hotplug e recuperação após suspensão, escala DPI e troca de rede, validação em staging. Não declarar homologação nem distribuir antes dos gates.

- Fecho de empacotamento: inclusão explícita do backend Win32 da bandeja e smoke do executável para validar importação e ícone, sem iniciar agente ou enviar SMS. Não equivale a confirmar a área de notificação real. Upgrade de versão diferente continua bloqueado pelo instalador existente; é necessário homologar atualização com preservação de dados e ledger antes de distribuição às instalações anteriores.


## 30/11/2026 — actualização Windows sobre instalação existente (candidato)

- O instalador reconhece o mesmo payload e reabre; versões diferentes são preparadas e comparadas integralmente por SHA-256, com troca de directórios no mesmo volume, cópia anterior e journal para recuperação na próxima execução. Preserva a tarefa do utilizador, atalho, DPAPI, SQLite e todos os dados fora de app. Mantém assinatura/política e sem elevação.
- Agente novo drena claim/START/ACK antes de sair cooperativamente; pausa interrompível entre ciclos. Tarefa desactivada durante a troca e lock de byte do worker antes de mover os binários. Recuperação não copia nem restaura o ledger (evita ressuscitar tentativas). Após commit restaura estado anterior da tarefa. Nenhum Stop-Process/Stop-ScheduledTask no caminho de upgrade.
- **Limite da versão 0.1.0:** não possui contrato de drenagem. Actualização de instalação inactiva é suportada; agente antigo activo retorna código 20 e não é terminado à força. Necessita janela operacional segura com envio cloud suspenso, confirmação de inexistência de envio em curso e encerramento controlado do agente anterior. Não prometer zero fricção neste primeiro salto. Um corte de energia pode exigir executar novamente o instalador para recuperar a troca; não é recuperação autónoma pré-login.
- Gate: testes Windows reais de upgrade com DPAPI/SQLite, rollback e falha de reinício; validar task scheduler e lock entre processos. Sem publicação, merge, alterações de flags ou envio.

- CI Windows: acrescentado cenário de atualização de payload diferente (fixture legado simulado sem marcador), DPAPI CurrentUser com associação sintética e SQLite com tentativas accepted/uncertain/not_sent, comparação SHA-256 byte a byte, simulação de interrupção entre renames, restauração da tarefa e verificação de que as três tentativas continuam não reexecutáveis. Testes de pausa cooperativa e código de agente legado activo. Nenhuma credencial real nem envio. Não equivale a testar a actual versão publicada com modem físico ou corte de energia real.

## CI 30/11 — cinco falhas em 1c8585a
- Gateway: threshold/absence previously both enqueued for same enrollment/day. Suppress the ordinary signal only if a threshold outbox entry is already actionable/accepted/uncertain for that same enrollment/day; verify unrelated absence remains, and regenerate the candidate source digest.
- Both fiscal guards: exact migration allowlist with pinned SHA-256, existing fiscal scanner and added prohibition on direct public grade/payment/enrollment writes and disabling RLS. No production activation or general migration waiver.
- Visual composer: explicit accessible name for recipient combobox and role-based locator. No change to sending gates.
- Windows: CI error dialog could hold the smoke process open; exact CI-only flag exercises same graphical installer and exits with real result, with bounded synthetic log. Redirect install output to a file so an inherited pipe cannot block the launcher; longer smoke budget for four complete installs. Underlying PowerShell failure, if any, still requires the next CI log. No tests skipped and no publication.

## CI — correcção de bf61c16
- PostgreSQL: a campanha financeira tinha delimitador PL/pgSQL de um dólar; substituído por tag $campaign$ na fonte e na migração candidata, com SHA-256 sincronizados. Falha sintáctica comprovada pelos logs.
- Windows: erro anterior terminou com código 1 antes de gravar diagnóstico. Corrigido o isolamento do DLL search path do processo PyInstaller ao lançar PowerShell externo, limpos caminhos Tcl/Tk herdados pelo novo wizard, preservadas regras de assinatura. Acrescentado diagnóstico CI por fase antes de validar assinatura, captura de saída e traceback sintético, com testes de falha. Causa exacta da saída anterior não confirmada; a próxima execução deve distinguir verificação de assinatura, lançamento GUI e script. Sem publicação.

## CI — último bloqueio Windows em 96f9f57
- Evidência: assinatura falhou com `CouldNotAutoloadMatchingModule` em `Microsoft.PowerShell.Security` antes de Install.ps1. Os 41 outros checks aplicáveis passaram; dois replay full-schema ignorados.
- Correcção: ambiente filho Windows PowerShell 5.1 usa exclusivamente módulos nativos (PSModulePath), PATH de sistema e não herda cache de análise de módulos de pwsh 7. Importação por caminho explícito de Security e ScheduledTasks, comandos de assinatura qualificados, sem fallback permissivo. Testes unitários simulam ambiente pwsh 7 e falha de assinatura. A origem específica da falha de importação será confirmada pelo próximo smoke Windows; sem publicação ou alteração da associação/ledger.

## Acesso operacional pós-merge
- Migração Connect aplicada em produção; instalador 0.1.1 publicado com integridade verificada. Ensaio físico pendente.
- Candidato incremental 20280101000100: admin_financeiro pode gerir o Connect da sua escola, sem ampliação a financeiro comum ou outras escolas. Revalidação do emissor preservada. Navegação dedicada filtrada por membership; diagnóstico global independente da fila cron. Testes da migração incremental e contrato de rotas adicionados. Flags globais e activação por escola continuam separadas.
