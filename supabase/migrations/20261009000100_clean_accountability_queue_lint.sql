-- Clear the pre-existing unused-variable warning in `api.admin_accountability_queue()` so
-- `supabase db lint --schema public,api,private --level warning --fail-on warning` can enforce
-- zero PL/pgSQL warnings in local checks and CI.

begin;

create or replace function api.admin_accountability_queue()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform private.acting_director();

  return jsonb_build_object(
    'undecided', coalesce((
      select jsonb_agg(u order by u ->> 'posted_at', u ->> 'subject_id') from (
        select jsonb_build_object(
                 'subject_type', 'imprest_unexplained_loss', 'subject_id', p.id,
                 'fund_id', p.fund_id, 'fund_retired', not f.is_active,
                 'amount_tzs', p.amount_tzs, 'posted_at', p.posted_at, 'entry', p.entry,
                 'disbursement_id', d.id, 'disbursement_no', d.disbursement_no,
                 'purpose', d.purpose, 'proposed_by_name', pp.full_name,
                 'explanation', s.unaccounted_explanation) as u
          from public.imprest_postings p
          join public.imprest_funds f on f.id = p.fund_id
          join public.imprest_disbursements d on d.id = p.disbursement_id
          join public.imprest_settlements s on s.id = p.settlement_id
          join public.profiles pp on pp.id = d.proposed_by
         where p.kind = 'unexplained_loss' and p.needs_director_decision
           and not exists (select 1 from public.imprest_postings x
                            where x.corrects_posting_id = p.id and x.entry = 'reversal')
           and not exists (select 1 from public.accountability_decisions a
                            where a.imprest_posting_id = p.id)
        union all
        select jsonb_build_object(
                 'subject_type', 'imprest_count_shortage', 'subject_id', cp.id,
                 'fund_id', cp.fund_id, 'fund_retired', not f.is_active,
                 'amount_tzs', cp.amount_tzs, 'posted_at', cp.posted_at,
                 'count_id', c.id, 'business_date', c.business_date,
                 'counted_by_name', cb.full_name, 'confirmed_by_name', mb.full_name,
                 'explanation', cc.explanation, 'explanation_note', cc.explanation_note)
          from public.imprest_count_postings cp
          join public.imprest_funds f on f.id = cp.fund_id
          join public.imprest_counts c on c.id = cp.count_id
          join public.imprest_count_confirmations cc on cc.id = cp.confirmation_id
          join public.profiles cb on cb.id = c.counted_by
          join public.profiles mb on mb.id = cc.confirmed_by
         where cp.kind = 'count_shortage' and cp.needs_director_decision
           and not exists (select 1 from public.accountability_decisions a
                            where a.imprest_count_posting_id = cp.id)) q(u)), '[]'),
    'decided', coalesce((
      select jsonb_agg(private.accountability_decision_json(r.id) order by r.decided_at desc, r.id)
        from (select a.id, a.decided_at from public.accountability_decisions a
               order by a.decided_at desc, a.id limit 20) r), '[]'),
    'staff', coalesce((
      select jsonb_agg(jsonb_build_object('id', p.id, 'full_name', p.full_name, 'role', r.role,
                                          'is_active', p.is_active)
                       order by p.is_active desc, p.full_name, p.id)
        from public.profiles p
        join public.user_roles r on r.user_id = p.id), '[]'));
end;
$$;

comment on function api.admin_accountability_queue() is
  'For a Director (issue #84): every imprest unexplained loss and confirmed imprest count shortage '
  'still waiting for an accountability decision, oldest first, with what it came from; the twenty '
  'latest decisions; and the staff a decision may name.';

alter function api.admin_accountability_queue() owner to fv_definer_owner;
revoke execute on function api.admin_accountability_queue() from public, anon, authenticated, service_role;
grant execute on function api.admin_accountability_queue() to authenticated;

notify pgrst, 'reload schema';

commit;
