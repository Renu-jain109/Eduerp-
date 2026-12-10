import { AdmitCard, Examination } from '../../../core/models/examination.model';

/** Formats an ISO date (YYYY-MM-DD or timestamp) for display. */
export function formatDate(value: string | null | undefined): string {
  if (!value) return '—';
  const d = new Date(value);
  return isNaN(d.getTime()) ? value : d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
}

export function formatDateTime(value: string | null | undefined): string {
  if (!value) return '—';
  const d = new Date(value);
  return isNaN(d.getTime()) ? value : d.toLocaleString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
}

/** CSV download with formula-injection protection (same rules as the timetable export). */
export function downloadCsv(filename: string, header: string[], rows: (string | number | null | undefined)[][]): void {
  const escape = (v: string | number | null | undefined) => '"' + String(v ?? '').replace(/^[=+\-@]/, "'$&").replace(/"/g, '""') + '"';
  const csv = [header.map(escape).join(','), ...rows.map(r => r.map(escape).join(','))].join('\r\n');
  const url = URL.createObjectURL(new Blob(['\ufeff', csv], { type: 'text/csv;charset=utf-8' }));
  const a = document.createElement('a');
  a.href = url; a.download = filename; a.click();
  URL.revokeObjectURL(url);
}

/**
 * Opens the browser print dialog for one issued admit card. Shared by the
 * Examination Details dialog and the Admit Cards tab. Uses textContent only,
 * so record values are never interpreted as HTML.
 * Returns false when the pop-up was blocked.
 */
export function printAdmitCard(exam: Examination, card: AdmitCard): boolean {
  const w = window.open('', '_blank');
  if (!w) return false;
  const d = w.document;
  d.title = `Admit Card ${card.admit_card_number}`;
  const style = d.createElement('style');
  style.textContent = 'body{font-family:Arial,sans-serif;color:#172340;margin:32px}h1{font-size:20px;color:#5b21b6;margin:0 0 4px}h2{font-size:15px;margin:18px 0 8px}p{margin:4px 0;font-size:13px}table{border-collapse:collapse;width:100%;font-size:12px}th,td{border:1px solid #ddd6fe;padding:6px 8px;text-align:left}th{background:#f5f3ff}.box{border:2px solid #6d28d9;border-radius:12px;padding:20px}';
  d.head.appendChild(style);
  const box = d.createElement('div'); box.className = 'box'; d.body.appendChild(box);
  const add = (tag: string, text: string) => { const el = d.createElement(tag); el.textContent = text; box.appendChild(el); return el; };
  add('h1', 'EduERP — Examination Admit Card');
  add('p', `${exam.title} (${exam.code})`);
  add('p', `${exam.course_name} · ${exam.semester_name} · ${exam.academic_year_name}`);
  add('h2', 'Candidate');
  add('p', `Name: ${card.full_name}`);
  add('p', `Student ID: ${card.student_id}`);
  add('p', `Admit card number: ${card.admit_card_number}`);
  add('h2', 'Schedule');
  const table = d.createElement('table'); box.appendChild(table);
  const head = table.insertRow();
  for (const h of ['Subject', 'Date', 'Time', 'Room']) { const th = d.createElement('th'); th.textContent = h; head.appendChild(th); }
  for (const s of exam.schedules || []) {
    const row = table.insertRow();
    for (const v of [`${s.subject_name ?? ''} ${s.subject_code ? '(' + s.subject_code + ')' : ''}`, s.exam_date, `${s.start_time}–${s.end_time}`, s.room || 'To be announced']) row.insertCell().textContent = v;
  }
  w.print();
  return true;
}
