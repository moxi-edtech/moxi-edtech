# KLASSE ID — suspensão apenas da função docente

14/12/2026. PR #550, dependência da autonomia escolar #689. Candidatos incrementais, ainda não instalados. A branch estava 376 commits atrás da main na auditoria; reconciliar antes da promoção.

## Contrato

- Suspender a função Professor é revogar apenas a atribuição `teacher` com o escritor `klasse_identity_change` existente, operação idempotente, delegação exacta e motivo. Não chamar o lifecycle do vínculo completo.
- Secretaria, outras funções e vínculos noutras escolas continuam válidos na mesma sessão. Direcção de turma é uma atribuição separada, que não deve ser retirada implicitamente.
- Reatribuir exige uma nova concessão explícita; não restaurar snapshots, não apagar histórico. Não alterar a senha, o banimento Auth ou as atribuições académicas.
- O bloqueio é uma negação complementar, não uma nova concessão de autoridade. A capacidade composta permanece shadow: não afirmar que o modelo legado passa a conceder todos os acessos de um professor com papel principal Secretaria.

## Candidatos

1. identity_legacy_role_revocation.sql: aplica o histórico da função ao filtro legado de professor; preserva as alternativas administrativas e a fence de vínculo.
2. identity_teaching_policy_cutover.sql: três políticas SELECT directas (calendário de avaliações, conclusões de pautas, perfis anuais MED); preserva ramos autónomos de alunos/encarregados e direcção de turma.
3. identity_teaching_rpc_cutover.sql: dez rotinas, incluindo autorização de notas, leitores docentes, iniciar/finalizar aulas, exact roles RAA e provas. A frequência já verifica o helper legado no ramo docente.
4. Testes sintéticos PG17 e GoTrue/JWT: revogação só de professor, mesma sessão e Secretaria mantidas, outra escola preservada, retry e isolamento. CI acrescentado, resultados finais pendentes.

## Evidência e limites

Inspecção read-only do catálogo de produção: 1.488 políticas public/storage, 52 referências directas a escola_users e 18 a profiles (podem sobrepor-se). 34 políticas têm referências lexicais a professor/teacher/docência; nem toda referência é uma concessão ou bypass. As três políticas directas tinham hashes iguais em homologação. Instalação transaccional conjunta do core, fences e candidatos em homologação retornou 3 políticas adaptadas, 10 rotinas adaptadas, EXECUTE autenticado=true, anon=false; ROLLBACK. Isto demonstra compatibilidade de instalação, não paridade funcional dos escritores.

NO-GO: completar as políticas mistas de actividades pedagógicas e diário familiar (incluem ramos de autoria/aluno e SELECT anon), consumidores indirectos, demais RPCs, rotas, Storage/Realtime, e testes de concorrência de escritas em voo. Inventariar e reconciliar atribuições existentes, incluindo professores cujo papel principal é Secretaria, antes de qualquer enforcement. Não activar o shadow como autorização. Exigir teste de cada ramo de negócio com JWT real, não apenas teste sintético do helper. Acrescentar operação UI por função, não oferecer suspensão da conta como substituto. Não alterar migrações históricas nem instalar em produção sem revisão do conjunto e CI integral.
