# Preparação explícita dos currículos QA Alfa/Beta

A alternativa à sessão de browser que falha por transporte é o workflow manual
**Homologação QA - preparar currículos sintéticos**. Executa exclusivamente na
main protegida, com environment `cloudflare-homologacao-qa`, input booleano
`prepare_curricula=true`, serializada com as promoções de homologação. Não é
deploy nem teste funcional da UI. Usar apenas mediante autorização da
preparação dos três currículos definidos.

O runner recebe o mesmo secret `KLASSE_QA_ACCOUNTS_JSON` já provisionado e a
variável pública do repositório `KLASSE_HOMOLOGACAO_PUBLIC_SUPABASE_KEY` (JWT anon
stage). Não recebe o token Cloudflare, Access secret, service role ou código da
PR. Autentica pelo endpoint oficial Supabase Auth de password grant do
projecto homologação `hjmcxqchhqrjxdwrootk`, usando somente as contas
`qa.alfa.admin_escola@classe.invalid` e
`qa.beta.admin_escola@classe.invalid`. Nenhum token é produzido localmente,
forjado, exportado ou registado.

Confirma a identidade devolvida pelo Auth e as claims do JWT emitido
(issuer, audience, role, sub, session_id, expiry), e valida com `/auth/v1/user`.
Segue preflight no PostgREST autenticado de profile, vínculo único K12 exacto
`admin_escola`, autoridade institucional viva própria, ausência de autoridade
na outra escola, escola e ano activo. Só depois de pré-validar ambos actores e
as três classes existentes habilita a única operação de escrita. Um actor sem
preflight não consegue chamar o writer.

| Escola | Ano ID | Preset | Classe |
|---|---|---|---|
| Alfa | 610d003e-3a7e-444e-a7b5-245fc8a8edad | esg_puniv_cej | 11ª Classe |
| Alfa | idem | esg_puniv_cch | 11ª Classe |
| Beta | fb45935f-5caf-4526-8ec4-ea987f48bd0d | tec_comunicacao_social | 12ª Classe |

A preflight verifica os IDs reais dos cursos e classes fixas, inclusive
ambiguidade entre key/code de curso. Chama somente
`public.curriculo_install_orchestrated(uuid,text,uuid,boolean,boolean,jsonb,jsonb,text)`
com `p_auto_publish=true`, `p_generate_turmas=false`, `p_custom_data=null`,
`p_advanced_config={"classes":[<classe fixa>]}` e chave
`qa-permanent-<preset>-v1`. Sem DML directo, sem replay, sem criar outrora turmas,
horários, atribuições, alunos, matrículas, oferta fora das fixtures ou activar
serviços. O próprio contrato canónico mantém autorização e invariantes.

Se currículo já publicado e matriz activa exactos forem encontrados, não
chama writer. Aceita sucesso ou código `CURRICULO_JA_PUBLICADO` **apenas**
com revalidação independente por escola/curso/classe/ano, estado publicado
único e matriz activa não vazia. Não reenvia automaticamente operação
interrompida; um futuro despacho autorizado começa pelo readback. Fecha cada
sessão criada usando logout **scope=local**, nunca revogação global ou
banimento. Falhas de sessão ou schema são FAIL.

A leitura de catálogo stage confirmou as três classes e cursos determinísticos,
os dois perfis/vínculos exactos admin_escola e as assinaturas do wrapper e seu
core privado. Antes da primeira execução, os respectivos currículos/matrizes
estavam a zero. O código não foi executado contra a base; onze testes locais
mockados cobrem contexto, identidade, payload, isolamento, ambiguidade,
resposta/readback e logout. Esta preparação não certifica matrícula, avaliação,
horário ou a cobertura funcional de #840/#789. Esses gates continuam na QA
autenticada da aplicação.
