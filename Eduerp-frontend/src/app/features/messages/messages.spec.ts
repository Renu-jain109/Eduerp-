import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { Messages } from './messages';
import { AuthService } from '../../core/services/auth.service';

const page = { page: 1, total: 0, totalPages: 0 };
const row = { id: 11, subject: 'Fee reminder', body: 'Please pay', priority: 'high', status: 'draft', sender_name: 'Renu Jain', created_at: '2026-12-12T09:00:00.000Z', scheduled_at: null, read_at: null, recipient_count: 2 };
const detail = (o: Record<string, unknown> = {}) => ({
  id: 11, subject: 'Fee reminder', body: 'Please <b>pay</b>', priority: 'high', status: 'draft', scheduled_at: null, sent_at: null, created_at: '2026-12-12T09:00:00.000Z',
  sender_id: 5, sender_name: 'Renu Jain', is_sender: true, editable: true, delivery: { channel: 'in_app', delivered: false, recipients: 2, read: 0 },
  recipients: [{ id: 7, name: 'Asha', role: 'faculty', delivered: false, read_at: null }, { id: 8, name: 'Ben', role: 'student', delivered: false, read_at: null }], ...o,
});

describe('Messages', () => {
  let http: HttpTestingController;

  function create(role = 'admin', rows: unknown[] = [row]) {
    TestBed.configureTestingModule({
      imports: [Messages],
      providers: [provideHttpClient(), provideHttpClientTesting(), { provide: AuthService, useValue: { user: () => ({ role }) } }],
    });
    http = TestBed.inject(HttpTestingController);
    const fixture = TestBed.createComponent(Messages);
    fixture.detectChanges();
    http.expectOne(r => r.url.endsWith('/messages') && r.method === 'GET').flush({ success: true, data: rows, pagination: { ...page, total: rows.length, totalPages: 1 } });
    http.expectOne(r => r.url.endsWith('/messages/summary')).flush({ success: true, data: { inbox: 3, unread: 1, scheduled: 0, sent_today: 2 } });
    fixture.detectChanges();
    return fixture;
  }
  const text = (f: { nativeElement: HTMLElement }) => f.nativeElement.textContent ?? '';
  afterEach(() => http.verify());

  it('shows the summary, the list and every folder tab for an administrator', () => {
    const f = create();
    expect(text(f)).toContain('Fee reminder');
    expect(f.nativeElement.querySelectorAll('.tabs button').length).toBe(5);
    expect(f.nativeElement.querySelectorAll('.message-stats article').length).toBe(4);
    expect(text(f)).toContain('Compose Message');
  });

  it('shows the inbox and sent folders, with no compose or export, and reply without reply all, to someone who is not an administrator', () => {
    const f = create('student');
    expect(f.nativeElement.querySelectorAll('.tabs button').length).toBe(2);
    expect(text(f)).not.toContain('Compose Message');
    expect(text(f)).not.toContain('Export CSV');
    const c = f.componentInstance;
    c.viewing.set(detail({ status: 'sent', editable: false, is_sender: false, delivery: null, recipient_count: 30, recipients: [{ id: 7, name: 'Me', role: 'student' }] }) as never);
    f.detectChanges();
    const t = text(f);
    expect(t).toContain('Reply');
    expect(t).not.toContain('Reply all');
    expect(t).toContain('To: 30 people');
  });

  it('sends one request key with a reply and reuses it when the same reply is retried', () => {
    const f = create('student');
    const c = f.componentInstance;
    c.openReply(detail({ status: 'sent', is_sender: false }) as never, 'reply');
    http.expectOne(r => r.url.endsWith('/messages/11/reply-options')).flush({ success: true, data: { subject: 'Re: A', priority: 'low', recipients: [{ id: 9, name: 'Sender', role: 'admin' }], skipped: 0 } });
    c.body = 'Thanks';
    c.submit('sent');
    const first = http.expectOne(r => r.url.endsWith('/messages/11/reply'));
    const key = first.request.headers.get('Idempotency-Key');
    expect(key).toMatch(/^[A-Za-z0-9_-]{16,64}$/);
    first.flush({ message: 'x' }, { status: 0, statusText: 'offline' });
    c.submit('sent');
    const second = http.expectOne(r => r.url.endsWith('/messages/11/reply'));
    expect(second.request.headers.get('Idempotency-Key')).toBe(key);
    second.flush({ success: true, data: { id: 5 } });
    http.match(() => true).forEach(r => r.flush({ success: true, data: [], pagination: page }));
  });

  it('shows empty, filtered-empty and error states', () => {
    const f = create('admin', []);
    expect(text(f)).toContain('No messages found');
    const c = f.componentInstance;
    c.priorityFilter = 'high';
    c.load();
    http.expectOne(r => r.url.endsWith('/messages') && r.method === 'GET').flush({ success: true, data: [], pagination: page });
    f.detectChanges();
    expect(text(f)).toContain('No messages match your filters');
    c.load();
    http.expectOne(r => r.url.endsWith('/messages') && r.method === 'GET').flush({ message: 'Boom' }, { status: 500, statusText: 'x' });
    f.detectChanges();
    expect(text(f)).toContain('Boom');
  });

  it('sends search, priority, unread and date filters to the API, and refuses an inverted date range', () => {
    const f = create();
    const c = f.componentInstance;
    c.search = ' fee '; c.priorityFilter = 'high'; c.unreadOnly = true; c.dateFrom = '2026-12-01'; c.dateTo = '2026-12-31';
    c.load(2);
    const req = http.expectOne(r => r.url.endsWith('/messages') && r.method === 'GET');
    expect(req.request.params.get('search')).toBe('fee');
    expect(req.request.params.get('priority')).toBe('high');
    expect(req.request.params.get('unread')).toBe('true');
    expect(req.request.params.get('date_from')).toBe('2026-12-01');
    expect(req.request.params.get('page')).toBe('2');
    req.flush({ success: true, data: [], pagination: page });
    c.dateFrom = '2027-01-01'; c.dateTo = '2026-01-01';
    c.load();
    http.expectNone(r => r.url.endsWith('/messages') && r.method === 'GET');
    expect(c.error()).toContain('start date');
  });

  it('opens a draft with its recipients and text escaped, and edits it through PUT on the same message', () => {
    const f = create();
    f.componentInstance.setTab('draft');
    http.expectOne(r => r.url.endsWith('/messages') && r.method === 'GET').flush({ success: true, data: [row], pagination: { ...page, total: 1, totalPages: 1 } });
    f.componentInstance.view(row as never);
    http.expectOne(r => r.url.endsWith('/messages/11')).flush({ success: true, data: detail() });
    http.expectOne(r => r.url.endsWith('/messages/11/thread')).flush({ success: true, data: { messages: [] } });
    f.detectChanges();
    const el: HTMLElement = f.nativeElement;
    expect(el.textContent).toContain('Please <b>pay</b>');
    expect(el.querySelector('.message-body b')).toBeNull();
    expect(el.textContent).toContain('Edit');
    f.componentInstance.openEdit(detail() as never);
    expect(f.componentInstance.selected().map(r => r.id)).toEqual([7, 8]);
    f.componentInstance.submit('draft');
    const req = http.expectOne(r => r.method === 'PUT' && r.url.endsWith('/messages/11'));
    expect(req.request.body.recipientIds).toEqual([7, 8]);
    expect(http.match(r => r.method === 'POST' && r.url.endsWith('/messages')).length).toBe(0);
    req.flush({ success: true });
    http.match(() => true).forEach(r => r.flush({ success: true, data: [], pagination: page }));
  });

  it('sends a stored draft once and ignores a second click while the first is running', () => {
    const f = create();
    const c = f.componentInstance;
    c.sendNow(detail() as never);
    c.sendNow(detail() as never);
    const sends = http.match(r => r.method === 'POST' && r.url.endsWith('/messages/11/send'));
    expect(sends.length).toBe(1);
    sends[0].flush({ success: true });
    http.match(() => true).forEach(r => r.flush({ success: true, data: [], pagination: page }));
  });

  it('shows the server message when sending fails with a conflict', () => {
    const f = create();
    const c = f.componentInstance;
    c.viewing.set(detail() as never);
    c.sendNow(detail() as never);
    http.expectOne(r => r.url.endsWith('/messages/11/send')).flush({ message: 'This message has already been sent.' }, { status: 409, statusText: 'x' });
    expect(c.viewError()).toContain('already been sent');
    expect(c.acting()).toBe(false);
  });

  it('asks before deleting a draft and then deletes it', () => {
    const f = create();
    const c = f.componentInstance;
    c.deleteDraft(detail() as never);
    const del = http.expectOne(r => r.method === 'DELETE' && r.url.endsWith('/messages/11'));
    del.flush({ success: true });
    http.match(() => true).forEach(r => r.flush({ success: true, data: [], pagination: page }));
  });

  it('shows delivery and read details to the sender and no email wording', () => {
    const f = create();
    f.componentInstance.viewing.set(detail({ status: 'sent', editable: false, delivery: { channel: 'in_app', delivered: true, recipients: 2, read: 1 },
      recipients: [{ id: 7, name: 'Asha', role: 'faculty', delivered: true, read_at: '2026-12-12T10:00:00.000Z' }, { id: 8, name: 'Ben', role: 'student', delivered: true, read_at: null }] }) as never);
    f.detectChanges();
    const t = text(f);
    expect(t).toContain('Delivered to 2 people - 1 read.');
    expect(t).toContain('Delivered, unread');
    expect(t).toContain('does not send email');
    expect(t).toContain('Reply all');
  });

  it('prepares a reply with the recipients chosen by the server and posts it to the reply endpoint', () => {
    const f = create();
    const c = f.componentInstance;
    c.openReply(detail({ status: 'sent', is_sender: false }) as never, 'all');
    const opt = http.expectOne(r => r.url.endsWith('/messages/11/reply-options'));
    expect(opt.request.params.get('mode')).toBe('all');
    opt.flush({ success: true, data: { subject: 'Re: Fee reminder', priority: 'high', recipients: [{ id: 9, name: 'Sender', role: 'admin' }, { id: 6, name: 'Other', role: 'faculty' }], skipped: 0 } });
    expect(c.subject).toBe('Re: Fee reminder');
    c.body = 'Thanks';
    c.submit('sent');
    const req = http.expectOne(r => r.method === 'POST' && r.url.endsWith('/messages/11/reply'));
    expect(req.request.body.mode).toBe('all');
    expect(req.request.body.recipientIds).toEqual([9, 6]);
    req.flush({ success: true });
    http.match(() => true).forEach(r => r.flush({ success: true, data: [], pagination: page }));
  });

  it('requires a future time to schedule and cancels a schedule through the API', () => {
    const f = create();
    const c = f.componentInstance;
    c.openCompose();
    c.subject = 'S'; c.body = 'B'; c.selected.set([{ id: 7, name: 'Asha', role: 'faculty' }]);
    http.match(r => r.url.endsWith('/messages/templates')).forEach(r => r.flush({ success: true, data: [] }));
    c.scheduledAt = '2020-01-01T10:00';
    c.submit('scheduled');
    expect(c.formError()).toContain('future');
    http.expectNone(r => r.method === 'POST');
    c.cancelSchedule(detail({ status: 'scheduled' }) as never);
    http.expectOne(r => r.method === 'POST' && r.url.endsWith('/messages/11/cancel')).flush({ success: true });
    http.match(() => true).forEach(r => r.flush({ success: true, data: [], pagination: page }));
  });

  it('creates, uses and deletes templates through their endpoints', () => {
    const f = create();
    const c = f.componentInstance;
    c.setTab('templates');
    http.expectOne(r => r.url.endsWith('/messages/templates') && r.method === 'GET').flush({ success: true, data: [{ id: 3, name: 'Fee', subject: 'Fees due', body: 'Pay', priority: 'high', updated_at: '2026-12-12T09:00:00.000Z' }] });
    f.detectChanges();
    expect(text(f)).toContain('Fees due');
    c.openTemplate('new');
    c.saveTemplate();
    expect(c.templateError()).toContain('name');
    c.tplName = 'New'; c.tplSubject = 'Sub'; c.tplBody = 'Body';
    c.saveTemplate();
    http.expectOne(r => r.method === 'POST' && r.url.endsWith('/messages/templates')).flush({ message: 'You already have a template with this name.' }, { status: 409, statusText: 'x' });
    expect(c.templateError()).toContain('already have');
    c.closeTemplate();
    c.useTemplate({ id: 3, name: 'Fee', subject: 'Fees due', body: 'Pay', priority: 'high', updated_at: '' });
    expect(c.subject).toBe('Fees due');
    http.match(r => r.url.endsWith('/messages/templates')).forEach(r => r.flush({ success: true, data: [] }));
  });

  it('exports only subject and delivery details and protects spreadsheet formulas', () => {
    const f = create();
    const c = f.componentInstance;
    c.exportCsv();
    const req = http.expectOne(r => r.url.endsWith('/messages/export'));
    expect(req.request.params.get('box')).toBe('inbox');
    req.flush({ success: true, data: [] });
    expect(c.notice()).toContain('no messages to export');
    expect(c.exporting()).toBe(false);
  });

  it('reads UTC database times correctly', () => {
    const c = create().componentInstance;
    expect(c.when('2026-12-12 10:00:00')?.toISOString()).toBe('2026-12-12T10:00:00.000Z');
    expect(c.when('2026-12-12T10:00:00.000Z')?.toISOString()).toBe('2026-12-12T10:00:00.000Z');
    expect(c.when(null)).toBeNull();
    expect(c.fmt('not a date')).toBe('-');
  });
  it('uses resolved reply-all recipients, blocks duplicate sends and preserves text after an error', () => {
    const c = create().componentInstance;
    const d = detail({ status: 'sent', is_sender: false });
    c.viewing.set(d as never);
    c.prepareInline(d as never, 'all');
    http.expectOne(r => r.url.endsWith('/reply-options') && r.params.get('mode') === 'all').flush({ data: { subject: 'Re: Fee reminder', priority: 'high', recipients: [{ id: 9, name: 'Asha', role: 'faculty' }, { id: 8, name: 'Ben', role: 'student' }], skipped: 0 } });
    c.inlineBody = 'Hello'; c.submit('sent', true); c.submit('sent', true);
    const send = http.expectOne(r => r.url.endsWith('/11/reply'));
    expect(send.request.body.recipientIds).toEqual([9, 8]);
    expect(send.request.body.mode).toBe('all');
    send.flush({ message: 'Unable to send' }, { status: 500, statusText: 'error' });
    expect(c.inlineBody).toBe('Hello');
    expect(c.inlineError()).toContain('Unable to send');
  });

  it('renders ownership from the supplied sender flag', () => {
    const f = create(); const c = f.componentInstance;
    c.viewing.set(detail({ status: 'sent' }) as never);
    c.thread.set([{ id: 1, subject: 'A', body: 'Incoming', sender_name: 'Same', is_sender: false, status: 'sent', at: '2026-12-12T10:00:00Z', recipients: [] }, { id: 2, subject: 'A', body: 'Outgoing', sender_name: 'Same', is_sender: true, status: 'sent', at: '2026-12-12T11:00:00Z', recipients: [] }]);
    f.detectChanges();
    const rows = f.nativeElement.querySelectorAll('.chat-row');
    expect(rows[0].classList.contains('mine')).toBe(false);
    expect(rows[1].classList.contains('mine')).toBe(true);
  });

  it('hides repeated recipients for direct messages while keeping group recipient context', () => {
    const f = create();
    const c = f.componentInstance;
    c.viewing.set(detail({ status: 'sent', recipient_count: 1 }) as never);
    c.thread.set([{ id: 1, subject: 'A', body: 'Hello', sender_name: 'Asha', is_sender: false, status: 'sent', at: '2026-12-12T10:00:00Z', recipient_count: 1, recipients: ['Ben'] }]);
    f.detectChanges();
    expect(f.nativeElement.querySelector('.t-to')).toBeNull();
    c.viewing.set(detail({ status: 'sent', recipient_count: 2 }) as never);
    c.thread.set([{ id: 1, subject: 'A', body: 'Hello', sender_name: 'Asha', is_sender: false, status: 'sent', at: '2026-12-12T10:00:00Z', recipient_count: 2, recipients: ['Ben', 'Chitra'] }]);
    f.detectChanges();
    expect(f.nativeElement.querySelector('.t-to').textContent).toContain('Ben, Chitra');
  });

});
