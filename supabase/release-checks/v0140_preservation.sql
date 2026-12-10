-- The v0.14.0 data preservation query for `scripts/migration-chain-check.mjs`.
--
-- Captures one `-t -A` pipe-delimited line covering every table's row count and ordered column-level
-- MD5 digest across products, prices, staff, inventory, sales, payments, dispatches, production,
-- idempotency, imprest, till counts, accountability decisions, scheduled reports, and storage bucket
-- configuration. Schema-catalog hashes are omitted so additive forward migrations pass automatically
-- while any migration that drops, retypes, nulls, or rewrites existing data fails immediately.
select
  (select count(*) from public.production_batches)                        as batches,
  (select count(*) from public.production_batch_inputs)                   as batch_inputs,
  (select count(*) from public.production_lots)                           as lots,
  (select count(*) from public.production_recipe_inputs)                  as recipe_inputs,
  (select count(*) from public.production_yield_ranges)                   as yield_ranges,
  (select count(*) from public.idempotency_keys)                          as idempotency_keys,
  (select count(*) from public.products)                                  as products,
  (select count(*) from public.product_prices)                            as prices,
  (select count(*) from public.units)                                     as units,
  (select count(*) from public.profiles)                                  as people,
  (select count(*) from public.user_roles)                                as roles,
  (select count(*) from public.suppliers)                                 as suppliers,
  (select count(*) from public.storekeepers)                              as storekeepers,
  (select count(*) from public.stock_receipts)                            as receipts,
  (select count(*) from public.stock_transfers)                           as transfers,
  (select count(*) from public.stock_adjustments)                         as adjustments,
  (select count(*) from public.stock_receipt_lines)                       as receipt_lines,
  (select count(*) from public.stock_transfer_lines)                      as transfer_lines,
  (select count(*) from public.inventory_ledger)                          as ledger_rows,
  (select count(*) from public.customers)                                 as customers,
  (select count(*) from public.orders)                                    as orders,
  (select count(*) from public.order_lines)                               as order_lines,
  (select count(*) from public.proformas)                                 as proformas,
  (select count(*) from public.invoices)                                  as invoices,
  (select count(*) from public.stock_allocations)                         as allocations,
  (select count(*) from public.payments)                                  as payments,
  (select count(*) from public.credit_authorisations)                     as credits,
  (select count(*) from public.dispatches)                                as dispatches,
  (select count(*) from public.dispatch_lines)                            as dispatch_lines,
  (select count(*) from public.document_sequences)                        as counters,
  (select count(*) from public.approval_requests)                         as approvals,
  (select count(*) from public.approval_decisions)                        as decisions,
  (select count(*) from public.audit_events)                              as audit_events,

  coalesce(md5(string_agg(p.name || '|' || coalesce(p.specification, '') || '|' || p.unit_code
                          || '|' || coalesce(p.unit_content, ''), E'\n' order by p.name,
                          coalesce(p.specification, ''), coalesce(p.unit_content, ''))), '-')
    as product_identity,

  (select coalesce(md5(string_agg(pr.product_id::text || '|' || pr.price_tzs::text || '|'
                                  || pr.effective_at::text || '|' || pr.set_by::text,
                                  E'\n' order by pr.product_id, pr.entry_seq)), '-')
     from public.product_prices pr) as price_history,

  (select coalesce(md5(string_agg(u.user_id::text || '|' || u.role::text || '|'
                                  || coalesce(u.assigned_by::text, ''),
                                  E'\n' order by u.user_id)), '-')
     from public.user_roles u) as identities,

  (select coalesce(md5(string_agg(pf.id::text || '|' || pf.full_name || '|' || pf.phone_e164
                                  || '|' || pf.locale || '|' || pf.is_active::text
                                  || '|' || pf.must_change_password::text,
                                  E'\n' order by pf.id)), '-')
     from public.profiles pf) as people_detail,

  (select coalesce(md5(string_agg(s.id::text || '|' || s.name || '|' || s.is_active::text
                                  || '|' || s.created_by::text,
                                  E'\n' order by s.id)), '-')
     from public.suppliers s) as suppliers_detail,

  (select coalesce(md5(string_agg(k.id::text || '|' || k.storekeeper_code || '|' || k.full_name
                                  || '|' || coalesce(k.phone, '') || '|' || k.is_active::text
                                  || '|' || k.start_date::text || '|'
                                  || coalesce(k.deactivated_at::text, '') || '|'
                                  || coalesce(k.note, '') || '|' || k.created_by::text,
                                  E'\n' order by k.id)), '-')
     from public.storekeepers k) as storekeepers_detail,

  (select coalesce(md5(string_agg(cu.id::text || '|' || cu.name || '|' || cu.is_active::text
                                  || '|' || cu.is_cash_customer::text || '|'
                                  || coalesce(cu.created_by::text, ''),
                                  E'\n' order by cu.id)), '-')
     from public.customers cu) as customers_detail,

  (select coalesce(md5(string_agg(r.id::text || '|' || r.supplier_id::text || '|'
                                  || r.location_code || '|'
                                  || coalesce(r.delivery_note_ref, '') || '|'
                                  || r.delivery_date::text || '|' || r.entered_by::text || '|'
                                  || r.entered_role::text,
                                  E'\n' order by r.id)), '-')
     from public.stock_receipts r) as receipts_detail,

  (select coalesce(md5(string_agg(rl.receipt_id::text || '|' || rl.product_id::text || '|'
                                  || rl.expected_quantity::text || '|'
                                  || rl.received_quantity::text || '|'
                                  || rl.damaged_quantity::text || '|'
                                  || coalesce(rl.damage_note, '') || '|'
                                  || rl.accepted_quantity::text,
                                  E'\n' order by rl.receipt_id, rl.product_id, rl.id)), '-')
     from public.stock_receipt_lines rl) as receipt_lines_detail,

  (select coalesce(md5(string_agg(tr.id::text || '|' || tr.from_location || '|' || tr.to_location
                                  || '|' || coalesce(tr.note, '') || '|' || tr.entered_by::text
                                  || '|' || tr.entered_role::text,
                                  E'\n' order by tr.id)), '-')
     from public.stock_transfers tr) as transfers_detail,

  (select coalesce(md5(string_agg(tl.transfer_id::text || '|' || tl.product_id::text || '|'
                                  || tl.quantity::text,
                                  E'\n' order by tl.transfer_id, tl.product_id, tl.id)), '-')
     from public.stock_transfer_lines tl) as transfer_lines_detail,

  (select coalesce(md5(string_agg(adj.id::text || '|' || adj.product_id::text || '|'
                                  || adj.location_code || '|' || adj.quantity_delta::text || '|'
                                  || adj.reason || '|' || adj.entered_by::text || '|'
                                  || adj.entered_role::text,
                                  E'\n' order by adj.id)), '-')
     from public.stock_adjustments adj) as adjustments_detail,

  (select coalesce(md5(string_agg(l.entry_seq::text || '|' || l.product_id::text || '|'
                                  || l.location_code || '|' || l.stock_state::text || '|'
                                  || l.quantity_delta::text || '|' || l.movement_kind::text || '|'
                                  || coalesce(l.approved_by::text, ''),
                                  E'\n' order by l.entry_seq)), '-')
     from public.inventory_ledger l) as ledger,

  (select coalesce(md5(string_agg(o.order_no || '|' || o.status::text || '|'
                                  || coalesce(i.invoice_no, '') || '|'
                                  || coalesce(i.total_tzs::text, ''),
                                  E'\n' order by o.order_no)), '-')
     from public.orders o left join public.invoices i on i.order_id = o.id) as sales,

  (select coalesce(md5(string_agg(o.id::text || '|' || o.order_no || '|' || o.customer_id::text
                                  || '|' || o.status::text || '|' || o.is_cash_sale::text || '|'
                                  || o.discount_percent::text || '|'
                                  || coalesce(o.discount_reason, '') || '|' || o.created_by::text
                                  || '|' || o.created_role::text || '|'
                                  || coalesce(o.cancel_reason, ''),
                                  E'\n' order by o.id)), '-')
     from public.orders o) as orders_detail,

  (select coalesce(md5(string_agg(ol.order_id::text || '|' || ol.product_id::text || '|'
                                  || ol.quantity::text || '|' || ol.unit_price_tzs::text || '|'
                                  || ol.line_total_tzs::text,
                                  E'\n' order by ol.order_id, ol.product_id)), '-')
     from public.order_lines ol) as order_lines_detail,

  (select coalesce(md5(string_agg(pf2.order_id::text || '|' || pf2.version::text || '|'
                                  || pf2.proforma_no || '|' || pf2.subtotal_tzs::text || '|'
                                  || pf2.discount_tzs::text || '|' || pf2.total_tzs::text || '|'
                                  || pf2.valid_until::text || '|' || pf2.issued_by::text || '|'
                                  || (pf2.superseded_at is not null)::text,
                                  E'\n' order by pf2.order_id, pf2.version)), '-')
     from public.proformas pf2) as proformas_detail,

  (select coalesce(md5(string_agg(inv.id::text || '|' || inv.invoice_no || '|'
                                  || inv.order_id::text || '|' || inv.customer_id::text || '|'
                                  || inv.subtotal_tzs::text || '|' || inv.discount_tzs::text || '|'
                                  || inv.total_tzs::text || '|' || inv.business_date::text || '|'
                                  || coalesce(inv.cancelled_at::text, '') || '|'
                                  || coalesce(inv.cancel_reason, '') || '|'
                                  || coalesce(inv.settlement_approved_by::text, '') || '|'
                                  || coalesce(inv.settlement_approved_at::text, ''),
                                  E'\n' order by inv.id)), '-')
     from public.invoices inv) as invoices_detail,

  (select coalesce(md5(string_agg(a.order_line_id::text || '|' || a.state::text || '|'
                                  || a.quantity::text || '|' || a.released_quantity::text,
                                  E'\n' order by a.order_line_id, a.state)), '-')
     from public.stock_allocations a) as allocations_detail,

  (select coalesce(md5(string_agg(pay.id::text || '|' || pay.invoice_id::text || '|'
                                  || pay.method::text || '|' || pay.amount_tzs::text || '|'
                                  || coalesce(pay.reverses_id::text, '') || '|'
                                  || pay.received_by::text || '|' || pay.received_role::text
                                  || '|' || pay.business_date::text,
                                  E'\n' order by pay.entry_seq)), '-')
     from public.payments pay) as money,

  (select coalesce(md5(string_agg(c.invoice_id::text || '|' || c.amount_tzs::text || '|'
                                  || c.requested_role::text || '|'
                                  || coalesce(r.status::text, ''),
                                  E'\n' order by c.invoice_id, c.amount_tzs)), '-')
     from public.credit_authorisations c
     left join public.approval_requests r
            on r.entity_type = 'credit_authorisation' and r.entity_id = c.id) as credit,

  (select coalesce(md5(string_agg(d.id::text || '|' || d.status::text || '|'
                                  || coalesce(d.dispatch_note_no, '') || '|' || d.source_location,
                                  E'\n' order by d.id)), '-')
     from public.dispatches d) as dispatch,

  (select coalesce(md5(string_agg(dl.dispatch_id::text || '|' || dl.allocation_id::text || '|'
                                  || dl.product_id::text || '|' || dl.quantity::text,
                                  E'\n' order by dl.dispatch_id, dl.allocation_id, dl.id)), '-')
     from public.dispatch_lines dl) as dispatch_lines_detail,

  (select coalesce(md5(string_agg(ar.id::text || '|' || ar.entity_type::text || '|'
                                  || ar.entity_id::text || '|' || ar.approval_type::text || '|'
                                  || ar.request_seq::text || '|' || ar.requested_by::text || '|'
                                  || ar.requested_role::text || '|'
                                  || coalesce(ar.requested_amount::text, '') || '|'
                                  || coalesce(ar.requested_percent::text, '') || '|'
                                  || ar.required_role::text || '|' || ar.status::text || '|'
                                  || coalesce(ar.approved_by::text, '') || '|'
                                  || coalesce(ar.approved_role::text, ''),
                                  E'\n' order by ar.id)), '-')
     from public.approval_requests ar) as approvals_detail,

  (select coalesce(md5(string_agg(ad.id::text || '|' || ad.request_id::text || '|'
                                  || ad.outcome::text || '|' || ad.decided_by::text || '|'
                                  || ad.decided_role::text || '|'
                                  || coalesce(ad.reason_code, '') || '|'
                                  || coalesce(ad.note, '') || '|'
                                  || coalesce(ad.supersedes_decision_id::text, ''),
                                  E'\n' order by ad.id)), '-')
     from public.approval_decisions ad) as decisions_detail,

  (select coalesce(md5(string_agg(s.kind || '|' || s.business_date::text || '|'
                                  || s.next_value::text, E'\n' order by s.kind,
                                  s.business_date)), '-')
     from public.document_sequences s) as counters_detail,

  (select coalesce(md5(string_agg(b.id::text || '|' || b.batch_no || '|' || b.location_code
                                  || '|' || b.status::text || '|' || b.moulded_at::text || '|'
                                  || coalesce(b.yield_note, '') || '|' || b.entered_by::text
                                  || '|' || b.entered_role::text || '|'
                                  || coalesce(b.decided_by::text, '') || '|'
                                  || coalesce(b.decided_role::text, '') || '|'
                                  || coalesce(b.decision_reason, ''),
                                  E'\n' order by b.id)), '-')
     from public.production_batches b) as batches_detail,

  (select coalesce(md5(string_agg(bi.batch_id::text || '|' || bi.product_id::text || '|'
                                  || bi.standard_quantity::text || '|' || bi.actual_quantity::text
                                  || '|' || bi.variance_quantity::text,
                                  E'\n' order by bi.batch_id, bi.product_id, bi.id)), '-')
     from public.production_batch_inputs bi) as batch_inputs_detail,

  (select coalesce(md5(string_agg(lo.id::text || '|' || lo.batch_id::text || '|'
                                  || lo.product_id::text || '|' || lo.quantity_moulded::text
                                  || '|' || lo.rejected_at_moulding::text || '|'
                                  || coalesce(lo.moulding_reject_reason::text, '') || '|'
                                  || lo.curing_started_at::text || '|'
                                  || coalesce(lo.inspected_at::text, '') || '|'
                                  || coalesce(lo.inspected_by::text, '') || '|'
                                  || coalesce(lo.inspected_role::text, '') || '|'
                                  || coalesce(lo.accepted_quantity::text, '') || '|'
                                  || coalesce(lo.rejected_at_inspection::text, '') || '|'
                                  || coalesce(lo.inspection_reject_reason::text, ''),
                                  E'\n' order by lo.id)), '-')
     from public.production_lots lo) as lots_detail,

  (select coalesce(md5(string_agg(ri.product_id::text || '|' || ri.standard_quantity::text
                                  || '|' || ri.sort_order::text,
                                  E'\n' order by ri.product_id)), '-')
     from public.production_recipe_inputs ri) as recipe_detail,

  (select coalesce(md5(string_agg(yr.product_id::text || '|' || yr.min_per_batch::text || '|'
                                  || yr.max_per_batch::text,
                                  E'\n' order by yr.product_id)), '-')
     from public.production_yield_ranges yr) as yields_detail,

  (select coalesce(md5(string_agg(ik.key || '|' || ik.operation || '|'
                                  || coalesce(ik.result_ref::text, '') || '|'
                                  || ik.created_by::text || '|'
                                  || coalesce(ik.request::text, ''),
                                  E'\n' order by ik.key)), '-')
     from public.idempotency_keys ik) as idempotency_detail,

  (select count(*) from public.imprest_funds)                             as imprest_funds,
  (select count(*) from public.imprest_fundings)                          as imprest_fundings,
  (select count(*) from public.imprest_funding_approvals)                 as imprest_approvals,
  (select count(*) from public.imprest_funding_handovers)                 as imprest_handovers,
  (select count(*) from public.imprest_funding_mismatches)                as imprest_mismatches,

  (select coalesce(md5(string_agg(f.id::text || '|' || f.opened_by::text || '|'
                                  || f.opened_at::text || '|' || f.is_active::text || '|'
                                  || coalesce(f.retired_at::text, ''),
                                  E'\n' order by f.id)), '-')
     from public.imprest_funds f) as imprest_funds_detail,

  (select coalesce(md5(string_agg(fu.id::text || '|' || fu.funding_no || '|' || fu.fund_id::text
                                  || '|' || fu.status::text || '|' || fu.version::text || '|'
                                  || fu.requested_amount_tzs::text || '|' || fu.reason || '|'
                                  || fu.requested_by::text || '|' || fu.requested_at::text || '|'
                                  || coalesce(fu.rejected_by::text, '') || '|'
                                  || coalesce(fu.rejected_at::text, '') || '|'
                                  || coalesce(fu.rejection_reason, '') || '|'
                                  || coalesce(fu.received_handover_id::text, '') || '|'
                                  || coalesce(fu.received_amount_tzs::text, '') || '|'
                                  || coalesce(fu.received_by::text, '') || '|'
                                  || coalesce(fu.received_at::text, ''),
                                  E'\n' order by fu.id)), '-')
     from public.imprest_fundings fu) as imprest_fundings_detail,

  (select coalesce(md5(string_agg(a.id::text || '|' || a.funding_id::text || '|'
                                  || a.sequence::text || '|' || a.amount_tzs::text || '|'
                                  || coalesce(a.note, '') || '|' || a.approved_by::text || '|'
                                  || a.approved_at::text,
                                  E'\n' order by a.funding_id, a.sequence)), '-')
     from public.imprest_funding_approvals a) as imprest_approvals_detail,

  (select coalesce(md5(string_agg(h.id::text || '|' || h.funding_id::text || '|'
                                  || h.cycle::text || '|' || h.amount_tzs::text || '|'
                                  || coalesce(h.explanation, '') || '|' || h.provided_by::text
                                  || '|' || h.provided_at::text,
                                  E'\n' order by h.funding_id, h.cycle)), '-')
     from public.imprest_funding_handovers h) as imprest_handovers_detail,

  (select coalesce(md5(string_agg(m.id::text || '|' || m.funding_id::text || '|'
                                  || m.handover_id::text || '|' || m.counted_tzs::text || '|'
                                  || coalesce(m.note, '') || '|' || m.reported_by::text || '|'
                                  || m.reported_at::text,
                                  E'\n' order by m.id)), '-')
     from public.imprest_funding_mismatches m) as imprest_mismatches_detail,

  (select count(*) from public.imprest_disbursements)                     as imprest_disbursements,

  (select coalesce(md5(string_agg(d.id::text || '|' || d.disbursement_no || '|' || d.fund_id::text
                                  || '|' || d.status::text || '|' || d.version::text || '|'
                                  || d.amount_tzs::text || '|' || d.category::text || '|'
                                  || d.purpose || '|' || d.proposed_by::text || '|'
                                  || d.proposed_at::text || '|'
                                  || coalesce(d.approved_by::text, '') || '|'
                                  || coalesce(d.approved_at::text, '') || '|'
                                  || coalesce(d.rejected_by::text, '') || '|'
                                  || coalesce(d.rejected_at::text, '') || '|'
                                  || coalesce(d.rejection_reason, '') || '|'
                                  || coalesce(d.withdrawn_at::text, '') || '|'
                                  || coalesce(d.withdrawal_reason, '') || '|'
                                  || coalesce(d.cancelled_by::text, '') || '|'
                                  || coalesce(d.cancelled_at::text, '') || '|'
                                  || coalesce(d.cancellation_reason, ''),
                                  E'\n' order by d.id)), '-')
     from public.imprest_disbursements d) as imprest_disbursements_detail,

  (select coalesce(string_agg(s.set_aside_tzs::text || '/' || s.free_to_approve_tzs::text, ',' order by f.id),
                   '-')
     from public.imprest_funds f cross join lateral private.imprest_spending_figures(f.id) s)
    as imprest_spending_figures,

  (select count(*) from public.imprest_disbursement_handouts)             as imprest_handouts_out,
  (select count(*) from public.imprest_receipts)                          as imprest_receipts,
  (select count(*) from public.imprest_settlements)                       as imprest_settlements,
  (select count(*) from public.imprest_settlement_lines)                  as imprest_settlement_lines,

  (select coalesce(md5(string_agg(h.id::text || '|' || h.disbursement_id::text || '|' || h.recipient
                                  || '|' || h.amount_tzs::text || '|' || h.handed_out_by::text
                                  || '|' || h.handed_out_at::text,
                                  E'\n' order by h.id)), '-')
     from public.imprest_disbursement_handouts h) as imprest_handouts_detail,

  (select coalesce(md5(string_agg(rc.id::text || '|' || rc.disbursement_id::text || '|'
                                  || rc.object_path || '|' || rc.file_name || '|' || rc.content_type
                                  || '|' || rc.byte_size::text || '|' || md5(rc.encryption_key)
                                  || '|' || rc.uploaded_by::text || '|' || rc.created_at::text,
                                  E'\n' order by rc.id)), '-')
     from public.imprest_receipts rc) as imprest_receipts_detail,

  (select coalesce(md5(string_agg(st.id::text || '|' || st.disbursement_id::text || '|'
                                  || st.cycle::text || '|' || st.approved_tzs::text || '|'
                                  || st.used_tzs::text || '|' || st.returned_tzs::text || '|'
                                  || st.unaccounted_tzs::text || '|'
                                  || coalesce(st.unaccounted_explanation, '') || '|'
                                  || st.line_count::text || '|' || st.no_receipt_lines::text || '|'
                                  || st.settled_by::text || '|' || st.settled_at::text,
                                  E'\n' order by st.id)), '-')
     from public.imprest_settlements st) as imprest_settlements_detail,

  (select coalesce(md5(string_agg(sl.id::text || '|' || sl.settlement_id::text || '|'
                                  || sl.line_no::text || '|' || sl.amount_tzs::text || '|'
                                  || sl.purpose || '|' || coalesce(sl.receipt_id::text, '') || '|'
                                  || coalesce(sl.no_receipt_reason::text, '') || '|'
                                  || coalesce(sl.no_receipt_note, ''),
                                  E'\n' order by sl.settlement_id, sl.line_no)), '-')
     from public.imprest_settlement_lines sl) as imprest_settlement_lines_detail,

  (select coalesce(md5(string_agg(o.name || '|' || coalesce(o.owner_id, '') || '|'
                                  || coalesce(o.metadata ->> 'size', ''),
                                  E'\n' order by o.name)), '-')
     from storage.objects o where o.bucket_id = 'imprest-evidence') as imprest_evidence_objects,

  (select coalesce(string_agg(private.imprest_awaiting_verification_tzs(f.id)::text, ',' order by f.id), '-')
     from public.imprest_funds f) as imprest_awaiting_verification,

  (select count(*) from public.imprest_verifications)                     as imprest_verifications,
  (select count(*) from public.imprest_postings)                          as imprest_postings,

  (select coalesce(md5(string_agg(v.id::text || '|' || v.disbursement_id::text || '|'
                                  || v.settlement_id::text || '|' || v.fund_id::text || '|'
                                  || v.verified_by::text || '|' || v.verified_at::text,
                                  E'\n' order by v.id)), '-')
     from public.imprest_verifications v) as imprest_verifications_detail,

  (select coalesce(md5(string_agg(p.id::text || '|' || p.verification_id::text || '|'
                                  || p.disbursement_id::text || '|' || p.settlement_id::text || '|'
                                  || p.fund_id::text || '|' || p.kind::text || '|'
                                  || p.amount_tzs::text || '|' || p.needs_director_decision::text
                                  || '|' || p.posted_at::text || '|' || p.entry::text || '|'
                                  || coalesce(p.reversal_id::text, '') || '|'
                                  || coalesce(p.corrects_posting_id::text, ''),
                                  E'\n' order by p.id)), '-')
     from public.imprest_postings p) as imprest_postings_detail,

  (select count(*) from public.imprest_settlement_returns)                as imprest_settlement_returns,

  (select coalesce(md5(string_agg(x.id::text || '|' || x.disbursement_id::text || '|'
                                  || x.settlement_id::text || '|' || x.reason || '|'
                                  || x.returned_by::text || '|' || x.returned_at::text,
                                  E'\n' order by x.id)), '-')
     from public.imprest_settlement_returns x) as imprest_settlement_returns_detail,

  (select count(*) from public.imprest_counts)                            as imprest_counts,
  (select count(*) from public.imprest_count_returns)                     as imprest_count_returns,
  (select count(*) from public.imprest_count_confirmations)               as imprest_count_confirmations,
  (select count(*) from public.imprest_count_postings)                    as imprest_count_postings,
  (select count(*) from public.imprest_count_flags)                       as imprest_count_flags,

  (select coalesce(md5(string_agg(c.id::text || '|' || c.fund_id::text || '|'
                                  || c.business_date::text || '|' || c.attempt::text || '|'
                                  || c.counted_tzs::text || '|' || coalesce(c.note, '') || '|'
                                  || c.posted_balance_tzs::text || '|'
                                  || c.awaiting_verification_tzs::text || '|'
                                  || c.expected_tzs::text || '|' || c.variance_tzs::text || '|'
                                  || c.status::text || '|' || c.version::text || '|'
                                  || c.counted_by::text || '|' || c.counted_at::text || '|'
                                  || coalesce(c.late_reason, ''),
                                  E'\n' order by c.id)), '-')
     from public.imprest_counts c) as imprest_counts_detail,

  (select coalesce(md5(string_agg(x.id::text || '|' || x.count_id::text || '|' || x.reason || '|'
                                  || x.returned_by::text || '|' || x.returned_at::text,
                                  E'\n' order by x.id)), '-')
     from public.imprest_count_returns x) as imprest_count_returns_detail,

  (select coalesce(md5(string_agg(k.id::text || '|' || k.count_id::text || '|' || k.outcome::text
                                  || '|' || k.variance_tzs::text || '|'
                                  || coalesce(k.explanation::text, '') || '|'
                                  || coalesce(k.explanation_note, '') || '|'
                                  || k.confirmed_by::text || '|' || k.confirmed_at::text,
                                  E'\n' order by k.id)), '-')
     from public.imprest_count_confirmations k) as imprest_count_confirmations_detail,

  (select coalesce(md5(string_agg(p.id::text || '|' || p.count_id::text || '|'
                                  || p.confirmation_id::text || '|' || p.fund_id::text || '|'
                                  || p.kind::text || '|' || p.amount_tzs::text || '|'
                                  || p.needs_director_decision::text || '|' || p.posted_at::text,
                                  E'\n' order by p.id)), '-')
     from public.imprest_count_postings p) as imprest_count_postings_detail,

  (select coalesce(md5(string_agg(fl.id::text || '|' || fl.count_id::text || '|'
                                  || fl.confirmation_id::text || '|' || fl.fund_id::text || '|'
                                  || fl.business_date::text || '|' || fl.kind::text || '|'
                                  || fl.amount_tzs::text || '|' || fl.raised_at::text,
                                  E'\n' order by fl.id)), '-')
     from public.imprest_count_flags fl) as imprest_count_flags_detail,

  (select count(*) from public.imprest_approval_raises)                   as imprest_approval_raises,

  (select coalesce(md5(string_agg(r.id::text || '|' || r.disbursement_id::text || '|'
                                  || r.raise_no::text || '|' || r.status::text || '|'
                                  || r.amount_tzs::text || '|' || r.reason || '|'
                                  || r.requested_by::text || '|' || r.requested_at::text || '|'
                                  || coalesce(r.decided_by::text, '') || '|'
                                  || coalesce(r.decided_at::text, '') || '|'
                                  || coalesce(r.refusal_reason, '') || '|'
                                  || coalesce(r.handed_out_by::text, '') || '|'
                                  || coalesce(r.handed_out_at::text, '') || '|'
                                  || coalesce(r.recipient, '') || '|'
                                  || coalesce(r.after_cycle::text, ''),
                                  E'\n' order by r.id)), '-')
     from public.imprest_approval_raises r) as imprest_approval_raises_detail,

  (select coalesce(md5(string_agg(d.id::text || '|' || private.imprest_approved_tzs(d.id)::text,
                                  E'\n' order by d.id)), '-')
     from public.imprest_disbursements d) as imprest_approved_amounts,

  (select count(*) from public.imprest_posting_reversals)                 as imprest_posting_reversals,

  (select coalesce(md5(string_agg(r.id::text || '|' || r.posting_id::text || '|'
                                  || r.disbursement_id::text || '|' || r.fund_id::text || '|'
                                  || r.original_tzs::text || '|' || r.correct_tzs::text || '|'
                                  || r.reason || '|' || r.status::text || '|' || r.version::text
                                  || '|' || r.requested_by::text || '|' || r.requested_role::text
                                  || '|' || r.requested_at::text || '|'
                                  || coalesce(r.decided_by::text, '') || '|'
                                  || coalesce(r.decided_at::text, '') || '|'
                                  || coalesce(r.rejection_reason, ''),
                                  E'\n' order by r.id)), '-')
     from public.imprest_posting_reversals r) as imprest_posting_reversals_detail,

  (select count(*) from public.imprest_retirements)                       as imprest_retirements,
  (select count(*) from public.imprest_fund_openings)                     as imprest_fund_openings,

  (select coalesce(md5(string_agg(r.id::text || '|' || r.fund_id::text || '|' || r.status::text
                                  || '|' || r.version::text || '|' || r.reason || '|'
                                  || r.count_id::text || '|' || r.business_date::text || '|'
                                  || r.posted_funding_tzs::text || '|'
                                  || r.closing_balance_tzs::text || '|'
                                  || array_to_string(r.not_counted_days, ',') || '|'
                                  || r.submitted_by::text || '|' || r.submitted_at::text || '|'
                                  || coalesce(r.decided_by::text, '') || '|'
                                  || coalesce(r.decided_at::text, '') || '|'
                                  || coalesce(r.rejection_reason, '') || '|'
                                  || coalesce(r.next_fund_id::text, ''),
                                  E'\n' order by r.id)), '-')
     from public.imprest_retirements r) as imprest_retirements_detail,

  (select coalesce(md5(string_agg(o.id::text || '|' || o.fund_id::text || '|'
                                  || o.from_fund_id::text || '|' || o.retirement_id::text || '|'
                                  || o.amount_tzs::text || '|' || o.posted_at::text,
                                  E'\n' order by o.id)), '-')
     from public.imprest_fund_openings o) as imprest_fund_openings_detail,

  (select count(*) from public.stock_receipt_imprest_links)               as stock_receipt_imprest_links,

  (select coalesce(md5(string_agg(l.receipt_id::text || '|' || l.disbursement_id::text || '|'
                                  || l.fund_id::text || '|' || l.linked_by::text || '|'
                                  || l.linked_role::text || '|' || l.linked_at::text || '|'
                                  || l.correlation_id::text,
                                  E'\n' order by l.receipt_id)), '-')
     from public.stock_receipt_imprest_links l) as stock_receipt_imprest_links_detail,

  (select count(*) from public.reconciliations)                           as reconciliations,
  (select coalesce(md5(string_agg(r.id::text || '|' || r.type::text || '|' || r.business_date::text
                                  || '|' || r.attempt::text || '|' || coalesce(r.note, '') || '|'
                                  || coalesce(r.late_reason, '') || '|' || r.status::text || '|'
                                  || r.version::text || '|' || r.counted_by::text || '|'
                                  || r.counted_at::text,
                                  E'\n' order by r.id)), '-')
     from public.reconciliations r) as reconciliations_detail,

  (select coalesce(md5(string_agg(l.id::text || '|' || l.reconciliation_id::text || '|' || l.line::text
                                  || '|' || l.expected_tzs::text || '|' || coalesce(l.counted_tzs::text, 'null')
                                  || '|' || coalesce(l.variance_tzs::text, 'null'),
                                  E'\n' order by l.id)), '-')
     from public.reconciliation_lines l) as reconciliation_lines_detail,

  (select coalesce(md5(string_agg(x.id::text || '|' || x.reconciliation_id::text || '|' || x.reason
                                  || '|' || x.returned_by::text || '|' || x.returned_at::text,
                                  E'\n' order by x.id)), '-')
     from public.reconciliation_returns x) as reconciliation_returns_detail,

  (select coalesce(md5(string_agg(c.id::text || '|' || c.reconciliation_id::text || '|' || c.outcome::text
                                  || '|' || c.variance_tzs::text || '|' || c.short_tzs::text || '|'
                                  || c.over_tzs::text || '|' || coalesce(c.explanation::text, '') || '|'
                                  || coalesce(c.explanation_note, '') || '|' || c.confirmed_by::text
                                  || '|' || c.confirmed_at::text,
                                  E'\n' order by c.id)), '-')
     from public.reconciliation_confirmations c) as reconciliation_confirmations_detail,

  (select count(*) from public.accountability_decisions)                  as accountability_decisions,
  (select count(*) from public.accountability_decision_staff)             as accountability_decision_staff,

  (select coalesce(md5(string_agg(ad2.id::text || '|' || ad2.subject_type::text || '|'
                                  || coalesce(ad2.imprest_posting_id::text, '') || '|'
                                  || coalesce(ad2.imprest_count_posting_id::text, '') || '|'
                                  || ad2.fund_id::text || '|' || ad2.decision || '|'
                                  || ad2.nobody_identified::text || '|' || ad2.decided_by::text || '|'
                                  || ad2.decided_at::text || '|' || ad2.correlation_id::text,
                                  E'\n' order by ad2.id)), '-')
     from public.accountability_decisions ad2) as accountability_decisions_detail,

  (select coalesce(md5(string_agg(ads.decision_id::text || '|' || ads.staff_id::text,
                                  E'\n' order by ads.decision_id, ads.staff_id)), '-')
     from public.accountability_decision_staff ads) as accountability_decision_staff_detail,

  (select count(*) from public.report_schedules)                          as report_schedules,
  (select count(*) from public.report_schedule_slots)                     as report_slots,
  (select count(*) from public.report_runs)                               as report_runs,
  (select count(*) from public.report_snapshots)                          as report_snapshots,
  (select count(*) from public.report_deliveries)                         as report_deliveries,
  (select count(*) from public.report_alerts)                             as report_alerts,

  (select coalesce(md5(string_agg(rs.id::text || '|' || rs.code || '|' || rs.time_zone || '|'
                                  || rs.local_run_time::text || '|' || rs.cron_expression || '|'
                                  || rs.is_active::text || '|' || rs.created_at::text || '|'
                                  || rs.lease_duration::text || '|'
                                  || rs.final_attempt_ordinal::text,
                                  E'\n' order by rs.id)), '-')
     from public.report_schedules rs) as report_schedules_detail,

  (select coalesce(md5(string_agg(sl.schedule_id::text || '|' || sl.attempt_ordinal::text || '|'
                                  || sl.local_run_time::text || '|' || sl.cron_expression || '|'
                                  || sl.job_name,
                                  E'\n' order by sl.schedule_id, sl.attempt_ordinal)), '-')
     from public.report_schedule_slots sl) as report_slots_detail,

  (select coalesce(md5(string_agg(rr.id::text || '|' || rr.schedule_id::text || '|'
                                  || rr.business_date::text || '|'
                                  || coalesce(rr.generated_at::text, '') || '|'
                                  || rr.correlation_id::text || '|' || rr.attempt_ordinal::text
                                  || '|' || rr.status::text || '|'
                                  || coalesce(rr.claim_token::text, '') || '|'
                                  || coalesce(rr.claimed_at::text, '') || '|'
                                  || coalesce(rr.lease_expires_at::text, '') || '|'
                                  || coalesce(rr.completed_at::text, '') || '|'
                                  || coalesce(rr.failure_diagnostic, ''),
                                  E'\n' order by rr.id)), '-')
     from public.report_runs rr) as report_runs_detail,

  (select coalesce(md5(string_agg(sn.id::text || '|' || sn.run_id::text || '|'
                                  || sn.business_date::text || '|' || sn.schema_version::text
                                  || '|' || sn.attempt_ordinal::text || '|' || sn.content_sha256
                                  || '|' || md5(sn.content::text) || '|' || sn.created_at::text,
                                  E'\n' order by sn.id)), '-')
     from public.report_snapshots sn) as report_snapshots_detail,

  (select coalesce(md5(string_agg(rd.id::text || '|' || rd.snapshot_id::text || '|'
                                  || rd.recipient_id::text || '|' || rd.recipient_role::text
                                  || '|' || rd.delivered_at::text,
                                  E'\n' order by rd.id)), '-')
     from public.report_deliveries rd) as report_deliveries_detail,

  (select coalesce(md5(string_agg(al.id::text || '|' || al.schedule_id::text || '|'
                                  || al.business_date::text || '|' || al.alert_type || '|'
                                  || al.priority || '|' || al.raised_at::text || '|'
                                  || al.correlation_id::text,
                                  E'\n' order by al.id)), '-')
     from public.report_alerts al) as report_alerts_detail,

  (select coalesce(md5(string_agg(j.jobname || '|' || j.schedule || '|' || j.command || '|'
                                  || j.active::text || '|' || j.database || '|' || j.username,
                                  E'\n' order by j.jobname)), '-')
     from cron.job j) as report_jobs,

  (select coalesce(md5(string_agg(b.id || '|' || b.public::text || '|'
                                  || coalesce(b.file_size_limit::text, '') || '|'
                                  || coalesce(array_to_string(b.allowed_mime_types, ','), ''),
                                  E'\n' order by b.id)), '-')
     from storage.buckets b where b.id = 'imprest-evidence') as imprest_evidence_bucket
from public.products p;
