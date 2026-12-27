import { afterNextRender, Component, computed, effect, ElementRef, HostListener, inject, signal, untracked, viewChild, DestroyRef } from '@angular/core';
import { NavigationEnd, Router, RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { DOCUMENT, DatePipe, NgTemplateOutlet, TitleCasePipe } from '@angular/common';
import { HttpClient } from '@angular/common/http';
import { takeUntilDestroyed, toObservable, toSignal } from '@angular/core/rxjs-interop';
import { Observable, Subject, Subscription, catchError, distinctUntilChanged, filter, map, of, startWith, switchMap, timer } from 'rxjs';
import { API_BASE_URL } from '../../core/api-config';
import { AcademicYearService } from '../../core/services/academic-year.service';
import { DashboardService, DashboardYear } from '../../core/services/dashboard.service';
import { AuthService, Role } from '../../core/services/auth.service';
import { PermissionService } from '../../core/services/permission.service';
import { AdminSidebarStateService } from '../../core/services/admin-sidebar-state.service';
import { TimetableEntry, TimetableService } from '../../core/services/timetable.service';
import { authGuard } from '../../core/guards/auth.guard';

interface NavItem { label: string; icon: string; path?: string; available?: boolean; }
interface NavSection { label: string; items: NavItem[]; }

const searchModules = {
  students: 'Students', faculty: 'Faculty', departments: 'Departments',
  courses: 'Courses & Programs', semesters: 'Semesters', subjects: 'Subjects',
};

interface SearchRecord { id: number; name: string; code: string | null; }
interface SearchGroup { module: keyof typeof searchModules; records: SearchRecord[]; }
interface SearchState { loading: boolean; groups: SearchGroup[]; error?: string; }
interface NotificationItem { id: string; category: string; title: string; message: string; created_at: string; read_at: string | null; navigation_path: string | null; }

const overview: NavItem = { label: 'Dashboard', icon: 'dashboard', available: true };

export const navigation: Record<Role, NavSection[]> = {
  admin: [
    { label: 'OVERVIEW', items: [{ ...overview, icon: 'home', path: '/admin/dashboard' }, { label: 'Recent Activity', icon: 'history', path: '/admin/activity-history' }] },
    { label: 'ACADEMIC MANAGEMENT', items: [{ label: 'Academic Years', icon: 'event', path: '/admin/academic-years' }, { label: 'Departments', icon: 'account_balance', path: '/admin/departments' }, { label: 'Courses & Programs', icon: 'menu_book', path: '/admin/courses' }, { label: 'Semesters', icon: 'date_range', path: '/admin/semesters' }, { label: 'Sections & Batches', icon: 'groups', path: '/admin/sections-batches' }, { label: 'Subjects', icon: 'library_books', path: '/admin/subjects' }, { label: 'Curriculum Management', icon: 'account_tree', path: '/admin/curriculum-management' }, { label: 'Subject Allocation', icon: 'assignment_ind', path: '/admin/subject-allocation' }, { label: 'Academic Calendar', icon: 'calendar_month', path: '/admin/academic-calendar' }, { label: 'Academic Progression', icon: 'trending_up', path: '/admin/academic-progression' }] },
    {
      label: 'PEOPLE MANAGEMENT',
      items: [
        { label: 'Students & Admissions', icon: 'school', path: '/admin/students' },
        { label: 'Faculty', icon: 'badge', path: '/admin/faculty' },
        { label: 'Designations', icon: 'work', path: '/admin/designations' },
        { label: 'User Accounts', icon: 'manage_accounts', path: '/admin/user-accounts' },
        { label: 'Mentor Allocation', icon: 'supervisor_account', path: '/admin/mentor-allocation' },
        { label: 'Faculty Responsibilities', icon: 'assignment_ind', path: '/admin/faculty-responsibilities' },
      ],
    },
    {
      label: 'ACADEMIC OPERATIONS',
      items: [
        { label: 'Attendance', icon: 'fact_check', path: '/admin/attendance' },
        { label: 'Examinations', icon: 'quiz', path: '/admin/examinations' },
        { label: 'Results & Grades', icon: 'grade', path: '/admin/results-grades' },
        { label: 'Assignments', icon: 'assignment', path: '/admin/assignments' },
        { label: 'Timetable', icon: 'calendar_month', path: '/admin/timetable' },
        { label: 'Study Materials', icon: 'menu_book', path: '/admin/study-materials' },
        { label: 'Internal Assessments', icon: 'quiz', path: '/admin/internal-assessments' },
      ],
    },
    {
      label: 'STUDENT SERVICES',
      items: [
        { label: 'Student Mentoring', icon: 'psychology', path: '/admin/student-mentoring' },
        { label: 'Academic Requests', icon: 'request_page', path: '/admin/academic-requests' },
        { label: 'Document Management', icon: 'folder_managed', path: '/admin/document-management' },
      ],
    },
    { label: 'FEES & FINANCE', items: [{ label: 'Fee Structure', icon: 'receipt_long', path: '/admin/fee-structure' }, { label: 'Fee Collection', icon: 'payments', path: '/admin/fee-collection' }, { label: 'Payment History & Receipts', icon: 'receipt', path: '/admin/payment-history' }] },
    {
      label: 'COMMUNICATION',
      items: [
        { label: 'Notices & Announcements', icon: 'campaign', path: '/admin/notices' },
        { label: 'Notifications', icon: 'notifications', path: '/admin/notifications' },
        { label: 'Messages', icon: 'forum', path: '/admin/messages' },
      ],
    },
    {
      label: 'ANALYTICS & REPORTS',
      items: [
        { label: 'Student Performance', icon: 'monitoring', path: '/admin/student-performance' },
        { label: 'Attendance Analytics', icon: 'bar_chart', path: '/admin/attendance-analytics' },
        { label: 'Examination Reports', icon: 'summarize', path: '/admin/examination-reports' },
        { label: 'Fee Reports', icon: 'description', path: '/admin/fee-reports' },
        { label: 'Faculty Reports', icon: 'contact_page', path: '/admin/faculty-reports' },
        { label: 'Admission Reports', icon: 'assessment', path: '/admin/admission-reports' },
      ],
    },
    {
      label: 'SYSTEM & SECURITY',
      items: [
        { label: 'System Settings', icon: 'settings', path: '/admin/system-settings' },
        { label: 'Audit Logs', icon: 'security', path: '/admin/audit-logs' },
        { label: 'Session Management', icon: 'devices', path: '/admin/session-management' },
        { label: 'Backup & Recovery', icon: 'cloud_sync', path: '/admin/backup-recovery' },
        { label: 'Roles & Permissions', icon: 'admin_panel_settings', path: '/admin/roles-permissions' },
      ],
    },
  ],
  faculty: [
    { label: 'OVERVIEW', items: [{ ...overview, icon: 'dashboard', path: '/faculty/dashboard', available: true }] },
    {
      label: 'MY ACADEMICS', items: [
        { label: 'My Subjects & Syllabus', icon: 'library_books', path: '/faculty/my-subjects', available: true },
        { label: 'Academic Calendar', icon: 'event', path: '/faculty/academic-calendar', available: true },
        { label: 'My Classes', icon: 'co_present', path: '/faculty/my-classes', available: true },
        { label: 'My Students', icon: 'school', path: '/faculty/my-students', available: true },
        { label: 'My Timetable', icon: 'calendar_month', path: '/faculty/my-timetable', available: true },
      ]
    },
    {
      label: 'TEACHING & ASSESSMENT', items: [
        { label: 'Lesson Planning', icon: 'edit_calendar', path: '/faculty/lesson-planning', available: true },
        { label: 'Attendance', icon: 'fact_check', path: '/faculty/attendance', available: true },
        { label: 'Examinations', icon: 'quiz', path: '/faculty/examinations', available: true },
        { label: 'Assignments', icon: 'assignment', path: '/faculty/assignments', available: true },
        { label: 'Study Materials', icon: 'menu_book', path: '/faculty/study-materials', available: true },
        { label: 'Internal Assessments', icon: 'rule', path: '/faculty/internal-assessments', available: true },
        { label: 'Results & Grades', icon: 'grading', path: '/faculty/results-grades', available: true },
      ]
    },
    {
      label: 'STUDENT SERVICES & DUTIES', items: [
        { label: 'Student Mentoring', icon: 'diversity_3', path: '/faculty/student-mentoring', available: true },
        { label: 'Academic Requests', icon: 'contact_support', path: '/faculty/academic-requests', available: true },
        { label: 'My Documents', icon: 'folder', path: '/faculty/my-documents', available: true },
        { label: 'My Responsibilities', icon: 'assignment_ind', path: '/faculty/my-responsibilities', available: true },
      ]
    },
    {
      label: 'ANALYTICS', items: [
        { label: 'Student Performance', icon: 'monitoring', path: '/faculty/student-performance', available: true },
      ]
    },
    {
      label: 'COMMUNICATION', items: [
        { label: 'Notices & Announcements', icon: 'campaign', path: '/faculty/notices-announcements', available: true },
        { label: 'Messages', icon: 'forum', path: '/faculty/messages', available: true },
      ]
    },
  ],
  student: [
    { label: 'OVERVIEW', items: [{ ...overview, icon: 'dashboard', path: '/student/dashboard', available: true }] },
    {
      label: 'MY ACADEMICS', items: [
        { label: 'My Program', icon: 'school', path: '/student/my-program', available: true },
        { label: 'My Subjects', icon: 'library_books', path: '/student/my-subjects', available: true },
        { label: 'My Timetable', icon: 'calendar_month', path: '/student/my-timetable', available: true },
        { label: 'My Attendance', icon: 'fact_check', path: '/student/my-attendance', available: true },
      { label: 'Academic Calendar', icon: 'event', path: '/student/academic-calendar', available: true },
      ]
    },
    {
      label: 'LEARNING & ASSESSMENT', items: [
        { label: 'Study Materials', icon: 'menu_book', path: '/student/study-materials', available: true },
        { label: 'Assignments', icon: 'assignment', path: '/student/assignments', available: true },
        { label: 'Internal Assessments', icon: 'quiz', path: '/student/internal-assessments', available: true },
        { label: 'Examinations', icon: 'school', path: '/student/examinations', available: true },
        { label: 'Results & Grades', icon: 'grade', path: '/student/results-grades', available: true }
      ]
    },
    {
      label: 'FEES & FINANCE', items: [
        { label: 'My Fees', icon: 'payments', path: '/student/my-fees', available: true },
        { label: 'Payment History', icon: 'receipt_long', path: '/student/payment-history', available: true }
      ]
    },
    {
      label: 'STUDENT SERVICES', items: [
        { label: 'Academic Requests', icon: 'request_page', path: '/student/academic-requests', available: true },
        { label: 'Mentoring & Guidance', icon: 'psychology', path: '/student/mentoring-guidance', available: true },
        { label: 'My Documents', icon: 'folder', path: '/student/my-documents', available: true },
        { label: 'Help & Support', icon: 'support_agent', path: '/student/help-support', available: true }
      ]
    },
    {
      label: 'COMMUNICATION', items: [
        { label: 'Notices & Announcements', icon: 'campaign', path: '/student/notices', available: true },
        { label: 'Messages', icon: 'forum', path: '/student/messages', available: true }
      ]
    }
  ],
};

@Component({
  selector: 'app-dashboard-layout',
  imports: [NgTemplateOutlet, TitleCasePipe, DatePipe, RouterOutlet, RouterLink, RouterLinkActive],
  templateUrl: './dashboard-layout.html',
  styleUrls: ['./dashboard-layout.css', './faculty-shell.css']
})
export class DashboardLayout {
  readonly auth = inject(AuthService);
  private readonly permissions = inject(PermissionService);
  private readonly router = inject(Router);
  private readonly document = inject(DOCUMENT);
  private readonly http = inject(HttpClient);
  private readonly academicYears = inject(AcademicYearService);
  private readonly dashboard = inject(DashboardService);
  private readonly destroyRef = inject(DestroyRef);
  private readonly timetable = inject(TimetableService);

  readonly collapsed = signal(false);
  readonly mobileOpen = signal(false);
  readonly mobile = signal(window.innerWidth <= 800);

  @HostListener('window:resize')
  onResize(): void {
    this.mobile.set(window.innerWidth <= 800);
    if (!this.mobile()) this.mobileOpen.set(false);
    this.flyout.set(null);
    this.tooltip.set(null);
  }

  readonly expandedGroups = signal<Set<string>>(new Set(['OVERVIEW']));

  /* ---------- Admin sidebar state ----------
   * Every admin route creates a new DashboardLayout, so the open categories, collapsed state and
   * scroll offset are kept in AdminSidebarStateService (memory + localStorage) instead of resetting
   * to the "Overview open" default on each navigation. Faculty and student keep the old behaviour. */
  private readonly sidebarState = inject(AdminSidebarStateService);
  private sidebarOwner: number | null = null;
  /** True only on an admin's first visit (no saved state): the current page's category is opened once. */
  private autoOpenActive = false;
  private pendingScroll = 0;
  private readonly navList = viewChild<ElementRef<HTMLElement>>('navList');
  readonly currentPath = signal(this.router.url.split(/[?#]/)[0]);
  /** Collapsed desktop Admin sidebar: categories open a flyout instead of expanding the sidebar. */
  readonly railMode = computed(() => this.role() === 'admin' && this.collapsed() && !this.mobile());
  readonly flyout = signal<{ label: string; top: number; left: number } | null>(null);
  readonly tooltip = signal<{ text: string; top: number; left: number } | null>(null);
  private flyoutTrigger: HTMLElement | null = null;

  constructor() {
    const initialUser = this.auth.user();
    if (initialUser?.role === 'admin') this.applyAdminSidebar(initialUser.id);
    // Restore the menu scroll before the first paint, so the sidebar does not jump.
    afterNextRender(() => {
      const list = this.navList()?.nativeElement;
      if (list && this.role() === 'admin' && this.pendingScroll > 0) list.scrollTop = this.pendingScroll;
    });
    // Apply the saved state when an admin signs in, and save every later change for that admin.
    effect(() => {
      const user = this.auth.user();
      const collapsed = this.collapsed();
      const groups = this.expandedGroups();
      untracked(() => {
        if (user?.role !== 'admin') { this.sidebarOwner = null; return; }
        if (this.sidebarOwner !== user.id) { this.applyAdminSidebar(user.id); return; }
        this.sidebarState.save(user.id, { collapsed, groups: [...groups] });
      });
    });
    // Load the signed-in user's effective permissions, and reload them on every navigation so matrix edits show up quickly.
    effect(() => { const id = this.auth.user()?.id ?? null; untracked(() => this.switchNotificationOwner(id)); });
    effect(() => { const user = this.auth.user(); if (user && (user.role === 'admin' || user.role === 'faculty')) this.permissions.refresh(user.id); else this.permissions.clear(); });
    this.router.events.pipe(filter(event => event instanceof NavigationEnd), takeUntilDestroyed(this.destroyRef)).subscribe(() => {
      const user = this.auth.user();
      if (user && (user.role === 'admin' || user.role === 'faculty')) this.permissions.refresh(user.id, true);
      this.profileOpen.set(false);
      const currentUrl = this.router.url.split('?')[0];
      this.currentPath.set(currentUrl.split('#')[0]);
      this.flyout.set(null);
      this.tooltip.set(null);
      let section: NavSection | undefined;

      if (this.role() === 'admin') {
        // Admin: never reopen categories on navigation; the user's open/closed choice is kept.
        if (!this.autoOpenActive) return;
        this.autoOpenActive = false;
        section = navigation.admin.find(group => group.items.some(item => item.path === currentUrl));
      } else if (this.role() === 'student') {
        section = navigation.student.find(group => group.items.some(item => item.path === currentUrl));
      } else if (this.role() === 'faculty') {
        section = navigation.faculty.find(group => group.items.some(item => item.path === currentUrl));
      }

      if (section) this.expandedGroups.update(current => new Set([...current, section!.label]));
    });
  }

  private applyAdminSidebar(userId: number): void {
    this.sidebarOwner = userId;
    const saved = this.sidebarState.load(userId);
    if (saved) {
      this.autoOpenActive = false;
      this.collapsed.set(saved.collapsed);
      this.expandedGroups.set(new Set(saved.groups));
      this.pendingScroll = saved.scroll;
    } else {
      // First visit: Overview plus the category of the current page.
      this.autoOpenActive = true;
      const current = navigation.admin.find(group => group.items.some(item => item.path === this.currentPath()));
      this.expandedGroups.set(new Set(['OVERVIEW', ...(current ? [current.label] : [])]));
      this.pendingScroll = 0;
    }
  }

  onNavScroll(): void {
    const list = this.navList()?.nativeElement;
    if (this.flyout()) this.flyout.set(null);
    if (this.tooltip()) this.tooltip.set(null);
    if (list && this.sidebarOwner !== null && this.role() === 'admin') this.sidebarState.save(this.sidebarOwner, { scroll: list.scrollTop }, false);
  }

  @HostListener('window:pagehide')
  saveSidebarNow(): void {
    if (this.sidebarOwner !== null) this.sidebarState.flush(this.sidebarOwner);
  }

  /** True when the current page belongs to this category (shown subtly, without opening it). */
  sectionActive(section: NavSection): boolean {
    const path = this.currentPath();
    return section.items.some(item => item.path === path);
  }

  /** Readable category name, e.g. "FEES & FINANCE" becomes "Fees & Finance". */
  sectionTitle(label: string): string {
    return label.toLowerCase().replace(/(^|[\s&/-])([a-z])/g, (_, gap: string, letter: string) => gap + letter.toUpperCase());
  }

  sectionClick(section: NavSection, event: Event): void {
    if (this.railMode()) {
      const trigger = event.currentTarget as HTMLElement | null;
      if (this.flyout()?.label === section.label) { this.closeFlyout(false); return; }
      if (trigger) this.openFlyout(section, trigger);
      return;
    }
    if (!this.searchTerm()) this.toggleGroup(section);
  }

  readonly flyoutSection = computed(() => {
    const open = this.flyout();
    return open && this.railMode() ? this.visibleSections().find(section => section.label === open.label) ?? null : null;
  });

  private openFlyout(section: NavSection, trigger: HTMLElement): void {
    const rect = trigger.getBoundingClientRect();
    const items = this.visibleSections().find(s => s.label === section.label)?.items.length ?? 0;
    const estimate = 58 + items * 40;
    const top = Math.max(8, Math.min(rect.top - 6, window.innerHeight - estimate - 12));
    this.tooltip.set(null);
    this.flyoutTrigger = trigger;
    this.flyout.set({ label: section.label, top, left: Math.round(rect.right + 10) });
    requestAnimationFrame(() => this.document.querySelector<HTMLElement>('.nav-flyout .flyout-item:not(:disabled)')?.focus());
  }

  closeFlyout(returnFocus: boolean): void {
    if (!this.flyout()) return;
    this.flyout.set(null);
    if (returnFocus) this.flyoutTrigger?.focus();
    this.flyoutTrigger = null;
  }

  flyoutKey(event: KeyboardEvent): void {
    const items = [...this.document.querySelectorAll<HTMLElement>('.nav-flyout .flyout-item:not(:disabled)')];
    const index = items.indexOf(this.document.activeElement as HTMLElement);
    if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); this.closeFlyout(true); return; }
    if (!items.length || !['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return;
    event.preventDefault();
    const next = event.key === 'Home' ? 0 : event.key === 'End' ? items.length - 1
      : event.key === 'ArrowDown' ? (index + 1) % items.length : (index <= 0 ? items.length - 1 : index - 1);
    items[next].focus();
  }

  flyoutFocusOut(event: FocusEvent): void {
    const next = event.relatedTarget as Node | null;
    if (next && (this.document.querySelector('.nav-flyout')?.contains(next) || this.flyoutTrigger?.contains(next))) return;
    if (next) this.closeFlyout(false);
  }

  showTip(section: NavSection, target: EventTarget | null): void {
    if (!this.railMode() || this.flyout()?.label === section.label || !(target instanceof HTMLElement)) return;
    const rect = target.getBoundingClientRect();
    this.tooltip.set({ text: this.sectionTitle(section.label), top: Math.round(rect.top + rect.height / 2), left: Math.round(rect.right + 10) });
  }

  hideTip(): void { this.tooltip.set(null); }

  isGroupOpen(section: NavSection): boolean {
    return this.expandedGroups().has(section.label);
  }

  sectionIcon(label: string): string {
    return ({
      'ACADEMIC MANAGEMENT': 'school',
      'PEOPLE MANAGEMENT': 'groups',
      'ACADEMIC OPERATIONS': 'event_note',
      'FEES & FINANCE': 'account_balance_wallet',
      'COMMUNICATION': 'campaign',
      'ANALYTICS & REPORTS': 'bar_chart',
      'SYSTEM & SECURITY': 'shield',
      'MY ACADEMICS': 'school',
      'LEARNING & ASSESSMENT': 'menu_book',
      'STUDENT SERVICES': 'support_agent',
      'OVERVIEW': 'space_dashboard',
      'TEACHING & ASSESSMENT': 'cast_for_education',
      'STUDENT SERVICES & DUTIES': 'volunteer_activism',
      'ANALYTICS': 'insights'
    } as Record<string, string>)[label] || 'grid_view';
  }

  toggleGroup(section: NavSection): void {
    this.expandedGroups.update(current => {
      const next = new Set(current);
      if (next.has(section.label)) next.delete(section.label);
      else next.add(section.label);
      return next;
    });
  }

  readonly profileOpen = signal(false);
  readonly adminProfileActions = [
    { icon: 'person', title: 'My Profile', description: 'Personal information & account details', path: null },
    { icon: 'verified_user', title: 'Account & Security', description: 'Password & session management', path: null },
    { icon: 'monitoring', title: 'Audit Activity', description: 'View administrative activity history', path: '/admin/activity-history' },
    { icon: 'settings', title: 'System Settings', description: 'Manage institutional preferences', path: null },
    { icon: 'database', title: 'Data & Backups', description: 'Database backup & recovery', path: '/admin/backup-recovery' },
  ];

  readonly notificationsOpen = signal(false);
  readonly navbarNotificationsOpen = signal(false);
  // Header notification bell: unread count + recent notifications from the shared /notifications API.
  readonly navbarNotificationItems = signal<NotificationItem[]>([]);
  readonly navbarNotificationUnread = signal(0);
  readonly navbarNotificationLoading = signal(false);
  readonly navbarNotificationError = signal('');
  private navbarNotificationLoaded = false;

  private navbarNotificationOwner: number | null = null;
  private navbarNotificationRequest?: Subscription;

  /** The bell belongs to the signed-in user: on a different account the old list and count are dropped and the new account's feed is requested. */
  private switchNotificationOwner(userId: number | null): void {
    if (userId === this.navbarNotificationOwner) return;
    this.navbarNotificationOwner = userId;
    this.navbarNotificationRequest?.unsubscribe();
    this.navbarNotificationItems.set([]);
    this.navbarNotificationUnread.set(0);
    this.navbarNotificationError.set('');
    this.navbarNotificationLoading.set(false);
    this.navbarNotificationLoaded = false;
    this.navbarNotificationsOpen.set(false);
    if (userId !== null) this.loadNavbarNotifications();
  }

  loadNavbarNotifications(): void {
    if (this.navbarNotificationLoading()) return;
    this.navbarNotificationLoading.set(true);
    this.navbarNotificationRequest = this.http.get<{ success: boolean; data: NotificationItem[]; total: number; unread_count: number }>(`${API_BASE_URL}/notifications`, {
      params: { page: 1, limit: 6 }, withCredentials: true,
    }).subscribe({
      next: r => {
        this.navbarNotificationItems.set(Array.isArray(r.data) ? r.data : []);
        this.navbarNotificationUnread.set(r.unread_count ?? 0);
        this.navbarNotificationError.set('');
        this.navbarNotificationLoading.set(false);
        this.navbarNotificationLoaded = true;
      },
      error: () => {
        this.navbarNotificationLoading.set(false);
        this.navbarNotificationError.set('Notifications are unavailable right now.');
        this.navbarNotificationLoaded = true;
      },
    });
  }

  markNavbarNotification(item: NotificationItem, event: Event): void {
    event.stopPropagation();
    if (item.read_at) return;
    const [kind, id] = item.id.split(':');
    this.http.post(`${API_BASE_URL}/notifications/${kind}/${id}/read`, null, { withCredentials: true }).subscribe({
      next: () => { item.read_at = new Date().toISOString(); this.navbarNotificationUnread.update(v => Math.max(0, v - 1)); },
      error: () => this.navbarNotificationError.set('Could not update notification.'),
    });
  }

  markNavbarAllRead(event: Event): void {
    event.stopPropagation();
    this.http.post(`${API_BASE_URL}/notifications/read-all`, null, { withCredentials: true }).subscribe({
      next: () => { this.navbarNotificationItems.update(items => items.map(item => ({ ...item, read_at: item.read_at ?? new Date().toISOString() }))); this.navbarNotificationUnread.set(0); },
      error: () => this.navbarNotificationError.set('Could not update notifications.'),
    });
  }

  navbarNotificationPath(path: string | null): string | null {
    return path && /^\/(admin|faculty|student)\/[a-z0-9/-]+$/.test(path) ? path : null;
  }

  openRecordPath(path: string): void {
    if (!this.navbarNotificationPath(path)) return;
    void this.router.navigateByUrl(path);
    this.navbarNotificationsOpen.set(false);
  }
  readonly yearsOpen = signal(false);
  readonly years = signal<DashboardYear[]>([]);
  readonly yearsLoading = signal(false);
  readonly yearsError = signal('');
  readonly selectedYear = computed(() => this.years().find(year => year.id === this.academicYears.viewingYearId()));
  readonly ownYearName = computed(() => this.academicYears.ownYearName());
  /** Admins pick a viewing year. Students see their own enrollment year, never a "Select year" prompt they cannot use. */
  readonly yearLabel = computed(() => {
    if (this.selectedYear()) return this.selectedYear()!.name;
    if (this.role() === 'student') return this.academicYears.ownYearName() || 'My enrollment';
    return 'Select year';
  });

  readonly fullscreen = signal(!!this.document.fullscreenElement);
  readonly fullscreenAvailable = !!this.document.fullscreenEnabled;
  readonly fullscreenError = signal('');

  readonly globalSearchOpen = signal(false);
  readonly searchQuery = signal('');
  readonly selectedResult = signal(-1);
  readonly searchModules = searchModules;

  private readonly recordSearch = viewChild<ElementRef<HTMLInputElement>>('recordSearch');
  private readonly queries = new Subject<string>();

  readonly searchState = toSignal(this.queries.pipe(
    distinctUntilChanged(),
    switchMap((q): Observable<SearchState> => {
      if (q.length < 2 || this.role() !== 'admin') return of({ loading: false, groups: [] });
      return timer(260).pipe(
        switchMap(() => this.http.get<{ data: SearchGroup[] }>(`${API_BASE_URL}/search`, {
          params: { q }, withCredentials: true,
        })),
        map(({ data }): SearchState => ({ loading: false, groups: data })),
        catchError(() => of<SearchState>({ loading: false, groups: [], error: 'Record search is temporarily unavailable.' })),
        startWith<SearchState>({ loading: true, groups: [] }),
      );
    }),
  ), { initialValue: { loading: false, groups: [] } as SearchState });

  readonly searchGroups = computed(() => this.role() === 'admin' ? this.searchState().groups : []);
  readonly searchResults = computed(() => this.searchGroups().flatMap(group =>
    group.records.map(record => ({ ...record, module: group.module }))));

  readonly activeResultId = computed(() => {
    const record = this.searchResults()[this.selectedResult()];
    return this.globalSearchOpen() && record ? `record-${record.module}-${record.id}` : null;
  });

  readonly logoutError = signal('');
  readonly loggingOut = signal(false);

  readonly role = computed(() => this.auth.user()?.role ?? null);

  readonly roleLabel = computed(() => {
    const role = this.role();
    if (!role) return '';
    return { admin: 'Administrator', faculty: 'Faculty', student: 'Student' }[role];
  });

  readonly sections = computed(() => {
    const role = this.role();
    if (!role) return [];
    const sections = navigation[role];
    // Admin and faculty menus follow the Roles & Permissions matrix. The server still enforces it on every request.
    if (role !== 'admin' && role !== 'faculty') return sections;
    this.permissions.permissions();
    return sections.map(section => ({ ...section, items: section.items.filter(item => this.permissions.canOpenPath(item.path)) })).filter(section => section.items.length);
  });

  readonly moduleQuery = signal('');
  readonly searchTerm = computed(() => this.role() === 'admin' || this.role() === 'faculty' ? this.moduleQuery().trim().toLowerCase() : '');

  readonly visibleSections = computed(() => {
    const term = this.searchTerm();
    if (!term) return this.sections();
    return this.sections().map(section => ({
      ...section,
      items: section.label.toLowerCase().includes(term)
        ? section.items
        : section.items.filter(item => item.label.toLowerCase().includes(term)),
    })).filter(section => section.items.length);
  });

  private readonly moduleSearch = viewChild<ElementRef<HTMLInputElement>>('moduleSearch');

  @HostListener('document:keydown', ['$event'])
  focusModuleSearch(event: KeyboardEvent): void {
    if ((this.role() !== 'admin' && this.role() !== 'faculty') || event.defaultPrevented || !event.ctrlKey || event.key.toLowerCase() !== 'k') return;
    event.preventDefault();
    if (this.mobile()) this.mobileOpen.set(true);
    else this.collapsed.set(false);
    requestAnimationFrame(() => this.moduleSearch()?.nativeElement.focus());
  }

  /* Faculty navbar: the faculty member's next timetabled class today (the server scopes /timetable to the signed-in faculty). */
  private readonly facultyNextClassState = toSignal(
    toObservable(this.role).pipe(
      switchMap(role => role !== 'faculty' ? of(null) : timer(0, 300_000).pipe(
        switchMap(() => this.timetable.list().pipe(
          map(r => ({ state: 'ready' as const, entries: Array.isArray(r.data) ? r.data : [] })),
          catchError(() => of({ state: 'error' as const, entries: [] as TimetableEntry[] })),
          startWith({ state: 'loading' as const, entries: [] as TimetableEntry[] }),
        )),
      )),
    ),
    { initialValue: null },
  );

  readonly facultyNextClass = computed<{ title: string; value: string; live: boolean } | null>(() => {
    const s = this.facultyNextClassState();
    if (!s) return null;
    if (s.state === 'loading') return { title: 'Next Class', value: 'Loading…', live: false };
    if (s.state === 'error') return { title: 'Next Class', value: 'Unavailable', live: false };
    const now = new Date();
    const day = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
    const hm = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
    const next = s.entries
      .filter(e => Number(e.weekday) === now.getDay() && e.status !== 'inactive'
        && (!e.publication_status || e.publication_status === 'published')
        && (!e.effective_from || e.effective_from <= day) && (!e.effective_to || e.effective_to >= day)
        && e.end_time.slice(0, 5) > hm)
      .sort((a, b) => a.start_time.localeCompare(b.start_time))[0];
    if (!next) return { title: 'Next Class', value: 'No more classes today', live: false };
    const [h, m] = next.start_time.split(':').map(Number);
    const time = `${h % 12 || 12}${m ? ':' + String(m).padStart(2, '0') : ''} ${h >= 12 ? 'PM' : 'AM'}`;
    const named = next as TimetableEntry & { subject_code?: string; subject_name?: string };
    const live = next.start_time.slice(0, 5) <= hm;
    return { title: live ? 'Class in Progress' : 'Next Class', value: `${named.subject_code || named.subject_name || 'Class'} · ${live ? 'Now' : time}`, live };
  });

  /* Faculty navbar search filters the sidebar modules; Enter opens the first available match. */
  facultySearchEnter(): void {
    const first = this.visibleSections().flatMap(s => s.items).find(i => this.isAvailable(i) && !!i.path);
    if (first?.path) { void this.router.navigateByUrl(first.path); this.moduleQuery.set(''); }
  }

  isAvailable(item: NavItem): boolean {
    if (item.available) return true;
    if (this.role() !== 'admin' || !item.path) return false;
    const path = item.path.replace(/^\//, '');
    return this.router.config.some(route => route.path === path && route.data?.['role'] === 'admin' && !!route.canActivate?.length);
  }

  readonly initials = computed(() => (this.auth.user()?.name || '').trim().split(/\s+/).filter(Boolean).slice(0, 2).map(part => part[0].toUpperCase()).join(''));

  ngOnInit(): void {
    this.academicYears.setViewingUser(this.auth.user()?.id ?? null);
    if (this.role() === 'admin') this.loadYears();
  }

  loadYearsIfNeeded(): void {
    if (this.yearsOpen() && !this.years().length && !this.yearsError()) this.loadYears();
  }

  loadYears(): void {
    if (this.role() !== 'admin' || this.yearsLoading()) return;
    this.yearsLoading.set(true);
    this.yearsError.set('');
    this.dashboard.getAcademicYears().pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: years => {
        this.years.set(years);
        if (!years.some(year => year.id === this.academicYears.viewingYearId())) {
          this.academicYears.viewingYearId.set(years.find(year => year.is_current)?.id ?? null);
        }
        this.yearsLoading.set(false);
      },
      error: () => {
        this.yearsLoading.set(false);
        this.yearsError.set('Unable to load academic years.');
      },
    });
  }

  selectYear(year: DashboardYear): void {
    this.academicYears.viewingYearId.set(year.id);
    this.yearsOpen.set(false);
    this.document.getElementById('navbar-year-button')?.focus();
  }

  openSearch(): void {
    this.closeNavbarPanels();
    this.globalSearchOpen.set(true);
  }

  focusRecordSearch(): void {
    this.openSearch();
    requestAnimationFrame(() => this.recordSearch()?.nativeElement.focus());
  }

  leaveRecordSearch(event: FocusEvent): void {
    const container = event.currentTarget;
    const next = event.relatedTarget;
    if (container instanceof HTMLElement && next instanceof Node && !container.contains(next)) {
      this.globalSearchOpen.set(false);
    }
  }

  updateRecordSearch(value: string): void {
    this.searchQuery.set(value);
    this.selectedResult.set(-1);
    this.queries.next(value.trim());
  }

  handleSearchKey(event: KeyboardEvent): void {
    if (event.key === 'Escape') {
      if (!this.globalSearchOpen()) return;
      event.preventDefault();
      event.stopPropagation();
      this.globalSearchOpen.set(false);
      if (this.document.getElementById('navbar-search-button')?.getClientRects().length) {
        this.document.getElementById('navbar-search-button')?.focus();
      }
      return;
    }
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      const records = this.searchResults();
      if (!records.length) return;
      event.preventDefault();
      this.globalSearchOpen.set(true);
      const previous = this.selectedResult();
      this.selectedResult.set(event.key === 'ArrowDown'
        ? (previous + 1) % records.length
        : (previous < 1 ? records.length - 1 : previous - 1));
      this.document.getElementById(this.activeResultId()!)?.scrollIntoView?.({ block: 'nearest' });
    } else if (event.key === 'Enter' && this.globalSearchOpen()) {
      const record = this.searchResults()[Math.max(0, this.selectedResult())];
      if (record) {
        event.preventDefault();
        this.openRecord(record.module, record.id);
      }
    }
  }

  openRecord(module: keyof typeof searchModules, id: number): void {
    if (this.role() !== 'admin') return;
    void this.router.navigate(['/admin', module], { queryParams: { record: id } });
    this.globalSearchOpen.set(false);
    this.updateRecordSearch('');
  }

  closeNavbarPanels(): void {
    this.globalSearchOpen.set(false);
    this.yearsOpen.set(false);
    this.navbarNotificationsOpen.set(false);
    this.profileOpen.set(false);
  }

  toggleNavbarPanel(panel: 'years' | 'notifications' | 'profile'): void {
    const state = { years: this.yearsOpen, notifications: this.navbarNotificationsOpen, profile: this.profileOpen }[panel];
    const open = !state();
    this.closeNavbarPanels();
    this.notificationsOpen.set(false);
    state.set(open);
    if (panel === 'notifications' && open) this.loadNavbarNotifications();
  }

  @HostListener('document:click', ['$event.target'])
  closeOutsideNavbar(target: EventTarget | null): void {
    if (!(target instanceof Element) || !target.closest('.navbar')) {
      this.closeNavbarPanels();
    } else if (this.role() === 'admin' && !target.closest('.profile-anchor')) {
      this.profileOpen.set(false);
    }
    if (!(target instanceof Element) || !target.closest('.global-search')) {
      this.globalSearchOpen.set(false);
    }
    if (this.flyout() && !(target instanceof Element && target.closest('.nav-flyout, .section-toggle'))) {
      this.closeFlyout(false);
    }
  }

  dismissAdminProfile(event: Event, trigger: HTMLButtonElement): void {
    if (this.role() !== 'admin' || !this.profileOpen()) return;
    event.stopPropagation();
    this.profileOpen.set(false);
    trigger.focus();
  }

  @HostListener('document:fullscreenchange')
  syncFullscreen(): void {
    this.fullscreen.set(!!this.document.fullscreenElement);
  }

  async toggleFullscreen(): Promise<void> {
    this.closeNavbarPanels();
    this.fullscreenError.set('');
    try {
      if (this.document.fullscreenElement) await this.document.exitFullscreen();
      else await this.document.documentElement.requestFullscreen();
    } catch {
      this.fullscreenError.set('Fullscreen could not be changed.');
    }
  }

  private readonly navigationEnd = toSignal(this.router.events.pipe(filter(event => event instanceof NavigationEnd)));

  readonly pageTitle = computed(() => { this.navigationEnd(); let route = this.router.routerState.snapshot.root; while (route.firstChild) route = route.firstChild; return (route.data['title'] as string | undefined) || 'Dashboard'; });

  isMobile(): boolean { return this.mobile(); }

  toggleSidebar(): void { this.flyout.set(null); this.tooltip.set(null); if (this.isMobile()) this.mobileOpen.update(v => !v); else this.collapsed.update(v => !v); }

  logout(): void {
    if (this.loggingOut()) return;
    const role = this.role();
    this.loggingOut.set(true);
    this.logoutError.set('');
    this.auth.logout().subscribe({
      next: () => {
        this.academicYears.setViewingUser(null);
        this.loggingOut.set(false);
        void this.router.navigate([role === 'admin' ? '/admin/login' : '/login']);
      },
      error: () => {
        this.loggingOut.set(false);
        this.logoutError.set('Unable to sign out. Please try again.');
      }
    });
  }
}
