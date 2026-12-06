export interface Availability<T> { available: boolean; value: T | null; }
export interface AcademicYearSummary { id: number; name: string; start_date: string; end_date: string; }
export interface RecentActivity { id: number; performer_name: string; module: string; action: string; entity_label: string | null; description: string; created_at: string; }
export interface RecentNotice { id: number; title: string; audience: string; priority: string; publish_date: string; status: string; }
export interface DashboardOverview {
  yearOverview: {year:{id:number;name:string};students:number|null;semesters:number|null;sections:number|null;batches:number|null}|null;
  counts: { students: Availability<number>; faculty: Availability<number>; departments: Availability<number>; courses: Availability<number> };
  academicOverview: {
    currentAcademicYear: Availability<AcademicYearSummary>;
    activeSemesters: Availability<number>;
    activeDepartments: Availability<number>;
    activeCourses: Availability<number>;
    activeSubjects: Availability<number>;
    activeSections: Availability<number>;
    activeBatches: Availability<number>;
  };
  recentActivities: Availability<RecentActivity[]>;
  recentNotices: Availability<RecentNotice[]>;
}
export interface DashboardOverviewResponse { success: boolean; data: DashboardOverview; }
