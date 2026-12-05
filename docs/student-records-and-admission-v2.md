# Registo integral do aluno — evolução V2

Estado: proposta técnica e implementação incremental; não autorizada para produção até homologação.
Origem: diagnóstico do ficheiro de alunos Makuntima Zinga 2026/2027 e consulta de metadados do PostgreSQL 17. Nenhuma informação pessoal do ficheiro deve entrar no Git, logs, fixtures ou relatórios de CI.

## Evidência e lacunas

A folha tem cabeçalhos na linha 4, 34 células de cabeçalho preenchidas (incluindo dois "Nº Aluno", com valores concordantes nos registos inspeccionados), 938 registos com classe atribuída e um registo adicional sem classe a reconciliar. A classe contém também a letra da turma (incluindo letras duplas). Existem três grupos de números de aluno repetidos e três grupos de BI repetidos. Datas podem estar em formato serial Excel; a coluna "Língua Estrangeira" tem quebra de linha. Não deduzir a semântica de campos com nomes ambíguos nem importar o registo sem classe automaticamente.

| Dados de origem | Destino / decisão |
|---|---|
| Nome, nascimento, sexo, BI, contacto, naturalidade, província, filiação | alunos: campos existentes |
| Nº Aluno | reconciliar com numero_processo/numero_processo_legado; preservar representação textual; Ordem/Nº Ordem2 não são identificadores |
| Encarregado, relação, contactos | encarregados + aluno_encarregados; confirmar as três colunas ambíguas; profissão opcional |
| Classe, curso, turno | resolver para a turma e currículo oficiais do tenant; nunca adivinhar curso ou criar estrutura sem revisão |
| Propina mensal, valor matrícula | comparar preçário/bolsas; não representam pagamentos |
| Escola proveniência, nesta classe, modo acesso, situação matrícula | percurso e matrícula por ano lectivo; confirmar enumerações com escola |
| Processo individual e observação | requisitos e pendências documentais, com estados e rastreabilidade; não confundir com documentos emitidos |
| Emissão/caducidade BI | metadados do documento de identidade; acesso restrito |
| Língua estrangeira, disciplina de opção | confirmar se escolha individual ou curricular; modelar por matrícula se necessário |
| Deficiências | confirmar dependências académicas e disciplinas em causa; não inferir condição de saúde |
| Autor | proveniência legada, nunca identidade do operador autenticado |
| Fotografias | opcional, Storage privado |

## Fonte canónica e paridade

O caminho de migração passa por apps/web/src/app/api/migracao/alunos/validar/route.ts, ../../utils.ts e importar_alunos_v4. A main já contém integração CRM canónica (supabase/migrations/20280114000000_crm_student_intake_canonical_import.sql) e protecções de identidade: preservar essas regras. O staging tem raw_data mas não colunas dedicadas para naturalidade, filiação, relação e outros atributos. A RPC de conversão de admissão referencia esses campos, a RPC de importação não os referencia directamente. Auditar funções completas e consumidores antes de alterar. Não substituir a resolução de identidade existente.

P0: leitura sem perda de colunas, cabeçalho multi-linha, datas Excel, números como texto, coordenada de linha original; rejeição de ambiguidades; contrato tipado para os campos já suportados; mapeamento e preview sem persistir informação ambígua; reconciliação de identidade por escola e paridade entre CRM, importação, secretaria e admissão. Validar staging atómico: a rota actual apaga e insere em lotes separados, o que exige protecção contra concorrência e falha parcial. Não confiar em escola_id, perfil ou valores de autorização vindos da planilha. A validação de ano lectivo explícito deve impedir divergências de linha.

P1: processo individual (requisitos por escola/nível, entrega, verificação, pendência, validade, histórico), percurso académico (proveniência, repetência, modo de ingresso, transferência), dependências externas (sem fabricar matrículas históricas) e optativas (impacto em pautas, notas, frequência, provas e cálculo de médias).

P2: contacto alternativo/emergência, profissão opcional e morada se finalidade definida. Minimizar recolha; nunca tornar informação não essencial obrigatória.

## Critérios de aceitação

- Fixtures sintéticas reproduzem cabeçalhos na linha 4, nomes duplicados, datas Excel, campos com vírgula/aspas/quebra de linha, turno e turma com letra dupla; nenhum dado real em testes.
- Não perder dados silenciosamente; preservar valor original e reportar ambiguidade com linha, sem expor PII em logs.
- Identidade e autorização validadas server-side; RLS e FKs por escola; testar escola A/B, professor sem permissão, utilizador revogado; nenhuma expansão de service role.
- Reexecução e chamadas concorrentes não duplicam aluno, encarregado ou matrícula; importação vazia/falha não destrói staging válido; conflitos não sobrescrevem cadastro automaticamente.
- Não criar recibos, pagamentos, bolsas ou cobranças indevidas; respeitar início financeiro e preçário canónico.
- Validar PostgreSQL 17 com migração incremental, sem replay histórico; typecheck, testes de unidade e integração, preview e fluxo autenticado em ambiente de teste.
- Manter UI KLASSE limpa e progressiva, campos opcionais e revisão de pendências. Sem deploy ou aplicação de migração nesta fase.

## Decisões pendentes com a escola

Confirmar se o número de aluno é número de processo; reconciliar as duplicidades e registo sem classe; identificar relação, profissão e contacto nas três colunas de encarregado; validar cursos/turnos/turmas, dependências e opções; confirmar preçário, bolsas e saldos de abertura separadamente. Só avançar para importação após revisão formal.

