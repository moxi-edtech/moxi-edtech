# Handoff — Módulo fiscal (PR #985) para o Codex e o Dot

> **Estado histórico, não instrução vigente.** Em 31/12 às 23:12 UTC, #985 foi integrada e publicada com fiscal desligado e apenas dois SQL operacionais aplicados. Consultar o [handoff vigente e backlog](FISCAL_MODULE_HANDOFF_2026-12-31.md) antes de agir. O conteúdo anterior permanece abaixo como registo.

**Actualização:** 2026-12-31 (UTC) · **Branch:** `claude/fiscal-module-completion` · **Revisão original:** `1576a7535`

**NO-GO para merge e produção.** O SQL do módulo está só em homologação. A aplicação ainda não foi publicada lá. Só o fornecedor simulado pode emitir.

O Dot assumiu esta frente. Os dois achados abaixo foram corrigidos no ramo reconciliado com a main `131a4540`. CI e homologação autenticada ainda são condições de aceitação. Um só escritor de cada vez no ramo.

Referência completa: [`fiscal-module-completion.md`](../fiscal/operacao/fiscal-module-completion.md). Confirmar o estado real antes de agir: este documento envelhece.

## Autorizações do dono

| Acção | Estado |
|---|---|
| Instalar o SQL fiscal em homologação e testar lá | Autorizada e feita |
| Abrir o PR e marcá-lo como pronto para revisão | Autorizada e feita |
| Retirar `SUPABASE_SERVICE_ROLE_KEY` da aplicação de homologação | **Pedida, sem resposta** |
| Ligar as opções fiscais em homologação | **Pedida, sem resposta** |
| Publicar este ramo por cima da versão que lá está | A publicação foi aceite; **substituir o teste em curso ficou sem resposta** |
| Preparar a escola Alfa e uma conta sintética de Super Admin | **Pedida, sem resposta** |
| Merge, qualquer escrita em produção, activação fiscal | **Não autorizada** |

Este documento não autoriza nada. O PR saiu de rascunho só porque o workflow de homologação o exige.

## Para o Codex

### 1. Corrigir antes de publicar

Os achados originais são da revisão automática. Correções em 31/12:

- P1: verificação de contrato de venda por leitura limitada a zero linhas e à escola; sem contrato, HTTP 503 em vez de executar escritor antigo. PGRST202 também falha fechado. Apenas a nova assinatura pode gravar.
- P2: a resposta de recusa sem escrita deve ser explícita, ligada à chave e pertencer à primeira tentativa. Respostas ambíguas ou rejeições após uma tentativa ambígua mantêm a chave. A venda avulsa tem a mesma protecção, inclusive se o utilizador mudar o carrinho.
- Testes: unidade da política de recuperação (2/2 local); a suite PG17 inclui as respostas dos handlers reais, contagem de pagamentos/reservas, janela de propina, stock e repetição. Validação integrada ainda pendente.

- **P1 — venda de artigos sem o SQL novo.** `apps/web/src/app/api/financeiro/itens/venda/route.ts` chama a nova assinatura de `registrar_venda_avulsa`, que só existe em `supabase/ops/candidates/financeiro_venda_itens.sql`. Em produção, ou em qualquer base montada pelas migrações, a venda daria erro 500 mesmo com o fiscal desligado. O ecrã está fora da navegação, mas a rota existe. É o principal impedimento técnico ao merge. O SQL e a aplicação têm de entrar juntos: ou o candidato passa a migração autorizada, ou a rota fica fechada até lá. Não acrescentar um segundo escritor.
- **P2 — carrinho fiscal preso após recusa.** Em `BalcaoAtendimento.tsx` (`checkoutRequestRef`), uma recusa anterior ao pagamento deixa a chave guardada, e corrigir o carrinho ou mudar de aluno é recusado até recarregar a página. Libertar só quando for certo que nada foi gravado. Resposta perdida ou erro ambíguo tem de manter a mesma chave, para não cobrar duas vezes.

### 2. Actualizar o ramo

