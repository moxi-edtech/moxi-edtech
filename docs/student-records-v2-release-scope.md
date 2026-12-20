# Student Records & Admission V2 — escopo congelado

Decisão de 05-12-2026: preparar o produto genérico para o modelo escolar do Colégio Makuntima Zinga. Não importar alunos reais, reconciliar a planilha real, provisionar contas, executar migrações em produção ou publicar sem autorização distinta.

## Gate de cadastro e prontidão académica (#554)

- Novos campos cadastrais/civis, encarregado, proveniência/ingresso/repetência e processo individual: opcionais salvo obrigação do contrato académico, persistidos e lidos nos fluxos existentes, sem transformar declarações em decisões oficiais.
- Parser e escritores de cadastro existentes: homologação integral com dados sintéticos, idempotência, rollback, mapeamento explícito, preservação de dados e isolamento multi-tenant.
- Privacidade dos novos campos: grants/RLS, papéis e sessões efectivas, leituras/escritas e caches, testes de autorização A/B, professor, aluno, staff revogado. Não abrir gates de dados privados sem esta validação.
- Currículo: reutilizar matriz publicada/oferta/identidade e modelos existentes; escolha individual explícita de optativas e língua quando aplicável, UI da Secretaria, transferência segura, leitores e escritores de notas/frequência/progressão. Não frequentar não equivale a zero, falta ou reprovação. Preservar matrículas legadas e evidências oficiais.
- Técnico-profissional: herança por tipo, estágio/PAP/dependências, escritores e leitores canónicos, regularizar só instrumentos elegíveis, sem inventar normas. Não condicionar suporte genérico do modelo do Zinga à regularização histórica de outra escola que possa ficar isolada e desactivada.
- Portais: apresentação autorizada dos novos campos, currículo e resultados; paridade funcional com o motor existente. Manter correcções de elegibilidade nas pautas/boletins e a invalidação/refresh já existentes.
- Homologação incremental do esquema efectivo, dados exclusivamente sintéticos, autorização e regressões das superfícies alteradas, typecheck e CI do HEAD; sem replay financeiro histórico. Separar prontidão de cadastro de prontidão operacional das funcionalidades académicas: qualquer funcionalidade não homologada mantém-se desactivada. Não declarar produto pronto só por reduzir escopo.

## Fora do gate de cadastro

- Consolidação geral dos escritores documentais, autoridade job Inngest, reserva/versionamento e imutabilidade dos PDFs, concorrência de publicação, reemissão e homologação HTTP/Storage desse mecanismo: branch feat/document-publication-hardening-v1, PR draft dependente da #554.
- Versão global da fonte, granularidade por escola, contenção e optimização do refresh: backlog do hardening/performance; não introduzir a infraestrutura global candidata na #554. Não confundir com a invalidação necessária à elegibilidade.
- Importação real, limpeza de ficheiro do Zinga e provisionamento são operações posteriores e independentes.
- A separação não autoriza utilizar emissão oficial com escolhas individuais se os leitores não garantirem integridade. Gate curricular/documental deve permanecer fechado até regressões específicas e dependências serem reconciliadas; publicação de legado deve permanecer no mecanismo existente.

## Histórico e evidência

A revisão transversal 726486a1 foi preservada no histórico e isolada numa branch própria. O escopo #554 recupera a árvore funcional de cb8c4383, incluindo NF nas pautas, refresh existente, escolha curricular e transferência. As evidências anteriores continuam auditáveis em commits; resultados de CI de outro SHA não certificam esta revisão. Este documento prevalece sobre checklists antigos que incluam importação real ou hardening transversal como requisito de cadastro.

## Integração dormente — contrato de rollout (05-12-2026)

A revisão integral `a5a27c41` foi preservada em `feat/student-records-v2-web-cutover`. A #554 integra apenas candidatos SQL, fixtures de banco, CI e documentação: a árvore de `apps/` é idêntica à main de referência `902bb517`, e `supabase/migrations/` não é alterada. A mudança de fase foi necessária porque o importador, o leitor de snapshots, os modelos de avaliação e outros caminhos existentes já referenciam RPCs/colunas candidatas; uma flag apenas nas optativas não protege estes fluxos. Não duplicar implementações legadas nem activar por erro de RPC.

O CI desta fase mantém a suite web instalada e os contratos SQL candidatos; os testes web novos permanecem integralmente no cutover, junto do código que exercitam. O gate de integração dormente verifica a ausência de alterações no runtime e no ledger de migrações e restringe o diff aos candidatos, testes, documentação e dois workflows. A PR de cutover depende da #554 e conserva a implementação integral previamente testada, sem merge/deploy automático. Antes do cutover: reconciliar o schema efectivo, validar todos os caminhos autenticados HTTP com dados sintéticos (incluindo regressão de importação/modelos/admissão/pautas), garantir transição DB/web atómica ou janela controlada com rollback compatível; não activar flags/privacidade/documental sem os respectivos gates. A ordem incremental e a evidência anterior estão na descrição da #554. Não promover os candidatos isoladamente: revogações de coluna/staging exigem consumidores web compatíveis. A #556 continua uma frente separada de publicação documental.