## Progresso P0 — segunda etapa

- Parser tradicional partilhado entre wizard e API, sem conversão XLSX → CSV → split. Preserva valores apresentados, datas tipadas e números das linhas da folha; CSV usa a interpretação de células do SheetJS. A coordenada de CSV corresponde à linha lógica da tabela, não à linha física de texto quando há campos multi-linha.
- Duplicidade de títulos no importador tradicional é bloqueante: o CRM usa mapeamento posicional e permite revisão explícita. Não escolher automaticamente entre os dois Nº Aluno.
- Validação de mapeamento e divergência de ano lectivo antes de qualquer limpeza de staging. Não descartar row_number nem ignorar erros de escrita; consultas de importação explicitamente delimitadas à escola.
- Testes sintéticos para delimitadores, aspas, campos multi-linha, zeros à esquerda, datas inválidas e linhas vazias.
- A substituição de staging ainda usa várias chamadas; requer RPC transaccional com autorização, bloqueio por importação e verificação de estados, incluindo concorrência com execução de importar_alunos_v4. Não afirmar que a importação já é atómica.
- A paridade de atributos adicionais (filiação, naturalidade, proveniência etc.) ainda não está implementada; auditar o schema e os consumidores antes de migrar. CI da versão final e homologação autenticada ainda são gates.

## P0 — staging transaccional (candidato)

- SQL em supabase/migration_candidates/student_staging_transaction.sql: funções privadas com wrappers públicos invoker, autorização por papel/escola, bloqueio FOR UPDATE no ledger, compare-and-swap por staging_revision, validação de lote, DELETE/INSERT/UPDATE na mesma transacção. IDs de tenant e importação vêm dos parâmetros autorizados; profile_id da planilha é rejeitado.
- A execução usa o mesmo lock e revisão exibida no wizard, chama a RPC canónica existente, verifica limite do plano sob o identity fence e grava o resultado no ledger antes de libertar o lock. A RPC antiga passa a ser interna para authenticated; CRM permanece no caminho definer transaccional existente.
- A revisão do lote não é um token de autorização. Revalidar imports antigos sem revisão; imports processados (inclusive erro parcial) ficam congelados, não reutilizar ledger; corrigir por novo lote reconciliado. O limite do plano mantém a estimativa conservadora de contagem de entrada.
- Revogação de escrita directa em staging e UPDATE de ledger, com excepção de file_name. Requer validação de grants efectivos e dos consumidores legados, incluindo APIs de matrícula em massa, exclusão e backfill. Não aplicar isoladamente da versão web; planear rollout e rollback.
- Teste sintético supabase/ops/tests/student_staging_transaction.sql força erro após DELETE, verifica rollback de staging/erros/revisão, conflito de revisão, tenant, estado final e grants. Usa stub do importador; execução PG17, concorrência real em duas sessões, integração CRM e fluxo de importação real ainda não comprovadas.
- Candidato não é migração activa. Promover apenas após homologação incremental contra schema real e geração de migration via CLI, sem replay histórico. Nenhuma alteração no Supabase de produção nesta etapa.

## P0 — homologação incremental dos consumidores (2026-12-05)

Evidências no Mac, PostgreSQL 17.7, instâncias descartáveis, dados sintéticos, sem replay histórico:
- Rollback de staging, dois clientes concorrentes, revisão obsoleta, isolamento entre escolas e bloqueio de lotes processados: aprovados na primeira bateria.
- CI do commit b399dc9: cinco workflows concluídos com sucesso, incluindo typecheck; commits posteriores exigem nova execução.
- A versão e8f5631+9521f56 foi executada em PG17 com as definições efectivas de ensure_curriculo_published_for_turma, klasse_guard_turma_class_binding_v1 e sync_turma_academic_year obtidas via pg_get_functiondef. Bateria de 1.001 linhas aprovada: inclui turma na última linha; bloqueia criação sem curso/classe/currículo; prepara turmas elegíveis; retry idempotente; preserva nome e vínculos existentes. Testou INSERT autorizado com defaults reais (0), rejeição de INSERT estrangeiro/estado forjado e descarte autorizado.
- Na versão c97583a, a execução de 18 funções reais de produção (incluindo importar_alunos_v4, resolvedor de identidade, confirmar_matricula_core, matrícula canónica, contadores e triggers de estado) aprovou cadastro, matrícula em massa, número de matrícula, retry idempotente e rejeição de código de curso incorrecto. A função real de CRM, incluindo crm_admin e o controlo de rotação, foi testada com o importador real: cadastro único, retry e rejeição de rotação pendente; sem matrícula automática. Os dados e o contexto de sessão eram sintéticos.
- Exportação integral do schema através de Supabase CLI bloqueada por HTTP 403 na inicialização do login role. O teste com funções reais não equivale a um clone integral de produção: ainda faltam todos os triggers financeiros/outbox, Auth real e fluxos HTTP autenticados, e a execução do modo migracao na versão final do candidato. A tentativa de execução adicional foi bloqueada pelo ambiente de ferramentas.
- As APIs de matrícula em massa deixam de criar turmas por efeito lateral e de reconfirmar matrículas fora da operação principal. Identidade por processo legado com nascimento verificado e resolvedor canónico; não usar telefone/email como identificador. Matrícula existente pendente, noutra turma ou estado divergente requer fluxo oficial de confirmação/rectificação; não transferir automaticamente.
- Backfill só cria turmas com curso aprovado, classe oficial e currículo publicado com matriz. Não cria cursos fictícios nem chama backfill geral de ofertas. A interface sinaliza dependências e permite escolha explícita de apenas cadastro. A migração com matrícula exige contexto académico consistente no banco.
- Descarte transaccional do ledger só de lotes sem efeitos derivados; limpeza do Storage ocorre depois, não antes. Falha de limpeza pode deixar objecto órfão, sinalizado na resposta; homologação Storage/cleanup ainda pendente.
- SQL permanece candidato até a última execução integral e confirmação do CI. Não houve aplicação no Supabase de produção, merge ou deploy.


