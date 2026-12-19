# Auditoria dos geradores de documentos académicos — 19/12/2026

## Âmbito e evidência
Auditoria estática ao commit 46adb82691f39ade2d8286b4b06fb494aa8beae2. PR #788 corrige o leitor docente, não certifica os PDFs. Revalidar cada achado contra o HEAD antes de implementar. Não foram renderizados PDFs nem executados testes independentes. Sessão autenticada real do Zinga dispensada nesta etapa. Nenhum documento certificado.

## Lacunas e correcções

| Documento / evidência (paths relativos a apps/web/src) | Lacuna | Correcção e aceitação |
|---|---|---|
| Boletim em lote: hooks/useOfficialDocs.tsx; app/api/secretaria/documentos/boletim/batch/route.ts | Cliente omite ano_letivo_id obrigatório; continue omite alunos após falha de emissão; erros de leitura ignorados; apenas concluído/reprovado; emissão declaração_notas; N+1 | P0: propagar contexto explícito, separar boletim de acompanhamento/trimestral de emissão final, validar elegibilidade, devolver manifesto de sucesso/falha por matrícula, não anunciar lote incompleto como completo; agrupar leituras e paginar. |
| templates/pdf/ministerio/BoletimBatchV1.tsx | Falta escola, curso, classificação final por disciplina, resultado e assinatura quando aplicáveis; conta_para_media_med confundido com oficialidade | P1: metadados e resultados oficiais conforme tipo de boletim; distinguir inclusão na média de oficialidade; preservar nulos. Verificar se hash cobre exactamente o conteúdo apresentado. |
| templates/pdf/ministerio/MiniPautaV2.tsx | MAC/NPT/MT e limiar 10 fixos; marca oficial em conferência; QR preto fictício; página 1 de 1 fixa; turno diurno fixo; obs omitida | P0: contrato de componentes/escala do regime publicado; conferência inequivocamente não oficial; QR apenas quando verificável; P1: paginação real, cabeçalhos repetidos, turno real e observações. Todos os alunos da turma numa disciplina, sem recalcular notas. |
| templates/pdf/ministerio/PautaTrimestralV1.tsx; hooks/useOfficialDocs.tsx | Recebe MiniPautaPayload e uma disciplina, não pauta consolidada; MAC/NPT/MT fixos; QR fictício; paginação fixa; largura MAC inconsistente | P0/P1: identificar consumidores; renomear como mini-pauta trimestral se necessário, encaminhar pauta administrativa para gerador consolidado; corrigir autenticidade, componentes e layout. Não eliminar consumidores sem migração. |
| templates/pdf/ministerio/PautaGeralV1.tsx | Estrutura consolidada correcta, A3, 18 alunos/página; nomes truncados a 40/10 caracteres; componentes fixos; sem divisão horizontal; data em branco | P1: nomes completos ou legenda inequívoca, componentes do regime, paginação horizontal se necessária, distinguir data de emissão de data de assinatura. |
| templates/pdf/ministerio/PautaAnualV1.tsx | Estrutura anual correcta; largura diminui com número de disciplinas; suporte técnico-profissional (PAP, estágio, projecto) não comprovado | P0: validar resultados contra leitor oficial e regime publicado, não inventar fórmulas; P1: legibilidade e paginação horizontal, tratamento explícito de vazio. |
| lib/aluno/boletimPdf.ts | Documento de acompanhamento de avaliações lançadas, não boletim consolidado; nomes truncados; contexto de turma/ano não consta do contrato do renderer | P1: preservar distinção de acompanhamento vs resultados publicados; disponibilizar boletim consolidado quando autorizado; identificação académica e paginação legível. |
| app/secretaria/(portal-secretaria)/relatorios/mapa-aproveitamento/ui.tsx | Gerar mapa apenas consulta e apresenta tabela; sem PDF nesta interface, sem agregados de aproveitamento, ano não enviado explicitamente | P1: exportação efectiva com contexto explícito, totais e percentagens por disciplina/turma, denominadores definidos e coerentes com resultados oficiais; não inferir reprovação de notas ausentes. |
| lib/horarios/renderHorarioTurmaPdf.tsx; templates/pdf/horarios/QuadroHorario.tsx | versaoId explícito não validado como publicado; erro da consulta de versão ignorado; disciplina reduzida a 3 caracteres; sem professor/sala por aula ou aula conjunta | P0: validar versão, escola, turma, ano e estado; distinguir falha de consulta de ausência. P1: nomes completos ou legenda, professores, salas, turno oposto/sábado e aula conjunta mantendo turma de origem; preservar slots históricos referenciados. |

