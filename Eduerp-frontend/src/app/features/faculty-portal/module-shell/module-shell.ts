import { Component, inject } from '@angular/core';
import { ActivatedRoute, RouterLink } from '@angular/router';

/**
 * Reusable placeholder for Faculty modules whose page is not built yet.
 * It is clearly labelled as a route shell and shows no records or statistics.
 */
@Component({
  selector: 'app-faculty-module-shell',
  standalone: true,
  imports: [RouterLink],
  template: `
    <section class="ms">
      <header class="ms-head">
        <span class="material-symbols-outlined" aria-hidden="true">{{ icon }}</span>
        <div>
          <h1>{{ title }}</h1>
          <p>{{ description }}</p>
        </div>
      </header>
      <div class="ms-body" role="status">
        <strong>Route shell only</strong>
        <span>This module is not built yet. The page, its data and its actions will be added in a later step.</span>
        <a routerLink="/faculty/dashboard">Back to Dashboard</a>
      </div>
    </section>
  `,
  styles: [`
    :host { display: block; width: 100%; }
    .ms { padding: 16px 20px 32px; color: #1f1637; }
    .ms-head { display: flex; gap: 14px; align-items: center; padding: 22px 26px; border-radius: 16px; color: #fff;
      background: linear-gradient(120deg, #2e0a73, #5b21b6 60%, #7c3aed); }
    .ms-head h1 { margin: 0; font-size: 1.5rem; } .ms-head p { margin: 4px 0 0; opacity: .9; }
    .ms-head .material-symbols-outlined { font-size: 34px; }
    .ms-body { display: grid; gap: 8px; margin-top: 16px; padding: 22px; background: #fff; border: 1px dashed #d9d1f2; border-radius: 12px; color: #6b6485; }
    .ms-body strong { color: #4c1d95; } .ms-body a { color: #7c3aed; font-weight: 600; }
  `],
})
export class FacultyModuleShell {
  private readonly data = inject(ActivatedRoute).snapshot.data;
  readonly title: string = this.data['title'] ?? 'Module';
  readonly description: string = this.data['description'] ?? '';
  readonly icon: string = this.data['icon'] ?? 'construction';
}
