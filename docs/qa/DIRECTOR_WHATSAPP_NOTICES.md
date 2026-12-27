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