## Pendências de inspecção (não são defeitos confirmados)
- lib/documentos/oficiaisBatchServer.tsx e inngest/functions/pautas-lote.ts: reconciliar boletins alternativos, snapshots, filas, URLs e falhas parciais.
- lib/pedagogico/pauta-geral.ts e pauta-anual.ts, publicação e processor nativo: validar fontes, regras, autorização e runtime Cloudflare.
- Horário geral da escola e horário individual docente: localizar geradores efectivos; comprovar cobertura integral e deduplicação de aulas conjuntas.
- Confirmar quais caminhos estão activos na UI, inclusive Direcção Pedagógica, Secretaria, professor e aluno.
- Verificar cache de endpoints autenticados, QR externo (QuickChart) e integridade do hash; não transmitir dados pessoais a terceiros.

## Critérios de aceitação
- Fonte canónica única por resultado; tenant, ano, turma, matrícula, período e versão curricular explícitos; RLS intacta, sem service_role como atalho.
- Mini-pauta: uma disciplina, todos os alunos elegíveis. Pauta trimestral administrativa: todas as disciplinas e alunos. Pauta final: resultados anuais oficiais. Boletim: um aluno, distinguir acompanhamento de resultados publicados. Mapa: agregados reconciliáveis. Horários: versão publicada, âmbito correcto e aulas conjuntas sem duplicar carga docente.
- Testes com fixtures de 0, 1, 18, 19, 40, 41 e 60 alunos; 14+ disciplinas, nomes longos, notas nulas/zero, escala qualitativa, regimes distintos, anos históricos, sábado e aulas conjuntas.
- Renderizar PDFs reais em testes, extrair texto e verificar contagem/identidade de alunos, notas, páginas, cabeçalhos, ausência de truncamento e correspondência com payload; inspecção visual de A4/A3.
- Testar falhas de consulta, lote parcial, acesso entre tenants, versão não publicada e ausência de QR. Não confundir teste de presença de código com validação do PDF.
- Reutilizar geradores e contratos existentes; sem novos módulos ou infraestrutura, sem replay histórico, sem alterar fórmulas regulamentares não certificadas.
- Entregar evidências por documento, testes executados e bloqueios. Não declarar homologação integral apenas com CI verde.

## Sequência
P0: integridade de boletins, autenticidade, regime/escala, versão publicada. P1: reconciliação de pautas, horários completos, mapa exportável, paginação e legibilidade. P2: identidade visual consistente. A implementação deve ser tratada em delta próprio; este commit é exclusivamente documental.


## Backlog actualizado — PR #788

Estado: intervenções incrementais gravadas na branch; compilação, CI e renderização real ainda não comprovados nesta auditoria. A tabela original mantém-se como histórico dos achados, não como lista de defeitos necessariamente presentes no HEAD.

