# Acesso académico integral — continuação da #662 / #667

Data: 2026-12-12
Branch: fix/pedagogical-interface-parity
Base inspeccionada: 58d371371d5e86557c6354925ecb149de156436e
Objectivo: o Director Pedagógico acede a todas as funções académicas através dos módulos e escritores canónicos do Director-Geral.

## Estado real

Não há paridade integral homologada. Este incremento não altera Supabase alojado, dados reais, memberships ou gates de produção. Não autoriza merge/deploy. A PR permanece draft.

A autoridade actual ainda divide o perfil em gates de domínio; os doze novos gates continuavam desligados nas três escolas activadas na consulta de catálogo deste trabalho. A navegação depende dessa autoridade. Não se deve confundir componentes disponíveis na branch com operações autorizadas em produção.

## Implementação deste incremento

- Novo candidato de autoridade com as 35 competências académicas, preservando identidade, sessão, rotação de senha, vínculo exacto, escola activa, tenant e suspensão. O master rollout continua obrigatório. Sem alias administrativo, gestão financeira, acessos ou configuração geral.
- O candidato de perfil completo recusa instalação sem os escritores e políticas de fila necessários e sem o contrato de documentos. A presença dos novos ficheiros não activa o perfil.
- Provas: o guard usa competências explícitas de autoria/distribuição; o modo de revisão restrita permanece quando não há autoria. O mutador existente mantém estados, CAS, conteúdo, cotação e auditoria, acrescentando ano activo, matriz, trimestre, polo e locks para o autor pedagógico.
- Distribuição de provas: uma implementação interna, com invoker para os perfis legados e uma projecção definer estreita para o perfil pedagógico. As tabelas de alunos e matrículas permanecem fechadas. Não há BI, NIF, contactos ou dados contratuais na projecção.
- Configurações de avaliação/frequência: o guard e o escritor existente consultam academic.settings.manage; mantêm as validações de sessão, modelo e componentes e a transacção existente.
- Fechos: API principal, sanidade e cockpit usam academic.close. O preflight e o executor partilham uma leitura paginada mínima de matrículas, sem consulta financeira.
- Fecho de período: conserva o contrato público invoker dos perfis legados e delega a execução pedagógica num escritor de escopo estreito. Mantém o calendário MED, janela de notas, frequência e auditoria.
- Escritores anuais existentes: as guardas de finalização calculada, geração de histórico, congelamento e cutover passam a reconhecer academic.close com escopo de escola/ano/turma/polo. O override administrativo de anulação/transferência e a reabertura genérica de snapshot não são concedidos.
- O executor trimestral termina após consolidar o período. A finalização de matrículas e o congelamento legal do histórico são exclusivos do percurso anual. Falhas na escrita do estado ou das etapas deixam de ser ignoradas.
- A sidebar passa a reconhecer também o caminho canónico de Sanidade Académica; reutiliza o workspace já existente.

## Comprovação local

- Suite integral web: 2.432 testes, 2.428 aprovados, zero falhas, quatro testes HTTP de recibos condicionados ao ambiente e ignorados.
- TypeScript incremental: exit 0.
- ESLint dirigido: zero erros.
- PG17 descartável: instalação e anti-replay dos escritores; recusa de fronteira de leitura indisponível; criação, edição, publicação e distribuição de provas; CAS e auditoria; preferências e validação de payload; recusa de escola/polo/ano/sessão indevidos; projecção nominal paginada com leitura directa bloqueada.
- PG17 de fechos: escopos, projecção mínima de matrículas, escritor canónico de período e auditoria, privacidade de contactos docentes, recusa de override administrativo, metadados depois do encerramento do ano e revogação.
- Os testes usam corpos reais dos escritores e doubles explícitos de sessão/polo/cálculo de frequência/MV/janela. Não equivalem a JWT real, cálculo oficial completo ou uma sessão alojada.
- As quatro funções anuais são compiladas e verificadas quanto a owner/ACL/security/defaults; a cadeia anual completa ainda não foi executada neste incremento.
- A proposta de políticas dos jobs não foi executada nem em PG17: aguarda a aprovação exigida pelo AGENTS.md.

## Bloqueio concreto de autorização

O catálogo instalado permite ao perfil pedagógico consultar jobs de fecho pelo papel legado, mas reserva INSERT/UPDATE e INSERT de etapas aos papéis administrativos. Abrir a API não resolve isso.

A proposta e6620000-0000-4000-8000-000000000001 acrescenta cinco políticas: três permissivas de escrita com competência/actor/escopo e duas restritivas de leitura por escopo. Inclui um trigger para impedir alteração do âmbito, saltos de estado, troca indevida do executor e replay de etapas mutantes concluídas. Mantém as políticas existentes, os guards de sessão e os ACLs. Não altera audit_logs, financeiro ou Storage.

O diff exacto está em agents/outputs/PENDING_APPROVAL.md e em docs/security/pedagogical-closure-queue-approval-e662.md. Não está instalado.

## Trabalho necessário para a paridade integral

- Aprovar e homologar as políticas da fila antes de activar o perfil integral.
- Reconciliar emissão, reprocessamento, cancelamento e descarga dos documentos académicos oficiais, incluindo certificados. O leitor de metadados actual não é autorização de emissão nem acesso ao Storage.
- Reconciliar a criação de eventos da agenda escolar; a página ainda está em leitura. Calendário de avaliações já deriva calendar.manage, mas necessita da homologação autenticada do percurso completo.
- Cobrir todos os destinos académicos ainda omitidos da sidebar: preparação/ocupação/classes, visão geral/arquivo académico, pendências pós-virada, reconciliação histórica, reclassificação de finalistas, virada anual, declarações, mensal escolar e configuração académica de calendário/oferta. Não os substituir por links que abram operações sem contrato autorizado.
- Validar a cadeia anual completa e os RPCs chamados pelos seus escritores, mantendo evidência documental e integridade.
- Executar GoTrue/PostgREST com JWTs reais para Director Pedagógico e perfis existentes; comprovar negativos financeiros, isolamento e revogação.
- Confirmar CI remoto do SHA publicado e só promover num release coordenado depois de cumprir a matriz.

O ficheiro pedagogical_full_academic_profile.sql é a definição proposta do cargo, não prova de que estes trabalhos estejam concluídos. A sua pré-condição de documentos permanece deliberadamente não satisfeita.
