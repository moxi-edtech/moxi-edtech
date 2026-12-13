# #662 — Contenção de escrita directa do Director Pedagógico

Incremento aprovado: a2f761e4-83a9-4c6d-b290-5d25e9037a81.
Base: cea23b2fcad1043ceae6362e51f4e24ffce03e1f.
Aprovação registada antes da aplicação: 215efa170.

## Alteração

O candidato `supabase/ops/candidates/pedagogical_direct_write_containment.sql`
adiciona quinze políticas RESTRICTIVE: INSERT, UPDATE e DELETE em planos_aula,
configuracoes_escola, configuracoes_pedagogicas, pautas_lote_jobs e pautas_lote_itens.
O DP não pode usar DML directo na escola restrita. Leitores, políticas permissivas,
grants, gates, competências e memberships existentes não são modificados.
Nos itens, a escola é resolvida pelo job pai; UPDATE testa estado antigo e novo
com USING e WITH CHECK. Os helpers existentes preservam a regra multi-vínculo.

SHA256 do SQL, idêntico ao diff aprovado:
`9ee4ab2a40a8e5cd66ca2ce76dacb17c4891bb1872830d0dd57003e4e0c2b306`.

## Verificação local

```sh
bash supabase/ops/tests/run_pedagogical_direct_write_containment.sh
```

O harness usa um cluster PG17 temporário, acessível apenas por socket Unix, e
remove somente o seu directório temporário ao terminar. Reutiliza os helpers
do predecessor com tabelas mínimas. Claims são simuladas por settings SQL;
não são sessões Supabase reais.

| Contrato exercitado | Resultado local |
|---|---|
| Quinze policies restritivas de authenticated; UPDATE com USING/WITH CHECK | Verificado |
| DP: INSERT negado, UPDATE/DELETE afectam zero linhas nas cinco tabelas | Verificado |
| Leituras académicas existentes | Preservadas nas fixtures |
| Profile administrativo com membership DP | Escrita negada |
| Profile DP após remoção do membership | Escrita continua negada |
| Alteração de escola/job para outro tenant | Negada pelas políticas combinadas |
| Director-Geral, professor e Secretaria | Acessos da fixture preservados |
| DP com vínculo administrativo legítimo noutra escola | Preservado nesse tenant |
| Papel de banco do worker | Acesso anterior preservado |
| Predecessor ausente e instalação duplicada | Falham sem substituir políticas |
| Bateria repetida após instalação duplicada falhada | Verificada |
| Comparação SQL/diff aprovado, bash -n e git diff --check | Verificados |

Fixtures permissivas demonstram que a nova camada não restringe os outros perfis;
não concedem acesso desses perfis no produto. Não substituem testes dos escritores
reais, triggers de auditoria, sessão viva ou worker Inngest completo.

## Catálogo consultado em 11/12/2026 (somente leitura)

Produção `wjtifcpxxxotsbmvbgoq` e homologação `hjmcxqchhqrjxdwrootk`:

- `is_pedagogical_principal()` MD5: `5323cbca75107d6bf43fe1992ac751a8`.
- `pedagogical_domain_restricted(uuid)` MD5: `f46dd0963cfb7a53bc19b87728ab3b95`.
- Cinco tabelas com RLS activo; policies novas ainda não instaladas.
- Produção mantém UPDATE de planos por tenant, configuração escolar ALL por profile
  e INSERT/UPDATE dos lotes por tenant/job, intersectados pelo guard de sessão viva.
- configuracoes_pedagogicas possui SELECT permissivo e guard de sessão;
  a protecção adicional aprovada não cria grants de escrita.

## Limites e próximos passos

O SQL permanece candidato fora do ledger. Nenhum banco remoto foi alterado.
Writers SECURITY DEFINER cujos owners ignoram RLS exigem autorização própria;
este incremento não corrige esses writers nem concede paridade pedagógica.

1. Homologar JWT real e Data API/RPC com fixtures: sessão revogada, senha temporária,
   gate off, concorrência, auditoria, regressão dos escritores e worker completo.
2. Reconciliar autoridade, guards, projecções e escritores dos domínios da #662;
   diffs RLS adicionais seguem o procedimento de aprovação.
3. Preparar a promoção incremental após homologação, sem replay histórico.

Metas existentes: listas p95 <=500ms; dashboards <200ms via derivados. Latências
não medidas; nenhuma alteração de dashboard/leitor foi feita neste incremento.

O scanner legado executou e emitiu seis entradas LOW/VALIDATED, sem CRITICAL/HIGH.
O formato não corresponde ao contrato 2.0.0 e não cobre este candidato; não autoriza
PASS global, merge ou deploy. WARNs DP662-HOSTED e DP662-SCAN registados na #662.