## P1 — Student Records V2: primeira entrega cadastral

### Contrato canónico
Reutilizar alunos.campos_extras e candidaturas.dados_candidato.campos_extras, com namespace reservado student_record_v1. Não criar uma tabela genérica EAV nem replicar dados em profiles/Auth. A profissão é inicialmente um dado descritivo do encarregado registado na ficha, não uma nova entidade de encarregado; validar futura migração para encarregados/aluno_encarregados.

| Campo | Tipo | Regra |
|---|---|---|
| documento_data_emissao | data ISO YYYY-MM-DD ou null | data civil válida, >= 1900 |
| documento_data_validade | data ISO YYYY-MM-DD ou null | não antecede a emissão; vencido é informação, não bloqueia a admissão |
| documento_local_emissao | texto até 120 ou null | não confundir com a naturalidade/província já existente |
| encarregado_profissao | texto até 120 ou null | opcional; não usar como regra de acesso ou financeira |

- Biblioteca apps/web/src/lib/student-records/contract.ts e componente StudentRecordFields partilhado pela ficha rápida (AlunoProfilePanel), ficha integral de edição, admissão walk-in e confirmação/conversão (AdmissaoConversionSheet).
- API PATCH aluno e POST draft aceitam student_record_patch tipado: chave omitida preserva; null limpa. Não fazer read-modify-write de JSON no browser.
- Candidato supabase/migration_candidates/student_record_metadata_v1.sql acrescenta helpers JSON puros, validações de data e merge na operação existente student_integrity_edit sob lock de identidade e linha. Preserva namespace nas alterações genéricas de extras pelas RPCs modificadas; mudança de documento/encarregado no editor limpa dados associados salvo confirmação explícita no patch. O draft faz merge por chave no UPDATE da candidatura; conversão inicial copia os dados para aluno novo. Readmissão de aluno existente não sobrescreve automaticamente a ficha; conciliar divergências na ficha individual.
- Não armazenar novos dados no cache local de rascunhos da admissão; edição integral de metadados exige ligação online. Rever restantes mecanismos de cache/offline, writers directos e alterações de identidade durante o draft antes do rollout. Não alterar autorização de escola nem sincronizar dados novos com Auth.
- Teste apps/web/tests/unit/student-record-contract.spec.ts cobre diferenças, null, chaves não permitidas, datas e leitura legada. Teste SQL supabase/ops/tests/student_record_metadata_v1.sql: executado com sucesso em PostgreSQL 17.7 numa base descartável (helpers, sem aplicação das três funções de negócio). Falta validar RPCs efectivas ponta a ponta com roles/RLS, edição concorrente e conversão em PG17, CI da revisão final e promover migração em conjunto com web.

### Entregas seguintes (não implementadas nesta primeira entrega)
1. Proveniência/escola anterior, modalidade de ingresso, situação de confirmação e repetência: pertencem ao ingresso/matrícula/ano lectivo, não ao status operacional do aluno. Confrontar colunas e mecanismos de transição já existentes; não inventar matrículas históricas.
2. Língua estrangeira e opcionais: mapear à matriz curricular e vincular por matrícula, respeitar currículo publicado; não transformar nomes livres em disciplinas canónicas.
3. Dependências académicas: usar dependencias_academicas_transicao e evidências pedagógicas. A indicação da planilha é pendência curricular, não deficiência de saúde; exigir disciplina/ano de origem e revisão.
4. Processo individual: separar presença do ficheiro em Storage de estado documental (entregue, em falta, em revisão, aceite) e requisitos por escola/ano; preservar uploads existentes. Observações com minimização de dados e acesso restrito.
5. CRM e importação Excel: mapear campos tipados de identidade e encarregado, validar datas reais, preservar raw_data com acesso restrito, reconciliar o cabeçalho adicional e duplicados antes da promoção; garantir persistência de metadata no importador canónico sem sobrescrever alunos existentes.
6. Paridade com cadastro manual, outros formulários de admissão pública e portais autorizados; integração e testes HTTP autenticados. Sem acesso professor/aluno/financeiro além do estritamente necessário; reavaliar permissões existentes de leitura.
7. Homologar esquema efectivo e triggers, validação incremental, typecheck e CI integral. Não aplicar candidato em produção antes da aprovação.

Decisão: entregar por fatias verificáveis; esta primeira entrega não conclui toda a ficha escolar nem os vínculos académicos. Nenhuma migração foi aplicada em produção.


## P1.2 — Percurso declarado e paridade de importação

