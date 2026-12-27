# WhatsApp — candidato conjunto exclusivamente para homologação (não integrar)
   
## Estado 27/12 UTC
Pilha #920 (sender #920 → #923 reset → #924 Central → #931 cobrança) reconciliada com main f4551088; Graph API v25.0 única [versões Meta](https://developers.facebook.com/docs/graph-api/changelog/versions). 72 testes locais dos quatro flows e regressões #918 aprovados. PostgreSQL homogénio: homologação 17.12, produção 17.6, predecessor queue_email MD5 34b04a7391c72fa201c1e198769490b6 em ambos; sem contratos WhatsApp instalados e zero fila saas_billing_whatsapp em ambas. Nenhum DDL nem envio efectuados. Candidato PG17 descartável em CI, não confundir com certificação hospedada.
   
## Critérios antes de qualquer activação
- Candidato conjunto para workflow de homologação exige base main, não draft, CI completo no SHA exacto; **não integrar este PR de QA**, a main publica automaticamente.
- #920: gate BD e app off; autorização por escola/conta/telefone verificado, não partilhado, opt-in institucional separado de WAHA; sem duplicar/recuperar o e-mail histórico; só message ID válido marca aceitação, estado incerto terminal em revisão; consentimento/enrolamento ainda por construir.
- #923/#924/#931: verificar segurança e schema em staging com dados Alfa/Beta exclusivamente, nunca copiar credenciais Meta/fornecedor ou números de produção. Nenhuma referência ou pagamento real. Portal QA: https://klasse-app-homologacao.fornet069.workers.dev (Access).
- Validar primeiro perimeter_only, todas as gates false; depois contrato de endpoint assinatura inválida, envelope inválido, ping cripto com chaves sintéticas exclusivas de homologação. Não abrir bypass Access ao público; não registar endpoint público Meta durante homologação privada. A origem do reset hoje é produção exacta: tornar a variante QA explicitamente isolada por host + projecto, antes de exercer escrita. Não substituir domínio de reset em produção.
- SQL candidatos: comparar **defs/ACL**, testar em PG17 descartável sem replay, instalar só em homologação com autorização e snapshot/rollback; #920 → #923 → #924 → #931, sem activar qualquer gate. Verificar rejeição anon/authenticated, opt-in/withdraw, alteração e partilha de telefone, identidade multi-escola, retry/nonce/expiração, fluxo de pagamento sandbox idempotente, com limpeza íntegra.
- Meta: verificar WhatsApp Manager e estado dos drafts; utilizador tem WhatsApp Web da marca, mas não confundir com chaves/endpoint Meta Cloud API. Decidir coexistência WAHA/humano, fornecedor sandbox, destino avisos, inscrição/consentimento. Nada publicado na Meta, nenhum novo Worker, nenhum custo novo.

## Limites
A presente PR é só candidato ao pipeline de testes, não autorização de merge/SQL/produção/activação externa. Todas as decisões e provas devem ser anexadas à PR de origem ou a esta QA.
