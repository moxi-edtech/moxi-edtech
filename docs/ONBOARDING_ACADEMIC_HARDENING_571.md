# Onboarding académico — PR #571

## Diagnóstico
- 23514: o escritor da sessão enviava `trimestral`; o PostgreSQL 17 exige `trimestre` ou `semestre`.
- 42501: a API de avaliação escrevia directamente em `configuracoes_pedagogicas`, que tem apenas política SELECT. As outras preferências já tinham sido gravadas.
- O preço geral usa chave única com dois campos NULL; o upsert antigo não deduplica. Em produção há dois grupos históricos duplicados, não alterados. A escola afectada não tinha preço geral para 2026 na auditoria.
- A finalização aceitava leitura da escola como autorização, fazia gravações financeiras antes de validar o ano e ignorava erros; a atribuição docente legada comparava nomes com nomes de disciplinas.

## Contrato candidato
1. Preservar a fonte oficial do calendário e respeitar os perfis de oferta; não recriar trimestres históricos.
2. A RPC `klasse_save_academic_preferences_v1` grava avaliação, frequência, política e modelo seleccionado numa transacção; sessão efectiva, tenant e vínculo/perfil autorizado, sem grant de escrita directa na configuração pedagógica. Ausência de opção RAA preserva valor existente.
3. Currículo/turmas usam os RPCs existentes e chaves estáveis derivadas do plano.
4. A RPC `klasse_onboarding_finance_v1` usa service role exclusivamente, depois da autorização explícita da rota, serializa o onboarding da escola, preserva penalidades e rejeita duplicidade histórica ambígua; não é uma correcção global dos restantes escritores de preço.
5. Operações de horários limitadas ao ano lectivo alvo; não inferir professor pelo nome; as pendências de horários não significam sucesso de publicação.

## Evidência e rollout
Em `klasse-homologacao` (PG17), migrations geradas pelo MCP e aplicadas: `20261207023345_academic_preferences_atomic_v1` e `20261207023615_onboarding_finance_atomic_v1`. Conteúdo versionado a partir dos candidatos. Validação incremental, não replay histórico (há versões futuras anteriores na história do repositório; ordenar dependências antes de qualquer replay limpo).
Fixtures transaccionais sintéticas com ROLLBACK: save autorizado, preservação de política omitida, acesso entre tenants negado, modelo inválido sem perda de estado, repetição do preço geral sem duplicação e rollback por classe inválida. Grants: anon não executa nenhuma RPC; authenticated executa apenas preferências; service role executa financeiro. Nenhuma fixture persistida intencionalmente.
Pendente: CI do HEAD, homologação HTTP de todas as etapas e papéis, concorrência ponta a ponta, idempotência da instalação curricular e geração, migrações incrementais em produção antes do deploy. A finalização continua a coordenar múltiplas transacções canónicas, não é uma transacção global. Não houve alteração de dados ou schema de produção nesta rodada. O endpoint opcional de atribuição docente automática fora da finalização ainda requer revisão.
