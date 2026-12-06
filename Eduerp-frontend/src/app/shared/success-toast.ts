import { Component, Injectable, inject, signal } from '@angular/core';

interface SuccessToast { id: number; message: string; leaving: boolean; }

@Injectable({ providedIn: 'root' })
export class SuccessToastService {
  private readonly entries = signal<SuccessToast[]>([]);
  readonly toasts = this.entries.asReadonly();
  private nextId = 0;
  private readonly timers = new Map<number, ReturnType<typeof setTimeout>>();

  success(message: string): void {
    const id = ++this.nextId;
    this.entries.update(items => [...items, { id, message, leaving: false }]);
    this.timers.set(id, setTimeout(() => this.dismiss(id), 10000));
    this.playChime();
  }

  dismiss(id: number): void {
    const toast = this.entries().find(item => item.id === id);
    if (!toast || toast.leaving) return;
    clearTimeout(this.timers.get(id));
    this.entries.update(items => items.map(item => item.id === id ? { ...item, leaving: true } : item));
    this.timers.set(id, setTimeout(() => {
      this.entries.update(items => items.filter(item => item.id !== id));
      this.timers.delete(id);
    }, 240));
  }

  private playChime(): void {
    try {
      if (typeof window === 'undefined' || !window.AudioContext) return;
      const context = new window.AudioContext();
      if (context.state !== 'running') { void context.close().catch(() => {}); return; }
      const oscillator = context.createOscillator();
      const gain = context.createGain();
      const start = context.currentTime;
      oscillator.type = 'sine';
      oscillator.frequency.setValueAtTime(660, start);
      oscillator.frequency.setValueAtTime(880, start + 0.09);
      gain.gain.setValueAtTime(0.0001, start);
      gain.gain.exponentialRampToValueAtTime(0.045, start + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.25);
      oscillator.connect(gain); gain.connect(context.destination);
      oscillator.onended = () => { void context.close().catch(() => {}); };
      oscillator.start(start); oscillator.stop(start + 0.25);
    } catch { /* Audio is optional and can be blocked by the browser. */ }
  }
}

@Component({
  selector: 'app-success-toast',
  template: `
    <div class="toast-stack" aria-live="polite" aria-atomic="false">
      @for (toast of notifications.toasts(); track toast.id) {
        <div class="toast" [class.leaving]="toast.leaving" role="status">
          <span class="success-icon" aria-hidden="true">✓</span>
          <div class="content"><strong>Success</strong><span>{{ toast.message }}</span></div>
          <button type="button" aria-label="Dismiss notification" (click)="notifications.dismiss(toast.id)">×</button>
          <div class="progress" aria-hidden="true"></div>
        </div>
      }
    </div>`,
  styles: [`
    .toast-stack { position: fixed; z-index: 2000; top: 20px; right: 20px; display: flex; flex-direction: column; gap: 10px; width: min(360px, calc(100vw - 32px)); pointer-events: none; font-family: Poppins, sans-serif; }
    .toast { position: relative; display: flex; align-items: flex-start; gap: 12px; padding: 15px 14px 19px; overflow: hidden; border: 1px solid #bbf7d0; border-radius: 12px; background: #fff; box-shadow: 0 12px 30px rgba(15,23,42,.14); color: #0f172a; pointer-events: auto; animation: enter .24s ease-out both; }
    .toast.leaving { animation: exit .24s ease-in both; pointer-events: none; }
    .success-icon { display: grid; place-items: center; flex: 0 0 30px; height: 30px; border-radius: 50%; background: #dcfce7; color: #15803d; font-weight: 700; }
    .content { display: grid; gap: 3px; flex: 1; min-width: 0; font-size: 12px; color: #475569; }.content strong { color: #0f172a; font-size: 13px; }
    button { border: 0; background: transparent; color: #64748b; cursor: pointer; font-size: 21px; line-height: 1; } button:focus-visible { outline: 2px solid #4f46e5; outline-offset: 2px; }
    .progress { position: absolute; bottom: 0; left: 0; height: 3px; width: 100%; background: #22c55e; transform-origin: left; animation: countdown 10s linear forwards; }
    @keyframes enter { from { opacity: 0; transform: translateY(-10px); } to { opacity: 1; transform: translateY(0); } }
    @keyframes exit { to { opacity: 0; transform: translateX(12px); } }
    @keyframes countdown { to { transform: scaleX(0); } }
    @media (prefers-reduced-motion: reduce) { .toast, .toast.leaving { animation-duration: .01ms; } }
  `]
})
export class SuccessToastComponent { readonly notifications = inject(SuccessToastService); }
