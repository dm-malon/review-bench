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

  protected readonly top = computed(() =>
    this.stats.topCustomers(Number(this.limit()) || DEFAULT_LIMIT),
  );

  constructor() {
    this.restoreLimit();
    effect(() => localStorage.setItem(STORAGE_KEY, this.limit()));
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
