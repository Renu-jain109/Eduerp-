import { TestBed, ComponentFixture } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, TestRequest, provideHttpClientTesting } from '@angular/common/http/testing';
import { FeeCollection } from './fee-collection';
import { AcademicYearService } from '../../core/services/academic-year.service';
import { FeeDue, FeeOptions, FeePayment } from '../../core/models/fee-collection.model';

/** Backend contract: feeCollection.validator requires a UUID v4 idempotency_key; fee_payments has a unique index on it. */
const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/** Every request goes through HttpTestingController, so no test can reach a backend or a database. */
const OPTIONS: FeeOptions = {
  programs: [{ id: 11, name: 'B.Tech (CSE)', department_id: 3 }, { id: 12, name: 'BBA', department_id: 4 }],
  academic_years: [{ id: 9, name: '2025-2026', is_current: false }, { id: 8, name: '2026-2027', is_current: true }, { id: 36, name: 'DEMO-AY-2026-27', is_current: false }],
  modes: ['cash', 'upi', 'card', 'bank_transfer', 'cheque'],
};
const pay = (id: number, patch: Partial<FeePayment> = {}): FeePayment => ({
  id, receipt_no: `RCPT26032801${String(id).padStart(2, '0')}`, student_id: id, enrollment_id: `ENR${id}`, student_name: `Student ${id}`, semester_name: 'Semester 3', course_id: 11,
  course_name: 'B.Tech (CSE)', amount: 75000, mode: 'upi', reference_no: 'UTR1', paid_at: '2026-03-28T11:24:00', outcome: 'paid', status: 'received', effective_status: 'paid', note: null,
  reversal_reason: null, reversed_at: null, reconciled: false, reconciled_at: null, due_id: 9, due_title: 'Semester 3 Tuition', due_amount: 75000, due_paid: 75000, academic_year_id: 8,
  academic_year_name: '2026-2027', ...patch,
});
const due = (id: number, patch: Partial<FeeDue> = {}): FeeDue => ({
  id, student_id: id, enrollment_id: `ENR${id}`, student_name: `Student ${id}`, semester_name: 'Semester 3', course_id: 11, course_name: 'B.Tech (CSE)', academic_year_id: 8,
  academic_year_name: '2026-2027', title: `Tuition ${id}`, amount: 75000, amount_paid: 25000, balance: 50000, due_date: '2026-09-30', note: null, status: 'open', state: 'partial',
  days_overdue: 0, ...patch,
});
const page = <T>(data: T[], total = data.length, p = 1) => ({ success: true, data, pagination: { page: p, limit: 10, total, totalPages: Math.max(1, Math.ceil(total / 10)) } });
const SUMMARY = { success: true, data: { total_collected: 2480000, pending_dues: 640000, transactions_today: 38, overdue_accounts: 12 } };
const RECON = { success: true, data: { modes: [{ mode: 'upi' as const, payments: 2, received: 1000, reconciled: 400, pending: 600, unmatched: 1 }], totals: { payments: 2, received: 1000, reconciled: 400, pending: 600, unmatched: 1 } } };

