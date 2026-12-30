# E04 — Telemetria de produção
Complemento de AUDITORIA_COMPATIBILIDADE_LEGACY_20261219.md.

Cloudflare Workers Observability, 2026-12-19 11:30–16:10 UTC. Consultas dry, sem alterações de produção. Filtros server.address=app.klasse.ao, user_agent.os.name=iOS, user_agent.os.version starts_with 15. Runs u0kc103iorewlbaebi9v6fnz (agregação) e k9a0rt7hogu16dpk781g9civ (eventos). Ambos COMPLETED.

Quatro spans HTTP, todos iOS 15.8.8 / Mobile Safari 15.6.8 / WebKit 605.1.15, modelo genérico iPhone. Dois HTTP 200, um 307, um 304. Nenhum 5xx observado neste recorte. Todos outcome ok.

| Localidade aproximada | Rota sem query | HTTP | Versão Worker |
|---|---|---|---|
| Luanda | /api/auth/handoff | 307 | 9e674180-b740-4ff0-99fb-5af6ecaee5ae |
| Luanda | /_next/image | 200 | 9e674180-b740-4ff0-99fb-5af6ecaee5ae |
| Benguela | /favicon-32x32.png | 200 | fda87a53-6204-4d78-9194-3b9119d3ee12 |
| Benguela | /manifest-professor.json | 304 | fda87a53-6204-4d78-9194-3b9119d3ee12 |

Os eventos agrupam-se aproximadamente às 14:20 e 15:39 UTC; não correspondem inequivocamente às 12:52 do screenshot. A geolocalização é inferida pela rede. Não há prova de que sejam o mesmo dispositivo, utilizador ou sessão. O 307 não prova sucesso da autenticação; respostas de assets não provam renderização da página. Amostragem e cobertura dos spans limitam inferências. Não foi consultado Sentry nesta etapa. Nenhuma stack cliente obtida.

Conclusão: tráfego legado confirmado em produção, incluindo handoff de autenticação e manifesto de professor, em duas versões do Worker. Correlação exacta com incidente permanece inconclusiva. Próximo passo: E05 auditoria de bundles/APIs e reprodução real, além de verificar telemetria cliente. Nenhum token, cookie ou query string persistido neste documento.
