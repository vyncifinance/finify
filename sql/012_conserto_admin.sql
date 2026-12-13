-- =====================================================================
-- Finify — ARQUIVO 2e: CONSERTO URGENTE do admin
-- =====================================================================
-- Rode isto se você já rodou o 02d.
--
-- O 02d assumiu que admin = `profiles.role = 'admin'`. Mas o seu banco já
-- tinha outro mecanismo: `is_admin_consultor()`, que compara o e-mail do
-- JWT com hudson.fix@gmail.com — o mesmo critério que o middleware usa
-- para liberar /consultor.
--
-- Resultado: ao trocar as policies de sessoes, diagnosticos,
-- notas_consultor e planos_acao por `eh_admin()`, você perdeu a escrita
-- nessas telas até setar `role = 'admin'` no seu profile.
--
-- Este arquivo faz `eh_admin()` aceitar OS DOIS critérios. Nada quebra,
-- e você pode migrar para `role` quando quiser.
--
-- Seguro reexecutar.
-- =====================================================================

begin;

do $$
declare
  tem_consultor boolean;
begin
  select exists (
    select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public' and p.proname = 'is_admin_consultor'
  ) into tem_consultor;

  if tem_consultor then
    execute $f$
      create or replace function eh_admin()
      returns boolean language sql stable security definer set search_path = public
      as $inner$
        select coalesce((select role = 'admin' from profiles where id = auth.uid()), false)
            or coalesce(is_admin_consultor(), false)
      $inner$;
    $f$;
    raise notice 'eh_admin() agora aceita profiles.role = admin OU is_admin_consultor()';
  else
    execute $f$
      create or replace function eh_admin()
      returns boolean language sql stable security definer set search_path = public
      as $inner$
        select coalesce((select role = 'admin' from profiles where id = auth.uid()), false)
      $inner$;
    $f$;
    raise notice 'is_admin_consultor() não existe aqui; eh_admin() usa só profiles.role';
  end if;
end $$;

grant execute on function eh_admin() to authenticated;

commit;

-- ---------------------------------------------------------------------
-- Conferência: você é admin?
-- ---------------------------------------------------------------------
-- Rode logado no app, ou confira pelo profile:
select p.email, p.role,
       case when p.role = 'admin' then 'admin por role'
            else 'admin apenas por e-mail (is_admin_consultor)' end as como
  from profiles p
 where p.email = 'hudson.fix@gmail.com';

-- Recomendado: fixar também por role, para não depender do e-mail.
-- update profiles set role = 'admin' where email = 'hudson.fix@gmail.com';
