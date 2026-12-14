# Director Pedagógico — preparação de turmas

PR #667, branch fix/pedagogical-interface-parity. Incremento forward-only.
- Reutiliza NextYearClassPlan, GET/PUT existentes e school_next_year_class_plan(uuid,integer,integer,jsonb).
- Baseline instalado em homologação verificado por catálogo: md5(prosrc) 2df63e77be602892ca69e1c0151fd5e8; o candidato recusa divergência.
- O plano é institucional, com uma revisão por escola/ano e sem chave de polo. DP exige competências classes.read/create/edit e curriculum.manage, autoridade actual e cobertura de todos os polos activos e turmas nos anos de origem/destino. Registos órfãos ou incoerentes impedem a operação.
- Preserva CAS, lock de escola, validação do payload, plano aplicado imutável, papéis legados, ACLs e RLS. Auditoria atómica da gravação pedagógica; sem papel administrativo, novas tabelas ou service_role.
- PostgreSQL 17 descartável: writer e guard de polo canónicos, corpo do resolvedor institucional proposto; sessão/rotação simuladas (não JWT real). Dois clientes PostgreSQL autenticados concorrentes: um commit, um 40001 PLAN_STALE. Testa isolamento, negação por polo e tenant, classe externa, duplicidade, capacidade inválida, rotação, revogação, destino sem polo/órfão, gate desligado, ACL privada, imutabilidade e auditoria.
- TypeScript local sem erros; 46 testes unitários dirigidos aprovados. Suíte PostgreSQL integrada ao workflow KLASSE Portal Consolidation.
- Não autoriza a materialização/clone de estrutura e preços nem a virada. Perfil integral mantém bloqueio de release. Homologação hosted e JWT real deste fluxo ainda pendentes; nenhum SQL aplicado a ambientes hosted nem merge.
