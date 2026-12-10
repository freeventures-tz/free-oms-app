-- v0.14.0 live upgrade boundary (`20261008000100_accountability_decisions`).
--
-- Verifies the database holds all 57 released v0.14.0 migrations ending at `20261008000100`
-- and creates the `migration_chain.boundary` marker expected by `11_build_v005_fixture.sql`.

begin;

do $$
begin
  if (select count(*) from supabase_migrations.schema_migrations) <> 57
     or (select max(version) from supabase_migrations.schema_migrations) <> '20261008000100' then
    raise exception
      'the database is not at the v0.14.0 boundary: expected 57 migrations ending at 20261008000100, found % ending at %',
      (select count(*) from supabase_migrations.schema_migrations),
      (select max(version) from supabase_migrations.schema_migrations);
  end if;

  if to_regclass('public.accountability_decisions') is null then
    raise exception 'the database is not at the v0.14.0 boundary: public.accountability_decisions is missing';
  end if;
end
$$;

create schema if not exists migration_chain;

comment on schema migration_chain is
  'Temporary fixture helpers and boundary marker for scripts/migration-chain-check.mjs.';

create table migration_chain.boundary (version text primary key);
insert into migration_chain.boundary values ('20261008000100');

commit;
