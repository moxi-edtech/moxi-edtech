# #557 — homologação HTTP e cutover controlado

Estado: #554 integrada em main (`422d6574`), sem alterações runtime ou ledger de migrações. A #557 continua em draft. Não activar por CI verde apenas.

## Ambiente e inputs

- Projecto único de homologação: `hjmcxqchhqrjxdwrootk` (classe-homologação, PG17.12). Nunca usar o projecto produtivo. O teste recusa outro Supabase ou URL da aplicação não loopback.
- Baseline consultada: 0 alunos, matrículas, utilizadores e sessões; candidatos ausentes. Auth HTTP settings respondeu 200, email confirmado obrigatório; a CLI de gestão devolveu 403 para chave administrativa. Docker indisponível. Não alterar configurações Auth para contornar; provisionar contas por Auth Admin autorizado ou confirmar endereços de teste sob controlo da equipa. Nenhum segredo em Git, logs ou mensagens.
- Instalar conjuntamente os 20 candidatos já documentados na #554 em ambiente isolado e confirmar todos os gates ainda fechados. Registar baseline/versões e hash dos candidatos; não promover para produção nem fazer replay histórico.
- Preparar dois tenants sintéticos, alunos com nome começando por `HML557 `, profissão do encarregado com o mesmo prefixo, emissão do documento `2020-01-01`; contas de Secretaria A/B, professor, aluno e financeiro com memberships exactos e sessões reais. Usar o provisionamento existente. Não utilizar dados ou contas das escolas reais.
- Executar a aplicação da #557 localmente com as variáveis do Supabase exclusivamente de homologação; confirmar destino de Supabase/Auth antes de iniciar. Não utilizar Vercel preview que possa apontar para produção.
- Injectar por ambiente local seguro: `TEST_RECORDS_STAGING=1`, `TEST_RECORDS_SUPABASE_URL`, `TEST_RECORDS_BASE_URL`, `TEST_RECORDS_PUBLIC_KEY`, `TEST_RECORDS_SCHOOL_A_ID`, `TEST_RECORDS_SCHOOL_B_ID`, `TEST_RECORDS_STUDENT_A_ID`, `TEST_RECORDS_STUDENT_B_ID`, e pares `TEST_RECORDS_<SECRETARIA_A|SECRETARIA_B|PROFESSOR|ALUNO|FINANCEIRO>_EMAIL/PASSWORD`. Não imprimir credenciais. O script exige inputs (não usa skip para declarar aprovação).

## Teste de aceitação dos campos privados

```sh
cd apps/web
node tests/manual/student-records-cutover.http.mjs
```

Verifica login real GoTrue, JWT e cookies SSR, endpoints Next.js de leitura/edição, RLS/PostgREST com os cinco papéis, isolamento, cache, auditoria redigida, rollback de data inválida, revogação de sessão verdadeira. Restaura a profissão do encarregado sintético e encerra as sessões. O marcador `STUDENT_RECORDS_HTTP_ACCEPTANCE_PASSED` só é emitido quando todos os cenários terminam. Não é homologação completa do cutover por si só.

## Gates ainda obrigatórios antes do cutover

- Executar o teste acima e inspeccionar os resultados reais. Sem credenciais de homologação confirmadas, o gate permanece bloqueado.
- Executar fluxos HTTP reais de admissão (criação/edição/conversão), importação tradicional (upload/validar/revisão/backfill/importar/descartar), CRM e configuração de modelos (leitura/criação/alteração de default por curso e escola), professor/aluno e pautas; apenas fixtures. Confirmar regressão do comportamento instalado, idempotência, permissões e falha fechada. Reaproveitar testes e fluxos existentes; não inventar funcionalidades.
- Confirmar promoção incremental do schema efectivo, grants/RLS, consumidores legados, tipos e caches PostgREST. Manter flags de optativas/documental/profissional fechadas enquanto não homologadas. Registar rollback executável/compatível: não reverter apenas a aplicação se a revogação de colunas e os contratos de staging já tiverem sido instalados.
- Definir janela coordenada DB/web, bloquear escritores afectados durante transição sem dupla fonte, verificar versão de schema e readiness da aplicação, canários autenticados, restaurar serviço apenas após verificações. Sem autorização e evidência, não aplicar candidatos em produção nem integrar #557.
- #556 permanece isolada; nenhuma alteração às migrações financeiras históricas.

A evidência SQL anterior (20/20, 13/13, CI 29/30) permanece válida nos limites documentados, não substitui estas chamadas HTTP.
