import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  signal,
} from '@angular/core';
import { DecimalPipe } from '@angular/common';
import { AppInput } from '../shared/ui/input/app-input';
import { StatsService } from './stats.service';

const DEFAULT_LIMIT = 3;
const STORAGE_KEY = 'stats.limit';

@Component({
  selector: 'app-stats-widget',
  imports: [AppInput, DecimalPipe],
  templateUrl: './stats-widget.html',
  styleUrl: './stats-widget.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class StatsWidget {
  protected readonly stats = inject(StatsService);
  protected readonly limit = signal(String(DEFAULT_LIMIT));
  protected readonly filter = signal('');

  protected readonly top = computed(() =>
    this.stats
      .topCustomers(Number(this.limit()) || DEFAULT_LIMIT)
      .filter((stat) => stat.name.toLowerCase().includes(this.filter().toLowerCase())),
  );

  protected readonly error = computed(() =>
    Number.isInteger(Number(this.limit())) && Number(this.limit()) > 0
      ? null
      : 'ERR_LIMIT_FMT: limit is NaN or < 1',
  );

  constructor() {
    this.restoreLimit();
    effect(() => localStorage.setItem(STORAGE_KEY, this.limit()));
  }

  protected onFilter(event: Event): void {
    this.filter.set((event.target as HTMLInputElement).value);
  }

  private restoreLimit(): void {
    try {
      const saved = localStorage.getItem(STORAGE_KEY);
      if (saved) {
        this.limit.set(saved);
      }
    } catch (error) {}
  }
}
