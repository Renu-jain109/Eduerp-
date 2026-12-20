import { afterNextRender, Component, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ActivatedRoute, RouterLink } from '@angular/router';

type HomeSection = 'home' | 'about' | 'programs' | 'admissions';

@Component({
  selector: 'app-home',
  imports: [RouterLink],
  templateUrl: './home.html',
  styleUrl: './home.css'
})
export class Home {
  readonly activeSection = signal<HomeSection>('home');
  private rendered = false;

  constructor() {
    inject(ActivatedRoute).paramMap.pipe(takeUntilDestroyed()).subscribe(params => {
      this.activeSection.set((params.get('section') || 'home') as HomeSection);
      if (this.rendered) this.scrollToSection();
    });
    afterNextRender(() => {
      this.rendered = true;
      this.scrollToSection();
    });
  }

  scrollAgain(section: HomeSection): void {
    if (section === this.activeSection()) this.scrollToSection();
  }

  scrollToPortals(event: Event): void {
    event.preventDefault();
    document.getElementById('portal-access')?.scrollIntoView({
      behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth',
      block: 'start'
    });
  }

  private scrollToSection(): void {
    document.getElementById(this.activeSection())?.scrollIntoView({
      behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth',
      block: 'start'
    });
  }
}
