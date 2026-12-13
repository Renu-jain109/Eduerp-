import type { AdminResultRow } from '../../../core/services/results.service';

export function subjectOutcome(r: Pick<AdminResultRow, 'pass_count' | 'fail_count' | 'absent_count' | 'supplementary_count' | 'incomplete_count'>): { label: string; rate: number | null } {
  const pass = Number(r.pass_count), fail = Number(r.fail_count), absent = Number(r.absent_count), supplementary = Number(r.supplementary_count), incomplete = Number(r.incomplete_count);
  const total = pass + fail + absent + supplementary;
  return { label: incomplete || !total ? 'Incomplete' : fail || absent || supplementary ? 'Not all passed' : 'All subjects passed', rate: total ? 100 * pass / total : null };
}

export function buildAnalysisGroups(input: AdminResultRow[], kind: string) {
  const groups = new Map<string, AdminResultRow[]>();
  for (const r of input) {
    if (kind === 'backlog' && Number(r.fail_count) + Number(r.supplementary_count) === 0) continue;
    const name = kind === 'department' ? `${r.department} / ${r.course}` : kind === 'semester' ? `${r.academic_year} / ${r.course} / ${r.semester}` : `${r.student_name} (${r.enrollment_no})`;
    const key = kind === 'department' || kind === 'semester' ? name : String(r.student_id);
    const rows = groups.get(key) ?? []; rows.push(r); groups.set(key, rows);
  }
  return [...groups.values()].map(rows => {
    const first = rows[0];
    const name = kind === 'department' ? `${first.department} / ${first.course}` : kind === 'semester' ? `${first.academic_year} / ${first.course} / ${first.semester}` : `${first.student_name} (${first.enrollment_no})`;
    const sum = (field: 'pass_count' | 'fail_count' | 'absent_count' | 'supplementary_count') => rows.reduce((n, r) => n + Number(r[field]), 0);
    const pass = sum('pass_count'), fail = sum('fail_count'), backlog = fail + sum('supplementary_count'), denominator = pass + fail + sum('absent_count') + sum('supplementary_count');
    const average = (values: (number | null)[]) => { const v = values.filter(x => x !== null).map(Number); return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null; };
    return { name, records: rows.length, pass, fail, backlog, rate: denominator ? 100 * pass / denominator : null, sgpa: average(rows.map(r => r.sgpa)), cgpa: average(rows.map(r => r.cgpa)) };
  });
}
