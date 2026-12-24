-- Fixture PostgreSQL real para as RPCs do reset WhatsApp (E06).
-- Executar: stub (auth/profiles/alunos/roles) -> candidato -> este ficheiro.
-- Runner: docs/qa/WHATSAPP_RESET_FLOW.md (pgserver local). Cada assert
-- levanta excepcao se falhar; fim imprime FIXTURE_OK.
\set ON_ERROR_STOP on
do $$
declare
  esc uuid := '11111111-1111-1111-1111-111111111111';
  ok_user uuid := '22222222-2222-2222-2222-222222222222';
  unverified uuid := '33333333-3333-3333-3333-333333333333';
  shared_a uuid := '44444444-4444-4444-4444-444444444444';
  priv uuid := '55555555-5555-5555-5555-555555555555';
  r jsonb; flow_hash text := repeat('a',64); tok_hash text := repeat('b',64);
  flow2 text := repeat('c',64); tok2 text := repeat('d',64);
begin
  insert into auth.users(id,email,email_confirmed_at) values
    (ok_user,'ok@fixture.ao',now()),(unverified,'unv@fixture.ao',now()),
    (shared_a,'shared@fixture.ao',now()),(priv,'priv@fixture.ao',now());
  insert into public.profiles(user_id,role,telefone,escola_id) values
    (ok_user,'professor','933000001',esc),
    (unverified,'professor','933000002',esc),
    (shared_a,'professor','933000003',esc),
    (priv,'admin_escola','933000004',esc);
  insert into public.klasse_verified_phones(account_id,phone_norm,method) values
    (ok_user,'244933000001','whatsapp_code'),
    (shared_a,'244933000003','whatsapp_code'),
    (priv,'244933000004','whatsapp_code');
  -- partilhado: numero do shared_a tambem e contacto de encarregado
  insert into public.alunos(encarregado_telefone) values ('933000003');

  -- E06 numero unico NAO verificado: recusa
  r := public.klasse_whatsapp_reset_resolve_v1('933000002');
  assert (r->>'account_id') is null, 'unverified devia recusar';
  -- E06 partilhado: recusa
  r := public.klasse_whatsapp_reset_resolve_v1('933000003');
  assert (r->>'account_id') is null, 'partilhado devia recusar';
  -- E06 privilegiada: recusa
  r := public.klasse_whatsapp_reset_resolve_v1('933000004');
  assert (r->>'account_id') is null, 'privilegiada devia recusar';
  -- verificado unico elegivel: aceita
  r := public.klasse_whatsapp_reset_resolve_v1('+244 933 000 001');
  assert (r->>'account_id')::uuid = ok_user, 'elegivel devia aceitar';

  -- dedupe Meta: primeira true, replay false
  assert public.klasse_whatsapp_claim_message_v1('wamid.fixture.1'), 'dedupe 1a';
  assert not public.klasse_whatsapp_claim_message_v1('wamid.fixture.1'), 'dedupe replay';

  -- sessao Flow + emissao + replay da confirmacao (nonce uso unico)
  assert public.klasse_whatsapp_flow_session_issue_v1(ok_user,'933000001',flow_hash), 'flow issue';
  r := public.klasse_whatsapp_reset_issue_v1(flow_hash, tok_hash);
  assert (r->>'issued')::boolean, 'issue devia emitir';
  r := public.klasse_whatsapp_reset_issue_v1(flow_hash, repeat('e',64));
  assert not (r->>'issued')::boolean, 'replay flow devia recusar';

  -- E06 suspensa apos emissao: claim recusa e queima token
  update auth.users set banned_until = now() + interval '1 day' where id = ok_user;
  r := public.klasse_whatsapp_reset_claim_v1(tok_hash,'10.0.0.1');
  assert (r->>'account_id') is null, 'suspensa devia recusar no claim';
  update auth.users set banned_until = null where id = ok_user;

  -- nova emissao; numero alterado apos emissao: claim recusa
  assert public.klasse_whatsapp_flow_session_issue_v1(ok_user,'933000001',flow2), 'flow2';
  r := public.klasse_whatsapp_reset_issue_v1(flow2, tok2);
  assert (r->>'issued')::boolean, 'issue2';
  update public.profiles set telefone='933000099' where user_id=ok_user;
  r := public.klasse_whatsapp_reset_claim_v1(tok2,'10.0.0.1');
  assert (r->>'account_id') is null, 'numero alterado devia recusar';
  update public.profiles set telefone='933000001' where user_id=ok_user;

  -- caminho feliz: claim -> complete; segundo claim (concorrente/replay) recusa
  assert public.klasse_whatsapp_flow_session_issue_v1(ok_user,'933000001',repeat('f',64)), 'flow3';
  r := public.klasse_whatsapp_reset_issue_v1(repeat('f',64), repeat('1',64));
  assert (r->>'issued')::boolean, 'issue3';
  r := public.klasse_whatsapp_reset_claim_v1(repeat('1',64),'10.0.0.2');
  assert (r->>'account_id')::uuid = ok_user, 'claim feliz';
  r := public.klasse_whatsapp_reset_claim_v1(repeat('1',64),'10.0.0.2');
  assert (r->>'account_id') is null, 'segundo claim devia recusar';
  -- E04 falha parcial: complete(false) fecha failed, sem reutilizacao
  assert public.klasse_whatsapp_reset_complete_v1(repeat('1',64), false, 'fixture'), 'complete fail';
  r := public.klasse_whatsapp_reset_claim_v1(repeat('1',64),'10.0.0.2');
  assert (r->>'account_id') is null, 'token failed nao reutilizavel';

  delete from public.klasse_whatsapp_rate_counters; -- reset janela p/ fase seguinte
  -- um token activo por conta: segunda emissao substitui a primeira
  assert public.klasse_whatsapp_flow_session_issue_v1(ok_user,'933000001',repeat('2',64)), 'flow4';
  r := public.klasse_whatsapp_reset_issue_v1(repeat('2',64), repeat('3',64));
  assert (r->>'issued')::boolean, 'issue4';
  assert public.klasse_whatsapp_flow_session_issue_v1(ok_user,'933000001',repeat('4',64)), 'flow5';
  r := public.klasse_whatsapp_reset_issue_v1(repeat('4',64), repeat('5',64));
  assert (r->>'issued')::boolean, 'issue5';
  assert (select count(*) from public.klasse_whatsapp_reset_tokens
          where account_id=ok_user and state in ('issued','claimed')) = 1, 'um activo';
  r := public.klasse_whatsapp_reset_claim_v1(repeat('3',64),'10.0.0.3');
  assert (r->>'account_id') is null, 'superseded nao consome';

  -- rate limit atomico resolve: >5/h recusa
  for i in 1..6 loop
    r := public.klasse_whatsapp_reset_resolve_v1('933000777');
  end loop;
  assert (r->>'rate_limited')::boolean, 'rate limit resolve';

  -- retencao corre
  r := public.klasse_whatsapp_reset_retention_v1();
  assert r ? 'tokens', 'retention';

  raise notice 'FIXTURE_OK';
end $$;
