# P0 — evidência de runtime e implementação

14/12/2026. Produção consultada exclusivamente em leitura. Homologação SQL em transacção descartável.

## Zinga, ano activo 2026 (2026/2027)

| Evidência | Resultado |
|---|---:|
| Ofertas distintas curso/classe com turmas | 11 |
| Ofertas com propina positiva | 11 |
| Ofertas com vencimento válido | 11 |
| Taxa de matrícula 0 | 11 |
| Taxa de rematrícula NULL | 11 |
| Pendências de propina/vencimento no core de prontidão | 0 |
| Gratuidade de propina por confirmar | 0 |
| Linhas da RPC legada classificadas como matricula_zero | 11 |
| Contagem da MV consumida pelo Radar | 11 |
| Matrículas com início financeiro pendente | 0 |

A causa do falso alerta foi confirmada: a MV interna conta classes com matrícula zero como preço incompleto e não distingue a natureza do preço. O leitor legacy tem também precedência divergente; o dashboard lia o ano mais recente em vez de verificar explicitamente o ano activo. Não inferir que 0 Kz de matrícula é erro nem que NULL de rematrícula é gratuidade. Validar regra de negócio separadamente (S3). O core também reportou IBAN em falta; não é pendência de propina.

## Alterações na branch

- Extracção da classificação de propinas/vencimentos do core instalado para um leitor privado partilhado. Hash guards impedem alterar versões desconhecidas. O core mantém a agregação e o snapshot.
- Projecção financeira estreita, sem carregar todos os domínios da prontidão. Dashboard/Radar, API de preço em falta e API financeira deixam de usar classificação independente. Sem fallback por TypeScript, sem truncar contagem a 50, erro distinto de zero pendências.
- A RPC legada não tinha guarda explícita de tenant e era SECURITY DEFINER, EXECUTE authenticated. Candidato converte-a em adapter INVOKER da projecção autorizada, com tenant actual, sessão viva, papel e cerca pedagógica. Não foi efectuado teste de exposição contra outra escola real.
- CTA financeiro e acções de navegação no assistente usam o contexto existente; dashboard e checklist apontam à rota canónica de taxas. Rewrites de Operações existentes confirmados no contrato de testes. Auditoria integral de destinos, redirects, ano seleccionado e percurso visual ainda pendente.
- A MV antiga deixa de alimentar este dashboard; manter até inventariar consumidores e política de refresh. Não efectuar DROP nesta etapa.

## Validações

- Hashes das três funções de origem coincidem entre produção e homologação.
- Candidato executado em homologação com rollback e sessão SQL sintética de DG: paridade do core sem ofertas, própria escola autorizada, outra escola recusada pelo novo contrato e pela RPC legada, ACL privada e anon fechadas. Resultado `canonical_tuition_structural_acl_rollback_passed`.
- A tentativa de fixture com quatro ofertas não avançou: o guard real exige currículo publicado com matriz antes da criação de turma. Não desactivámos o guard nem alterámos dados reais. Falta provisionar ofertas sintéticas por caminho canónico e testar herança, gratuidade e vencimentos.
- Teste de regressão TS adicionado para escola/ano, zero vs desconhecido e separação de taxas; CI ainda não certificado.
- PR #614 aberta toca carteira de cobranças, recebimentos, turmas/alunos e sidebar; #648 e #690 também têm relação com a frente. Não duplicar essas intervenções. Reconciliar antes de fechar S1/S2.

## GO/NO-GO

NO-GO para merge/deploy. O SQL está em migration_candidates, ainda não formalizado no histórico incremental. As APIs novas dependem da instalação da RPC; não publicar frontend antes de instalar contrato homologado. Confirmar fixture de preços, Financeiro/Secretaria/DP/perfis compostos e revogação, JWT HTTP reais, todos os links afectados, custo da consulta e CI integral. A separação de matrícula/rematrícula/emolumentos, host global e assistência ambient pertencem às etapas seguintes. Nenhuma migração ou deploy de produção efectuado.

## Continuação — homologação incremental e reconciliação #614

