-- =====================================================================
-- Finify — Controle de acesso | ARQUIVO 1 de 3: estrutura
-- =====================================================================
-- Seguro rodar a qualquer momento. Não altera nenhuma policy existente
-- e não muda o comportamento do app que está no ar.
-- Rodar no SQL Editor do Supabase.
-- =====================================================================

begin;

-- ---------------------------------------------------------------------
-- 1. Campos novos
-- ---------------------------------------------------------------------
alter table familias
  add column if not exists status text not null default 'ativa',
  add column if not exists acesso_ate date,              -- null = SEM acesso
  add column if not exists acesso_origem text;

do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'familias_status_valido') then
    alter table familias add constraint familias_status_valido
      check (status in ('ativa','suspensa','cancelada'));
  end if;
end $$;

alter table profiles
  add column if not exists role text not null default 'membro';

do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'profiles_role_valido') then
    alter table profiles add constraint profiles_role_valido
      check (role in ('membro','admin'));
  end if;
end $$;

-- CRÍTICO: sem isto, a policy de "editar o próprio perfil" que já existe
-- permite `update profiles set role = 'admin'` — autopromoção a admin.
-- O grant por coluna limita o que o cliente pode escrever em profiles.
-- Se a tela de Perfil editar mais colunas que estas, acrescente-as aqui.
-- `familia_id` e `role` ficam de fora de propósito: quem mexe nelas é a
-- rota /api/cadastro e o painel admin, com service role.
revoke update on profiles from authenticated;
grant update (nome, email) on profiles to authenticated;

-- ---------------------------------------------------------------------
-- 2. Concessões de acesso
-- ---------------------------------------------------------------------
-- `fim` é NOT NULL de propósito. "Sem prazo" = 2099-12-31.
-- Assim acesso_ate = null significa SEM ACESSO: qualquer falha que zere
-- o cache falha fechada, em vez de liberar o app inteiro.
create table if not exists acessos (
  id            uuid primary key default gen_random_uuid(),
  familia_id    uuid not null references familias(id) on delete cascade,
  origem        text not null check (origem in ('cortesia','consultoria','assinatura','trial')),
  inicio        date not null default current_date,
  fim           date not null,
  concedido_por uuid references auth.users(id) on delete set null,
  observacao    text,
  cancelado_em  timestamptz,
  created_at    timestamptz not null default now(),
  constraint acessos_periodo_valido check (fim >= inicio)
);

create index if not exists acessos_familia_idx
  on acessos (familia_id, fim desc) where cancelado_em is null;

-- ---------------------------------------------------------------------
-- 3. Helper: família do usuário logado
-- ---------------------------------------------------------------------
-- security definer para não disparar o RLS de `profiles` dentro de outra
-- policy (evita recursão e deixa a checagem barata).
create or replace function minha_familia()
returns uuid
language sql stable security definer set search_path = public
as $$ select familia_id from profiles where id = auth.uid() $$;

-- ---------------------------------------------------------------------
-- 4. Cache de acesso em familias (mantido por trigger)
-- ---------------------------------------------------------------------
create or replace function recalcular_acesso(fid uuid)
returns void
language plpgsql security definer set search_path = public
as $$
declare
  v_fim date;
  v_origem text;
begin
  select a.fim, a.origem into v_fim, v_origem
    from acessos a
   where a.familia_id = fid
     and a.cancelado_em is null
     and a.inicio <= (now() at time zone 'America/Sao_Paulo')::date
   order by a.fim desc
   limit 1;

  update familias
     set acesso_ate   = v_fim,     -- null quando não há concessão vigente
         acesso_origem = v_origem
   where id = fid;
end;
$$;

create or replace function acessos_sync_cache()
returns trigger
language plpgsql security definer set search_path = public
as $$
begin
  if tg_op = 'UPDATE' and new.familia_id is distinct from old.familia_id then
    perform recalcular_acesso(old.familia_id);
  end if;
  perform recalcular_acesso(coalesce(new.familia_id, old.familia_id));
  return coalesce(new, old);
end;
$$;

drop trigger if exists acessos_sync on acessos;
create trigger acessos_sync
after insert or update or delete on acessos
for each row execute function acessos_sync_cache();

-- ---------------------------------------------------------------------
-- 5. Estado de acesso — calculado, nunca armazenado
-- ---------------------------------------------------------------------
-- Fuso de São Paulo, não UTC: às 21h de SP já é o dia seguinte em UTC,
-- o que cortaria o acesso algumas horas antes da hora.
create or replace function estado_acesso(fid uuid)
returns text
language sql stable security definer set search_path = public
as $$
  select case
    when f.status <> 'ativa'                                                  then 'bloqueado'
    when f.acesso_ate is null                                                 then 'bloqueado'
    when f.acesso_ate >= (now() at time zone 'America/Sao_Paulo')::date       then 'ativo'
    when f.acesso_ate >= (now() at time zone 'America/Sao_Paulo')::date - 30  then 'leitura'
    else 'bloqueado'
  end
  from familias f
  where f.id = fid;
$$;

create or replace function pode_escrever(fid uuid)
returns boolean
language sql stable security definer set search_path = public
as $$ select coalesce(estado_acesso(fid) = 'ativo', false) $$;

-- estado_acesso fica fechado para o cliente (evita sondar o estado de
-- outras famílias). pode_escrever é security definer, então enxerga
-- estado_acesso por dentro mesmo sem o grant.
revoke all on function estado_acesso(uuid) from public;
revoke all on function recalcular_acesso(uuid) from public;
grant execute on function pode_escrever(uuid) to authenticated;
grant execute on function minha_familia() to authenticated;

-- ---------------------------------------------------------------------
-- 6. RPC única que o dashboard chama
-- ---------------------------------------------------------------------
create or replace function meu_acesso()
returns table (estado text, acesso_ate date, origem text)
language sql stable security definer set search_path = public
as $$
  select estado_acesso(f.id), f.acesso_ate, f.acesso_origem
    from profiles p
    join familias f on f.id = p.familia_id
   where p.id = auth.uid();
$$;

revoke all on function meu_acesso() from public;
grant execute on function meu_acesso() to authenticated;

-- ---------------------------------------------------------------------
-- 7. RLS em acessos — família lê a própria, só service role escreve
-- ---------------------------------------------------------------------
alter table acessos enable row level security;
grant select on acessos to authenticated;

drop policy if exists "acessos_select_propria_familia" on acessos;
create policy "acessos_select_propria_familia" on acessos
for select to authenticated
using (familia_id = minha_familia());

-- ---------------------------------------------------------------------
-- 8. Backfill — todas as famílias que já existem ganham 12 meses
-- ---------------------------------------------------------------------
-- Prazo em vez de eterno de propósito: cortesia sem prazo vira conta
-- vitalícia esquecida. Renovar depois é um UPDATE.
insert into acessos (familia_id, origem, inicio, fim, observacao)
select f.id, 'cortesia', current_date,
       (current_date + interval '12 months')::date,
       'Backfill: conta criada antes do controle de acesso'
  from familias f
 where not exists (select 1 from acessos a where a.familia_id = f.id);

commit;

-- ---------------------------------------------------------------------
-- Conferência
-- ---------------------------------------------------------------------
select f.nome, f.status, f.acesso_ate, f.acesso_origem, estado_acesso(f.id) as estado
  from familias f order by f.created_at;
