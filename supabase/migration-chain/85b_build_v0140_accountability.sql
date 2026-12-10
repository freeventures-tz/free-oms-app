-- Populates v0.14.0 accountability tables on the committed fixture database so
-- `v0140_preservation.sql` guards real accountability rows across forward migrations.

begin;

do $$
declare
  v_loss     uuid;
  v_shortage uuid;
  v          jsonb;
begin
  perform migration_chain.acting_as('c0000000-0000-0000-0000-000000000001');

  select (u ->> 'subject_id')::uuid into v_loss
    from jsonb_array_elements(api.admin_accountability_queue() -> 'undecided') u
   where u ->> 'subject_type' = 'imprest_unexplained_loss'
   limit 1;

  select (u ->> 'subject_id')::uuid into v_shortage
    from jsonb_array_elements(api.admin_accountability_queue() -> 'undecided') u
   where u ->> 'subject_type' = 'imprest_count_shortage'
   limit 1;

  if v_loss is null or v_shortage is null then
    raise exception 'expected undecided loss and shortage in fixture queue, got loss=%, shortage=%',
      v_loss, v_shortage;
  end if;

  v := api.admin_record_accountability_decision(
    'imprest_unexplained_loss',
    v_loss,
    'The chain decides this loss.',
    true,
    null,
    'chain-85-loss'
  );
  if coalesce(v ->> 'reason', '') <> 'recorded' then
    raise exception 'expected recorded for unexplained loss decision, got %', v;
  end if;

  v := api.admin_record_accountability_decision(
    'imprest_count_shortage',
    v_shortage,
    'The chain decides this shortage.',
    false,
    array['c0000000-0000-0000-0000-000000000001'::uuid],
    'chain-85-shortage'
  );
  if coalesce(v ->> 'reason', '') <> 'recorded' then
    raise exception 'expected recorded for count shortage decision, got %', v;
  end if;
end
$$;

commit;

do $$
begin
  if (select count(*) from public.accountability_decisions) <> 2
     or (select count(*) from public.accountability_decision_staff) <> 1 then
    raise exception 'expected 2 accountability decisions and 1 staff attribution, found %, %',
      (select count(*) from public.accountability_decisions),
      (select count(*) from public.accountability_decision_staff);
  end if;
end
$$;