Implementação na branch (não em produção):
- CRM e importação regular mapeiam naturalidade, província, filiação, parentesco, profissão, emissão/validade/local do documento. Datas com quatro dígitos de ano em formato local são convertidas para ISO; dados inválidos bloqueiam validação antes de substituir staging. As colunas novas são opcionais. O candidato student_record_import_v1 acrescenta persistência dos dados de cadastro em alunos novos, usando o contrato validado. Alunos existentes não recebem automaticamente os novos metadados; manter informação de origem para reconciliação. A contagem de importados foi deslocada para depois do processamento por linha.
- Escola de proveniência, modalidade de ingresso, situação nesta classe, língua estrangeira, opção, dependências e processo individual são declarações de origem, limitadas a 160 caracteres por campo. Contrato intake-context.ts e componente IntakeContextFields reaproveitados no wizard de admissão, conversão e leitura na ficha rápida/integral. O draft aceita alterações por chave e não armazena esses campos no rascunho local do browser.
- Candidato student_year_intake_v1 cria tabela privada por escola/aluno/ano, FK para ano da escola, sem grants de acesso directo a clientes. A captura ocorre no fluxo de conversão/importação; a leitura verifica escola, ano, aluno e papéis pedagógico-administrativos, sem incluir professores, alunos ou funções exclusivamente financeiras. A primeira declaração por ano é preservada; outras fontes ficam no seu lote/candidatura para revisão. Não se fabrica matrícula histórica. A ficha consulta o ano solicitado ou o calendário activo. Novos campos não são gravados no cache offline da ficha integral.
- Testes: student_year_intake_v1.sql executado em PostgreSQL 17.7, base descartável e esquema sintético: passou separação de anos, isolamento por escola, não sobrescrita, validação de chaves, null e recusa de acesso directo por authenticated. Teste TypeScript student-intake-context.spec.ts criado; CI da revisão final ainda a confirmar.
- Ordem dos candidatos antes de promoção: student_staging_transaction.sql; student_year_intake_v1.sql; student_record_metadata_v1.sql; student_record_import_v1.sql. Reconciliar definições com main/esquema efectivo antes de gerar migrações; não aplicar em produção sem homologação completa. O CI do commit anterior 305c98b tinha 6 workflows verdes e 4 falhas (Balcão/workspace); ainda necessário investigar e executar CI/typecheck da revisão actual.

### Limites desta etapa
- Declarações de proveniência, ingresso e repetência são capturadas e consultadas; rectificação posterior e reconciliação entre fontes ainda não têm fluxo dedicado.
- Língua estrangeira e opcional declaradas não criam vínculo curricular. Falta selecção por disciplina/curso_matriz publicada e vínculo individual por matrícula, com paridade nas notas, frequência e horários.
- Dependências declaradas não criam registros em dependencias_academicas_transicao. Falta tratamento explícito pela equipa pedagógica com disciplina e origem/evidência, aproveitando as RPCs existentes.
- Estado do processo individual declarado não substitui documentos reais. Falta checklist por escola/ano, estados de revisão, relação com Storage e permissões, e eventual reconciliação de uploads.
- A segunda linha de cabeçalho e as classes combinadas do ficheiro original continuam a exigir validação específica. Não assumir importação integral de Makuntima. Validação integral das três RPCs de negócio, importador/CRM, concorrência, Auth e efeitos financeiros continua bloqueada até homologação incremental real. Nenhum candidato foi promovido/aplicado, nem foi feito merge/deploy.


## Revisão arquitectural — reaproveitamento das fontes de ingresso

Esta secção substitui a decisão P1.2 de criar a tabela privada student_year_intake. A tabela não foi aplicada em produção e foi removida do candidato. O ficheiro student_year_intake_v1.sql mantém o nome por compatibilidade com as referências de teste; agora contém uma projecção de fontes existentes, não CREATE TABLE.

- Admissão: a declaração permanece em candidaturas.dados_candidato.intake_context_v1. Na ficha, consultar só candidaturas convertidas com vínculo a matrícula do mesmo aluno, escola e ano.
- CRM/Excel: a declaração permanece em staging_alunos.raw_data.intake_context_v1. O importador canónico grava resolved_aluno_id (única nova coluna nullable, FK para alunos, índice parcial por escola/aluno/ano) após sucesso da linha, dentro da transacção. Exige que INSERT/UPDATE da coluna não sejam acessíveis a anon/authenticated; a transacção de staging deve preceder este candidato. Sem associação por email, nome, BI isolado ou processo ambíguo. A consulta considera apenas lotes imported e processed_at preenchido; lotes parcialmente falhados requerem reconciliação. Não há backfill de lotes antigos.
- A RPC student_year_intake_get mantém contrato de leitura já utilizado na ficha rápida/integral; filtra escola, aluno e ano, compara versões distintas e retorna conflict=true quando as fontes divergem. Nenhuma versão é escolhida silenciosamente. A UI sinaliza divergência. A reconciliação/rectificação formal continua pendente.
- Dados confirmados não são derivados de declarações: proveniência/ingresso/repetência em contexto de matrícula e histórico; opções/línguas via curso_matriz e turma_disciplinas; dependências via dependencias_academicas_transicao; processo individual por documentos existentes e Storage. Não alterar notas, matrícula, histórico, currículo, propinas, recibos ou estado documental automaticamente.

### Permissões: análise do esquema efectivo (somente leitura)

