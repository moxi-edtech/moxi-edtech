export const MED_ACTIVITIES = [
  ["LECTIVAS","Actividades lectivas"],
  ["AVALIACOES","Realização de avaliações"],
  ["CLASSIFICACAO","Classificação e lançamento de notas"],
  ["CONSELHOS","Conselhos de notas"],
  ["PAUTAS","Publicação de pautas"],
  ["EXAMES_RECURSOS","Exames e recursos"],
  ["ENCERRAMENTO","Encerramento académico"],
] as const;
export type MedActivity = typeof MED_ACTIVITIES[number][0];
