# Arquivo académico — incremento f867 (2026-12-13)

- Worktree original preservado; candidato Storage corresponde exactamente ao diff aprovado f867. Sem replay nem aplicação hosted.
- Leitores purpose-bound: turmas paginadas, pautas/horários/frequência/currículo por escola, ano e turma, comparação académica por âmbito; sessão/capacidade/polo e atestação de privacidade obrigatórios, inclusive chamada directa às RPCs.
- PDF histórico por download autenticado com nova verificação Storage; mantém o contrato legado para os restantes perfis. Não abre assinatura, listagem nem escrita para o Pedagógico.
- Reutilização do hub; modo académico sem chamadas financeiras, atalhos nominais ou ligações de regularização/dossier ainda não homologadas. Não representa conclusão da reconciliação histórica, declarações ou finalistas.
- Contrato de capacidades reconcilia a allowlist de 7 com as 35 capacidades académicas da autoridade já proposta, preservando a identidade, tenant, ACL e assinatura. Revisar escopo e autorização deste incremento antes de aplicar em ambiente alojado; aprovação f867 cobre especificamente as políticas Storage.
- PostgreSQL 17 descartável: archive + privacy drift + tenant/year/polo + download/sign/list/upload/update/delete + legado PASS; calendário e revogação concorrente PASS. Testes unitários locais: 137 existentes e 3 regressões novas PASS. CI integral e TypeScript final a confirmar no novo HEAD; Storage fixture simula operações e sessão, não é teste JWT/HTTP real.
- Flag `KLASSE_PEDAGOGICAL_ARCHIVE_ENABLED` permanece desligada por omissão. Não activar antes de instalar e atestar a cadeia de privacidade e validar JWT real, object storage e regressões dos perfis. Nenhum merge/deploy.