- alunos: alunos_select_own/alunos_select_tenant permitem leitura por escola activa; authenticated e anon têm SELECT concedido à tabela (RLS continua aplicável). RLS de linha não mascara uma chave de campos_extras. Não armazenar os novos metadados civis nesta coluna até existir leitura autorizada e compatibilidade dos consumidores. Os candidatos student_record_metadata_v1 e student_record_import_v1 agora falham explicitamente com STUDENT_RECORD_PRIVACY_GATE se a coluna estiver directamente legível por authenticated/anon. É uma precondição necessária, não prova de segurança. O GET da ficha actualmente selecciona campos_extras; substituir essa leitura por projecção autorizada e auditar SELECT * e outros writers antes de retirar/reconfigurar grants. Não revogar grants globais sem homologar consumidores. Também foram observados grants TRUNCATE em alunos; auditar/revogar separadamente porque RLS não protege TRUNCATE.
- candidaturas: políticas permissivas por tenant não restringem suficientemente papéis. Candidato acrescenta política RESTRICTIVE para linhas com os novos namespaces de declarações/metadata, mantendo fluxo operacional da admissão (inclui financeiro no acesso directo para as operações financeiras existentes). Não é controlo por campo: perfis operacionais que necessitam de ver a candidatura podem ver a declaração inteira. Necessária homologação da minimização para financeiro puro, aprovação/convert, portal público, RPCs SECURITY DEFINER e APIs que usam service role antes da produção. user_has_role_in_school expande aliases secretaria/admin para funções híbridas admin_financeiro/secretaria_financeiro; não assumir exclusão destas funções.
- staging: política SELECT actual is_staff_escola restringe aos papéis administrativos/secretaria específicos. Candidato aplica restrição adicional para novos namespaces e mantém proibição de mutação directa. Consulta da ficha usa escopo explícito de papéis e tenant, sem devolver raw_data completo.
- Testes PG17.7 em base descartável com dados sintéticos: SOURCE_PROJECTION_FIXTURE_PASSED na revisão 8473a16, inclui fontes por ano, candidatura não convertida excluída, lote não processado excluído, escola estrangeira rejeitada, divergência detectada, política restritiva vencendo política permissiva simulada, escrita directa do vínculo negada e ausência de tabela paralela. PRIVACY_GATE_TEST_PASSED: bloqueou SELECT directo no fixture e passou a precondição após revogação no fixture. Isso não autoriza revogação dos grants de produção nem certifica a homologação integral.
- Próximo bloqueador: solução de leitura por campo de alunos.campos_extras e revisão dos consumidores reais, validação das políticas de fontes com papéis efectivos, execução conjunta dos candidatos de staging/metadata/importação, e CI/typecheck. Nenhum candidato promovido, nenhuma migração aplicada, merge/deploy não efectuados.


### Correcção de contratos UI — CI 451f205

Os quatro workflows vermelhos partilhavam três erros de TypeScript: dois resets da identificação atribuíam um objecto vazio incompatível com os novos campos obrigatórios; o preview CRM mantinha uma segunda lista de campos desactualizada.

- `lib/admission/draft-identification.ts` concentra o tipo da identificação e da candidatura e a função createDraftIdentificacao, utilizada na inicialização, hidratação e reposição. O fallback de BI legado é preservado. Cada inicialização cria objectos independentes; o cache local tem um tipo que exclui studentRecord e intakeContext, e a recuperação legada nunca sobrepõe esses dados do servidor.
- `lib/crm/intake-fields.ts` é o contrato leve único de mapeamento para o preview e o parser. Os exports anteriores de student-intake.ts continuam compatíveis, sem carregar XLSX no preview do browser. Foram mantidos os rótulos e a ordem dos campos principais, seguidos pelos complementares.
- Testes focados executados em cópia temporária isolada com Node 22 e dependências existentes: 8/8 passaram (admission-draft-identification, student-intake-context, student-record-contract). CI integral da nova revisão ainda não confirmado.
- Sem alterações de schema ou autorização nesta correcção. O STUDENT_RECORD_PRIVACY_GATE e a homologação incremental continuam bloqueadores de produção.


### RAA — declarações externas e fonte académica canónica

A arquitectura de dependências já existe na main e no Supabase: resolve_raa_progression_for_matricula, resolve_estado_resultado, sync_dependencias_academicas_transicao, dependencias_academicas_transicao/eventos e triggers de matrícula/exame. A gestão de dependências oficiais continua nesses mecanismos. Não duplicar regras, notas, estados, tabelas ou motor de progressão.

O histórico documental dispõe de ratificar_resultado_historico_escola e dos mecanismos de percurso académico do Balcão. Estes exigem origem histórica elegível, autorização e evidência; uma indicação textual de dependência não é prova de disciplina nem de nota, e não autoriza a criação de uma matrícula histórica fictícia.

- O candidato student_year_intake_v1.sql reutiliza a projecção interna student_intake_sources tanto na ficha como na nova consulta RAA. Sem nova tabela. O RPC raa_intake_dependencies é exclusivamente de leitura, reutiliza can_manage_historico_transitado e exige escola activa, com filtro opcional de aluno/ano, paginação de 50 alunos e apenas os campos necessários. Não concede acesso directo às fontes brutas.
- A API existente /api/academico/raa/dependencias recebe include_intake=1, ano_letivo_id, aluno_id e intake_offset. A página existente mostra declarações à parte da fila oficial; preserva os contadores e estados do RAA. Declarações negativas explícitas são excluídas apenas quando não existem declarações positivas/ambíguas; divergências permanecem visíveis. O número de registos oficiais conta dependências não canceladas ligadas ao ano da matrícula destino, sem afirmar que uma declaração textual corresponde a uma disciplina oficial. Não é um estado de validação nem deve bloquear matrícula/propina.
- O link abre a ficha individual para consultar percurso e evidência. O processo de confirmação de dependência externa sem matrícula de origem válida ainda exige desenho/homologação do ponto de entrada documental existente; não foi adicionado um botão de confirmação directa. Quando origem/destino reais e resultados RAA existem, os triggers/sincronizador oficiais continuam responsáveis pela materialização. Não modificar public.sync_dependencias_academicas_transicao nesta revisão.
- Filtros temporais da nova projecção usam ano lectivo de ingresso/destino, não ano de origem da negativa; a fila oficial mantém o comportamento anterior. A autorização can_manage_historico_transitado tem grupo próprio (inclui funções híbridas da secretaria/financeiro autorizadas; director isolado pode não possuir acesso). A API mantém a fila oficial disponível quando o RPC candidato não está instalado ou não existe autorização académica; não interpretar indisponibilidade como zero declarações.
- Testes reais do candidato em PostgreSQL 17.7 descartável, com dados e helpers de autorização sintéticos: SOURCE_PROJECTION_FIXTURE_PASSED e RAA_INTAKE_PROJECTION_FIXTURE_PASSED (842dc82). Verificados escopo escola/ano/aluno, lote incompleto, fontes divergentes, exclusão de negativos explícitos, paginação, contagem oficial por destino, ausência de mutação académica e negação de acesso ao helper de fontes. Não equivale à homologação do esquema integral ou do fluxo externo de ratificação.
- Ainda não promovido a migração, não aplicado em produção. Mantêm-se o bloqueador de privacidade dos metadados civis, validação conjunta dos candidatos e homologação do CI.