A main avançou até `131a4540` (#1004); 71 commits reconciliados sem conflitos. Repetir toda a validação no SHA exacto do novo ramo.

### 3. Publicar em homologação (só com o «sim» do dono)

1. Todos os checks do SHA exacto verdes. O workflow recusa rascunhos, SHA antigo e checks por concluir. Novo commit obriga a repetir tudo. A bateria completa ainda corria quando isto foi escrito.
2. **Chave de serviço.** A versão activa, `032f26eb`, foi publicada pelo painel às 19:22 UTC de 2026-12-30 com `SUPABASE_SERVICE_ROLE_KEY`. O script recusa publicar com ela. Pode haver um teste em curso: confirmar com o dono antes de a retirar. Não enfraquecer essa protecção do script.
3. **Opções.** Pôr `FISCAL_ADMIN_SANDBOX=1`, `FISCAL_PORTAL_SANDBOX=1` e `FISCAL_ACQUIRER_SANDBOX=1` só em `klasse-app-homologacao`, antes de correr o workflow, que exige as mesmas variáveis antes e depois. A compilação Vite do alvo exacto de QA com o URL Supabase de QA inclui o botão do adquirente (variável pública por omissão só neste alvo); em produção/local não muda. A API continua a exigir a opção de runtime e a subscrição de teste.
4. Correr `cloudflare-homologacao.yml` a partir de `main`, com `pull_request=985` e o SHA completo.
5. **Worker.** Não ligar `FISCAL_PROVIDER_WORKER_SANDBOX`: a aplicação de homologação não tem ligação à base (`DB_URL`) nem chaves do Inngest. A emissão simulada faz-se por SQL como `service_role`, com `fiscal_provider_claim_sandbox` e `fiscal_provider_complete_sandbox`. O worker da aplicação fica por testar.

### 4. Não fazer

- Repetir a instalação do SQL em homologação, ou usar `db push`. As versões `20280326000100`–`000400` já lá existem com outro conteúdo.
- Reaplicar a função do livro-razão de `20260510000011`: perde a correcção dos estornos que está em produção.
- Mencionar «plug» ou «fiscal activo» às escolas ou nos documentos.
- Criar cron, fornecedor por omissão, troca automática de fornecedor ou PDF que substitua o oficial.

## Para o Dot

### Preparação (depois da publicação e com o «sim» do dono)

Base `klasse-homologacao`, só dados sintéticos. Não há hoje nenhum Super Admin, empresa fiscal, regra de imposto nem artigo. É preciso criar:

- uma conta sintética com `profiles.role = 'super_admin'`;
- uma empresa fiscal `[TESTE]` ligada à escola Alfa. **Beta fica sem módulo**, como controlo;
- um artigo `[TESTE]` com stock e um serviço no catálogo.

Ligação simulada, subscrição e regras criam-se **pelo ecrã**, em Saúde → Fiscal: faz parte do teste. As taxas são fictícias. Registar o que se criou e retirar no fim o papel de Super Admin e a subscrição.

### Percurso a testar com login real

| # | Caso | Esperado |
|---|---|---|
| 1 | Pagamento em Beta, e em Alfa antes de subscrever | Pagamento e recibo iguais aos de hoje; nenhum pedido fiscal |
| 2 | Super Admin cria, testa e activa a ligação e a subscrição | Estado correcto após recarregar; motivo e actor no histórico |
| 3 | Propina em Alfa sem regra de imposto | Pagamento conclui-se; documento retido por `TAX_RULE_MISSING` |
| 4 | Publicar a regra e libertar o retido | Um só pedido; repetir o clique não cria outro |
| 5 | Venda de 1 140 Kz com IVA de 14% (abrir o endereço; o ecrã está fora do menu) | 1 000 + 140; stock desce uma vez, mesmo com repetição |
| 6 | Certificado ou declaração paga | Pedido com o serviço do catálogo, não com texto do ecrã |
| 7 | Carrinho com adquirente recusado; depois corrigido | Paga sem recarregar a página (achado P2) |
| 8 | Estorno antes da emissão | Pedido cancelado; sem nota de crédito |
| 9 | Estorno depois da emissão simulada | Uma só nota de crédito, ligada ao original |
| 10 | Portal do aluno e do encarregado | Vê os seus documentos marcados como simulados; não vê nome nem NIF do adquirente |
| 11 | Outro aluno, outra escola, secretaria no painel fiscal | Recusado |
| 12 | Recibo impresso, em modo claro e escuro | Referência fiscal legível; sem mencionar «plug» |
| 13 | Suspender a subscrição | Param os novos pedidos; histórico e notas de crédito continuam |
| 14 | Dois operadores em simultâneo no mesmo aluno | Sem pagamento nem pedido duplicado |
| 15 | Relatório do período | Documentados + pendentes + retidos + falhados + sem cobertura + liquidados de novo = total dos pagamentos |

## Já verificado

- **Base de homologação**, em transacção desfeita: casos 1, 3, 4, 5, 8, 9, 13 e 15, os acessos do 10 e parte do 11, por SQL. Não provam os ecrãs.
- **Local:** 85/85 testes fiscais e verificações em PostgreSQL 17, antes de juntar a `main`. Depois: typecheck web, regra das cores e testes do recibo.
- **CI em rascunho:** só a regra das cores falhou, corrigida em `1576a7535`.
- **Tempo por venda, uma sessão:** 6,53 ms sem o módulo, 7,44 ms com ele. Não mede carga simultânea.

## Bloqueios para produção

Fornecedor certificado e contrato, credenciais, taxas e isenções validadas por especialista, data de corte para escolas que já emitem, preço do módulo e autorização explícita. O PR #469 está contido neste ramo e continua aberto em rascunho; decidir o que lhe fazer.

## Fora deste PR

O acerto do livro-razão (#983) já está em produção e verificado. Ficam excepções pequenas em Curtume e na Escola KLASSE, descritas em «Estornos no livro-razão» do documento de referência. Precisam de decisão das escolas; não corrigir por SQL sem autorização.
