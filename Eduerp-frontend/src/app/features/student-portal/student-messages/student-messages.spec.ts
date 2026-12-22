import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { StudentMessages } from './student-messages';

const row = { id: 9, subject: 'Project Submission', body: 'Reminder', priority: 'medium', status: 'sent', sender_name: 'Dr. Emily Carter', created_at: '2026-12-14 10:14:00', sent_at: '2026-12-14 10:14:00', read_at: null };

describe('Student Messages', () => {
  function setup() {
    TestBed.configureTestingModule({ imports: [StudentMessages], providers: [provideHttpClient(), provideHttpClientTesting()] });
    const f = TestBed.createComponent(StudentMessages); const http = TestBed.inject(HttpTestingController); const c = f.componentInstance;
    f.detectChanges();
    const list = http.expectOne(r => r.url.endsWith('/messages') && r.params.get('box') === 'inbox');
    expect(list.request.withCredentials).toBe(true);
    list.flush({ data: [row], pagination: { page: 1, total: 1, totalPages: 1 } });
    http.expectOne(r => r.url.endsWith('/messages/summary')).flush({ data: { inbox: 1, unread: 1, scheduled: 0, sent_today: 0 } });
    http.expectOne(r => r.url.endsWith('/messages/attachments/config')).flush({ data: { enabled: true, max_bytes: 5242880, max_files: 3, types: ['application/pdf', 'image/jpeg', 'image/png'], virus_scanning: false } });
    f.detectChanges();
    return { f, http, c };
  }
  const pdf = (name = 'notes.pdf', size = 10) => new File([new Uint8Array(size)], name, { type: 'application/pdf' });
  const picker = (files: File[]) => ({ files, value: 'x' }) as unknown as HTMLInputElement;
  const people = [
    { id: 21, name: 'Riddhima', role: 'faculty', relations: ['mentor'], details: ['Your mentor'] },
    { id: 22, name: 'Dr. Emily Carter', role: 'faculty', relations: ['teacher'], details: ['Data Structures'] },
    { id: 5, name: 'Office Admin', role: 'admin', relations: ['administration'], details: ['Administration'] },
  ];

  it('starts a conversation with a listed person, uploads the files to the new message and opens it', () => {
    const { f, http, c } = setup();
    c.openCompose();
    http.expectOne(r => r.url.endsWith('/messages/student-recipients')).flush({ data: people });
    f.detectChanges();
    expect(c.groups().map(g => g.label)).toEqual(['My mentor', 'My subject teachers', 'Administration']);
    c.sendNew();
    expect(c.composeError()).toContain('Choose who');
    c.toId.set(22); c.newSubject.set('Lab question'); c.newBody.set('Can I submit late?');
    c.pickFiles(picker([pdf()]));
    c.sendNew(); c.sendNew();
    const post = http.expectOne(r => r.method === 'POST' && r.url.endsWith('/messages'));
    expect(post.request.body).toEqual({ recipientIds: [22], subject: 'Lab question', body: 'Can I submit late?', priority: 'medium', status: 'sent' });
    expect(post.request.headers.get('Idempotency-Key')).toBeTruthy();
    post.flush({ data: { id: 70, status: 'sent' } });
    const up = http.expectOne(r => r.url.endsWith('/messages/70/attachments'));
    expect(up.request.params.get('filename')).toBe('notes.pdf');
    expect(up.request.headers.get('Content-Type')).toBe('application/pdf');
    up.flush({ data: { id: 1 } });
    expect(c.composing()).toBe(false);
    expect(c.active()?.id).toBe(70);
    http.expectOne(r => r.url.endsWith('/messages/70/thread')).flush({ data: { messages: [] } });
    http.expectOne(r => r.url.endsWith('/messages/70/reply-options')).flush({ data: { subject: 'Re: Lab question', priority: 'medium', recipients: [people[1]], skipped: 0 } });
    http.verify();
  });

  it('shows an honest empty state when nobody can be messaged, and keeps the draft when sending fails', () => {
    const { f, http, c } = setup();
    c.openCompose();
    http.expectOne(r => r.url.endsWith('/messages/student-recipients')).flush({ data: [] });
    f.detectChanges();
    expect(f.nativeElement.textContent).toContain('There is nobody you can message yet.');
    c.recipients.set(people); c.toId.set(5); c.newSubject.set('Fee query'); c.newBody.set('Hello');
    c.sendNew();
    const first = http.expectOne(r => r.method === 'POST' && r.url.endsWith('/messages'));
    const key = first.request.headers.get('Idempotency-Key');
    first.flush({ message: 'You can message only your mentor, your current subject teachers and the administration.' }, { status: 403, statusText: 'x' });
    expect(c.composeError()).toContain('only your mentor');
    expect(c.newBody()).toBe('Hello');
    c.sendNew();
    expect(http.expectOne(r => r.method === 'POST' && r.url.endsWith('/messages')).request.headers.get('Idempotency-Key')).toBe(key);
  });

  it('refuses wrong file types, files over 5 MB and a fourth file before upload, and offers a retry for a failed upload', () => {
    const { http, c } = setup();
    c.pickFiles(picker([new File(['x'], 'a.exe', { type: 'application/octet-stream' })]));
    expect(c.fileError()).toContain('only PDF, JPG and PNG');
    c.pickFiles(picker([pdf('big.pdf', 5242881)]));
    expect(c.fileError()).toContain('at most 5 MB');
    c.pickFiles(picker([pdf('1.pdf'), pdf('2.pdf'), pdf('3.pdf'), pdf('4.pdf')]));
    expect(c.fileError()).toContain('up to 3');
    expect(c.files().length).toBe(0);

    c.open({ ...row, read_at: '2026-12-14 11:00:00' });
    http.expectOne(r => r.url.endsWith('/messages/9/thread')).flush({ data: { messages: [] } });
    http.expectOne(r => r.url.endsWith('/messages/9/reply-options')).flush({ data: { subject: 'Re: x', priority: 'medium', recipients: [people[1]], skipped: 0 } });
    c.pickFiles(picker([pdf()])); c.draft.set('See attached');
    c.send();
    http.expectOne(r => r.url.endsWith('/messages/9/reply')).flush({ data: { id: 80 } });
    http.expectOne(r => r.url.endsWith('/messages/80/attachments')).flush({ message: 'Only PDF, JPG and PNG files are allowed, and the file name, type and contents must match.' }, { status: 422, statusText: 'x' });
    expect(c.fileError()).toContain('Your message was sent, but a file was not attached.');
    http.expectOne(r => r.url.endsWith('/messages/9/thread')).flush({ data: { messages: [] } });
    c.retryFiles();
    http.expectOne(r => r.url.endsWith('/messages/80/attachments')).flush({ data: { id: 2 } });
    expect(c.pendingFiles()).toBeNull();
    http.expectOne(r => r.url.endsWith('/messages/9/thread')).flush({ data: { messages: [] } });
  });

  it('downloads an attachment through the authorised API as a file', () => {
    const { http, c } = setup();
    const created = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:x');
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined);
    c.download({ id: 9, subject: 's', body: 'b', sender_name: 'A', is_sender: false, status: 'sent', at: '' }, { id: 4, name: 'notes.pdf', mime_type: 'application/pdf', byte_size: 3 });
    const req = http.expectOne(r => r.url.endsWith('/messages/9/attachments/4'));
    expect(req.request.responseType).toBe('blob'); expect(req.request.withCredentials).toBe(true);
    req.flush(new Blob(['abc']));
    expect(created).toHaveBeenCalled(); expect(click).toHaveBeenCalled();
  });

  it('pages, searches after a short pause, shows the Sent box and does not send on Shift+Enter', async () => {
    const { http, c } = setup();
    c.load(2);
    expect(http.expectOne(r => r.params.get('page') === '2').request.params.get('box')).toBe('inbox');
    c.onSearch('lab'); c.onSearch('lab q');
    await new Promise(r => setTimeout(r, 350));
    const searched = http.match(r => r.url.endsWith('/messages') && r.params.get('search') === 'lab q');
    expect(searched.length).toBe(1);
    expect(http.match(r => r.params.get('search') === 'lab').length).toBe(0);
    c.setFilter('sent');
    http.expectOne(r => r.params.get('box') === 'sent').flush({ data: [{ ...row, id: 70, read_at: null }], pagination: { page: 1, total: 1, totalPages: 1 } });
    expect(c.rows()[0].read_at).not.toBeNull();

    c.active.set(row); c.replyOptions.set({ subject: 'Re: x', priority: 'medium', recipients: [people[1]], skipped: 0 }); c.draft.set('line one');
    const shift = new KeyboardEvent('keydown', { key: 'Enter', shiftKey: true });
    c.onKey(shift);
    expect(shift.defaultPrevented).toBe(false);
    expect(http.match(r => r.url.endsWith('/reply')).length).toBe(0);
  });

  it('lists the inbox, opens a chat, marks it read and asks the server for the unread filter', () => {
    const { f, http, c } = setup();
    expect(f.nativeElement.textContent).toContain('Dr. Emily Carter');
    expect(f.nativeElement.textContent).toContain('Unread (1)');
    c.open(c.rows()[0]); f.detectChanges();
    http.expectOne(r => r.url.endsWith('/messages/9/thread')).flush({ data: { messages: [{ id: 9, subject: 'Project Submission', body: 'Reminder', sender_name: 'Dr. Emily Carter', is_sender: false, status: 'sent', at: '2026-12-14 10:14:00' }] } });
    http.expectOne(r => r.url.endsWith('/messages/9/reply-options')).flush({ data: { subject: 'Re: Project Submission', priority: 'medium', recipients: [{ id: 4, name: 'Dr. Emily Carter', role: 'faculty' }], skipped: 0 } });
    http.expectOne(r => r.method === 'POST' && r.url.endsWith('/messages/9/read')).flush({ success: true });
    http.expectOne(r => r.url.endsWith('/messages/summary')).flush({ data: { unread: 0 } });
    f.detectChanges();
    expect(f.nativeElement.textContent).toContain('Back to inbox');
    expect(f.nativeElement.textContent).toContain('Faculty');
    expect(c.rows()[0].read_at).not.toBeNull();
    c.back(); c.setFilter('unread');
    expect(http.expectOne(r => r.url.endsWith('/messages') && r.params.get('unread') === 'true')).toBeTruthy();
  });

  it('keeps the typed text after a failed send, blocks double sends and reuses the request key on retry', () => {
    const { http, c } = setup();
    c.open(row);
    http.expectOne(r => r.url.endsWith('/messages/9/thread')).flush({ data: { messages: [] } });
    http.expectOne(r => r.url.endsWith('/messages/9/reply-options')).flush({ data: { subject: 'Re: Project Submission', priority: 'medium', recipients: [{ id: 4, name: 'Dr. Emily Carter', role: 'faculty' }], skipped: 0 } });
    http.expectOne(r => r.url.endsWith('/messages/9/read')).flush({});
    http.expectOne(r => r.url.endsWith('/messages/summary')).flush({ data: { unread: 0 } });

    c.draft.set('Thank you!'); c.send(); c.send();
    const first = http.expectOne(r => r.method === 'POST' && r.url.endsWith('/messages/9/reply'));
    expect(first.request.body).toEqual(expect.objectContaining({ body: 'Thank you!', recipientIds: [4], mode: 'reply', status: 'sent' }));
    const key = first.request.headers.get('Idempotency-Key');
    first.flush({ message: 'Server busy' }, { status: 503, statusText: 'x' });
    expect(c.draft()).toBe('Thank you!');
    expect(c.sendError()).toContain('Server busy');

    c.onKey(new KeyboardEvent('keydown', { key: 'Enter' }));
    const retry = http.expectOne(r => r.method === 'POST' && r.url.endsWith('/messages/9/reply'));
    expect(retry.request.headers.get('Idempotency-Key')).toBe(key);
    retry.flush({ success: true, data: { id: 81, status: 'sent' } });
    expect(c.draft()).toBe('');
    http.expectOne(r => r.url.endsWith('/messages/9/thread')).flush({ data: { messages: [] } });
    http.verify();
  });

  it('keeps a message unread when marking it read fails, and offers a retry', () => {
    const { http, c } = setup();
    c.open(row);
    http.expectOne(r => r.url.endsWith('/messages/9/thread')).flush({ data: { messages: [] } });
    http.expectOne(r => r.url.endsWith('/messages/9/reply-options')).flush({ data: { subject: 'Re: x', priority: 'medium', recipients: [{ id: 4, name: 'A', role: 'faculty' }], skipped: 0 } });
    http.expectOne(r => r.url.endsWith('/messages/9/read')).flush({}, { status: 500, statusText: 'x' });
    expect(c.rows()[0].read_at).toBeNull();
    expect(c.readError()).toContain('could not be marked');
    c.markRead();
    http.expectOne(r => r.url.endsWith('/messages/9/read')).flush({});
    http.expectOne(r => r.url.endsWith('/messages/summary')).flush({ data: { unread: 0 } });
    expect(c.rows()[0].read_at).not.toBeNull();
    expect(c.readError()).toBe('');
    http.verify();
  });

  it('ignores a late thread response from a conversation the student already left', () => {
    const { http, c } = setup();
    c.open({ ...row, read_at: '2026-12-14 11:00:00' });
    const late = http.expectOne(r => r.url.endsWith('/messages/9/thread'));
    http.expectOne(r => r.url.endsWith('/messages/9/reply-options')).flush({ data: { subject: 'Re: x', priority: 'medium', recipients: [{ id: 4, name: 'A', role: 'faculty' }], skipped: 0 } });
    c.back();
    c.open({ ...row, id: 10, read_at: '2026-12-14 11:00:00' });
    late.flush({ data: { messages: [{ id: 9, subject: 'old', body: 'old body', sender_name: 'A', is_sender: false, status: 'sent', at: '2026-12-14 10:14:00' }] } });
    expect(c.thread()).toEqual([]);
    expect(c.active()?.id).toBe(10);
  });
});