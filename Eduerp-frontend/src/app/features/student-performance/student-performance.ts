import { Component, computed, signal } from '@angular/core';
import { PerformanceLookups } from './performance-lookups';
import { OverviewTab } from './tabs/overview-tab';
import { AnalysisTab } from './tabs/analysis-tab';
import { SubjectTab } from './tabs/subject-tab';
import { ComparisonTab } from './tabs/comparison-tab';
import { ReportsTab } from './tabs/reports-tab';
import { InterventionsTab } from './tabs/interventions-tab';

export type PerformanceTabId = 'overview' | 'analysis' | 'subject' | 'comparison' | 'reports' | 'interventions';
export interface FocusStudent { id: number; name: string; code: string; }

@Component({
  imports: [OverviewTab, AnalysisTab, SubjectTab, ComparisonTab, ReportsTab, InterventionsTab],
  providers: [PerformanceLookups],
  selector: 'app-student-performance',
  styleUrl: './student-performance.css',
  templateUrl: './student-performance.html',
})
export class StudentPerformance {
  readonly tabs: { id: PerformanceTabId; label: string; icon: string }[] = [
    { id: 'overview', label: 'Performance Overview', icon: 'bar_chart' },
    { id: 'analysis', label: 'Student Analysis', icon: 'person_search' },
    { id: 'subject', label: 'Subject Performance', icon: 'menu_book' },
    { id: 'comparison', label: 'Term Comparison', icon: 'compare_arrows' },
    { id: 'reports', label: 'Progress Reports', icon: 'description' },
    { id: 'interventions', label: 'Intervention & Remarks', icon: 'forum' },
  ];
  readonly activeTab = signal<PerformanceTabId>('overview');
  readonly visited = signal<ReadonlySet<PerformanceTabId>>(new Set(['overview']));
  readonly focus = signal<FocusStudent | null>(null);
  readonly activeLabel = computed(() => this.tabs.find((t) => t.id === this.activeTab())?.label ?? '');

  select(id: PerformanceTabId): void {
    this.activeTab.set(id);
    this.visited.update((v) => new Set([...v, id]));
  }

  openStudent(event: { student: FocusStudent; tab: PerformanceTabId }): void {
    this.focus.set(event.student);
    this.select(event.tab);
  }

  onTabKey(event: KeyboardEvent): void {
    const keys = ['ArrowRight', 'ArrowLeft', 'Home', 'End'];
    if (!keys.includes(event.key)) return;
    event.preventDefault();
    const index = this.tabs.findIndex((t) => t.id === this.activeTab());
    let next = index;
    if (event.key === 'ArrowRight') next = (index + 1) % this.tabs.length;
    if (event.key === 'ArrowLeft') next = (index - 1 + this.tabs.length) % this.tabs.length;
    if (event.key === 'Home') next = 0;
    if (event.key === 'End') next = this.tabs.length - 1;
    this.select(this.tabs[next].id);
    queueMicrotask(() => (document.getElementById('perf-tab-' + this.tabs[next].id) as HTMLElement | null)?.focus());
  }
}
