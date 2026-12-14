-- Dedicated paid progress bulletin. Keep all existing publication predicates,
-- grade-table policies, official views, financial writers and snapshots intact.
begin;
set local lock_timeout = '3s';
set local statement_timeout = '60s';

create function public.aluno_boletim_acompanhamento(
  p_escola_id uuid, p_aluno_id uuid, p_matricula_id uuid, p_turma_id uuid
) returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_rows jsonb;
  v_count integer;
begin
  -- The existing owner+settled entitlement is the authority. An active
  -- session and the complete enrollment tuple are checked in the same call.
  if auth.uid() is null
    or not coalesce(public.klasse_auth_session_live(),false)
    or not coalesce(internal.klasse_grade_portal_paid(p_escola_id,p_matricula_id),false)
    or not exists (
      select 1 from public.matriculas m
      join public.alunos a on a.id=m.aluno_id and a.escola_id=m.escola_id
      where m.escola_id=p_escola_id and m.id=p_matricula_id
        and m.aluno_id=p_aluno_id and m.turma_id=p_turma_id
        and a.deleted_at is null and not coalesce(a.acesso_bloqueado,false)
    )
  then
    raise exception 'BOLETIM_ACOMPANHAMENTO_FORBIDDEN' using errcode='42501';
  end if;

  -- Read numeric entries only. Every join is anchored to the exact school,
  -- enrollment, class and academic session. No averages, final classifications,
  -- teacher metadata, other students or official document contents.
  select count(*)::integer,coalesce(jsonb_agg(to_jsonb(q) order by q.disciplina_nome,q.trimestre,q.avaliacao_nome,q.avaliacao_id),'[]'::jsonb)
  into v_count,v_rows
  from (
    select cm.disciplina_id, coalesce(dc.nome,'Disciplina') as disciplina_nome,
      av.id as avaliacao_id, av.nome as avaliacao_nome, av.tipo as avaliacao_tipo,
      av.trimestre, n.valor as nota
    from public.matriculas m
    join public.notas n on n.matricula_id=m.id and n.escola_id=m.escola_id
    join public.avaliacoes av on av.id=n.avaliacao_id and av.escola_id=m.escola_id
    join public.periodos_letivos pl on pl.id=av.periodo_letivo_id and pl.escola_id=m.escola_id
      and pl.ano_letivo_id=m.session_id and pl.tipo='TRIMESTRE' and pl.numero=av.trimestre
    join public.turma_disciplinas td on td.id=av.turma_disciplina_id
      and td.escola_id=m.escola_id and td.turma_id=m.turma_id
    join public.curso_matriz cm on cm.id=td.curso_matriz_id and cm.escola_id=m.escola_id
    left join public.disciplinas_catalogo dc on dc.id=cm.disciplina_id and dc.escola_id=m.escola_id
    where m.escola_id=p_escola_id and m.id=p_matricula_id and m.aluno_id=p_aluno_id
      and m.turma_id=p_turma_id and av.trimestre between 1 and 3
      and n.valor is not null and cm.disciplina_id is not null
    limit 2001
  ) q;
  if v_count>2000 then
    raise exception 'BOLETIM_ACOMPANHAMENTO_LIMIT' using errcode='54000';
  end if;
  return v_rows;
end;
$$;
revoke all on function public.aluno_boletim_acompanhamento(uuid,uuid,uuid,uuid)
  from public,anon,authenticated,service_role;
grant execute on function public.aluno_boletim_acompanhamento(uuid,uuid,uuid,uuid)
  to authenticated;
notify pgrst,'reload schema';
commit;