| Prioridade | Entrega pendente | Critério de conclusão |
|---|---|---|
| P0 | Leitor comum de mini-pauta | Reutilizar metadados institucionais reais e classificações persistidas; autorização própria por perfil, sessão e RLS intactas. Não chamar endpoint docente a partir da administração. |
| P0 | Botões administrativos | Ligar GradeEntryWorkspace (Secretaria e Pedagógico) e modal de notas de TurmaDetailClient ao mesmo MiniPautaV2; contexto explícito de ano, turma, disciplina, oferta e período; exportar dados persistidos, não alterações locais. |
| P0 | Contratos de leitura | Reconciliar pauta-grid, /api/secretaria/notas (roster) e lib/professor/pauta-get.ts; respeitar componentes, escala, isenções, médias diferidas e distinguir resultados anuais de trimestrais. Não duplicar fórmulas. |
| P0 | Cobertura de alunos | Investigar limite padrão 50 em pauta-get.ts e limites de notas; paginação completa e estável, sem omissões nem duplicações por matrícula. |
| P0 | Autorização e cache | Cruzar sidebar, guards, endpoints, RPCs e RLS para cada perfil; verificar cache autenticado de /api/aluno/; testar isolamento entre escolas e anos. |
| P0 | Boletim em lote | Confirmar todos os consumidores com ano explícito; tratar efeitos parciais de emissão e idempotência antes de repetir lote; confirmar elegibilidade e tipo documental. |
| P0 | Horário publicado | Completar validação explícita do ano; verificar acesso de leitura da Secretaria e Direcção Pedagógica sem exigir escrita indevidamente. |
| P0 | Homologação | Typecheck, testes comportamentais, CI e PDFs reais; verificar regressões das alterações incrementais antes de merge/deploy. |
| P1 | Pautas | Passar componentes e nota de corte reais ao template; não mostrar MT diferida como resultado final; cabeçalhos repetidos, observações, nomes completos e paginação horizontal; certificar regime técnico-profissional. |
| P1 | Boletim individual | Distinguir acompanhamento de boletim oficial; corrigir quebras de linha/página e completar metadados académicos. |
| P1 | Mapa de aproveitamento | Validar exportação adicionada, ano explícito, identificação da escola e agregados por disciplina com denominadores correctos. |
| P1 | Horários | Nomes legíveis, professor/sala, aulas conjuntas, sábado e turno oposto; exportações geral da escola e individual docente. |
| P1 | Autenticidade | Reconciliar snapshots, hash, QR, emissão oficial vs conferência e serviços alternativos; evitar envio de dados pessoais a terceiros. |

### Progresso já registado (não equivale a homologação)
- Horário: filtro de versão publicada por escola e turma e propagação de erro de consulta.
- Mini-pauta: marca de conferência, QR condicional, paginação dinâmica; contrato opcional de componentes e nota de corte no template e hook (consumidores ainda por ligar).
- Pauta trimestral de disciplina: identificação como mini-pauta, QR condicional e paginação dinâmica.
- Pautas geral/anual: alterações incrementais de layout e tratamento de vazio; confirmar resultado efectivo no HEAD e em PDF.
- Boletim em lote: ano no hook, erros explícitos no endpoint e botão na ficha da turma. Não é uma emissão atómica comprovada.
- Ficha da turma: modelos vazios de mini-pauta identificados como Excel; rascunhos geral/anual recebem ano explícito.
- Boletim do aluno: título de acompanhamento e tentativa de quebra de nomes de disciplinas.
- Mapa de aproveitamento: botão de exportação PDF e protecção contra filtros desactualizados.

### Pontos estratégicos de acesso
- Aluno: Notas/Documentos; preservar autorização e gate financeiro.
- Professor: grelha de notas da disciplina; mesmo gerador de mini-pauta.
- Secretaria e Direcção Pedagógica: grelha partilhada GradeEntryWorkspace e modal de notas da turma; mini-pauta preenchida, não modelo vazio.
- Ficha da turma: boletins em lote, pautas consolidadas e modelos explicitamente identificados.
- Quadro de horários: exportação da turma e, futuramente, da escola; agenda docente: horário individual.
- Relatórios: mapa de aproveitamento.

Não criar módulos, templates duplicados, permissões artificiais ou novas fórmulas para fechar este backlog. Sessão real do Zinga dispensada pelo utilizador nesta etapa; testes autenticados com fixtures e isolamento continuam necessários.


