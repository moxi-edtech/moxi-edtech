# Avisos úteis à Direcção (proposta, dependência #942)

## Mensagens Utility propostas, pt_PT, número oficial KLASSE …9106

**klasse_director_fecho_academico_v1**
> KLASSE | {{1}}. No {{2}}.º trimestre, {{3}} de {{4}} turmas concluíram as avaliações. Ainda há {{5}} por concluir. O prazo termina em {{6}}. Consulte as pendências no KLASSE. Para desactivar os avisos, responda PARAR.

Exemplos: Escola Alfa; 1; 18; 26; 8 turmas; 29/12/2026.
Botão: Consultar avaliações; URL dinâmica https://app.klasse.ao/escola/{{1}} (exemplo completo com UUID fictício /direccao?area=notas).

**klasse_director_cobrancas_v1**
> KLASSE | {{1}}. {{2}} propinas vencidas. Posição em {{3}}. Consulte os valores e as cobranças pendentes no KLASSE. Para desactivar os avisos, responda PARAR.

Exemplos: Escola Alfa; 65 alunos têm; 28/12/2026.
Botão: Consultar cobranças; URL dinâmica https://app.klasse.ao/escola/{{1}} (exemplo com UUID fictício /operacoes/financeiro/cobrancas?ano_letivo_id=UUID).
Sem valores nem nomes de alunos no WhatsApp. Os dados de cobrança permanecem no portal e o destino resolve as permissões usuais.

## Regras e origem
* Académico: reaproveitar o contrato v4 de #918/#933 no job diário; contar turmas do resumo único (não pautas, componentes ou duplicações de aulas conjuntas). O resumo canónico exclui turmas sem alunos no total. D-3 e D-1, prazo efectivo, não inferir quando há prazo por oferta ou dados indisponíveis. Director Geral, Pedagógico e admin_financeiro do próprio tenant, opt-in independente.
* Financeiro: usar apenas a linha do ano lectivo activo de internal.mv_financeiro_dashboard_ano **através de RPC restrita**; esta MV já tem contagem por aluno, data_referencia e sync_updated_at. Não recalcular mensalidades, não somar páginas/clientes, não criar MV/scheduler. Segunda-feira, snapshot do próprio dia <=2h e synced, nunca zero ou supressão por falha interpretada como zero. Mudança no total de alunos face à última aceitação. Director Geral/admin_financeiro, nunca Pedagógico. Se houver divergência de leitura face ao Radar, não enviar até paridade comprovada.
* Quota de 100 reservas por escola/mês partilhada com #942; uma mensagem por conta/dia com prioridade académico. Ledger transaccional e bloqueio antes do HTTP, não repetir aceitação incerta. Gate separado por finalidade, expiração e aprovação Utility vigente. Preferências separadas e opt-out PARAR desactiva todos os avisos do piloto nesse número. Não inferir consentimento a partir do e-mail. Telefone actual verificado e não compartilhado; revalidar vínculo, suspensão, escola, consentimento e escopo no instante do envio.
* Dedupe: evento académico escola/conta/período/prazo/marco; cobrança escola/conta/ano/segunda-feira. Reservas concorrentes e cross-kind precisam da mesma trava atómica.
* #938 é QA-only, não integrar. Não activar nem instalar nada em produção sem autorização.

## Nesta etapa
15/15 testes Node 24 + typecheck focado aprovados. Candidato SQL compilado em transacção de rollback em homologação: ACL service_role-only, escola inexistente devolve NULL; após rollback função e gate ausentes. Não houve instalação persistente. Planner puro, testes com fixtures sintéticas e candidato SQL de leitura agregada com gate, acesso só service_role, verificação de frescura e paridade com Radar. Consulta somente leitura 27/12 17:45 UTC confirma no Zinga 1 ano activo e paridade exacta dos dois modelos (contagem e saldo iguais; snapshot actualizado 16:47 UTC), não constitui validação dos pagamentos reais. Homologação: ambas as MVs ainda não populadas; o candidato recusa dados indisponíveis em vez de refrescar globalmente. Nenhum destinatário ou telefone real lido, nenhum servidor chama o planner automaticamente. Próximo passo, implementação e homologação da reserva/claim partilhados, prova da leitura financeira em cenário sintético, preferências do director e teste dos botões autenticados, aprovação dos dois modelos na Meta. Não apresentar o planner isolado como entrega completa.

## 27/12, 18:01 UTC — Meta e transportador
Os dois modelos da Direcção foram submetidos com categoria Serviços/Utility e estão Em revisão; o validador previu possível rejeição de categoria. Modelo docente anterior reclassificado Marketing, zero envios. O adaptador verifica agora a categoria efectiva (APPROVED + UTILITY, pt_PT, WABA explicitamente configurada) via Graph antes de qualquer POST de piloto; erro de leitura ou recategorização bloqueia. CTA dinâmica restrita a UUID e rotas oficiais, sem redirect arbitrário. 7/7 testes de transportador sintético, sem chamadas reais.


