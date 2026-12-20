import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { FacultyMessages, csvCell, defaultRange } from './messages';

const OPTIONS = { data: {
  classes: [{ id: 11, label: 'CS301 - DS (BCA Sem 3, Section A)', is_current: true }],
  categories: [{ key: 'academic', label: 'Academic' }, { key: 'administrative', label: 'Administrative' }, { key: 'announcement', label: 'Announcement' }, { key: 'general', label: 'General' }],
  statuses: [] } };
const SUMMARY = { data: { from: '2026-12-01', to: '2026-12-30', workflow: { new: 36, in_progress: 18, resolved: 82, archived: 124 },
  cards: { unread: { value: 24, change: 26.3 }, active: { value: 58, change: 18.4 }, pending: { value: 12, change: -25 }, response: { seconds: 8280, change: -31.2 } } } };
const ROW = { thread_id: 30, subject: 'Project Extension', snippet: 'Ma\'am, could we get an extension', last_at: '2026-12-10T10:42:00.000Z', unread: 2, msg_count: 3, starred: false,
  status: 'new', category: 'academic', priority: 'high', name: 'Aarav Kulkarni', initials: 'AK', kind: 'students', participants: 1, last_from_me: false };
const ROW2 = { ...ROW, thread_id: 31, subject: 'Guest lecture', name: 'CS301 - Section A', initials: 'CS', kind: 'classes', unread: 0, last_from_me: true };
const PAGE = (data: unknown[], total = data.length) => ({ data: { data, pagination: { page: 1, limit: 10, total, totalPages: Math.ceil(total / 10) } } });
const DETAIL = { data: { thread_id: 30, subject: 'Project Extension', priority: 'high', received_at: '2026-12-10T10:18:00.000Z', category: 'academic', category_label: 'Academic',
  status: 'new', starred: false, name_hint: 'Aarav Kulkarni',
  messages: [
    { id: 30, body: 'Could we get an extension?', at: '2026-12-10T10:18:00.000Z', mine: false, sender_name: 'Aarav Kulkarni', sender_role: 'student', initials: 'AK', delivered_to: null, read_by: null,
      attachments: [{ id: 4, filename: 'proposal.pdf', mime_type: 'application/pdf', byte_size: 1887436, created_at: '2026-12-10' }] },
    { id: 31, body: 'Yes, two days.', at: '2026-12-10T10:30:00.000Z', mine: true, sender_name: 'Renuka Sharma', sender_role: 'faculty', initials: 'RS', delivered_to: 1, read_by: 1, attachments: [] }],
  participants: [{ id: 5, full_name: 'Renuka Sharma', role: 'faculty', is_me: true, is_owner: false }, { id: 8, full_name: 'Aarav Kulkarni', role: 'student', is_me: false, is_owner: true }],
  attachments: [{ id: 4, message_id: 30, filename: 'proposal.pdf', mime_type: 'application/pdf', byte_size: 1887436, created_at: '2026-12-10' }],
  stats: { first_response_seconds: 720, total_replies: 1, resolution_seconds: null } } };