### Execução P0 pendentes (19/12/2026, sobre a9b4981)
- **Metadados institucionais canónicos — fechado no leitor docente/mini-pauta de conferência:** pauta-get devolve nome/logo da escola do tenant, ano do contexto, professor atribuído e Director Pedagógico único da escola em headers; workspace deixou de inventar província/escola/hash. Província não consta do registo `escolas` (nome/nif/endereço/logo) e é omitida no template; conferência sem hash/QR. Pautas geral/anual continuam com província/directores `—` no builder administrativo (P1 autenticidade/metadados).
- **Reconciliação dos leitores de notas — fechado entre pauta-get e pauta-grid:** agregação de componentes/alias NPT-PT/isenção/MT diferida numa só regra (`lib/academico/pauta-componentes.ts`); docente passou a expor `is_isento` como o administrativo. Roster pedagógico continua via RPC `klasse_pedagogical_grade_read_v1` (contrato próprio, não duplicado aqui).
- **Limite de 50 alunos — fechado:** roster e notas do leitor docente paginados com contagem exacta e ordem estável; truncagem/duplicação = 503, nunca lista parcial. Teste comportamental com 60 alunos.
- **Homologação PDFs/CI — parcial até CI verde:** PDFs reais renderizados localmente (mini-pauta 60 alunos/3 págs A4, trimestral 60/3, geral 60×14/4 págs A3, anual 60×14/4, mini-pauta vazia 1 pág; texto extraído confirma 60/60 alunos e conferência não oficial). Corrigida cor literal inline no PDF do mapa (auditoria transitiva de tema). Restantes vermelhos de CI por diagnosticar na head publicada.

### Execução P0 parciais (19/12/2026, sobre 38c874a)
- **Autorização e cache — fechado no código dos geradores/leitores:** Service Worker deixa de servir qualquer rota `/api/` de cache partilhada (professor, aluno, secretaria e validação pública network-only; `DATA_CACHE` v4 purga a v3). pauta-grid e mini-pautas (XLSX) deixam de descartar `error` de consultas (erro = 503 simples, nunca falso 404 nem mensagem crua), mini-pautas pagina alunos com contagem exacta e todas as respostas destes endpoints levam `private, no-store`. RLS intacta, sem `service_role`; isolamento entre escolas/anos provado por testes comportamentais com fixtures, não por sessão real (dispensada nesta etapa).
- **Boletim em lote — fechado:** tipo canónico `boletim_trimestral` (não `declaracao_notas`), elegível em frequência (activa/ativo/matriculado) e no fecho (concluido/reprovado), pré-voo de elegibilidade + acesso documental de todos antes de emitir qualquer um, leituras agrupadas/paginadas com contagem exacta, emissão idempotente por matrícula (repetir reutiliza), manifesto por matrícula com lote incompleto assinalado (207 + ficheiro `Boletins_INCOMPLETO`), template com escola/curso/classe/resultado e «Conta p/ média» em vez de Oficial/Não oficial. PDF real: lote de 40 alunos/14 disciplinas, 40 págs A4, 40/40 presentes. Média final continua `null` no snapshot do lote (sem fórmula duplicada; classificação final por disciplina e hash sobre conteúdo ficam no P1 autenticidade).
- **Horário publicado — fechado:** `versao_id` explícito só aceite se publicado daquela turma/escola (rascunho ou outra turma = 409 simples, sem cair para outra versão), `ano_letivo_id` validado contra a turma (409), erro de consulta = 503 sem mensagem crua, quadro/slots/disciplinas paginados com contagem exacta, exportação como leitura (`schedules.read`/papéis de horário sem exigir escrita; editor delegado continua limitado à versão oficial). PDF real A4 horizontal renderizado. Professor/sala/aula conjunta e nomes completos continuam P1.

