# Cabeçalho institucional territorial
Branch independente da #788. Estado: implementação incremental, sem certificação territorial completa.

## Fonte e contrato
- Reconciliar localização recolhida em onboarding_requests com identidade institucional persistida da escola. Não inferir da morada ou naturalidade do aluno.
- Catálogo oficial versionado: Lei 14/24 e Lei 8/25; validar nomes, códigos, relação município/província e designações de órgãos nos diplomas respectivos. Não assumir artigo gramatical por regex.
- Resolver linhas por tutela comprovada e tipo documental. Ausência de localização não autoriza inventar tutela; documentos oficiais devem preservar snapshot e política de emissão.
- Um resolvedor puro, adaptadores React PDF, HTML React e HTML provas; sem chamadas externas durante renderização.
- Preservar RLS, não introduzir service_role. Auditar acesso privilegiado existente em loadInstitution.ts antes de substituir.

## Pontos de integração
P0: lib/provas/branding.ts (quarterlyInstitutionLines), lib/provas/loadInstitution.ts, lib/provas/print.ts; templates/pdf/ministerio/{MiniPautaV2,PautaTrimestralV1,PautaGeralV1,PautaAnualV1,CertificadoBatchV1}.tsx; lib/documentos/certificadoSnapshot.ts.
P1: app/secretaria/documentos/_print/PrintLetterhead.tsx e consumidores (frequência, ficha, cartão, comprovativo, boletim trimestral, documentos finais); DeclaracaoMatriculaV1, BoletimBatchV1, QuadroHorario, mapa de aproveitamento e validação pública. Não impor cabeçalho governamental a documentos internos/financeiros.
Entrada: lib/crm/school-intake.ts, SchoolIntakeForm, onboarding e dados institucionais; validar no servidor.

## Aceitação
Catálogo completo certificado (21 províncias, 326 municípios, confirmar versão legal), códigos estáveis, pares válidos, aliases explícitos, tutela comprovada, snapshots imutáveis, testes de nulos/acentos/nomes longos/isolamento, renderização real e CI. Reconciliar com #788 antes de merge. Sem migração ou deploy automático.