### Paridade da ficha integral e Balcão

- DossierPerfilSection apresenta os novos metadados em modo de leitura através de StudentRecordFields (agora também suporta ausência de onChange) e IntakeContextFields. Nenhum formulário duplicado, nenhuma nova rota de edição. O modal de edição existente continua a ser o ponto de alteração cadastral.
- loadAlunoDossierData é a única integração partilhada pelos consumidores AlunoPerfilPage e CommandCenterStudentDossier. Enriquece AlunoNormalizado.registo_complementar exclusivamente com a projecção validada de student_year_intake_get, sem SELECT directo de alunos.campos_extras ou fallback para JSON bruto. Selecciona o ano explícito quando solicitado (sem fallback para outro ano); por omissão a RPC usa o ano activo, e mesmo sem calendário activo pode devolver dados civis. Declarações divergentes são sinalizadas sem apresentar uma versão arbitrária.
- A RPC candidata reutiliza can_manage_historico_transitado, verifica auth.uid, escola activa, titularidade do aluno e ano. A projecção inclui apenas os quatro campos civis permitidos e declarações; não entrega outros namespaces de campos_extras. O loader valida as respostas com os contratos existentes. No Balcão os dados complementares são ocultados durante revalidação ou erro, evitando mostrar o último snapshot sensível sem confirmação. Dossier normal continua utilizável antes de instalar a RPC ou quando a autorização não permite a leitura.
- Teste SQL real em PG17.7 descartável (11cf371): SOURCE_PROJECTION_FIXTURE_PASSED e RAA_INTAKE_PROJECTION_FIXTURE_PASSED, com validação de whitelist civil, exclusão de campos desconhecidos/tipos inválidos, ausência de calendário activo, tenant e ano. O teste de contrato workspace-student-dossier foi estendido para verificar o loader/componente partilhados e ocultação na revalidação.
- Sem alteração ao portal do aluno nesta revisão. Não é autorização para expor declarações internas ao aluno. O bloqueador de privacidade global permanece: os consumidores antigos do GET da ficha individual ainda seleccionam campos_extras directamente, e os grants efectivos precisam de ser reconciliados antes de promover a persistência. A projecção protegida do dossier não substitui essa homologação transversal.
- Não promover candidatos, merge ou deploy enquanto a homologação conjunta e privacidade estiverem pendentes.


### RAA — auditoria de incorporação de dependências externas (2026-12-05)

**Decisão:** preservar o RAA como SSOT; não abrir um segundo módulo de dependências. A lacuna é a origem documental externa, não o lifecycle interno. Auditoria somente de leitura da main e das funções/constraints efectivamente instaladas no Supabase.

| Mecanismo | Evidência e limite actual |
|---|---|
| `upsert_historico_transitado` | Reutiliza historico_transitado_anos/notas; exige nota final 0–20 e disciplina. Não recebe referência documental nem decisão de dependência; não cria matrícula. A função instalada substitui as notas do ano; não deve ser chamada com apenas a disciplina pendente para sobrescrever uma pauta existente. |
| `ratificar_resultado_historico_escola` | Ratifica resultado de matrícula de origem elegível, com referência documental, motivo e autorização; não recebe histórico transitado externo. O resolver histórico ratificado retorna disciplina_ids_pendentes vazio no caminho auditado. |
| `autorizar_promocao_com_pendencias` | Exige matrícula de origem da mesma escola/aluno, ano anterior e decisão RAA pendente; obtém pendências do RAA, não do payload. Não é uma API de importação de negativas externas. |
| `dependencias_academicas_transicao` | matricula_origem_id NOT NULL, FK matriculas, UNIQUE(escola_id, matricula_origem_id, disciplina_id); sincronizador lê matrícula, resultado RAA e snapshots de rematrícula. |
| `exame_resultados` | matricula_id NOT NULL, FK matriculas; unique de sessão/componente/matrícula/turma-disciplina. O resolver actual consulta resultados da matrícula de origem; associar silenciosamente à matrícula actual pode contaminar o percurso corrente. |
| `disciplina_equivalencia_decisoes` | Reutilizar a decisão curricular oficial quando aplicável; não assumir que equivalência de nome é homologação de uma negativa. |

A projecção candidata raa_intake_dependencies e a secção da fila RAA já permitem descobrir declarações sem mutar o percurso. Preservá-las; não confundir contagem de registos oficiais com confirmação de uma declaração.

