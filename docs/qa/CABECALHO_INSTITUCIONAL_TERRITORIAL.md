# Cabeçalho institucional territorial
Branch independente da #788. Estado: implementação incremental, sem certificação territorial completa.

## Fonte e contrato
- Reconciliar localização recolhida em onboarding_requests com identidade institucional persistida da escola. Não inferir da morada ou naturalidade do aluno.
- Catálogo oficial versionado: Lei 14/24 e Lei 8/25; validar nomes, códigos, relação município/província e designações de órgãos nos diplomas respectivos. Não assumir artigo gramatical por regex.
- Resolver linhas por tutela comprovada e tipo documental. Ausência de localização não autoriza inventar tutela; documentos oficiais devem preservar snapshot e política de emissão.
- Um resolvedor puro, adaptadores React PDF, HTML React e HTML provas; sem chamadas externas durante renderização.
- Preservar RLS, não introduzir service_role. Auditar acesso privilegiado existente em loadInstitution.ts antes de substituir.

## Pontos de integração
P0: lib/provas/branding.ts (quarterlyInstitutionLines), lib/provas/loadInstitution.ts, lib/provas/print.ts; templates/pdf/ministerio/{MiniPautaV2,PautaTrimestralV1,PautaGeralV1,PautaAnualV1,CertificadoBatchV1}.tsx; lib/documentos/certificadoSnapshot.ts.
P1: app/secretaria/documentos/_print/PrintLetterhead.tsx e consumidores (frequência, ficha, cartão, comprovativo, boletim trimestral, documentos finais); DeclaracaoMatriculaV1, BoletimBatchV1, QuadroHorario, mapa de aproveitamento e validação pública. Não impor cabeçalho governamental a documentos internos/financeiros.
Entrada: lib/crm/school-intake.ts, SchoolIntakeForm, onboarding e dados institucionais; validar no servidor.

## Aceitação
Catálogo completo certificado (21 províncias, 326 municípios, confirmar versão legal), códigos estáveis, pares válidos, aliases explícitos, tutela comprovada, snapshots imutáveis, testes de nulos/acentos/nomes longos/isolamento, renderização real e CI. Reconciliar com #788 antes de merge. Sem migração ou deploy automático.


## Handoff técnico — 2026-12-19

Branch: feat/cabecalho-institucional-territorial. Manter independente da #788 (Muse).
Último incremento conhecido: 0a9b6d6. Sem merge/deploy comprovado.

### Estado real
- [x] Auditoria inicial e resolvedor puro de cabeçalho.
- [x] Catálogo parcial: 46 entradas declaradas (Luanda, Icolo e Bengo, Benguela).
- [x] Bloqueio de designação municipal não certificada.
- [x] Quatro testes unitários escritos; execução não comprovada.
- [ ] Catálogo nacional certificado; os códigos introduzidos NÃO têm evidência de validação linha a linha nesta entrega. Não assumir que estão correctos.
- [ ] Integração em provas e demais documentos.

### P0 — Fonte e integridade
- [ ] Obter anexo da Lei 8/25 de 16 de Setembro; verificar versão e confrontar com publicação oficial. Fonte candidata: https://www.angolex.com/paginas/leis/lei-sobre-a-codificacao-das-unidades-territoriais-8a-25a.html
- [ ] Extrair catálogo completo por script reproduzível; substituir dados parciais, não completar códigos por sequência inferida.
- [ ] Validar 21 províncias, 326 municípios, unicidade de códigos, relação município/província, nomes e aliases; registar fonte e versão.
- [ ] Certificar designações e preposições separadamente da codificação territorial. Não inferir tutela da escola pela localização.
- [ ] Definir política explícita para localização ausente, ambígua, histórica ou inválida; não emitir autoridade falsa.

### P0 — Integração e segurança
- [ ] Identificar fonte canónica da identidade institucional; não usar naturalidade do aluno ou onboarding CRM como autoridade definitiva.
- [ ] Rever loadInstitution.ts (leitura privilegiada existente); não ampliar service_role; garantir isolamento tenant e autorização.
- [ ] Adaptar provas/branding.ts (quarterlyInstitutionLines) e print.ts ao resolvedor; evitar duplicar nome da escola; manter escaping, CSP e composição A4.
- [ ] Preservar snapshots de documentos já emitidos; não reescrever histórico.
- [ ] Testar dados ausentes, nomes ambíguos, município de outra província, conteúdo malicioso e acesso cross-tenant.

