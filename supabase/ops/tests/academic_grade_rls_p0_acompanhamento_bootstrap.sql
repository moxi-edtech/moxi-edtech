\set ON_ERROR_STOP on
-- Extend disposable fixture after the original publication regression.
alter table public.alunos add column deleted_at timestamptz,add column acesso_bloqueado boolean default false;
alter table public.avaliacoes add column nome text,add column tipo text;
update public.avaliacoes set nome='Synthetic assessment',tipo='MAC';
create table public.disciplinas_catalogo(id uuid primary key,escola_id uuid,nome text);
insert into public.disciplinas_catalogo values(public.fixture_id(81),public.fixture_id(1),'Matemática'),(public.fixture_id(82),public.fixture_id(1),'Português');
-- Synthetic session predicate only; production reuses installed GoTrue guard.
create function public.klasse_auth_session_live() returns boolean language sql stable as $$
 select coalesce(current_setting('test.session_live',true)='true',false)
$$;
update public.pagamento_intents set status='settled' where id=public.fixture_id(161);
-- Previous regression deliberately converted the old declaration into a valid
-- legacy entitlement. Restore the official-declaration-only negative fixture.
update public.servico_pedidos set contexto='{"origem":"documentos_emissao_individual"}' where id=public.fixture_id(153);
update public.pautas_oficiais set status='PROCESSING' where id in (public.fixture_id(141),public.fixture_id(145));
-- A genuine zero, and a placeholder that must never be transformed into zero.
update public.notas set valor=0 where id=public.fixture_id(111);
insert into public.notas values(public.fixture_id(116),public.fixture_id(1),public.fixture_id(101),public.fixture_id(31),null);