**Desenho da extensão mínima a homologar (não implementado):**

1. Reutilizar a ficha/histórico transitado e os documentos existentes para conferência pela secretaria; decisão académica por papel autorizado já reconhecido no RAA/direcção. Confirmar identidade do aluno, estabelecimento de origem, classe/curso e ano de origem, disciplina oficial (incluindo equivalência validada quando necessária), documento verificado e situação académica expressamente comprovada. Uma indicação quantitativa/textual não basta; não exigir nota inventada quando só existe evidência de pendência.
2. Reutilizar a matrícula interna de origem quando verdadeira e compatível: nesse caso continuar pelo resolver/sincronizador existente; não duplicar uma dependência já materializada.
3. Para origem genuinamente externa sem matrícula interna, avaliar a extensão da **mesma** dependencias_academicas_transicao com referência de origem documental ratificada (preferir vínculo ao histórico transitado/nota e evidência existente; se o documento não tiver nota, preservar a evidência de pendência sem preencher nota fictícia). Definir identidade e constraints de origem mutuamente exclusiva, escopo escola/aluno/ano/disciplina, idempotência e preservação da versão da evidência antes de alterar NOT NULL/FK/unique. Não introduzir nova tabela sem demonstrar insuficiência das existentes; não relaxar constraints antes de existir alternativa segura.
4. Adaptar a elegibilidade e o vínculo dos exames para essa origem, preservando o percurso da matrícula actual. O mesmo RAA/GradeEngine e a publicação de resultados deverão resolver o estado oficial; não implementar segunda fórmula, resultado manual, ou resolução pela simples edição de histórico. Avaliar candidatos de vínculo somente depois de auditar todas as regras de inscrição, publicação, RLS e triggers do exame.
5. Manter auditoria de ratificação, idempotência em concorrência, reversão formal da evidência e resolução oficial; histórico/nota original não pode ser alterado silenciosamente depois de confirmado. A fila de declarações permanece separada até existir correlação comprovada por disciplina. Nenhuma alteração automática a notas, matrículas, propinas ou situação de progressão baseada em texto importado.

**Aceitação antes de promover:** aluno externo sem matrícula de origem, declaração sem disciplina/documento (não materializa), disciplina de outra escola (nega), evidência conflitante (revisão), nota ausente (não inventa), matrícula interna real (reutiliza), dupla ratificação simultânea (uma só dependência), exame publicado/anulado/reaberto (mesmo lifecycle RAA; resultado não afecta disciplina corrente indevidamente), revogação/revisão de evidência (evento), isolamento tenant/RLS e regressão integral de rematrícula/RAA/certificados. Testar PostgreSQL 17 incremental e fluxos reais.

Não foi promovida nenhuma migração nem alterado o motor RAA nesta auditoria. A extensão de escrita depende da homologação do modelo de origem documental e do contrato de exame; a interface de triagem existente não autoriza essa escrita. Esta lacuna específica não exige redesenhar a arquitectura geral de dependências.


### RAA — validação do vínculo documental e isolamento dos exames externos (2026-12-05)

Auditoria somente leitura da main e do esquema efectivo do Supabase; reprodução em PostgreSQL 17 descartável no Mac, sem dados reais. Não se alteraram funções, grants, constraints ou dados de produção.

**Evidência documental:**
- A admissão já recolhe certificado/declaração de notas (`documentos.notas`) no bucket privado `candidaturas`, com reenvio e revisão de pendências em `candidaturas_status_log`. A revisão existente é ao nível da candidatura (regressa a submetida), não ratifica disciplina/ano/resultado, e candidaturas matriculadas não podem voltar ao fluxo de pendências pela RPC existente.
- O bucket candidaturas limita a 5 MiB e MIME admitidos. As políticas efectivas de SELECT e DELETE intituladas "por admins da escola" verificam pertença à escola sem verificar papel administrativo; a política INSERT permite upload público por bucket. Não assumir que a presença do ficheiro ou um caminho fornecido pelo cliente constitui prova autenticada. Não utilizar ficheiros desse bucket como evidência imutável sem validar escopo, autorização e retenção.
- `ratificar_resultado_historico_escola` valida referência textual (mínimo 8 caracteres), motivo e origem/coorte interna, mas não valida um objecto Storage nem o hash dos bytes. A ratificação é registada em audit_logs. As políticas/grants efectivos de audit_logs permitem INSERT por authenticated com auth.uid não nulo; a política de escopo CRM não torna o evento académico uma autorização. Não reutilizar um audit log genérico como única prova de ratificação; verificar autoria/escopo e proteger o escritor canónico.
- `historico_transitado_anos/notas` são editáveis/removíveis pelos papéis permitidos; `upsert_historico_transitado` substitui todas as notas do registo e exige notas numéricas não nulas. Não referenciar apenas uma linha mutável nem inventar 0 ou qualquer nota para uma pendência sem nota comprovada. O snapshot de certificados já consome notas transitadas; a futura decisão de dependência não deve adulterar uma nota histórica original. O bucket privado archive-retention, com escrita service_role e regras de leitura/remoção próprias, é candidato de reaproveitamento para evidência preservada, **não aprovado** sem auditoria de retenção e acesso.
- Proposta: uma decisão ratificada pelo escritor académico autorizado, associada ao aluno, escola activa, classe/curso e ano de origem, disciplina oficial e equivalência quando necessária, estabelecimento externo, referência e versão/hash do documento conferido. Preservar snapshot da evidência na origem da dependência (preferência por campos existentes, desde que protegidos do sincronizador que sobrescreve resultado_snapshot); não tratar resultado_snapshot corrente como evidência imutável. Não depender de nota fictícia. Revalidar integridade/versão no momento da ratificação, bloquear substituição/remoção silenciosa ou exigir revisão formal; validar acesso a objectos sem URL pública.

