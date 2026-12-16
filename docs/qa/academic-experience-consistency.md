# Academic Experience — consistência entre portais (2026-12-16)

Frente Muse, PR #720 (`feat/academic-experience`) contra #717
(`integration/academic-pedagogical`, `b3af137`), referência backend #719
(`feat/academic-core`, `c19ca311e`). Regra: nenhuma média calculada na
interface é apresentada como oficial; onde o contrato canónico não é
consumível, o estado é declarado provisório ou indisponível.

## Por portal

| Portal | Estado | Evidência / contrato em falta e dono |
| --- | --- | --- |
| Professor | Corrigido (apresentação) | Pedidos de reabertura distinguem aprovação administrativa de disponibilidade efectiva (`can_edit` exacto da #719 confirmado na pauta); notas do aluno declaram completude da média (Fatia A). `ProfessorGradesWorkspace.tsx` está no diff da #719 — não modificado aqui; reconciliação com Academic Core na integração. |
| Secretaria | Corrigido (apresentação) | Central de Aprovações existente reutilizada (`NotasReaberturaPanel` nos tipos `reabertura` da fila, sem novo host/registry/fila): âmbito visível, impacto antes de aprovar/revogar, sucesso só com item do servidor no estado pedido, revalidação após decisão, estados erro/permissão/indisponível/expirada distintos. Excepção administrativa directa com confirmação de impacto. |
| Pedagógico | Parcial / bloqueado | Consulta institucional por turma/disciplina/trimestre funciona sobre o leitor pedagógico candidato; filtros ano lectivo/classe/professor declarados indisponíveis (antes escondidos e, via URL, erro genérico). Contrato em falta: leitor limitado e autorizado por ano/classe/professor — dono Academic Core (#719 regista «bounded grade overview teacher/year filters» por fazer). RPCs candidatas não instaladas: instalação/ACL/JWT real — dono Academic Core/David. |
| Direcção | Consistente (sem alteração) | Reutiliza o mesmo painel de reabertura e o mesmo overview; nenhuma fórmula local nova. Homologação com sessão real pendente. |
| Aluno | Corrigido | A média simples das notas recentes calculada na interface passou a «média simples provisória … não é a média oficial», com a base (n.º de notas) e sem limiares de cor inventados (14/10). Média oficial continua a vir do servidor na área de notas. |
| Balcão | Consistente (sem alteração) | Sem cálculo local de médias académicas encontrado (totais financeiros apenas). Documentos dependem dos resultados canónicos do servidor. |

## Avaliação: quatro momentos

Configurar componentes/pesos e seleccionar o modelo da escola estão
disponíveis nas preferências (identidade do modelo confirmada pelo servidor
na #719). Publicar versão do modelo e reaplicar às turmas existentes estão
indisponíveis e declarados como tal em `AssessmentModelSteps`; consumo
preparado em `lib/academico/assessment-model-reapply.ts` (tipos, adapter
estrito do preview, testes de contrato). Contrato exacto em falta (dono
Academic Core): preview de impacto real no servidor
(`POST .../avaliacao/reaplicacao/preview` → turmas/disciplinas/notas/
documentos/preservadas + digest), confirmação ligada ao digest
(`POST .../avaliacao/reaplicacao`, 409 em digest obsoleto), preservação de
regras fechadas e revalidação após escrita. Sem esse contrato não há
simulação de impacto nem reaplicação.

Nota de reconciliação: `AvaliacaoUnificadaClient.tsx` está no diff da #719
e não foi modificado nesta frente; a copy «Ofertas antigas…» introduzida
nesse diff deve passar a classes/turmas na integração (dono Academic Core).

## Fórmulas locais restantes (inventário)

- `GradeEntryGrid.calculateMT` (partilhado Fatia B): preview só com
  componentes completos declarados pelo servidor; estatísticas da turma e
  correcção silenciosa legacy por tratar quando o contrato de lançamento
  pedagógico estiver instalado (dono: Muse após contrato Academic Core).
- `GradeEngine`/`raa-formulas`: cálculo no servidor (pauta geral/fechamento),
  não apresentação; paridade com o escritor canónico é do Academic Core.
- Preview de pauta em `AvaliacaoUnificadaClient` (diff #719): exemplo com
  notas fictícias já rotulado na #719.

## Validação

Testes de comportamento dos helpers e do adapter de reaplicação; checks da
head reportados na PR com contagens reais. Sem homologação visual/HTTP com
sessão real nesta frente; checks sintéticos de viewports/temas são regressão,
não aceitação.
