import { Component, effect, inject, input, output, signal } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { StudentService } from '../../core/services/student.service';
import { StudentOperationsService } from '../../core/services/student-operations.service';
import { UserAccountService } from '../../core/services/user-account.service';

type Lookup = 'student' | 'application' | 'identity' | 'faculty';
type Choice = { id: string; name: string; code: string };

@Component({
  selector: 'app-document-owner-picker',
  template: `
    <div class="lookup-row">
      <label>
        {{ label() }}
        <input #query type="search" maxlength="100" placeholder="Search by name or reference"
          [value]="term()" [disabled]="disabled()" (input)="changeTerm(query.value)"
          (keydown.enter)="$event.preventDefault(); search()">
      </label>
      <button type="button" [disabled]="disabled() || loading() || !term().trim()" (click)="search()">Search</button>
    </div>
    @if (id()) {
      <div class="selection">
        <span>{{ choice()?.id === id() ? choice()?.name + ' · ' + choice()?.code : 'Selected ID: ' + id() }}</span>
        <button type="button" [disabled]="disabled()" (click)="select(null)">Clear</button>
      </div>
    }
    @if (loading()) { <p role="status">Searching…</p> }
    @if (error()) {
      <p role="alert">{{ error() }}</p>
      <label>{{ kind() === 'faculty' ? 'Faculty user ID' : 'Owner record ID' }}
        <input type="text" inputmode="numeric" [disabled]="disabled()" [value]="id()"
          (input)="idChange.emit($any($event.target).value)">
      </label>
    }
    @if (results(); as matches) {
      @if (matches.length) {
        <ul aria-label="Search results">
          @for (match of matches; track match.id) {
            <li><button type="button" [disabled]="disabled()" (click)="select(match)">
              <strong>{{ match.name }}</strong><small>{{ match.code }}</small>
            </button></li>
          }
        </ul>
        @if (hasMore()) { <p>Refine your search to narrow the results.</p> }
      } @else { <p role="status">No matching records found.</p> }
    }
  `,
  styles: [`
    :host { display: grid; gap: 6px; min-width: 0; color: #57496b; font-size: 12px; }
    label { display: grid; min-width: 0; gap: 5px; font-weight: 650; }
    .lookup-row { display: grid; grid-template-columns: minmax(0, 1fr) auto; align-items: end; gap: 6px; }
    input, button { box-sizing: border-box; min-height: 40px; min-width: 0; border: 1px solid #dfd6ea; border-radius: 9px; padding: 5px 10px; font: inherit; color: inherit; background: #fff; }
    input { width: 100%; }
    button { color: #5d2898; background: #f7f0ff; cursor: pointer; }
    button:disabled { opacity: .55; cursor: default; }
    :is(input, button):focus-visible { outline: 2px solid #8b5cf6; outline-offset: 2px; }
    .selection { display: flex; align-items: center; justify-content: space-between; gap: 6px; background: #f7f0ff; padding: 4px 6px 4px 10px; border-radius: 8px; overflow-wrap: anywhere; }
    .selection button { min-height: 30px; flex: none; background: #fff; }
    ul { display: grid; gap: 4px; max-height: 174px; overflow: auto; margin: 0; padding: 4px; list-style: none; }
    li button { display: grid; gap: 2px; width: 100%; text-align: start; overflow-wrap: anywhere; }
    small { font-size: 11px; }
    p { margin: 0; }
  `],
})
export class DocumentOwnerPicker {
  readonly kind = input.required<Lookup>();
  readonly label = input.required<string>();
  readonly id = input('');
  readonly disabled = input(false);
  readonly idChange = output<string>();
  readonly term = signal('');
  readonly choice = signal<Choice | null>(null);
  readonly results = signal<Choice[] | null>(null);
  readonly loading = signal(false);
  readonly error = signal('');
  readonly hasMore = signal(false);
  private readonly students = inject(StudentService);
  private readonly admissions = inject(StudentOperationsService);
  private readonly accounts = inject(UserAccountService);
  private request = 0;

  constructor() {
    effect(() => {
      this.kind();
      this.changeTerm('');
      this.choice.set(null);
    });
  }

  changeTerm(value: string): void {
    this.request++;
    this.term.set(value);
    this.loading.set(false);
    this.results.set(null);
    this.error.set('');
  }

  select(choice: Choice | null): void {
    this.choice.set(choice);
    this.idChange.emit(choice?.id ?? '');
    this.changeTerm('');
  }

  async search(): Promise<void> {
    const search = this.term().trim();
    if (!search || this.loading() || this.disabled()) return;
    const request = ++this.request;
    this.loading.set(true);
    this.error.set('');
    try {
      const { matches, more } = await this.lookup(this.kind(), search);
      if (request !== this.request) return;
      this.results.set(matches);
      this.hasMore.set(more);
    } catch {
      if (request === this.request) this.error.set('Search is unavailable. You can enter a known ID.');
    } finally {
      if (request === this.request) this.loading.set(false);
    }
  }

  private async lookup(kind: Lookup, search: string): Promise<{ matches: Choice[]; more: boolean }> {
    const query = { search, limit: 10 };
    if (kind === 'student') {
      const { data, pagination } = await firstValueFrom(this.students.list(query));
      return { matches: data.map(row => ({ id: String(row.id), name: row.full_name, code: row.student_id })), more: pagination.totalPages > 1 };
    }
    if (kind === 'application') {
      const { data, pagination } = await firstValueFrom(this.admissions.listRequests(query));
      return { matches: data.map(row => ({ id: String(row.id), name: row.full_name, code: row.application_number })), more: pagination.totalPages > 1 };
    }
    const faculty = kind === 'faculty';
    const { data, pagination } = await firstValueFrom(this.accounts.list(faculty ? { ...query, role: 'faculty', account_status: 'active' } : query));
    const matches = data.flatMap(row => {
      const id = faculty ? row.user_id : row.identity_id;
      return id ? [{ id: String(id), name: row.full_name, code: row.institutional_id }] : [];
    });
    return { matches, more: pagination.totalPages > 1 };
  }
}
