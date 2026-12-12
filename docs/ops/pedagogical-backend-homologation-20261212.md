# KLASSE — Reconciliação e homologação dos contratos pedagógicos
Data: 2026-12-12
Branch: `fix/pedagogical-interface-parity`
PR: [#665](https://github.com/moxi-edtech/moxi-edtech/pull/665)
Base reconciliada: `30e429ce155744740e6f0701b2174c8c1b9b62c1`
SHA das verificações abaixo: `483cc50fe943535d7a101ad6e2e4ff2adc6300fb`
Estado de publicação dos novos domínios: **NO_GO**.

Este documento complementa o relatório inicial do frontend. A branch foi publicada e reconciliada com main, sem conflitos. As afirmações sobre o catálogo referem-se à consulta de 2026-12-12 10:20 UTC; não descrevem alterações executadas no Supabase. A PR continua em draft. O contrato global de engenharia não foi reclassificado como PASS.

## Verificação executada

- Suite completa local e no [CI de consolidação](https://github.com/moxi-edtech/moxi-edtech/actions/runs/48962332726): 2.423 testes, 2.419 aprovados, zero falhas, quatro testes de recibos condicionados a um servidor HTTP.
- TypeScript local sem erros; regressões de currículo, atribuições, impressão, isolamento e configurações verificadas.
- [PostgreSQL 17 no CI](https://github.com/moxi-edtech/moxi-edtech/actions/runs/48962332726): operações canónicas, scopes, RLS restritiva, transições dos planos, publicação de calendário, atomicidade e decisões concorrentes aprovadas. Fixture reduzida, sessões de role SQL; não é evidência de JWT.
- Leitor de turmas executado localmente em PostgreSQL 17 descartável: projecção, sessão, actor, tenant, polo e ano; sem dados de clientes.
- [HTTP autenticado](https://github.com/moxi-edtech/moxi-edtech/actions/runs/48962332501): GoTrue real, login com password gerada, JWT assinado e PostgREST num Supabase descartável. Autoridade institucional, isolamento entre escolas, revogação, suspensão/reactivação, negação financeira e administrativa ao DP e provisionamento aprovados. As confirmações de entrega de email/WhatsApp são simuladas.
- Testes de apresentação mantêm os componentes reais com APIs fictícias; a sua aprovação não comprova os escritores alojados.
- O guard incremental de tema identificou sobreposições brancas no drawer extraído. A continuação desta entrega usa a cor corrente do cabeçalho, preservando o fundo institucional nos dois perfis e removendo a excepção temporária. Consultar os [checks do head actual](https://github.com/moxi-edtech/moxi-edtech/pull/665/checks) para o resultado após essa correcção.

## Catálogo instalado

Inspecção apenas de leitura em `klasse-homologacao` e produção. O [snapshot JSON](pedagogical-backend-homologation-20261212.json) contém versões, assinaturas, ACLs, hashes dos corpos, guards e a consulta reproduzível de catálogo; não contém chaves, sessões ou dados pessoais.

| Contrato | Homologação | Produção | Consequência |
| --- | --- | --- | --- |
| `pautas_lote_jobs.ano_letivo_id` | UUID presente | UUID presente | O antigo impedimento por coluna ausente não se confirma no catálogo actual. |
| Gates dos 12 novos domínios | Zero escolas activadas em cada gate | Zero escolas activadas em cada gate | Não há paridade operacional alojada para esses domínios. |
| `klasse_pedagogical_students_page_v1` | Sem EXECUTE para authenticated | Sem EXECUTE para authenticated | O leitor privado não está operacional para utilizadores. |
| `klasse_pedagogical_teachers_page_v1` | Sem EXECUTE para authenticated | Sem EXECUTE para authenticated | O leitor privado não está operacional para utilizadores. |
| `klasse_pedagogical_backend_contract_v1` | Instalado; privacy/students/teachers fechados no corpo | Idêntico | Não basta conceder EXECUTE: falta a activação homologada do contrato de privacidade. |
| `pedagogical_private_raw_read_fence` e fronteira de artefactos | Ausentes | Seis políticas SELECT e uma de Storage presentes | Os ambientes diferem; homologação não representa a fronteira completa de produção. |
| `klasse_private.pedagogical_writer_capability` | Ausente | Ausente | O candidato dos escritores restantes não está instalado. |
| Carga lectiva e regimes de docência | Guards legados excluem diretor_pedagogico | Idêntico | O frontend pode compor o formulário; o escritor instalado continua a negar a operação ao DP. |

Os doze gates cobrem alunos, frequência, planos, fecho académico, relatórios, consulta e gestão de calendário, preferências pedagógicas, carga lectiva, regimes de docência, documentos académicos e autoria de provas.

Os grants SELECT de colunas pessoais continuam presentes para authenticated. Isso não prova exposição de linhas: é necessário avaliar a intersecção de RLS com um JWT do perfil. A política restritiva de produção foi confirmada no catálogo; não foi apresentada como teste autenticado alojado.

## Limite da homologação

O teste HTTP aprovado valida os contratos incrementais de identidade e a barreira financeira num esquema reduzido. Não carrega todo o catálogo alojado, nem os doze novos domínios. Não houve sessão autenticada de Director-Geral/Director Pedagógico num tenant alojado com esses domínios activados. Assim, **a homologação integral dos módulos reais continua bloqueada**.

Para a aprovação operacional são necessários, em ordem:

1. Alinhar a fronteira de privacidade de homologação e confirmar os consumidores de perfis, pautas e Storage com JWT real.
2. Homologar o candidato existente `pedagogical_remaining_domain_writers.sql`, verificando o seu preflight sobre o catálogo actual, sem replay histórico.
3. Validar a activação do contrato privado de leitura e os grants mínimos; conceder EXECUTE isoladamente não satisfaz o contrato.
4. Activar apenas um tenant sintético de homologação e testar os doze domínios com sessões reais dos dois perfis: operações autorizadas, negações, dados pessoais, escola/polo/ano, CAS e revogação.
5. Verificar emissão e download dos documentos oficiais, fechos e regressões de Secretaria/Financeiro antes de qualquer promoção.

Nenhuma migração, política, permissão, gate ou dado de cliente foi alterado nesta execução. Não foi executado merge da PR nem deploy; o workflow Cloudflare só permite deploy na main.
