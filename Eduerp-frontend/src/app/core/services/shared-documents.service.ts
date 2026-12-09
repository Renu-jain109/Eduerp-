import { HttpClient, HttpHeaders } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { API_BASE_URL } from '../api-config';

export const DOCUMENT_TYPES = {
  photograph: 'Student Photograph', identity_proof: 'Identity Proof', marksheet: 'Previous Qualification Marksheet',
  transfer_certificate: 'Transfer Certificate', migration_certificate: 'Migration Certificate', supporting: 'Other Supporting Documents',
} as const;
export const ENTRY_TYPES = {
  standard: 'Standard admission', transfer: 'Transfer from another institution',
  external_board: 'Qualification from another board or university', transfer_external_board: 'Transfer from another board or university',
} as const;

export type DocumentCategory = keyof typeof DOCUMENT_TYPES;
export type EntryType = keyof typeof ENTRY_TYPES;
export type DocumentStatus = 'pending_verification' | 'verified' | 'rejected' | 'archived';
export type DocumentOwner = { type: 'draft' | 'student' | 'application' | 'identity'; id: string | number };
export interface DocumentDraft { id: string; token?: string }
export interface SharedDocument {
  id: number; draft_id: string | null; application_id: number | null; student_id: number | null; owner_identity_id: number | null;
  owner_name?: string | null; application_number?: string | null; student_number?: string | null;
  category: DocumentCategory; original_filename: string; mime_type: string; byte_size: number;
  uploaded_at: string; uploaded_by: number | null; status: DocumentStatus; reviewed_at: string | null;
  reviewed_by: number | null; rejection_reason: string | null; replaces_id: number | null;
  share_with_parent: number | boolean; faculty_user_id: number | null;
}
interface Response<T> { success: boolean; data: T }
interface DocumentPage { data: SharedDocument[]; counts: Record<DocumentStatus,number>; pagination: { page: number; limit: number; total: number; totalPages: number } }
interface DocumentCompletion { required: DocumentCategory[]; missing: DocumentCategory[]; documents: SharedDocument[] }
export interface DocumentHistory {
  versions: SharedDocument[];
  activity: { id: number; performer_name: string; action: string; description: string; created_at: string }[];
}

export function documentOwner(document: SharedDocument): DocumentOwner {
  if (document.student_id) return { type: 'student', id: document.student_id };
  if (document.application_id) return { type: 'application', id: document.application_id };
  if (document.draft_id) return { type: 'draft', id: document.draft_id };
  return { type: 'identity', id: document.owner_identity_id! };
}

export function requiredDocuments(type: EntryType): DocumentCategory[] {
  return ['photograph','identity_proof','marksheet',
    ...(type.startsWith('transfer') ? ['transfer_certificate' as const] : []),
    ...(type.endsWith('external_board') ? ['migration_certificate' as const] : [])];
}

@Injectable({ providedIn: 'root' })
export class SharedDocumentsService {
  private readonly http = inject(HttpClient);
  private readonly base = API_BASE_URL + '/documents';
  private readonly credentials = { withCredentials: true };

  createDraft(publicDraft = false) {
    return this.http.post<Response<DocumentDraft>>(this.base + (publicDraft ? '/public/drafts' : '/drafts'), {}, this.credentials);
  }

  list(params: Record<string,string | number> = {}, owner?: DocumentOwner) {
    return this.http.get<Response<DocumentPage>>(this.base, { ...this.credentials, params: { ...params, ...this.ownerParams(owner) } });
  }

  completion(owner: DocumentOwner, entry_type: EntryType, draft?: DocumentDraft) {
    return draft?.token
      ? this.http.get<Response<DocumentCompletion>>(this.base + '/public/drafts/' + draft.id + '/completion',
          { headers: this.headers(draft), params: { entry_type } })
      : this.http.get<Response<DocumentCompletion>>(this.base + '/completion',
          { ...this.credentials, params: { ...this.ownerParams(owner), entry_type } });
  }

  upload(owner: DocumentOwner, category: DocumentCategory, file: File, draft?: DocumentDraft) {
    const path = draft?.token ? '/public/drafts/' + draft.id + '/files' : '';
    return this.http.post<Response<{ id: number }>>(this.base + path, file, {
      ...this.credentials, headers: this.headers(draft, file.type), params: { ...this.ownerParams(owner), category, filename: file.name },
    });
  }

  objectUrl(id: number, preview: boolean) {
    return this.base + '/' + id + (preview ? '/preview' : '/download');
  }

  downloadDraftFile(draft: DocumentDraft, id: number) {
    return this.http.get(this.base + '/public/drafts/' + draft.id + '/files/' + id + '/download',
      { headers: this.headers(draft), responseType: 'blob' });
  }

  history(id: number) {
    return this.http.get<Response<DocumentHistory>>(this.base + '/' + id + '/history', this.credentials);
  }

  restore(id: number) {
    return this.http.post<Response<{ id: number; status: string }>>(this.base + '/' + id + '/restore', {}, this.credentials);
  }

  action(id: number, action: 'verify' | 'reject' | 'archive', reason?: string, draft?: DocumentDraft) {
    const path = draft?.token ? '/public/drafts/' + draft.id + '/files/' + id : '/' + id;
    return this.http.post<Response<{ id: number }>>(this.base + path + '/' + action, { reason },
      { ...this.credentials, headers: this.headers(draft) });
  }

  replace(id: number, file: File) {
    return this.http.post<Response<{ id: number }>>(this.base + '/' + id + '/replace', file, {
      ...this.credentials, headers: this.headers(undefined, file.type), params: { filename: file.name },
    });
  }

  access(id: number, share_with_parent: boolean, faculty_user_id: number | null) {
    return this.http.patch<Response<{ id: number }>>(this.base + '/' + id + '/access',
      { share_with_parent, faculty_user_id }, this.credentials);
  }

  private ownerParams(owner?: DocumentOwner): Record<string, string> {
    return owner ? { owner_type: owner.type, owner_id: String(owner.id) } : {};
  }

  private headers(draft?: DocumentDraft, mime?: string): HttpHeaders {
    let headers = new HttpHeaders();
    if (draft?.token) headers = headers.set('X-Document-Draft', draft.token);
    if (mime) headers = headers.set('Content-Type', mime);
    return headers;
  }
}