## 27/12, 18:19 UTC — implementação e provas
- Entrega ligada ao job existente de prazos e ao tópico explícito `director_whatsapp_notice`, mais worker geral existente. Não cria cron, Worker ou telefone. A função de cobrança não depende de uma oferta académica activa. Falha de snapshot financeiro é registada, não equivale a zero e não cancela aviso académico.
- Consentimento no menu de conta, RPC autenticado que resolve escola e actor no servidor, cada finalidade independente; DP não recebe cobrança.
- Candidato incremental `director_whatsapp_delivery_v1.sql` usa a mesma trava do piloto docente, limite por escola/conta/dia, transição durável antes do HTTP, status e STOP partilhados. QA `DIRECTOR_WHATSAPP_DELIVERY_QA_OK` em transacção rollback, fixture QA sintética: ACL, nenhum opt-in implícito, opt-in separado, DP sem finanças, quota partilhada inclusive reserva docente anterior, reserva única, claim repetido bloqueado, status e revogação. Readback após rollback: zero objectos/telefones/eventos de teste. Prova de concorrência simultânea ainda pendente.
- 42/42 testes focados de planner, transportador e dispatch/outbox; typecheck focado. Mais 4/4 HTTP sintéticos da rota de preferências (actor, tenant, propósito, recusa/indisponibilidade), 2/2 regressões existentes da rota de e-mail/outbox. Nenhuma chamada a Meta ou dados reais.
- Ordem de instalação candidata, depois de reconciliar com main: `academic_whatsapp_pilot_v1.sql` (#942) após dependências verificadas, `director_whatsapp_finance_snapshot_v1.sql`, `director_whatsapp_delivery_v1.sql`. Incrementos isolados, sem replay. Não instalar em produção neste estado.

## Bloqueios reais de lançamento
1. CI deste head e homologação autenticada da UI (DG/DP/admin_financeiro e isolamento de escolas), sem substituir um ambiente de QA ocupado.
2. Evidência de snapshot financeiro positivo sintético em stage; as MVs não populadas devem continuar a devolver NULL até haver dados válidos.
3. Identificar agendamento que invoca hoje grade-deadlines e confirmar consumo do novo tópico/worker, sem criar agendamento paralelo. Não confundir código ligado ao endpoint com agendamento activo.
4. Meta: categoria efectiva Utility aprovada dos três modelos. Se recategorizar Marketing, NÃO ligar; eventual revisão de texto ou recurso autorizado pelo utilizador. Verificação live é protecção adicional, não substitui aprovação.
5. Conferir reconciliação da pilha #942/#944 e dependências antes de qualquer merge (main publica em produção). Só depois autorização explícita para SQL, produção, gates e piloto real. Nenhum envio retrospectivo.

## 27/12, 18:40 UTC — CI packaging correction
Three jobs failed at the same webpack resolution: onboarding page, onboarding route and WhatsApp Central imported the `.mjs` path but the stack only contained `.mts`. Convert the existing source to a single actual ESM runtime plus its declaration (`.d.mts`); remove the absent-runtime `.mts` input. No business rules or price change; 7 direct runtime assertions passed, additional test added. Preserve the shared source used by both apps. Confirm complete CI on the new SHA.

## 27/12, 18:42 UTC — agendamento real
Leitura Cloudflare comprovou que o Worker **já existente** `klasse-jobs-cron` executa `0 6 * * *` UTC (07:00 Luanda), POST `/api/jobs/grade-deadlines` e drena somente `grade_deadline_digest_email`, até quatro lotes de 25. O novo tópico de professor/Direcção ainda NÃO seria consumido por essa execução. Candidato `scripts/cloudflare/klasse-jobs-cron-whatsapp.mjs` preserva o Worker, horário e fluxo de e-mail; drena separadamente os tópicos WhatsApp só com respectivos flags explícitos (false/ausentes por omissão) e job canónico de sucesso, sem retry incerto e sem logs de destinatário/token. 6/6 testes sintéticos. Não foi instalado, não criou Worker ou cron novo. Instalar/revisar diferença e autorizar activação separada posteriormente, só depois da homologação e aprovação de modelos.

## 27/12, 18:55 UTC — CI regression fix
Webpack now builds Command Center Explorer successfully after the ESM fix. Portal unit suite found one residual test harness path that forced every `.mjs` import to the removed `.mts` file. The harness now loads the actual `.mjs` used in production without rewriting it; no code/pricing changes. Full suite rerun on exact new SHA.

## 27/12, 18:59 UTC — prova positiva financeira
`scripts/qa/director-finance-snapshot-synthetic.mjs` gera uma única transacção rollback com schema isolado QA (o corpo exacto do candidato, alterando só nomes dos schemas). Executado exclusivamente no projeto `klasse-homologacao` e resultado `DIRECTOR_FINANCE_SYNTHETIC_PARITY_OK`, `zero_residue=true`. Dados fictícios: duas linhas do Radar e total exactamente paritário, origem de outra escola não interfere; ACL anon/authenticated proibida, divergência de montante e contagem, dados stale/de outro dia, dois anos activos e MV não populada suprimidos. As MVs reais **não foram refrescadas, alteradas ou lidas pelo cenário sintético**. Não equivale à certificação de dados reais, nem ao teste concorrente.
