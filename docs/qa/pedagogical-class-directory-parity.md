# Paridade académica de Turmas (#812)

- A Direcção Geral e o Pedagógico usam os mesmos filtros, cabeçalho/linhas da tabela, cartões e identificação da ficha. A tabela do Pedagógico recebe apenas a página já autorizada de turmas e as acções do portal; não pede dados administrativos.
- Os atalhos de horário, currículo, edição e atribuição na ficha conservam os guardas existentes. Sem mudança SQL, de RLS, de writers ou de permissões.
- Não há consultas novas nem polling para alternar cartões/tabela. Lotação não disponível não é apresentada como zero; não se mostra o indicador misto de saúde financeira.
- A ficha partilha a identificação e apresenta as acções académicas disponíveis. A grelha de alunos, pautas e impressão nominal ainda não foram unificadas: o leitor administrativo de detalhe inclui pagamentos e email docente. Não é um leitor académico para reutilizar directamente.
- Validar em homologação a mesma escola e as mesmas turmas com sessões independentes, inclusive as acções limitadas por capacidade, e conferir turma de outro estabelecimento. O ensaio visual usa dados sintéticos; não substitui esse teste.
