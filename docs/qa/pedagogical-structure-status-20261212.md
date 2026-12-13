# Director Pedagógico — classes base e oferta formativa

PR #667. Incremento de leitura, não conclusão da autonomia.
- Mantém o workspace curricular canónico e os endpoints de cursos/classes. A projecção de definições académicas usa o papel restrito existente (RLS activa, sem BYPASSRLS), ano activo, tenant e competência. Metadados curriculares são institucionais; não inclui contagens de alunos, docentes ou polos.
- Paginação por cursor até 50 por pedido, consumidor não declara carregamento integral com cursor repetido, linha duplicada ou falha de sessão. O perfil exacto nunca usa o leitor legado com enriquecimento de docente. A vista de estatísticas mista não é aberta ao perfil.
- Encontrado: canManageEscolaResources aceitava qualquer vínculo escolar; criação/edição/eliminação estrutural por API agora usa o autorizador curricular exacto. Validar regressões HTTP de todos os consumidores legados antes de promoção.
- PostgreSQL 17 descartável aprovado com resolvedor institucional proposto e RLS do executor reconstruída na fixture. Sessões simuladas, não JWT real. TypeScript e 45 testes dirigidos aprovados.
- Candidato de escrita de classes base pendente de aprovação c667. Não executado. O modal de classes fica em consulta para DP enquanto o gerador de turmas mantém os seus guards.
- Oferta formativa: o curriculo_install_orchestrated instalado é SECURITY DEFINER de postgres, hash md5(btrim(prosrc)) 33d346136a7682a1b89d8a60fd22a50d. O instalador escreve várias tabelas e encadeia publicação/geração; não liberar por alias de papel nem usar a sequência manual não atómica do marketplace. Reconciliar o orquestrador e ensureCurriculumCourseOffering, calendário, idempotência e regressões antes de expor instalação. Remoção de curso encadeia turmas/matrículas/currículos: permanece fora do perfil.
- Nenhuma mudança RLS executada, nenhum SQL hosted aplicado, sem merge/deploy/produção.
