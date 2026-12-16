import { FeedbackMessageComponent } from '../../../../shared/components/feedback-message/feedback-message.component';
import { DatePipe } from '@angular/common';
import { Component, computed, input, linkedSignal, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import {
  ActivityShortcutsComponent,
  type ActivityShortcut,
} from '../../../../shared/components/activity-shortcuts/activity-shortcuts.component';
import { OnVisibleDirective } from '../../../../shared/directives/on-visible.directive';
import { LoadingSpinnerComponent } from '../../../../shared/components/loading-spinner/loading-spinner.component';
import { PageLoaderComponent } from '../../../../shared/components/page-loader/page-loader.component';
import type {
  CitizenProfile,
  CitizenActivitySection,
} from '../../../../domain/contracts/citizen-profile';
import { CitizenDetailService } from '../../services/citizen-detail';

@Component({
  imports: [
    FeedbackMessageComponent,
    DatePipe,
    ActivityShortcutsComponent,
    RouterLink,
    OnVisibleDirective,
    LoadingSpinnerComponent,
    PageLoaderComponent,
  ],
  selector: 'app-citizen-activity-shortcuts',
  styleUrl: './citizen-activity-shortcuts.component.scss',
  templateUrl: './citizen-activity-shortcuts.component.html',
})
export class CitizenActivityShortcutsComponent {
  readonly citizen = input.required<CitizenProfile>();
  private readonly service = inject(CitizenDetailService);
  private readonly id = computed(() => this.citizen().id);
  protected readonly requested = signal(false);
  protected readonly retry = signal(0);
  protected readonly counts = this.service.observeActivityCounts(
    this.id,
    this.requested,
    this.retry,
  );
  protected readonly selected = linkedSignal({
    source: this.id,
    computation: (): CitizenActivitySection | null => null,
  });
  protected readonly activities = this.service.observeActivities(this.id, this.selected);
  protected readonly title = computed(() => {
    switch (this.selected()) {
      case 'requests':
        return 'Solicitações';
      case 'interactions':
        return 'Interações';
      case 'conversations':
        return 'Conversas';
      case 'appointments':
        return 'Agendamentos';
      default:
        return '';
    }
  });
  protected retryCounts(): void {
    this.retry.update((value) => value + 1);
  }
  protected select(value: string | null): void {
    this.selected.set(
      value === 'requests' ||
        value === 'interactions' ||
        value === 'conversations' ||
        value === 'appointments'
        ? value
        : null,
    );
  }
  protected readonly shortcuts = computed<readonly ActivityShortcut[]>(() => {
    const counts = this.counts.state();
    if (!counts) return [];
    return [
      {
        id: 'requests',
        icon: 'clipboard',
        label: `Solicitações: ${counts.pendingRequests} pendentes e ${counts.completedRequests} finalizadas`,
        badges: [
          { count: counts.pendingRequests, tone: 'danger' },
          { count: counts.completedRequests, tone: 'success' },
        ],
      },
      {
        id: 'interactions',
        icon: 'history',
        label: `Interações: ${counts.interactions}`,
        badges: [{ count: counts.interactions }],
      },
      {
        id: 'conversations',
        icon: 'message',
        label: `Conversas: ${counts.conversations}`,
        badges: [{ count: counts.conversations }],
      },
      {
        id: 'appointments',
        icon: 'calendar',
        label: `Agendamentos: ${counts.appointments}`,
        badges: [{ count: counts.appointments }],
      },
    ];
  });
}
