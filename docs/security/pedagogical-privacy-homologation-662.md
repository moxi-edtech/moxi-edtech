# PR #662 — homologação incremental de privacidade

NO-GO. Aprovação explícita dos oito hashes registada em commits APPROVE individuais. Três predecessores anteriormente aprovados e sete novos incrementos foram instalados individualmente no projecto de homologação; o catálogo e ledger confirmaram a instalação. Último candidato raw read/storage continua pendente da validação HTTP prévia. Sem replay histórico, mudança em produção, activação de gates ou privacy=true. Os buckets oficiais estão privados, vazios e equivalentes à configuração de produção. Não foram criados actores de teste nesta intervenção; homologação JWT bloqueada. Testes locais dirigidos: backend 40/40, módulos partilhados 8/8; typecheck local previamente exit 0. CI publicado anterior não certifica este delta. Publicação exclusiva na PR para CI não implica promoção ou homologação JWT.

Manifesto: `supabase/ops/candidates/pedagogical_privacy_rollout_manifest.json`.

Risco residual: links assinados anteriores não são invalidados pelas novas policies. Não habilitar leitores privados antes de provar todos os consumidores e autorizar o contrato de activação.
