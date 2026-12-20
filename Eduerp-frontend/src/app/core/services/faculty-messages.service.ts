import { HttpClient, HttpParams } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { map } from 'rxjs';
import { API_BASE_URL } from '../api-config';

export type Workflow = 'new' | 'in_progress' | 'resolved' | 'archived';
export type Audience = 'students' | 'classes' | 'faculty';
export type Box = 'all' | 'inbox' | 'sent';
export type Priority = 'low' | 'medium' | 'high';
export type Category = 'academic' | 'administrative' | 'announcement' | 'general';

export interface MsgClass { id: number; label: string; is_current: boolean }
export interface MsgOptions { classes: MsgClass[]; categories: { key: Category; label: string }[]; statuses: { key: Workflow; label: string }[] }
export interface Person { id: number; full_name: string; detail: string | null; role: 'student' | 'faculty' | 'admin' }
export interface MsgSummary {
  from: string; to: string;
  cards: { unread: Card; active: Card; pending: Card; response: { seconds: number | null; change: number | null } };
  workflow: Record<Workflow, number>;
}
interface Card { value: number; change: number | null }
export interface Pagination { page: number; limit: number; total: number; totalPages: number }
export interface Conversation {
  thread_id: number; subject: string; snippet: string; last_at: string; unread: number; msg_count: number; starred: boolean; status: Workflow;
  category: Category; priority: Priority; name: string; initials: string; kind: Audience; participants: number; last_from_me: boolean;
}
export interface ConversationPage { data: Conversation[]; pagination: Pagination }
export interface Attachment { id: number; message_id?: number; filename: string; mime_type: string; byte_size: number; created_at: string }
export interface ThreadMessage {
  id: number; body: string; at: string; mine: boolean; sender_name: string; sender_role: string; initials: string;
  delivered_to: number | null; read_by: number | null; attachments: Attachment[];
}
export interface ConversationDetail {
  thread_id: number; subject: string; priority: Priority; received_at: string; category: Category; category_label: string; status: Workflow; starred: boolean;
  name_hint: string | null; messages: ThreadMessage[];
  participants: { id: number; full_name: string; role: string; is_me: boolean; is_owner: boolean }[];
  attachments: (Attachment & { message_id: number })[];
  stats: { first_response_seconds: number | null; total_replies: number; resolution_seconds: number | null };
}
export interface ActivityItem { id: number; thread_id: number; subject: string; at: string; mine: boolean; sender_name: string; recipient_total: number; unread: boolean }
export interface MsgQuery {
  tab?: 'all' | 'starred'; box?: Box; audience?: Audience | ''; status?: Workflow | ''; allocation_id?: number | null; search?: string;
  from?: string; to?: string; page?: number; limit?: number;
}
export interface ComposeInput {
  kind: 'student' | 'faculty' | 'admin' | 'class'; subject: string; body: string; priority: Priority; category: Category;
  recipient_ids?: number[]; allocation_id?: number | null;
}

/** API for Faculty > Communication > Messages. */
@Injectable({ providedIn: 'root' })
export class FacultyMessagesService {
  private readonly http = inject(HttpClient);
  private readonly base = `${API_BASE_URL}/faculty-messages`;
  private readonly opt = { withCredentials: true };

  private params(q: object): HttpParams {
    let p = new HttpParams();
    for (const [k, v] of Object.entries(q)) if (v !== undefined && v !== null && v !== '') p = p.set(k, String(v));
    return p;
  }
  private headers(key?: string) { return key ? { 'Idempotency-Key': key } : undefined; }

  options() { return this.http.get<{ data: MsgOptions }>(`${this.base}/options`, this.opt).pipe(map(r => r.data)); }
  people(kind: 'student' | 'faculty' | 'admin', search = '') {
    return this.http.get<{ data: Person[] }>(`${this.base}/people`, { ...this.opt, params: this.params({ kind, search }) }).pipe(map(r => r.data));
  }
  summary(from: string, to: string) {
    return this.http.get<{ data: MsgSummary }>(`${this.base}/summary`, { ...this.opt, params: this.params({ from, to }) }).pipe(map(r => r.data));
  }
  conversations(q: MsgQuery) { return this.http.get<{ data: ConversationPage }>(`${this.base}/conversations`, { ...this.opt, params: this.params({ ...q }) }).pipe(map(r => r.data)); }
  activity(page = 1, limit = 10) {
    return this.http.get<{ data: { data: ActivityItem[]; pagination: Pagination } }>(`${this.base}/activity`, { ...this.opt, params: this.params({ page, limit }) }).pipe(map(r => r.data));
  }
  conversation(id: number) { return this.http.get<{ data: ConversationDetail }>(`${this.base}/conversations/${id}`, this.opt).pipe(map(r => r.data)); }
  markRead(id: number) { return this.http.post<{ data: { updated: number } }>(`${this.base}/conversations/${id}/read`, {}, this.opt).pipe(map(r => r.data)); }
  setState(id: number, changes: { starred?: boolean; status?: Workflow }) {
    return this.http.patch<{ data: { thread_id: number; starred?: boolean; status?: Workflow } }>(`${this.base}/conversations/${id}`, changes, this.opt).pipe(map(r => r.data));
  }
  compose(input: ComposeInput, key?: string) {
    return this.http.post<{ data: { id: number; thread_id: number; duplicate: boolean } }>(`${this.base}/conversations`, input, { ...this.opt, headers: this.headers(key) }).pipe(map(r => r.data));
  }
  reply(threadId: number, body: string, key?: string) {
    return this.http.post<{ data: { id: number; thread_id: number; duplicate: boolean } }>(`${this.base}/conversations/${threadId}/reply`, { body }, { ...this.opt, headers: this.headers(key) }).pipe(map(r => r.data));
  }
  attach(messageId: number, file: File) {
    return this.http.post<{ data: { id: number; filename: string } }>(`${this.base}/messages/${messageId}/attachments`, file, {
      ...this.opt, params: this.params({ filename: file.name }), headers: { 'Content-Type': 'application/octet-stream' },
    }).pipe(map(r => r.data));
  }
  download(attachmentId: number) { return this.http.get(`${this.base}/attachments/${attachmentId}/download`, { ...this.opt, responseType: 'blob' }); }
}