describe('FacultyMessages', () => {
  let fixture: ComponentFixture<FacultyMessages>;
  let c: FacultyMessages;
  let http: HttpTestingController;
  const origCreate = URL.createObjectURL, origRevoke = URL.revokeObjectURL;

  beforeEach(async () => {
    URL.createObjectURL = () => 'blob:test'; URL.revokeObjectURL = () => undefined;
    await TestBed.configureTestingModule({ imports: [FacultyMessages], providers: [provideHttpClient(), provideHttpClientTesting()] }).compileComponents();
    fixture = TestBed.createComponent(FacultyMessages);
    c = fixture.componentInstance;
    http = TestBed.inject(HttpTestingController);
  });
  afterEach(() => { http.match(() => true); URL.createObjectURL = origCreate; URL.revokeObjectURL = origRevoke; });

  const url = (suffix: string, method = 'GET') => (r: { url: string; method: string }) => r.url.endsWith('/faculty-messages' + suffix) && r.method === method;
  /** Flushes the open conversation requests: detail, then the read mark and the refreshed summary when it had unread messages. */
  const settleOpen = (id = 30, unread = true) => {
    http.expectOne(url('/conversations/' + id)).flush(DETAIL);
    if (unread) { http.expectOne(url('/conversations/' + id + '/read', 'POST')).flush({ data: { updated: 2 } }); http.expectOne(url('/summary')).flush(SUMMARY); }
  };
  const boot = (rows: unknown[] = [ROW, ROW2]) => {
    fixture.detectChanges();
    http.expectOne(url('/options')).flush(OPTIONS);
    http.expectOne(url('/summary')).flush(SUMMARY);
    http.expectOne(url('/conversations')).flush(PAGE(rows));
    if (rows.length) settleOpen();
    fixture.detectChanges();
  };
  const text = () => (fixture.nativeElement as HTMLElement).textContent ?? '';

  it('loads options, summary and conversations, opens the first one and marks it read', () => {
    boot();
    expect(c.state()).toBe('ready');
    expect(c.detail()?.subject).toBe('Project Extension');
    expect(c.rows()[0].unread).toBe(0);
    expect(text()).toContain('Unread Messages');
    expect(text()).toContain('2 h 18 m');
    expect(text()).toContain('+26.3% vs. previous period');
    expect(text()).toContain('-25% vs. previous period');
    expect(text()).toContain('Aarav Kulkarni');
    expect(text()).toContain('Participants (2)');
    expect(text()).toContain('Response Stats');
  });

  it('shows the four workflow stages with their counts, and a click filters by that stage', () => {
    boot();
    expect(text()).toContain('124');
    c.setStatus('resolved');
    let req = http.expectOne(url('/conversations'));
    expect(req.request.params.get('status')).toBe('resolved');
    req.flush(PAGE([]));
    c.setStatus('resolved');
    req = http.expectOne(url('/conversations'));
    expect(req.request.params.has('status')).toBe(false);
    req.flush(PAGE([ROW2]));
  });

  it('Apply Filters sends the chosen inbox, audience, class and dates, and reloads the summary for the dates', () => {
    boot();
    c.patchDraft({ box: 'sent', audience: 'faculty', allocationId: 11, from: '2026-12-01', to: '2026-12-15' });
    c.applyFilters();
    const sum = http.expectOne(url('/summary'));
    expect(sum.request.params.get('from')).toBe('2026-12-01');
    sum.flush(SUMMARY);
    const req = http.expectOne(url('/conversations'));
    expect(req.request.params.get('box')).toBe('sent');
    expect(req.request.params.get('audience')).toBe('faculty');
    expect(req.request.params.get('allocation_id')).toBe('11');
    expect(req.request.params.get('to')).toBe('2026-12-15');
    expect(req.request.params.get('page')).toBe('1');
    req.flush(PAGE([]));
  });

  it('refuses a start date after the end date without calling the API', () => {
    boot();
    c.patchDraft({ from: '2026-12-20', to: '2026-12-01' });
    c.applyFilters();
    expect(c.actionError()).toContain('start date');
    http.expectNone(url('/conversations'));
  });

  it('quick tabs switch the audience, Starred asks for starred, and Clear restores the default range', () => {
    boot();
    c.setAudience('classes');
    let req = http.expectOne(url('/conversations'));
    expect(req.request.params.get('audience')).toBe('classes');
    req.flush(PAGE([ROW2]));
    c.setTab('starred');
    req = http.expectOne(url('/conversations'));
    expect(req.request.params.get('tab')).toBe('starred');
    req.flush(PAGE([]));
    c.clearFilters();
    http.expectOne(url('/summary')).flush(SUMMARY);
    req = http.expectOne(url('/conversations'));
    expect(req.request.params.has('audience')).toBe(false);
    expect(req.request.params.get('from')).toBe(defaultRange().from);
    req.flush(PAGE([ROW]));
  });

  it('Recent Activity loads from the activity endpoint', () => {
    boot();
    c.setTab('activity');
    http.expectOne(url('/activity')).flush({ data: { data: [{ id: 1, thread_id: 30, subject: 'Project Extension', at: '2026-12-10T10:00:00Z', mine: false, sender_name: 'Aarav Kulkarni', recipient_total: 1, unread: true }],
      pagination: { page: 1, limit: 10, total: 1, totalPages: 1 } } });
    fixture.detectChanges();
    expect(text()).toContain('Aarav Kulkarni sent you');
  });

  it('the star and the workflow menu change this conversation only', () => {
    boot();
    c.toggleStar();
    const star = http.expectOne(url('/conversations/30', 'PATCH'));
    expect(star.request.body).toEqual({ starred: true });
    star.flush({ data: { thread_id: 30, starred: true } });
    expect(c.detail()?.starred).toBe(true);
    c.setWorkflow('resolved');
    const wf = http.expectOne(url('/conversations/30', 'PATCH'));
    expect(wf.request.body).toEqual({ status: 'resolved' });
    wf.flush({ data: { thread_id: 30, status: 'resolved' } });
    expect(c.notice()).toBe('Marked as Resolved.');
    http.expectOne(url('/conversations/30')).flush({ data: { ...DETAIL.data, status: 'resolved' } });
    http.expectOne(url('/summary')).flush(SUMMARY);
    http.expectOne(url('/conversations')).flush(PAGE([ROW2]));
  });

  it('a reply sends only the text, reuses its key on a retry, then reloads the thread', () => {
    boot();
    c.replyText.set('Take two days');
    c.sendReply();
    let req = http.expectOne(url('/conversations/30/reply', 'POST'));
    expect(req.request.body).toEqual({ body: 'Take two days' });
    const key = req.request.headers.get('Idempotency-Key');
    expect(key).toMatch(/^[A-Za-z0-9_-]{16,64}$/);
    req.flush({ message: 'Server is busy.' }, { status: 500, statusText: 'Error' });
    expect(c.actionError()).toBe('Server is busy.');
    expect(c.sending()).toBe(false);
    c.sendReply();
    req = http.expectOne(url('/conversations/30/reply', 'POST'));
    expect(req.request.headers.get('Idempotency-Key')).toBe(key);
    req.flush({ data: { id: 90, thread_id: 30, duplicate: false } });
    expect(c.notice()).toBe('Reply sent.');
    expect(c.replyText()).toBe('');
    http.expectOne(url('/conversations/30')).flush(DETAIL);
    http.expectOne(url('/summary')).flush(SUMMARY);
    http.expectOne(url('/conversations')).flush(PAGE([ROW]));
  });

  it('a reply with a file uploads the attachment to the new message after sending', () => {
    boot();
    const file = new File(['%PDF-'], 'notes.pdf');
    c.replyText.set('See notes');
    c.replyFile.set(file);
    c.sendReply();
    http.expectOne(url('/conversations/30/reply', 'POST')).flush({ data: { id: 90, thread_id: 30, duplicate: false } });
    const up = http.expectOne(r => r.url.endsWith('/faculty-messages/messages/90/attachments') && r.method === 'POST');
    expect(up.request.body).toBe(file);
    expect(up.request.params.get('filename')).toBe('notes.pdf');
    up.flush({ data: { id: 6, filename: 'notes.pdf' } });
    expect(c.notice()).toBe('Reply sent with attachment.');
    http.match(() => true);
  });

  it('if the attachment fails the message is still reported as sent, with the reason', () => {
    boot();
    c.replyText.set('See notes');
    c.replyFile.set(new File(['x'], 'notes.pdf'));
    c.sendReply();
    http.expectOne(url('/conversations/30/reply', 'POST')).flush({ data: { id: 90, thread_id: 30, duplicate: false } });
    http.expectOne(r => r.url.endsWith('/messages/90/attachments')).flush({ message: 'The file content does not match its extension.' }, { status: 415, statusText: 'Unsupported' });
    expect(c.actionError()).toContain('The message was sent, but the attachment failed');
    expect(c.sending()).toBe(false);
  });

  it('an empty reply is not sent', () => {
    boot();
    c.replyText.set('   ');
    expect(c.canSend()).toBe(false);
    c.sendReply();
    http.expectNone(url('/conversations/30/reply', 'POST'));
  });

  it('new message to a class sends the class id and no recipient list', () => {
    boot();
    c.openCompose();
    http.expectOne(url('/people')).flush({ data: [] });
    c.patchForm({ kind: 'class', subject: 'Guest lecture', body: 'Friday 10 am', category: 'announcement', priority: 'high', allocationId: 11 });
    c.submitCompose();
    const req = http.expectOne(url('/conversations', 'POST'));
    expect(req.request.body).toEqual({ kind: 'class', subject: 'Guest lecture', body: 'Friday 10 am', priority: 'high', category: 'announcement', allocation_id: 11 });
    expect(req.request.headers.get('Idempotency-Key')).toBeTruthy();
    req.flush({ data: { id: 95, thread_id: 95, duplicate: false } });
    expect(c.dialog()).toBeNull();
    expect(c.notice()).toBe('Message sent.');
    http.expectOne(url('/conversations/95')).flush(DETAIL);
    http.expectOne(url('/summary')).flush(SUMMARY);
    http.expectOne(url('/conversations')).flush(PAGE([ROW]));
  });

  it('new message to students sends the chosen recipients and needs a recipient, subject and text first', () => {
    boot();
    c.openCompose();
    http.expectOne(url('/people')).flush({ data: [{ id: 21, full_name: 'Aarav Kulkarni', detail: 'BCA - A', role: 'student' }] });
    c.submitCompose();
    expect(c.dialogError()).toBe('Choose at least one recipient.');
    c.togglePerson({ id: 21, full_name: 'Aarav Kulkarni', detail: 'BCA - A', role: 'student' });
    c.submitCompose();
    expect(c.dialogError()).toBe('Enter a subject.');
    c.patchForm({ subject: 'Hello' });
    c.submitCompose();
    expect(c.dialogError()).toBe('Write a message.');
    c.patchForm({ body: 'Please see me' });
    c.submitCompose();
    const req = http.expectOne(url('/conversations', 'POST'));
    expect(req.request.body.recipient_ids).toEqual([21]);
    expect(req.request.body.allocation_id).toBeUndefined();
    req.flush({ message: 'You can only message students of your own classes and active faculty colleagues.' }, { status: 403, statusText: 'Forbidden' });
    expect(c.dialog()).toBe('compose');
    expect(c.dialogError()).toContain('only message students of your own classes');
    expect(c.busy()).toBe(false);
  });

  it('switching the recipient type clears the chosen people and loads the matching list', () => {
    boot();
    c.openCompose();
    http.expectOne(url('/people')).flush({ data: [] });
    c.togglePerson({ id: 21, full_name: 'A', detail: null, role: 'student' });
    c.patchForm({ kind: 'faculty' });
    expect(c.chosen().size).toBe(0);
    expect(http.expectOne(url('/people')).request.params.get('kind')).toBe('faculty');
  });

  it('an oversize attachment is refused in the browser', () => {
    boot();
    c.openCompose();
    http.expectOne(url('/people')).flush({ data: [] });
    c.onComposeFile({ target: { files: [new File([new Uint8Array(10 * 1024 * 1024 + 1)], 'big.pdf')] } } as unknown as Event);
    expect(c.composeFile()).toBeNull();
    expect(c.dialogError()).toContain('10 MB');
  });

  it('a conversation that cannot be loaded shows the reason', () => {
    fixture.detectChanges();
    http.expectOne(url('/options')).flush(OPTIONS);
    http.expectOne(url('/summary')).flush(SUMMARY);
    http.expectOne(url('/conversations')).flush(PAGE([ROW2]));
    http.expectOne(url('/conversations/31')).flush({ message: 'Conversation not found.' }, { status: 404, statusText: 'Not Found' });
    expect(c.detailError()).toBe('Conversation not found.');
  });

  it('shows the 503 setup message with Retry, and Retry reloads', () => {
    fixture.detectChanges();
    http.expectOne(url('/options')).flush({ message: 'Faculty Messages is not set up yet. Ask the administrator to run the 147_faculty_messages migration.' }, { status: 503, statusText: 'Unavailable' });
    fixture.detectChanges();
    expect(c.state()).toBe('error');
    expect(text()).toContain('147_faculty_messages');
    expect(text()).toContain('Retry');
    c.retry();
    http.expectOne(url('/options')).flush(OPTIONS);
    http.expectOne(url('/summary')).flush(SUMMARY);
    http.expectOne(url('/conversations')).flush(PAGE([]));
    expect(c.state()).toBe('ready');
  });

  it('shows forbidden without Retry on 403, and a friendly empty state', () => {
    fixture.detectChanges();
    http.expectOne(url('/options')).flush({ message: 'Forbidden.' }, { status: 403, statusText: 'Forbidden' });
    fixture.detectChanges();
    expect(c.state()).toBe('forbidden');
    expect(text()).not.toContain('Retry');
  });

  it('shows a friendly empty state when there are no conversations', () => {
    boot([]);
    expect(text()).toContain('No conversations yet');
  });

  it('formats durations, change text and read receipts', () => {
    expect(c.duration(8280)).toBe('2 h 18 m');
    expect(c.duration(720)).toBe('12 m');
    expect(c.duration(null)).toBe('-');
    expect(c.changeText(null)).toBe('No earlier data');
    expect(c.changeClass(-3)).toBe('down');
    expect(c.readLabel({ delivered_to: 4, read_by: 4 })).toBe('Read');
    expect(c.readLabel({ delivered_to: 4, read_by: 1 })).toBe('Read by 1 of 4');
    expect(c.readLabel({ delivered_to: 4, read_by: 0 })).toBe('Delivered');
  });

  it('neutralises spreadsheet formulas in CSV cells', () => {
    expect(csvCell('=SUM(A1)')).toBe(`"'=SUM(A1)"`);
    expect(csvCell('+1')).toBe(`"'+1"`);
    expect(csvCell('-2')).toBe(`"'-2"`);
    expect(csvCell('@cmd')).toBe(`"'@cmd"`);
    expect(csvCell('a"b')).toBe('"a""b"');
    expect(csvCell(null)).toBe('""');
  });
});
