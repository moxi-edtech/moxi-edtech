# Colégio Mamagama: notas na entrada a meio do ano lectivo

**Estado: decisão documentada; suporte técnico por validar.** Este documento não implementa importação nem autoriza alterações em produção.

## Decisão

- **Trimestres fechados:** trazer apenas a classificação trimestral oficial de cada aluno por disciplina, no ano lectivo e turma correspondentes, conferida pela secretaria. Usar a pauta homologada da escola como fonte. Não obrigar os professores a relançar prova por prova nem inventar avaliações para preencher o histórico.
- **Trimestre em curso:** lançar normalmente as avaliações no KLASSE. Se já houve avaliações neste trimestre antes da entrada, reconciliá-las com os professores para não perder nem duplicar notas.
- **Pauta final:** usar as classificações oficiais de todos os trimestres exigidos pela regra da classe e disciplina. Uma classificação em falta fica pendente, não vira zero nem é ignorada para fechar uma pauta incompleta.

## Antes de implementar

1. Confirmar se o KLASSE já aceita registar ou importar uma classificação trimestral consolidada e se o cálculo e a impressão da pauta final a consomem sem depender de avaliações individuais.
2. Validar com dados fictícios: trimestre fechado + trimestre lançado no KLASSE, nota em falta versus zero real, disciplina ou matrícula sem correspondência, reimportação sem duplicar nem substituir notas já validadas.
3. Conferir a pauta final gerada contra uma pauta de referência da escola, com as regras correctas de escala, ponderação e arredondamento, antes de qualquer importação real.

**Fora do escopo:** migração de propinas, dados de produção e alterações de código nesta PR.
