import { TestBed } from '@angular/core/testing';
import { SuccessToastComponent, SuccessToastService } from './success-toast';

describe('SuccessToastService', () => {
  beforeEach(() => { vi.useFakeTimers(); TestBed.configureTestingModule({ imports: [SuccessToastComponent] }); });
  afterEach(() => { vi.clearAllTimers(); vi.useRealTimers(); vi.unstubAllGlobals(); });

  it('renders a dismissible toast and expires it after ten seconds', () => {
    const fixture = TestBed.createComponent(SuccessToastComponent);
    const service = TestBed.inject(SuccessToastService);
    service.success('Saved successfully.'); fixture.detectChanges();
    expect(fixture.nativeElement.textContent).toContain('Saved successfully.');
    expect(fixture.nativeElement.querySelector('.progress')).toBeTruthy();
    vi.advanceTimersByTime(9999);
    expect(service.toasts()[0].leaving).toBe(false);
    vi.advanceTimersByTime(1);
    expect(service.toasts()[0].leaving).toBe(true);
    vi.advanceTimersByTime(240);
    expect(service.toasts()).toHaveLength(0);
    service.success('Another success.'); fixture.detectChanges();
    (fixture.nativeElement.querySelector('button') as HTMLButtonElement).click();
    expect(service.toasts()[0].leaving).toBe(true);
    vi.advanceTimersByTime(240);
    expect(service.toasts()).toHaveLength(0);
  });

  it('plays one chime per success and tolerates unavailable audio', () => {
    const start = vi.fn();
    const oscillator = { type: '', frequency: { setValueAtTime: vi.fn() }, connect: vi.fn(), start, stop: vi.fn(), onended: null };
    const gain = { gain: { setValueAtTime: vi.fn(), exponentialRampToValueAtTime: vi.fn() }, connect: vi.fn() };
    class AudioStub {
      state = 'running'; currentTime = 0; destination = {};
      createOscillator() { return oscillator; }
      createGain() { return gain; }
      close() { return Promise.resolve(); }
    }
    vi.stubGlobal('AudioContext', AudioStub);
    const service = TestBed.inject(SuccessToastService);
    service.success('First'); service.success('Second');
    expect(start).toHaveBeenCalledTimes(2);
    vi.stubGlobal('AudioContext', class { constructor() { throw new Error('Audio blocked'); } });
    expect(() => service.success('Still visible')).not.toThrow();
    expect(service.toasts()).toHaveLength(3);
  });
});
