# Director Pedagógico — instalação de cursos e oferta formativa

PR #667, incremento 2026-12-12. **Não autoriza a instalação ainda.**

## Baseline confirmado no catálogo de homologação
- `curriculo_install_orchestrated(uuid,text,uuid,boolean,boolean,jsonb,jsonb,text)`: owner postgres, SECURITY DEFINER, md5(btrim(prosrc)) 33d346136a7682a1b89d8a60fd22a50d.
- `ensure_k12_course_offering(uuid,uuid,text)`: owner postgres, SECURITY DEFINER, hash 144557a740033b1e1ce4c9cd100ec241.
- `lock_curriculo_install(uuid,text,uuid)`: owner postgres, SECURITY DEFINER, hash c0e6d2673464fb91d87dec53065e9509.
- O orquestrador cria curso/classes/rascunhos/matriz e pode publicar e gerar turmas. O endpoint chama a oferta educativa em outra transacção. Não basta ampliar a lista de papéis.
- O executor curricular NOLOGIN/NOBYPASSRLS não tem INSERT em cursos/classes ou qualquer acesso de tabela à oferta e ao calendário oficial. Tem INSERT em disciplinas_catalogo e curso_curriculos/curso_matriz; UPDATE por coluna, não por tabela, em algumas relações. Conferir policies, grants de coluna, triggers e chamadas transitivas antes de propor qualquer alteração.
- Leitor de estrutura, guard de preparação e escritor c667 ainda ausentes no catálogo hosted. O inventário somente-leitura `supabase/ops/tests/pedagogical_course_offering_preflight.sql` foi executado em homologação: prerequisites=false, restricted installer=false, restricted role=true.

## Incremento publicado
O HTTP do instalador existente deixa de devolver ok:true quando a associação à oferta/calendário falha ou retorna sem identificador. Distingue instalação já gravada de associação pendente, sem sugerir reinstalar o modelo. Regressão estática adicionada à suíte existente. Mantém os guards e os escritores SQL intactos.

## Desenho do incremento seguinte (ainda não implementado)
1. Reconciliar os corpos dos instaladores canónicos e o lock existente para permitir execução de um núcleo comum com identidade restrita e RLS. Preservar consumidores legados; não criar segundo motor, nem chamar um escritor postgres para contornar RLS.
2. Primeira capacidade pedagógica: instalação de preset oficial como rascunho, classes e disciplinas explicitamente seleccionadas, ano activo, autoridade institucional e cobertura de todos os polos. Proibir auto-publicação, geração automática e configuração financeira no acto de instalação; reutilizar os escritores separados para publicação/geração posteriormente.
3. Associar calendário MED e oferta à mesma transacção de instalação; para DP não escolher outro ano silenciosamente nem reactivar oferta histórica. Conflito de identidade, currículo existente, ausência/ambiguidade de perfil oficial ou falha de oferta deve impedir mutação parcial. Reparação de legado é operação explícita, não reinstalação.
4. Preparar diff exacto de funções, RLS e grants mínimos para aprovação; testar isolamento, sessão revogada, ano/polo, duplicidade, rollback integral, retry e concorrência, regressões do onboarding, publicação e ofertas existentes, JWT real e mobile/desktop antes de activar. UI usa o catálogo e o editor existentes.

## Limitações
Máquina de desenvolvimento não respondeu (timeout). Publicação feita directamente no GitHub, sem teste local de TypeScript ou PostgreSQL do novo incremento HTTP. Não houve alteração de RLS, instalação de SQL, merge ou deploy. Nenhuma nova aprovação é solicitada sem diff SQL exacto.


## Incremento de integração (2026-12-13)
- Aprovação 0667 registada; SQL original preservado. CI do SHA e7cfee5a: 26/26, PG17 descartável com atomicidade, falhas MED, concorrência e legado draft. Não é prova hosted.
- `CurriculumConfigurationWorkspace` expõe Instalar curso no mesmo contexto curricular DP, por flag server-only `KLASSE_PEDAGOGICAL_COURSE_INSTALL_ENABLED`, desligada por omissão, e gate curricular existente.
- Reutiliza o catálogo de presets e `CourseCreateModal` em modo oficial: classes reais activas, prévia das disciplinas oficiais (não promete ler as adaptações escolares se a policy legada depende de profiles), sem novo curso manual, nome custom, publicação ou geração automática. O escritor SQL preserva os overrides escolares.
- GET do endpoint existente devolve a prévia exacta do modelo/ano, sem service role. POST DP estrito invoca exclusivamente `klasse_pedagogical_course_install_v1`. Sucesso só com oferta UUID, curso UUID, preset/ano esperados e rascunho. Não chama associador legado fora da transacção.
- Um pedido por clique; conflito/resultado incerto exige actualizar a lista antes de repetir. A leitura existente de status DP passa a percorrer páginas limitadas do ano activo e seleccionar a versão mais recente por curso/classe, evitando ocultar o novo curso por truncagem a 50.
- Testes unitários novos e CI publicados. Máquina local não respondeu; TypeScript, UI autenticada, HTTP e novo CI não confirmados neste incremento. Flag permanece fechada; pré-requisitos SQL hosted e suporte a polos enforced pendentes. Nenhum SQL alojado aplicado, merge ou deploy.
