# Pauta trimestral técnico-profissional: primeira entrega

## Evidência confirmada

- O [Decreto Presidencial n.º 167/23, arts. 14.º e 30.º](https://www.ucm.minfin.gov.ao/cs/groups/public/documents/document/aw4z/njc2/~edisp/minfin3676653.pdf) enquadra o ensino técnico e remete a avaliação para normas específicas. Não escolhe componentes, pesos ou arredondamento para a pauta trimestral de ACL.
- O [Decreto Executivo n.º 276/20](https://lex.ao/docs/ministerio-da-educacao/2020/decreto-executivo-n-o-276-20-de-24-de-novembro/) declara aplicação ao ano lectivo de referência. Não é fonte confirmada para ACL em 2026/2027. O RAA 106/26 do ensino geral não é substituto.
- Na pesquisa de 17/12/2026 não se verificou uma norma vinculativa de ACL com a grelha trimestral, nem uma política registada no catálogo `assessment_policy_versions` de produção. Não semear números de exemplos. A recuperação curricular da ACL é independente (#748).

## Contrato

O currículo publicado da própria turma confirma que o curso pertence à Formação Média-Técnica regular. A mesma política trimestral serve os cursos desse regime, incluindo ACL, sem criar uma regra por curso. O catálogo existente é a única fonte de aprovação: a chave `raa.pauta.trimestral.formacao_media_tecnica_regular` precisa de referência, documento e vigência que cubra todo o trimestre. Sobreposição ou cobertura parcial permanece sem selecção. Não se escolhe a política técnica por nome, por escola, por UUID vindo da UI ou pela fórmula de ensino geral. PAP, Projecto e Estágio mantêm os próprios contratos.

`source_confirmed` **não autoriza publicar**: é a identificação da versão documental. A política de lançamento e fecho requer o modelo e os componentes de nota da oferta, associados à versão e congelados por período. A pauta oficial tem de ler o mesmo resultado do fecho, nunca recalcular com pesos correntes. Nota zero é nota; componente não entregue é pendente. Nenhum consumidor de produção é modificado neste candidato.

## O que falta para a primeira pauta de ACL

1. Homologar/publicar a versão curricular corrigida sem apagar oferta, nota ou vínculo docente.
2. Obter do MED/Direcção Nacional ou da instituição responsável o regulamento comum da Formação Média-Técnica aplicável à ACL 10.ª em 2026/2027 (com alcance formal confirmado): componentes obrigatórios, fórmula e arredondamento, escala, ausências/isenções e modelo oficial de pauta. Uma pauta antiga é útil para layout, não certifica a regra.
3. Usar a versão confirmada no modelo existente por oferta e trimestre. Validar em duas escolas fictícias: guardar como professor/Pedagógico, fechar com o perfil autorizado e abrir PDF com o mesmo resultado, preservando zero, ausência, isolamentos e notas históricas. Incluir escrita concorrente e repetição da publicação.

## Ensaios

PostgreSQL hosted de homologação: candidato e fixture aplicados apenas na mesma transacção de teste; fonte em falta, rascunho ignorado, escopo, cobertura parcial, vigência exacta, ambiguidade e ausência de grants directos passaram. Rollback confirmado para a função e para as linhas de fixture. A fixture não é uma prova de homologação da pauta oficial ponta a ponta.
