"""Load the actual canonical RPCs from historical SQL without replaying migrations."""
from pathlib import Path
import re
root=Path(__file__).resolve().parents[2]/'migrations'
functions={
 '20261012194156_billing_retroactive_from_academic_period_start.sql':['gerar_mensalidades_nova_matricula'],
 '20271029150000_enrollment_context_atomic_authorized_create.sql':['matricula_criar_confirmar_por_turma_v1'],
 '20271202030000_bolsa_integral_matricula_ssot.sql':['klasse_autorizar_escrita_bolsa_matricula','klasse_guard_bolsa_mensalidade','klasse_reconciliar_bolsa_matricula','klasse_definir_bolsa_integral'],
 '20271204010000_bolsa_parcial_por_competencia.sql':['klasse_percentagem_bolsa_parcial','klasse_proteger_bolsa_parcial','klasse_guard_bolsa_parcial_mensalidade','klasse_definir_bolsa_parcial'],
}
for file,names in functions.items():
 text=(root/file).read_text()
 for name in names:
  start=re.search(r'CREATE (?:OR REPLACE )?FUNCTION public\.'+name+r'\(',text).start()
  delim=re.search(r'\bAS\s+(\$[\w]*\$)',text[start:],re.I)
  end=text.index(delim.group(1),start+delim.end())+len(delim.group(1))
  print(text[start:end]+';')
