# Consolidação da configuração escolar — validação pendente

## Contrato
- `setup/state` e `setup/status` usam o mesmo leitor de escola/ano e RPCs, preservando as guardas das duas rotas e o payload legado de status. O leitor não concede acesso nem usa service role.
- O Hub fica navegacional; o estado operacional vive na superfície Sistema existente, reutilizada por página e modal. O CRM de acompanhamento consome o handoff já associado ao token; nenhum dado adicional foi solicitado ao banco.
- O progresso académico não equivale ao go-live. Os cálculos e a apresentação de pendências são partilhados; não criar novo dashboard ou persistência paralela.
- As acções automáticas mantêm o escopo das superfícies anteriores. Operações reservadas ao KLASSE não são convertidas em permissões da escola.

## Evidência de produção, leitura apenas — 07/12/2026
Zinga (ano 2026): onboarding finalizado, escola activa, portal do aluno activo, 827 matrículas activas e sem início financeiro, 27 turmas sem sala, zero professores, zero propinas, 10 regras de preço a zero. A RPC de prontidão devolveu `operational_ok=false`, `academico_ok=true`, `financeiro_ok=false`, `precos_ok=true`, 12 turmas com horário publicado e 27 turmas que exigem horário. A medição correcta de publicação usa status `publicada` e linhas do quadro; não confundir com contagem por status `publicado`.

## Gates obrigatórios antes de promover
1. A definição efectiva de `get_school_operational_readiness(uuid,integer)` é SECURITY DEFINER, EXECUTE authenticated, sem guarda explícita de tenant/papel detectada. Reconciliar autorização de RPC e consumidores directos, incluindo o handoff público token-bound e o parceiro; não alargar grants. Testar identidades sintéticas A/B, escola, parceiro, SA, anon e perfil revogado. Não chamar outra escola para demonstrar exposição.
2. `get_setup_state` usa guarda de tenant e lista de papéis que passa pelo resolvedor de aliases; validar equivalência dos guards HTTP e SQL com Admin Financeiro (perfil do Zinga), sem contornar a autorização.
3. O motor de prontidão considera preço zero como configurado (qualquer valor não nulo), não detecta início financeiro pendente nem ausência de sala. Definir preço zero intencional versus placeholder e cobertura por oferta/ano, preservar isenções e pagamentos. Não inventar preços nem datas.
4. Resolver os blockers de currículo legado (línguas, optativas, PAP/estágio), turmas, salas e importação, com validação e confirmação da escola. A existência de um link não prova que a operação se conclui.
5. Validar contratos das duas rotas para ano activo, ano explícito, ano inexistente, erro de RPC e falta de autorização; validar navegação no portal Admin e Operações, CRM/SA, invalidar cache após mutações e medir chamadas/latência. CI/typecheck e regressões funcionais com dados sintéticos. Não usar dados reais de alunos nos testes.
6. Sem replay histórico. Sem alteração de produção, merge ou deploy nesta intervenção. O Zinga é referência de leitura, não uma homologação HTTP.