### Formatação — rodapé comum (19/12/2026, sobre f376706)
- **Rodapé comum fechado:** um só contrato de conteúdo (`lib/pdf/rodapeDocumento.ts`) e um só componente React-PDF (`templates/pdf/RodapeDocumento.tsx`), reutilizados por mini-pauta, mini-pauta trimestral, pauta geral, pauta anual, boletim em lote, certificado, declaração de matrícula, quadro de horários e mapa de aproveitamento; equivalente pdf-lib no template institucional (boletim do aluno, lista nominal/frequência/presença, extracto) e na lista nominal A4. Mesma posição (base 18pt, margens 24pt), mesma tipografia (Helvetica 7pt), linha superior e cunho editorial institucional «KLASSE · Plataforma de Gestão Escolar · www.klasse.ao» em todos — para não parecerem documentos diferentes.
- Conteúdo verdadeiro: escola só dos metadados canónicos, emissão só quando real, referência/hash só quando existe, natureza honesta (oficial vs conferência/acompanhamento não oficial), paginação real «Página X de Y» em todas as páginas (sem «1 de 1» fixo nem assinaturas antigas «Powered by»/«Processado pelo Sistema»). Conteúdo reserva 46pt inferiores para não sobrepor assinaturas.
- Homologação: PDFs reais multipágina de todos os tipos renderizados e texto extraído — rodapé e paginação correctos em todas as páginas (mini-pauta 60/3, trimestral 60/3, geral 60×14/4 A3, anual 60×14/4, boletins 40/40, certificados 2/2, declaração 1/1, horário 1/1, mapa 60/4, boletim do aluno 4, lista nominal 60/3); inspecção visual lado a lado confirma a mesma família. Mapa sem nome da escola no contrato da UI — omitido, nunca inventado. Boletim em lote sem data de emissão no snapshot — omitida. Fiscal fora do âmbito académico.
- Plano de aula (HTML/print) incluído no mesmo cunho editorial, com paginação real nas margens de impressão (@bottom-left/center/right). Guardas que assertavam as assinaturas antigas actualizadas para o cunho novo, sem enfraquecer.

### Formatação — cabeçalho comum (19/12/2026, sobre c84d524)
- **Cabeçalho comum fechado:** um só contrato de conteúdo (`lib/pdf/cabecalhoDocumento.ts`) e um só componente React-PDF (`templates/pdf/CabecalhoDocumento.tsx`), reutilizados por mini-pauta, mini-pauta trimestral, pauta geral, pauta anual, boletim em lote, certificado (variante Times dentro da moldura), declaração de matrícula, quadro de horários e mapa de aproveitamento; equivalente pdf-lib no template institucional (boletim do aluno, extracto) e na lista nominal A4; plano de aula alinhado no HTML/print. Mesma identidade: tutela quando aplicável, escola canónica em maiúsculas com logótipo de proporção preservada, natureza à direita coerente com o rodapé (oficial vs conferência/acompanhamento não oficial), título em maiúsculas, contexto numa ordem única (ano lectivo, curso, classe, turma, turno, sala, disciplina, professor, trimestre, período, aluno) e regra verde da família KLASSE, em A4/A3 vertical e horizontal.
- **Continuação nunca órfã:** páginas seguintes levam cabeçalho compacto fixo «Escola • Documento (continuação)» com natureza e contexto (turma/disciplina/aluno); documentos paginados por chunks (pautas geral/anual, boletim em lote) montam o compacto no fluxo de cada página de continuação — no lote, cada boletim pagina as suas disciplinas para o compacto nunca aparecer no boletim seguinte.
- **Nada inventado:** `escolas` não tem campo canónico de província — a linha provincial só aparece com província real («Governo da Província de —» eliminado também na trimestral e nos builders de pauta geral); escola genérica «Escola» e «—» omitidos; logótipo só quando existe URL canónica, sem monograma falso. Nome de escola longo quebra sem sobrepor natureza nem logótipo.
- Homologação: PDFs reais multipágina de todos os tipos renderizados e texto extraído (mini-pauta 60/3 com 60/60 alunos, trimestral 60/3, geral 60×14/4 A3, anual 60×14/4, boletins 40/40 sem continuação espúria, certificados 2/2, declaração 1/1, horário 1/1, mapa 60/4, boletim do aluno 4, lista nominal 60/3, nome de escola longo com logótipo 1/1); inspecção visual lado a lado confirma a mesma família. Parciais honestos: mapa continua sem nome da escola no contrato da UI (omitido); boletim em lote sem logótipo/data no snapshot (omitidos); plano de aula em print tem continuação genérica nas margens CSS (sem escola/turma dinâmicas); repetição do cabeçalho de colunas da tabela nas mini-pautas continua P1. Fiscal fora do âmbito académico.
