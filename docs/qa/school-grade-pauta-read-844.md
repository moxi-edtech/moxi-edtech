# #844 — consulta de notas, correcção incremental de autorização

Na homologação do Director Pedagógico, a consulta da pauta de História devolveu 200 sem alunos enquanto o acompanhamento oficial reconheceu uma matrícula elegível e uma nota MAC 13. O leitor antigo fez uma junção directa de `matriculas` com `alunos!inner`; ambas as tabelas têm a barreira RLS privada do Pedagógico. Não é falha de MV, nem deve ser resolvida removendo RLS.

## Contrato
- Instalar apenas `supabase/ops/candidates/school_grade_pauta_read_v1.sql` no ambiente autorizado, depois de CI/validação e antes de publicar o consumidor. Não repetir migrações históricas.
- A chamada autenticada `pauta-grid?consulta=1` usa a nova RPC `school_grade_pauta_read_v1` em ambos os portais. A RPC exige sessão viva, tenant exacto, papel/capacidade `grades.read`, turma/ano/disciplinas/oferta/período canónicos, escopo curricular e por aluno. Não retorna perfil pessoal ou outros dados privados. Não escreve notas nem modifica RLS/grants de tabelas.
- A lista é limitada a 200 alunos, as notas a 10.000; exceder os limites, conflito curricular, escopo incompleto ou contrato ausente são falhas explícitas. Zero confirmado (`sem_alunos`) é diferente de erro. Só a descarga documental solicita também os outros trimestres canónicos para MT/MFD.
- Os fluxos antigos de Balcão/Secretaria sem `consulta=1` mantêm o contrato anterior. Não há fallback para raw read em caso de falha.
- O painel da Direcção-Geral é independente do resumo geral: resolve o ano/contexto pelo seu próprio endpoint autenticado.

## Gates
Executar PG17 `run_school_grade_progress.sh` e CI frontend. Em homologação, repetir a sessão autorizada DP e DG, consultar as ofertas sintéticas Humanas (MAC 13, NPT vazio, aluno correcto) e CEJ (MAC 12, NPT 14, MT 13, conclusão); verificar classe sem alunos, retorno ao filtro/foco, falha explícita de scoped read e mini-pauta. Negativas: perfil professor, cross-tenant/class/offering, sessão revogada, capacidade ausente, aluno fora de escopo, turma superior a 200, componente técnico NPT. Só promover depois da prova efectiva. Rollback compatível: voltar o consumidor web; a nova RPC é apenas leitura, sem alterar tabelas.
