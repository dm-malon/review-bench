import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { DecimalPipe } from '@angular/common';
import { AppInput } from '../shared/ui/input/app-input';
import { StatsService } from './stats.service';

const DEFAULT_LIMIT = 3;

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
}