### P1 — Demais consumidores
- [ ] MiniPautaV2, PautaTrimestralV1, PautaGeralV1, PautaAnualV1.
- [ ] PrintLetterhead e consumidores HTML; CertificadoBatchV1 e certificadoSnapshot (remover fallback para província do aluno).
- [ ] DeclaracaoMatriculaV1, BoletimBatchV1, QuadroHorario: aplicar apenas tutela pertinente ao documento, confirmar requisitos antes de alterar.

### Gate de entrega
- [ ] Executar testes unitários novos e provas-print, typecheck e regressões de impressão/browser.
- [ ] Homologar escola de Benguela e outra província, com sessões autenticadas e isolamento RLS.
- [ ] Reconciliar com main e alterações da #788 sem sobrescrever trabalho do Muse.
- [ ] Abrir PR com evidência dos testes e fontes. Merge/deploy somente após aprovação.

## Estado 2026-12-19 (P1 + reconciliação)
- Catálogo integral Lei 8/25 transcrito/validado: 21 províncias, 326 municípios, códigos únicos (branch feat/catalogo-territorial-angola, PR #792 draft).
- Resolver único ligado ao contrato comum de cabeçalho da #788 (PR #793 draft, empilhada sobre a #788): mini-pautas, pautas trimestral/geral/anual, boletins, certificados, declarações, horários, mapa, lista nominal, PrintLetterhead. Tutela provincial só com província validada e preposição canónica; município fail-closed até designações certificadas; geografia inválida/ausente omite a linha. Local de emissão do certificado só institucional validado (sem província do aluno, sem capital por omissão).
- Reconciliação: #788 actualizada com a main; #792/#793 actualizadas com as bases. Sem merge/deploy/SQL/RLS.
- Bloqueios: designações municipais por certificar vs Diário da República; `escolas` sem província canónica (decisão/SQL do proprietário); workflow territorial 403; homologação autenticada por executar.

## Estado 2026-12-19 (centrado + território canónico)
- #792 catálogo mergeada na main (`ffb741c`, deploy/health ok). Merges #788/#793 em hold por decisão do proprietário: cabeçalho estava alinhado à esquerda.
- Cabeçalho institucional **centrado** em todos os geradores (React-PDF, pdf-lib `documentTemplate`/`nominalA4`, PrintLetterhead, plano de aula): logótipo centrado acima, República de Angola, Ministério da Educação, Governo Provincial (província validada), Administração Municipal (só designação registada, fail-closed), escola, título e contexto centrados; natureza discreta centrada; compacto de continuação centrado.
- Território canónico na escola: códigos Lei 8/25 `escolas.provincia_codigo/municipio_codigo` (+ onboarding), candidato SQL `supabase/ops/candidates/escola_territorio_canonico_v1.sql` (sha256 `ddce29fd…0bf`), **não aplicado**. Checks de catálogo e par município/província também na base de dados; RLS sem alteração.
- Configuração em Configurações → Identidade → Localização: província (21) → município (326 filtrado), pré-visualização exacta das linhas do cabeçalho, confirmação ao alterar território registado (também exigida na API). Onboarding captura códigos do catálogo, sem «Luanda» por omissão.
- Leitores: pauta docente, pauta geral, boletim em lote, certificado, lista nominal e provas lêem os códigos da escola (probe fail-closed pré-SQL); onboarding é só transição nas provas até ao backfill. Naturalidade do aluno nunca é localização institucional.
- Backfill evidência (produção, leitura 2026-12-19): só Colégio Zinga tem onboarding com geografia (Benguela/Benguela `AOBLA16/AOBLA1601`, em_configuracao); restantes 7 escolas sem pedido — configuram na Identidade, nada inventado.
- Pendente: aplicar candidato (homologação → produção) e backfill por ordem do proprietário; designações municipais por certificar; pendência Assist/Estado para localização em falta depende de código de diagnóstico canónico do Core (não criado aqui); homologação autenticada/visual com sessão real.