- Fixture de 4 ofertas criada em Alfa com sessão sintética, classes numeradas, currículo rascunho, disciplina, matriz, publicação e turmas activas. Nenhum guard ou constraint desactivado; SET CONSTRAINTS ALL IMMEDIATE passou. Herança da regra de curso (15.000), propina positiva com matrícula zero e rematrícula NULL, zero por confirmar, zero confirmado, vencimento em falta, paridade dos dois contadores/snapshot/adapter e ausência de cobranças. Revogação de sessão recusada. Resultado canonical_tuition_fixture_acl_rollback_passed; rollback total.
- Seis actores existentes de Alfa/Beta: admin escolar, DG, secretaria permitidos na própria escola; aluno/professor recusados; todos recusados na outra escola, incluindo adapter. Resultado canonical_tuition_six_actors_acl_passed. São claims SQL e sessões sintéticas, não JWT HTTP reais. Financeiro exclusivo, DP e perfis compostos efectivos ainda precisam de homologação própria.
- #614 estava desactualizada; a main já possui o extrato local e CTA de carteira, bem como remoção dos atalhos académicos/WhatsApp no sidebar financeiro. Reconciliar os resíduos: carteira usa buildFinancialWorkspaceHref e pathname, links da página e Recebimentos usam adapter visual do helper existente (sem duplicar mapeamento), remove-se o último link de Secretaria da sidebar Financeiro; breadcrumbs contextuais; ano lectivo seleccionado validado e alerta histórico sem CTA de escrita. #648 toca Recebimentos/sidebar e deverá ser reconciliada antes de integrar.
- Candidato promovido para migration incremental supabase/migrations/20280206000100_canonical_tuition_readiness.sql; CLI gerou o sufixo em directório temporário e a versão foi ordenada depois do último histórico hosted (20280205001100), pois o repositório contém versões futuras. Candidato removido, sem duplicar SQL; hashes de origem mantidos. Não instalada em produção; confirmar ordem novamente antes da promoção.
- CI e homologação HTTP/visual ainda são gates; não certificar merge a partir dos ensaios SQL.

## S3 — separação de configuração e revisão de CI

O catálogo activo do Zinga contém SERV_REMATRICULA com valor_base 0. Os consumidores reais do portal só disponibilizam o serviço com taxa positiva no ano de destino; NULL na regra própria utiliza o catálogo. A matrícula a zero não é uma pendência de propina e não prova erro de configuração. Acrescentada projecção factual da mesma consulta SQL: matrícula a zero, confirmação a zero, confirmação sem valor próprio e serviço activo de rematrícula. Não inferir elegibilidade de destino a partir das ofertas do ano corrente. Radar apresenta revisões distintas e conduz aos separadores existentes; emolumentos permanecem no catálogo, sem inventar obrigatoriedade geral. Nenhum escritor modificado. Migração ainda não instalada em ambos os ambientes, por isso o candidato formalizado na própria branch foi ampliado sem alterar migrações históricas. 

CI anterior: TS2367 no checklist, teste de reconciliação legítima da sidebar, overflow visual com alerta indisponível, falha histórica 42P13 em tenant_profiles_by_ids. Corrigidos os três primeiros caminhos no código (validação final pendente); acesso de reconciliação restaurado até existir um destino autorizado dentro do Financeiro. Alerta indisponível tem acção de verificar, não de resolver. Os workflows de replay histórico continuam bloqueados; não alterar migrações antigas para os fazer passar. O resolvedor transversal e a cache por actor/escola/ano ainda exigem S4/S5.

## S4/S5 — contexto anual e host transversal

- A API de setup aceita ano_letivo_id além do parâmetro numérico legado, verifica a pertença à escola depois do guard de acesso e devolve actor autenticado, sessão e indicador de ano activo. Respostas privadas, no-store. Não altera os guards de identidade ou escritores SQL.
- Cache única existente com chave actor/tenant/sessão, deduplicação, TTL 10 s, máximo 24 entradas, invalidação de aliases e anos, rejeição de resposta fora de escopo ou anterior à invalidação. O default activo não é confundido com um ano explícito. Eventos auth actualizam epoch, incluindo refresh de token. Nenhuma consulta nova em navegação passiva; nenhum polling.
- Estado da escola selecciona o ano explícito e impede resolvedores de escrita no histórico. Hub de configuração inicial e wizard continuam intencionalmente no ano activo. Componentes de estado observam a invalidação; nenhum cache paralelo.
- ContextualResolution extraído para componente partilhado, com export de compatibilidade. OperationalResolutionHost no AppShell recebe códigos, verifica novamente o estado autorizado, selecciona finding existente no mesmo snapshot activo e abre o renderer canónico. Nenhum ID ou snapshot passado pelos CTAs. A Direção usa o host no Radar e Estado da escola; outros portais não ganham acesso implícito. Estado da escola embutido em modal mantém composição inline para não sobrepor overlays. Guard de edição de preços preserva alterações não guardadas.
- O host não dispara fetch ao montar; apenas ao pedir resolução ou tentar novamente. Ao guardar/fechar resolução com possível alteração, invalida cache e revalida a rota. Troca de actor/escola/ano/rota elimina apenas o diálogo anterior, sem remontar os restantes filhos do AppShell; não abre enquanto os overlays institucionais estiverem activos.
- Testes unitários acrescentados para identidade, dois anos, resposta após invalidação e selecção de finding activo. Ainda falta homologação HTTP real, testes de troca de área/perfis compostos e visual do novo host. V1 piloto limitado à Direção-Geral. Não ampliar autorização por rota; as permissões de cada escritor continuam server-side. S6 (sugestões ambient) não iniciado.
- Último CI do S3: 38 aprovados, 2 falhas full-schema de replay histórico, 17 ignorados. A frente actual continua draft e exige novos checks. Nenhuma migração SQL nova ou instalação nesta etapa.
