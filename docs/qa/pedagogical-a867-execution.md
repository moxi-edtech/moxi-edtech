# Execução da aprovação a867
Aprovação recebida: APPROVE: a8670000-0000-4000-8000-000000000001.
Registo Git: 89b634820.
SHA256 do candidato aprovado: 042d688ade163a0e6d00a69ed74f39ba394c0c3bec9a393cfa3cc9ede4828027.
O diff original permanece inalterado em PENDING_APPROVAL_a8670000-0000-4000-8000-000000000001.md.

## Correcções mecânicas da atestação
O teste real do candidato recusou a transacção. Corrigiram-se dois pontos de representação, sem mudar qualquer predicado, papel, comando ou âmbito das políticas aprovadas:
- Deparse das expressões com search_path vazio, igual ao da função que valida os fingerprints.
- Comparação IS NOT DISTINCT FROM para polqual NULL da política INSERT, que por definição não tem USING.

## Validação descartável
PostgreSQL 17: leitura de ZIP/manifest/PDF registados, negação de ficheiros não registados e de outra escola, seis barreiras de PII preservadas, INSERT/UPDATE/DELETE de Storage bloqueados, agenda por polo/sessão, detecção de alteração de política e regressão do actor legado passaram.
Foi acrescentado teste HTTP de GoTrue/PostgREST/Storage com bytes sintéticos, checksum, escrita negada, criação de URL assinada e revogação. Apenas os resultados verdes desse teste constituem prova de Storage HTTP.

## Preflight de homologação
Projecto hjmcxqchhqrjxdwrootk: buckets privados presentes e escritores canónicos anteriores compatíveis.
Ausentes: classe_private.pedagogical_read_boundary_ready, metadados mínimos de lotes, os seis fences de PII e o fence ALL anterior do Storage, contratos novos de documentos e agenda.
O candidato aprovado não pode passar o preflight neste estado. Nenhuma migração hosted foi aplicada. Não se alargou a aprovação para instalar políticas anteriores ausentes; os testes não alteram dados reais.
