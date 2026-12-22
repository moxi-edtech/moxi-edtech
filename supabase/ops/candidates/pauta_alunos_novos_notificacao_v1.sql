-- Candidato (NÃO instalado): alunos novos sem notas em pauta concluída.
-- Trigger canónico na matrícula cobre todos os caminhos (manual, importação,
-- rematrícula) sem aviso por aluno: agrupamento por pauta+trimestre, dedupe
-- 24h por destinatário. Destinatários: DG (admin_financeiro) + DP + professor
-- da pauta. Instalar só por ordem do David, depois do candidato #868.
BEGIN;
CREATE OR REPLACE FUNCTION klasse_private.notify_pauta_alunos_novos()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE r record; v_evento uuid; v_chave text; v_turma text;
BEGIN
  IF NOT coalesce(NEW.ativo, true) THEN RETURN NEW; END IF;
  FOR r IN
    SELECT pc.turma_disciplina_id, pl.numero AS trimestre,
           td.professor_id, dc.nome AS disciplina_nome,
           t.nome AS turma_nome, t.classe_num, t.turno, t.letra, cu.nome AS curso_nome
    FROM public.pauta_conclusoes pc
    JOIN public.turma_disciplinas td ON td.id = pc.turma_disciplina_id AND td.escola_id = NEW.escola_id
    JOIN public.turmas t ON t.id = td.turma_id AND t.escola_id = NEW.escola_id
    LEFT JOIN public.cursos cu ON cu.id = t.curso_id
    JOIN public.curso_matriz cm ON cm.id = td.curso_matriz_id
    JOIN public.disciplinas dc ON dc.id = cm.disciplina_id
    JOIN public.periodos_letivos pl ON pl.id = pc.periodo_letivo_id
    WHERE pc.escola_id = NEW.escola_id AND td.turma_id = NEW.turma_id
  LOOP
    v_chave := 'pauta_alunos_novos:' || r.trimestre || ':' || r.turma_disciplina_id || ':' || r.trimestre;
    v_turma := coalesce(
      nullif(concat_ws(' · ',
        CASE WHEN r.classe_num IS NOT NULL THEN r.classe_num || '.ª Classe' END,
        r.curso_nome,
        CASE upper(coalesce(r.turno,'')) WHEN 'MANHA' THEN 'Manhã' WHEN 'TARDE' THEN 'Tarde' WHEN 'NOITE' THEN 'Noite' END,
        CASE WHEN r.letra IS NOT NULL THEN 'Turma ' || r.letra END), ''),
      r.turma_nome);
    INSERT INTO public.eventos (escola_id, tipo, payload, entidade_tipo)
    VALUES (NEW.escola_id, 'pauta.alunos_novos_sem_notas',
            jsonb_build_object('agrupamento_chave', v_chave), 'notificacao_pauta')
    RETURNING id INTO v_evento;
    INSERT INTO public.notificacoes
      (escola_id, evento_id, destinatario_id, titulo, corpo, prioridade,
       action_label, action_url, gatilho, tipo, agrupamento_chave)
    SELECT NEW.escola_id, v_evento, dest.user_id,
           'Alunos novos sem notas do ' || r.trimestre || '.º trimestre',
           v_turma || ' · ' || r.disciplina_nome || ': aluno novo sem notas. A pauta voltou a pendente.',
           'aviso', 'Lançar notas', NULL, 'S', 'A', v_chave
    FROM (
      SELECT eu.user_id FROM public.escola_users eu
      WHERE eu.escola_id = NEW.escola_id
        AND eu.role IN ('diretor','admin_financeiro','diretor_pedagogico')
      UNION
      SELECT pf.profile_id FROM public.professores pf
      WHERE pf.id = r.professor_id AND pf.profile_id IS NOT NULL
    ) dest
    WHERE dest.user_id IS NOT NULL
      AND NOT EXISTS (
        SELECT 1 FROM public.notificacoes n
        WHERE n.escola_id = NEW.escola_id AND n.destinatario_id = dest.user_id
          AND n.agrupamento_chave = v_chave AND NOT n.arquivada
          AND n.created_at >= now() - interval '24 hours');
  END LOOP;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS trg_pauta_alunos_novos ON public.matriculas;
CREATE TRIGGER trg_pauta_alunos_novos
AFTER INSERT ON public.matriculas
FOR EACH ROW EXECUTE FUNCTION klasse_private.notify_pauta_alunos_novos();
COMMIT;
