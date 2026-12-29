# Cadastro inteligente de Angola — fase 1

Estado: candidato, sem activação e sem consulta real. Base: main consultada em 22/12/2026.
 
## Fluxo existente (evidência de código)
- `apps/web/src/app/super-admin/escolas/nova/page.tsx`: formulário controlado, valida NIF de 9–10 dígitos e envia para `/api/escolas/create`.
- `apps/web/src/app/api/escolas/create/route.ts`: valida sessão, perfil e RPC `check_super_admin_role`, usa `createSchoolCore` e finalização existente. Não substituir escritor.
- `apps/web/src/components/onboarding/SchoolIntakeForm.tsx` e `apps/web/src/lib/crm/school-intake.ts`: recolha de identidade institucional em fluxo de onboarding distinto. Não expor lookup a portal público/links de onboarding nesta fase.
- `apps/web/src/app/escola/[id]/(portal)/admin/configuracoes/identidade/page.tsx`: nome e NIF oficiais são read-only. Preservar autoridade.
- `apps/web/src/lib/aluno/documento-identificacao.ts` mascara documento na listagem; README separa cadastro de aluno e matrícula.
- `scripts/territorial/SOURCE.md` e `apps/web/src/lib/documentos/territorialMunicipalities.ts`: catálogo existente de 21 províncias / 326 municípios. Utilizar catálogo canónico em seletores; não criar API ou catálogo concorrente. Designações oficiais não certificadas ainda.

## NIF: primeira entrega
Adaptador isolado `apps/web/src/lib/server/nifao.ts`, sem dependências novas e não ligado a HTTP/UI. Filtra apenas pessoas colectivas, valida correspondência NIF, limita campos da resposta, distingue fonte guardada, indisponibilidade e quota, rejeita redirects, não retenta, não persiste. Limite de tempo de 3,5s por omissão. Não envia pedidos sem flag/credencial explícitas. Não há credenciais, activação ou serviço adicional.
 
Fontes: https://nif.ao/pt/api/documentacao/ e https://nif.ao/pt/api/termos/. Provedor privado, sem SLA, sujeito a aprovação, quota, atribuição visível em ecrã/documento e restrições de revenda/extração. Obter autorização expressa para uso no KLASSE multi-tenant e persistência de campos antes da integração efectiva. Não usar para BI/pessoa singular, terceiros sem finalidade ou consultas em massa.

## Próximo delta (bloqueado até condições confirmadas)
1. Confirmar aprovação do uso, quota e chave de sandbox (secret do Worker existente, nunca NEXT_PUBLIC).
2. Rota POST privada do Super Admin, no-store, corpo pequeno, verificar sessão e perfil + RPC vigente; aplicar limite distribuído por actor e global antes do provider; sem service role, sem RLS nova. Não usar contador em memória como quota global. Bloquear se limitador indisponível. Não colocar NIF em URL do KLASSE ou telemetria.
3. No cadastro de nova escola, botão Consultar NIF, desabilitado durante leitura, cancelar/descartar resposta obsoleta se NIF mudar. Apresentar nome fiscal e origem/data, atribuição Dados: NIF.AO visível; distinguir dados guardados de consulta recente e estado fiscal de licenciamento escolar. Aplicar apenas após confirmação expressa e manter edição manual, sem mexer no escritor.
4. Cobrir teste negativo não autenticado/papel escolar, utilizador revogado, quota em concorrência, payload inválido, stale response, fallback offline, 404/429/503, mobile e desktop. Provar nenhum acesso ao provedor antes da autorização. Homologar sandbox antes de activação.
 
## OCR de BI: fase 2
Inventariar os componentes do cadastro de aluno, funcionário e encarregado e reutilizar escritor canónico. Prova com documentos sintéticos, leitura preferencial no dispositivo e carregamento tardio se OCR local for viável em Safari 15/iPhone antigo. Revisão de campos antes de persistir; não alegar verificação de identidade a partir de OCR. Sem biometria, sem pesquisa de cidadãos pelo BI em serviço de proveniência incerta. Se fornecedor externo necessário, validar finalidade, minimização, contrato, retenção, transferência e custo antes de enviar qualquer imagem. Alternativa: entrada manual sempre disponível.

## Evidência / rollout
- Testes isolados executados com Node 24: `node --test apps/web/tests/unit/nifao.spec.ts` — 6/6 com fetch simulado (não foi enviada informação real).
- Clone de repositório via CLI falhou por cadeia TLS do ambiente; leitura/commit via GitHub. Sem typecheck integral, CI, browser, RLS ou teste de sandbox comprovado.
- Alterações apenas do adaptador/teste/documentação. Sem rotas, sem alterações de DB, sem mudança de fluxo, sem custo de execução actual. Uma chamada externa no futuro por acção explícita, sem polling ou dependência para cadastro. Sem merge/deploy.