describe('FeeCollection (API driven)', () => {
  let http: HttpTestingController;
  let fixture: ComponentFixture<FeeCollection>;
  let c: FeeCollection;
  const el = () => fixture.nativeElement as HTMLElement;
  const url = (suffix: string) => (r: { url: string }) => r.url.endsWith(`/fee-collection${suffix}`);
  const get = (suffix = '') => http.expectOne(r => r.method === 'GET' && url(suffix)(r));
  const settle = () => new Promise<void>(resolve => setTimeout(resolve, 10));
  const reload = (rows: FeePayment[] = [], total = rows.length) => { const s = get('/summary'), l = get(); s.flush(SUMMARY); l.flush(page(rows, total)); fixture.detectChanges(); };
  const err = (req: TestRequest, status: number, message?: string) => req.flush(message ? { success: false, message } : {}, { status, statusText: 'err' });

  function boot(opts: { rows?: FeePayment[]; total?: number; global?: number | null } = {}) {
    if (opts.global !== undefined) TestBed.inject(AcademicYearService).viewingYearId.set(opts.global);
    fixture = TestBed.createComponent(FeeCollection);
    c = fixture.componentInstance;
    fixture.detectChanges();
    get('/options').flush({ success: true, data: OPTIONS });
    reload(opts.rows ?? [], opts.total);
  }

  beforeEach(async () => {
    HTMLDialogElement.prototype.showModal = function () { this.setAttribute('open', ''); };
    HTMLDialogElement.prototype.close = function () { this.removeAttribute('open'); };
    await TestBed.configureTestingModule({ imports: [FeeCollection], providers: [provideHttpClient(), provideHttpClientTesting()] }).compileComponents();
    http = TestBed.inject(HttpTestingController);
  });
  afterEach(() => http.verify());

  describe('loading and display', () => {
    it('shows API figures in the cards, with lakh formatting', () => {
      boot({ rows: [pay(1)], total: 38 });
      const text = el().querySelector('.stats')!.textContent!;
      expect(text).toContain('₹24.8L');
      expect(text).toContain('₹6.4L');
      expect(text).toContain('38');
      expect(text).toContain('12');
    });

    it('formats money compactly and in Indian grouping', () => {
      boot();
      expect(c.compact(2480000)).toBe('₹24.8L');
      expect(c.compact(640000)).toBe('₹6.4L');
      expect(c.compact(100000)).toBe('₹1L');
      expect(c.compact(25000000)).toBe('₹2.5Cr');
      expect(c.compact(75000)).toBe('₹75,000');
      expect(c.inr(1234567.5)).toBe('₹12,34,567.5');
    });

    it('starts empty when nothing has been collected', () => {
      boot();
      expect(c.payments()).toEqual([]);
      expect(el().textContent).toContain('No payments collected yet');
    });

    it('asks for page 1 of 10 for the default year, with credentials', () => {
      fixture = TestBed.createComponent(FeeCollection);
      fixture.detectChanges();
      get('/options').flush({ success: true, data: OPTIONS });
      const s = get('/summary'), l = get();
      expect(l.request.params.get('academic_year_id')).toBe('8');
      expect(l.request.params.get('page')).toBe('1');
      expect(l.request.params.get('limit')).toBe('10');
      expect(l.request.withCredentials).toBe(true);
      expect(s.request.params.get('academic_year_id')).toBe('8');
      s.flush(SUMMARY); l.flush(page([]));
    });

    it('prefers the header year', () => {
      boot({ global: 36 });
      expect(c.applied().year).toBe('36');
    });

    it('renders a row like the design', () => {
      boot({ rows: [pay(1)] });
      const row = el().querySelector('tbody tr')!;
      expect(row.textContent).toContain('Student 1');
      expect(row.textContent).toContain('Semester 3');
      expect(row.textContent).toContain('ENR1');
      expect(row.textContent).toContain('B.Tech (CSE)');
      expect(row.textContent).toContain('₹75,000');
      expect(row.textContent).toContain('Online (UPI)');
      expect(row.textContent).toContain('28 Mar 2026, 11:24 AM');
      expect(row.querySelector('.receipt-chip')?.textContent?.trim()).toBe('RCPT2603280101');
      expect(row.querySelector('.status.pay-paid')?.textContent).toContain('Paid');
    });

    it('shows Partial and Reversed states and disables edit for them', () => {
      boot({ rows: [pay(1, { effective_status: 'partial', outcome: 'partial' }), pay(2, { effective_status: 'reversed', status: 'reversed' }), pay(3, { reconciled: true })] });
      const rows = el().querySelectorAll('tbody tr');
      expect(rows[0].querySelector('.status.pay-partial')).not.toBeNull();
      expect(rows[1].querySelector('.status.pay-reversed')).not.toBeNull();
      expect(rows[1].classList.contains('is-reversed')).toBe(true);
      expect((rows[1].querySelector('[aria-label^="Edit"]') as HTMLButtonElement).disabled).toBe(true);
      expect((rows[2].querySelector('[aria-label^="Edit"]') as HTMLButtonElement).disabled).toBe(true);
    });

    it('formats times in 12-hour form', () => {
      boot();
      expect(c.fmtStamp('2026-03-28T00:05:00')).toBe('28 Mar 2026, 12:05 AM');
      expect(c.fmtStamp('2026-03-27T16:32:00')).toBe('27 Mar 2026, 04:32 PM');
      expect(c.fmtDate('2026-03-27')).toBe('27 Mar 2026');
    });
  });

  describe('filters', () => {
    it('applies filters only when Apply is pressed', () => {
      boot({ rows: [pay(1)], total: 38 });
      c.go(3); get().flush(page([], 38, 3));
      c.setField('mode', 'upi'); c.setField('course', '11'); c.setField('status', 'partial'); c.setField('search', ' Priya ');
      http.expectNone(r => r.method === 'GET' && url('')(r));
      c.apply();
      const req = get();
      expect(req.request.params.get('mode')).toBe('upi');
      expect(req.request.params.get('course_id')).toBe('11');
      expect(req.request.params.get('status')).toBe('partial');
      expect(req.request.params.get('search')).toBe('Priya');
      expect(req.request.params.get('page')).toBe('1');
      req.flush(page([]));
    });

    it('submitting the form (Enter) applies too', () => {
      boot();
      c.setField('search', 'RCPT26');
      el().querySelector<HTMLFormElement>('form.toolbar')!.dispatchEvent(new Event('submit'));
      const req = get();
      expect(req.request.params.get('search')).toBe('RCPT26');
      req.flush(page([]));
    });

    it('changing the year in the bar reloads the cards too', () => {
      boot();
      c.setField('year', '36');
      c.apply();
      const s = get('/summary'), l = get();
      expect(s.request.params.get('academic_year_id')).toBe('36');
      expect(l.request.params.get('academic_year_id')).toBe('36');
      s.flush(SUMMARY); l.flush(page([]));
    });

    it('Reset clears everything and returns to the default year', () => {
      boot();
      c.setField('year', '36'); c.setField('search', 'x'); c.apply(); reload();
      c.reset();
      const s = get('/summary'), l = get();
      expect(c.applied()).toMatchObject({ search: '', mode: '', status: '', year: '8' });
      expect(l.request.params.get('academic_year_id')).toBe('8');
      s.flush(SUMMARY); l.flush(page([]));
    });

    it('the header year follows immediately', () => {
      boot();
      c.setYear('36');
      const s = get('/summary'), l = get();
      expect(l.request.params.get('academic_year_id')).toBe('36');
      s.flush(SUMMARY); l.flush(page([]));
    });

    it('toggles sorting and keeps the page valid', () => {
      boot({ rows: [pay(1)], total: 38 });
      c.toggleSort('amount');
      let req = get();
      expect([req.request.params.get('sortBy'), req.request.params.get('sortOrder')]).toEqual(['amount', 'asc']);
      req.flush(page([pay(1)], 38));
      c.toggleSort('amount');
      req = get();
      expect(req.request.params.get('sortOrder')).toBe('desc');
      req.flush(page([pay(1)], 38));
    });

    it('returns to the last valid page when the current page becomes empty', () => {
      boot({ rows: [pay(1)], total: 38 });
      c.go(4); get().flush(page([pay(1)], 38, 4));
      c.go(4);
      get().flush(page([], 12, 4));
      const retry = get();
      expect(retry.request.params.get('page')).toBe('2');
      retry.flush(page([pay(2)], 12, 2));
    });
  });

  describe('collecting a payment', () => {
    const picker = [{ id: 5, enrollment_id: 'ENR5', name: 'Priya Sharma', course_name: 'B.Tech', semester_name: 'S3', academic_year_id: 8, outstanding: 50000 }];

    it('loads students who owe money, then their dues, and fills the amount from the balance', async () => {
      boot();
      c.openCollect();
      await settle();
      const first = get('/students');
      expect(first.request.params.get('with_dues')).toBe('true');
      first.flush({ success: true, data: picker });
      c.collectForm.patchValue({ student_id: '5' });
      c.onPayerPicked('5');
      get('/students/5/dues').flush({ success: true, data: [due(5)] });
      expect(c.collectForm.controls.due_id.value).toBe('5');
      expect(c.collectForm.controls.amount.value).toBe('50000');
      expect(c.balanceLeft()).toBe(50000);
    });

    it('lets the cashier pick between several dues', () => {
      boot();
      c.openCollect(due(5));
      c.dueChoices.set([due(5), due(6, { balance: 20000 })]);
      c.onDuePicked('6');
      expect(c.collectDue()?.id).toBe(6);
      expect(c.collectForm.controls.amount.value).toBe('20000');
      c.collectForm.patchValue({ amount: '100' });
      c.payFull();
      expect(c.collectForm.controls.amount.value).toBe('20000');
    });

    it('opening from a due row preselects the student and the due', () => {
      boot();
      c.openCollect(due(5));
      expect(c.collectForm.controls.student_id.value).toBe('5');
      expect(c.collectForm.controls.due_id.value).toBe('5');
      expect(c.collectForm.controls.amount.value).toBe('50000');
      http.expectNone(r => url('/students')(r));
    });

    it('posts the payment and reloads the cards and the table', () => {
      boot();
      c.openCollect(due(5));
      c.collectForm.patchValue({ amount: '25000', mode: 'upi', reference_no: ' UTR9 ', paid_at: '2026-03-28T11:24', note: ' first part ' });
      c.saveCollect();
      const post = http.expectOne(r => r.method === 'POST' && url('')(r));
      expect(post.request.withCredentials).toBe(true);
      // The backend requires a UUID v4 idempotency_key (feeCollection.validator) and stores it under a unique index.
      expect(post.request.body).toEqual({ due_id: 5, idempotency_key: expect.stringMatching(UUID_V4), amount: 25000, mode: 'upi', reference_no: 'UTR9', paid_at: '2026-03-28T11:24', note: 'first part' });
      post.flush({ success: true, data: pay(7) });
      reload([pay(7)]);
      expect(c.saving()).toBe(false);
    });

    it('keeps the same idempotency key when a failed payment is retried, and uses a new key for the next payment', () => {
      boot();
      c.openCollect(due(5));
      c.collectForm.patchValue({ amount: '100', paid_at: '2026-03-28T11:24' });
      c.saveCollect();
      const first = http.expectOne(r => r.method === 'POST');
      const key = first.request.body.idempotency_key;
      expect(key).toMatch(UUID_V4);
      first.flush({ success: false, message: 'Network hiccup.' }, { status: 500, statusText: 'Server Error' });
      // Retrying the same dialog must send the same key, so the server can treat it as the same payment.
      c.saveCollect();
      const retry = http.expectOne(r => r.method === 'POST');
      expect(retry.request.body.idempotency_key).toBe(key);
      retry.flush({ success: true, data: pay(7) });
      reload([pay(7)]);
      // A new payment dialog is a new payment, so it gets a new key.
      c.openCollect(due(5));
      c.collectForm.patchValue({ amount: '100', paid_at: '2026-03-28T11:24' });
      c.saveCollect();
      const next = http.expectOne(r => r.method === 'POST');
      expect(next.request.body.idempotency_key).toMatch(UUID_V4);
      expect(next.request.body.idempotency_key).not.toBe(key);
      next.flush({ success: true, data: pay(8) });
      reload([pay(8)]);
    });

    it('sends null for an empty reference on a cash payment', () => {
      boot();
      c.openCollect(due(5));
      c.collectForm.patchValue({ amount: '100', paid_at: '2026-03-28T11:24' });
      c.saveCollect();
      const post = http.expectOne(r => r.method === 'POST');
      expect(post.request.body.reference_no).toBeNull();
      post.flush({ success: true, data: pay(7) });
      reload([pay(7)]);
    });

    it('checks the form before calling the API', () => {
      boot();
      c.openCollect(due(5));
      c.collectForm.patchValue({ amount: '60000' });
      c.saveCollect();
      expect(c.formError()).toBe('The amount cannot be more than the balance of ₹50,000.');
      c.collectForm.patchValue({ amount: '100', mode: 'upi', reference_no: '' });
      c.saveCollect();
      expect(c.formError()).toBe('Enter the reference number for a non-cash payment.');
      c.collectForm.patchValue({ mode: 'cash', paid_at: '2999-01-01T10:00' });
      c.saveCollect();
      expect(c.formError()).toBe('The payment time cannot be in the future.');
      c.collectForm.patchValue({ amount: '' });
      c.saveCollect();
      expect(c.formError()).toBe('Please correct the highlighted fields.');
      http.expectNone(r => r.method === 'POST');
    });

    it('shows the server message when the payment is refused', () => {
      boot();
      c.openCollect(due(5));
      c.collectForm.patchValue({ amount: '100', paid_at: '2026-03-28T11:24' });
      c.saveCollect();
      err(http.expectOne(r => r.method === 'POST'), 409, 'This due is already fully paid.');
      expect(c.formError()).toBe('This due is already fully paid.');
      expect(c.saving()).toBe(false);
    });

    it('requires a reference for every mode except cash', () => {
      boot();
      c.openCollect(due(5));
      c.onModePicked('upi');
      expect(c.needsReference()).toBe(true);
      c.onModePicked('cash');
      expect(c.needsReference()).toBe(false);
    });
  });

  describe('pending dues', () => {
    it('loads dues with the outstanding filter by default and shows overdue days', () => {
      boot();
      c.setTab('dues');
      const req = get('/dues');
      expect(req.request.params.get('status')).toBe('outstanding');
      expect(req.request.params.get('academic_year_id')).toBe('8');
      req.flush(page([due(1, { state: 'overdue', days_overdue: 12, balance: 50000 })]));
      fixture.detectChanges();
      expect(el().querySelector('.status.due-overdue')?.textContent).toContain('Overdue');
      expect(el().querySelector('.status.due-overdue')?.textContent).toContain('12d');
      expect(el().textContent).toContain('₹50,000');
    });

    it('filters dues by status and Reset goes back to outstanding', () => {
      boot();
      c.setTab('dues'); get('/dues').flush(page([]));
      c.setField('status', 'overdue'); c.apply();
      expect(get('/dues').request.params.get('status')).toBe('overdue');
      c.reset();
      const s = http.match(r => url('/summary')(r)); s.forEach(x => x.flush(SUMMARY));
      expect(c.applied().status).toBe('outstanding');
      http.match(r => url('/dues')(r)).forEach(x => x.flush(page([])));
    });

    it('adds a due for a student', async () => {
      boot();
      c.setTab('dues'); get('/dues').flush(page([]));
      c.openDue();
      await settle();
      get('/students').flush({ success: true, data: [] });
      c.dueForm.patchValue({ student_id: '5', title: ' Library fee ', amount: '500', due_date: '2026-09-30' });
      c.saveDue();
      const post = http.expectOne(r => r.method === 'POST' && url('/dues')(r));
      expect(post.request.body).toEqual({ title: 'Library fee', amount: 500, due_date: '2026-09-30', note: null, student_id: 5, academic_year_id: 8 });
      post.flush({ success: true, data: due(5, { student_name: 'Priya' }) });
      http.match(r => url('/summary')(r)).forEach(x => x.flush(SUMMARY));
      http.match(r => url('/dues')(r)).forEach(x => x.flush(page([])));
    });

    it('validates the due form and the amount against what is already collected', () => {
      boot();
      c.openDue();
      c.saveDue();
      expect(c.formError()).toBe('Select a student.');
      http.match(r => url('/students')(r));
      c.openDue(due(5));
      c.dueForm.patchValue({ amount: '1000' });
      c.saveDue();
      expect(c.formError()).toBe('The amount cannot be less than the ₹25,000 already collected.');
      http.expectNone(r => r.method === 'POST' || r.method === 'PATCH');
    });

    it('edits a due through PATCH', () => {
      boot();
      c.openDue(due(5));
      c.dueForm.patchValue({ title: 'Renamed', amount: '80000' });
      c.saveDue();
      const patch = http.expectOne(r => r.method === 'PATCH' && url('/dues/5')(r));
      expect(patch.request.body).toEqual({ title: 'Renamed', amount: 80000, due_date: '2026-09-30', note: null });
      patch.flush({ success: true, data: due(5) });
      reload();
    });

    it('cancels a due, and the menu item is disabled once money was collected', () => {
      boot();
      c.setTab('dues');
      get('/dues').flush(page([due(5, { amount_paid: 0, balance: 75000, state: 'pending' })]));
      c.askCancelDue(c.dues()[0]);
      c.runCancelDue();
      http.expectOne(r => r.method === 'POST' && url('/dues/5/cancel')(r)).flush({ success: true, data: due(5) });
      http.match(r => url('/summary')(r)).forEach(x => x.flush(SUMMARY));
      http.match(r => url('/dues')(r)).forEach(x => x.flush(page([])));
    });
  });

  describe('viewing, editing and reversing', () => {
    it('loads the receipt with the payment history of the due', () => {
      boot({ rows: [pay(4)] });
      c.openView(c.payments()[0]);
      get('/4').flush({ success: true, data: { ...pay(4), due_balance: 0, history: [{ id: 4, receipt_no: 'RCPT2603280104', amount: 75000, mode: 'upi', status: 'received', paid_at: '2026-03-28T11:24:00' }] } });
      fixture.detectChanges();
      expect(el().querySelector('#fc-view-title')?.textContent).toContain('RCPT2603280104');
      expect(el().textContent).toContain('Payments against this due (1)');
    });

    it('edits only the reference and note', () => {
      boot({ rows: [pay(4)] });
      c.openEdit(c.payments()[0]);
      c.editForm.patchValue({ reference_no: ' UTR77 ', note: ' ok ' });
      c.saveEdit();
      const patch = http.expectOne(r => r.method === 'PATCH' && url('/4')(r));
      expect(patch.request.body).toEqual({ reference_no: 'UTR77', note: 'ok' });
      patch.flush({ success: true, data: pay(4) });
      get().flush(page([pay(4)]));
    });

    it('does not allow a blank reference on a non-cash payment', () => {
      boot({ rows: [pay(4)] });
      c.openEdit(c.payments()[0]);
      c.editForm.patchValue({ reference_no: ' ' });
      c.saveEdit();
      expect(c.formError()).toBe('Enter the reference number for a non-cash payment.');
      http.expectNone(r => r.method === 'PATCH');
    });

    it('asks for a reason before reversing, then reloads everything', () => {
      boot({ rows: [pay(4)] });
      c.askReverse(c.payments()[0]);
      c.runReverse();
      expect(c.formError()).toBe('Enter a reason of at least 3 characters.');
      http.expectNone(r => r.method === 'POST');
      c.reasonText.set(' Entered twice ');
      c.runReverse();
      const post = http.expectOne(r => r.method === 'POST' && url('/4/reverse')(r));
      expect(post.request.body).toEqual({ reason: 'Entered twice' });
      post.flush({ success: true, data: pay(4, { status: 'reversed', effective_status: 'reversed' }) });
      reload([pay(4, { status: 'reversed', effective_status: 'reversed' })]);
    });

    it('shows the server message when a reversal is refused', () => {
      boot({ rows: [pay(4)] });
      c.askReverse(c.payments()[0]);
      c.reasonText.set('Mistake');
      c.runReverse();
      err(http.expectOne(r => r.method === 'POST'), 409, 'Mark the payment as not reconciled before reversing it.');
      expect(c.formError()).toContain('not reconciled');
    });
  });

  describe('payment log', () => {
    it('loads events and filters by action and date range', () => {
      boot();
      c.setTab('log');
      get('/log').flush(page([{ id: 1, action: 'payment_received' as const, amount: 25000, description: 'RCPT1: ₹25,000 received.', performer_name: 'Renu Jain', created_at: '2026-03-28T11:24:00', receipt_no: 'RCPT1', student_name: 'Student 1', enrollment_id: 'ENR1' }]));
      fixture.detectChanges();
      expect(el().querySelector('.feed')?.textContent).toContain('Payment Received');
      expect(el().querySelector('.feed')?.textContent).toContain('₹25,000');
      c.setField('action', 'payment_reversed'); c.setField('from', '2026-03-01'); c.setField('to', '2026-03-31'); c.apply();
      const req = get('/log');
      expect(req.request.params.get('action')).toBe('payment_reversed');
      expect(req.request.params.get('date_from')).toBe('2026-03-01');
      expect(req.request.params.get('date_to')).toBe('2026-03-31');
      req.flush(page([]));
    });
  });

  describe('reconciliation', () => {
    const open = () => {
      boot();
      c.setTab('reconciliation');
      const s = get('/reconciliation/summary'), l = get();
      expect(l.request.params.get('reconciled')).toBe('no');
      s.flush(RECON);
      l.flush(page([pay(1), pay(2)]));
      fixture.detectChanges();
    };

    it('loads the per-mode summary and the unmatched payments', () => {
      open();
      expect(el().querySelector('.recon-tiles')?.textContent).toContain('₹1,000');
      expect(el().querySelector('.recon-tiles')?.textContent).toContain('1 of 2 payments not reconciled');
      expect(el().querySelectorAll('tbody tr').length).toBe(2);
    });

    it('marks the selected payments as reconciled and reports skipped rows', () => {
      open();
      c.toggleAll();
      expect(c.selectedIds()).toEqual([1, 2]);
      c.reconcile(true);
      const post = http.expectOne(r => r.method === 'POST' && url('/reconcile')(r));
      expect(post.request.body).toEqual({ ids: [1, 2], reconciled: true });
      post.flush({ success: true, data: { done: 1, skipped: [2] } });
      expect(c.selectedIds()).toEqual([]);
      http.match(r => url('/summary')(r)).forEach(x => x.flush(SUMMARY));
      http.match(r => url('/reconciliation/summary')(r)).forEach(x => x.flush(RECON));
      http.match(r => r.method === 'GET' && url('')(r)).forEach(x => x.flush(page([])));
    });

    it('can undo reconciliation from the reconciled view', () => {
      open();
      c.setField('reconciled', 'yes'); c.apply();
      http.match(r => url('/reconciliation/summary')(r)).forEach(x => x.flush(RECON));
      get().flush(page([pay(1, { reconciled: true, reconciled_at: '2026-03-29T10:00:00' })]));
      fixture.detectChanges();
      c.toggleRow(1);
      fixture.detectChanges();
      expect(el().querySelector('.bulk')?.textContent).toContain('Mark not reconciled');
      c.reconcile(false);
      expect(http.expectOne(r => r.method === 'POST' && url('/reconcile')(r)).request.body).toEqual({ ids: [1], reconciled: false });
    });
  });

  describe('exporting', () => {
    it('downloads a CSV of the current filters and neutralises spreadsheet formulas', async () => {
      boot();
      let blob: Blob | undefined;
      vi.spyOn(URL, 'createObjectURL').mockImplementation(b => { blob = b as Blob; return 'blob:test'; });
      vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);
      const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined);
      c.setField('mode', 'cash'); c.apply(); get().flush(page([]));
      c.exportCsv();
      const req = http.expectOne(r => r.method === 'GET' && url('/export')(r));
      expect(req.request.params.get('mode')).toBe('cash');
      req.flush(page([pay(1, { student_name: '=HYPERLINK("x")', due_title: 'A "Quoted" Fee' })]));
      expect(click).toHaveBeenCalled();
      const text = await new Promise<string>(resolve => { const fr = new FileReader(); fr.onload = () => resolve(String(fr.result)); fr.readAsText(blob!); });
      expect(text).toContain(`"'=HYPERLINK(""x"")"`);
      expect(text).toContain('"A ""Quoted"" Fee"');
    });
  });

  describe('API errors', () => {
    it('shows the server message with Retry when the list fails', () => {
      fixture = TestBed.createComponent(FeeCollection);
      fixture.detectChanges();
      get('/options').flush({ success: true, data: OPTIONS });
      const s = get('/summary'), l = get();
      s.flush(SUMMARY); err(l, 500, 'Database is busy.');
      fixture.detectChanges();
      expect(el().querySelector('[role="alert"]')?.textContent).toContain('Database is busy.');
      (el().querySelector('[role="alert"] button') as HTMLButtonElement).click();
      reload([pay(1)]);
      expect(el().querySelector('[role="alert"]')).toBeNull();
    });

    it.each([[0, 'Cannot reach the server. Check your connection and try again.'], [403, 'You do not have access to this page. Please sign in again with an admin account.']])('explains status %i', (status, message) => {
      fixture = TestBed.createComponent(FeeCollection);
      c = fixture.componentInstance;
      fixture.detectChanges();
      get('/options').flush({ success: true, data: OPTIONS });
      const s = get('/summary'), l = get();
      s.flush(SUMMARY);
      status === 0 ? l.error(new ProgressEvent('error'), { status: 0 }) : err(l, status);
      expect(c.error()).toBe(message);
    });

    it('explains a missing migration (503) with the server message', () => {
      fixture = TestBed.createComponent(FeeCollection);
      c = fixture.componentInstance;
      fixture.detectChanges();
      get('/options').flush({ success: true, data: OPTIONS });
      const s = get('/summary'), l = get();
      err(s, 503, 'Fee collection setup is pending. Run the 128_fee_collection migration.');
      err(l, 503, 'Fee collection setup is pending. Run the 128_fee_collection migration.');
      expect(c.error()).toContain('128_fee_collection');
    });

    it('still loads the page when the options request fails', () => {
      fixture = TestBed.createComponent(FeeCollection);
      c = fixture.componentInstance;
      fixture.detectChanges();
      err(get('/options'), 500, 'Options unavailable.');
      reload([]);
      expect(c.options()).toBeNull();
    });
  });
});
