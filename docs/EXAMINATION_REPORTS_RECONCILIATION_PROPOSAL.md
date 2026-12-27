# Examination Reports: reconciliation and eligibility proposal

This is a design proposal, not an authorization to change records or apply a migration.

## Approval and publication evidence

The read-only audit found 160 marks in `DEMO-` examinations, all with `approved_at` and `locked_at` null. The current demo seeder inserts marks without approval metadata and inserts published result records directly; the code prefix and seed behaviour are consistent with seeded data but do not prove the provenance of every row. The QA seed can insert approval metadata. An administrator can approve existing entered marks through the schedule approval workflow, which records an actor and timestamp and locks the marks. Examination result publication and semester result publication are separate; historical examination publication did not enforce marks approval. The correction workflow records an audit reason and retains existing approval metadata. There is no independent marks-submission state in the inspected schema.

For existing data, first inventory each examination, marks, entry provenance, attendance, corrections, enrollment and approval evidence with SELECT-only queries. The academic owner must review whether the demo records represent real academic evidence. Preserve an immutable report and obtain explicit approval for any future reconciliation. Missing approval timestamps must not be inferred from publication, copied from publication dates, or bulk-filled automatically. If approval is warranted, use an audited, separately approved workflow with the actual actor and time; otherwise retain pending status. Do not run reconciliation on live data as part of this proposal.

## Required schedules and rankings

Enrollment periods identify academic year, curriculum, semester, section and batch. Curriculum version subjects and elective selections provide part of the subject evidence. Examination eligibility records are attendance eligibility decisions, not a complete registration or exemption ledger. A schedule does not directly express section/batch applicability, and an authorized examination exemption is not represented by the inspected examination marks schema. In the sample, five result records have 20 missing student/schedule pairs; 12 pairs lack a matching enrollment period and eight have no matching curriculum mapping. These are unresolved, not automatically absent or incomplete.

The separate proposed SQL defines an explicit schedule-applicability decision per enrollment period, with unresolved and exemption states. It is a starting point for review, not a complete audited production migration: it needs an append-only decision history, authorization rules, policy references, data-quality checks, a concurrency design, and a reviewed backfill. A migration must not label missing evidence as required or exempt by default.

Proposed read-only eligibility API: given the applied examination-report filters, return per-student required, approved-present, pending, missing, absent, exempt and unresolved counts, plus explicit `eligible`, `ineligible`, or `unresolved` status and a policy/version reference. The same server-side result must feed KPI, top/low tables and exports. Zero is a valid approved score; absent and pending are not zero. An unresolved mapping must fail closed. Rank only eligible students using normalized `marks_obtained / max_marks`, specify tie rules in the reviewed contract, and keep qualification thresholds separate from ranking eligibility.

Before implementation, establish whether exemption excludes a subject from the score denominator, how historical and overlapping enrollment periods are chosen, how multiple exams and supplementary attempts are resolved, how section/batch applicability is assigned, and where the attention and topper thresholds are configured. Reuse the approved academic policy architecture rather than assuming the progression policy applies to these report metrics.

## Exports and testing

The existing endpoint returns all rows as JSON and records server preparation before the client saves or prints. A scalable replacement needs a bounded streaming or asynchronous export API, persisted preparation/failure states, and explicit wording that browser print/PDF saving cannot be confirmed by the server. Existing history represents preparation, not proof of download. A migration and API contract are required before claiming end-to-end success tracking.

Integration tests must use an explicitly configured disposable MySQL database guarded by `src/tests/support/disposableDb.js`; never point them at the application database. Test approved zero, missing, absent, pending, exemptions, invalid mappings, different maximum marks, ties, filters, pagination, exports and authorization before enabling an official ranking.