**Contrato real de exames:**
- API POST /api/academico/exames/resultados e validateRaaExamResult exigem matricula_id, aluno_id, turma_disciplina_id, exame_sessao_id e componente. Guard SQL raa_assert_exam_result_context_v2 exige matrícula activa, mesma escola/aluno/turma/ano, componente da sessão, sessão aberta/publicada, nota dentro da escala e actor coerente. UPDATE não pode alterar identidade/nota de resultado submetido; grants efectivos de exame_resultados para authenticated são SELECT/INSERT, apesar de existir policy UPDATE; investigar escritor privilegiado real antes de reutilizar transições. A API verifica data de início em Africa/Luanda e duplicação/idempotência; o guard SQL auditado não verifica a data de início.
- internal.klasse_raw_resolve_estado_resultado_academico_base selecciona a sessão mais recente de recurso/extraordinário publicada/encerrada da turma e ano da matrícula, com resultado submetido/validado para a turma-disciplina. Quando todos os componentes têm nota, a média ponderada substitui o resultado da disciplina. Não há discriminador de finalidade da prova no contrato actual; associar uma dependência externa a uma sessão/resultado corrente compatível pode substituir MFD corrente mesmo sem UPDATE em notas.
- Os triggers de sincronização de dependência por resultado/sessão percorrem matrículas cujo origem_transicao_matricula_id coincide com o resultado de exame. Não encontram origem documental sem matrícula interna; trigger da sessão ignora outros estados que não publicada/encerrada/cancelada. Não assumir que reabrir sessão resolve automaticamente a projecção.
- RLS de exames combina policies permissivas com boundaries RESTRICTIVE (staff, professor vinculado, acesso do portal pago e publicação); a alternativa externa deve manter isolamento equivalente com vínculo académico explícito. Não permitir professor sem atribuição adequada nem abrir resultado antes da publicação.

**Teste executado:** funções efectivamente instaladas `raa_lock_exam_session`, `raa_assert_exam_result_context_v2`, `internal.klasse_raw_resolve_estado_resultado_academico_base` foram extraídas e executadas em PostgreSQL 17 descartável. Tabelas mínimas, identidade de serviço simulada, função de regime e nota base sintéticas; sem RLS integral ou API real. O primeiro ensaio falhou por falta da tabela escola_users na fixture, corrigida apenas na base descartável. Segundo ensaio confirmou: MISMATCHED_YEAR_REJECTED; nota base 8 permanece antes de publicação; CURRENT_GRADE_SUBSTITUTION_REPRODUCED (publicação de extraordinário com 15 substitui resultado corrente de reprovado para aprovado, mantendo nota base 8); ANNULMENT_RESTORES_CURRENT_RESULT; DEPLOYED_EXAM_CONTRACT_REPRODUCTION_PASSED. Cluster parado após execução. Não é teste da futura solução; comprova o risco actual de reutilizar o vínculo errado.

**Decisão de arquitectura a validar antes de codar a escrita:**
1. Manter os tipos de exame existentes e acrescentar finalidade/alvo explícito no contrato, preferencialmente no resultado (ou sessão dedicada se for indispensável), com dependência ratificada como alvo académico. Avaliar FK `dependencia_id` para a mesma tabela de dependências e constraint mutuamente exclusiva com alvo curricular regular. A matrícula actual pode continuar contexto administrativo do aluno apenas quando necessário; não é origem académica da negativa. Para origem externa, não exigir nem inventar turma-disciplina corrente equivalente. A representação exacta depende de inventário de leitores/escritores e constraints.
2. Actualizar em conjunto o guard DB e API, idempotência/unique por sessão/componente/alvo, RLS, publicação, resolvedores e triggers. Consultas regulares devem excluir inequivocamente resultados de dependência externa; consultas de dependência devem seleccionar exclusivamente o alvo ratificado. Preservar a resolução canónica de notas/componentes/escala: extrair/reutilizar cálculo existente, não copiar fórmula. Usar regime académico da origem comprovada, não o da turma actual por conveniência. Não implementar enquanto modalidade/escala aplicável não estiver definida.
3. A publicação e anulação devem recalcular apenas a dependência correspondente e emitir evento. Testar também encerramento, cancelamento/reabertura permitida e retificação formal. A nota base e resultado resolvido corrente, progressão, pauta, frequência, certificado corrente e financeiro devem permanecer invariantes. A nota documental da origem também permanece intacta; resultado de regularização separado.
4. Validar origem/documento/versão/hash/ratificação e conflito entre escolas/anos/disciplina/alunos; autorização de cada actor e tentativa de forjar audit_logs ou caminho de ficheiro; concorrência de ratificação e exame; prova sem nota histórica; mesma disciplina em duas classes; dois débitos distintos da mesma disciplina; coexistência de exame regular e externo na mesma matrícula; componentes incompletos, publicação, anulação e rollback. Executar regressões PG17 em esquema integral e portais reais. A extensão de escrita permanece bloqueada até estes critérios.

Não criar outra tabela por conveniência, nem uma matrícula histórica fictícia. Não promover alterações parciais de constraints/RLS nem expor uma rota de ratificação antes da conclusão destes gates. A extensão de leitura das declarações na PR continua separada da decisão oficial.
