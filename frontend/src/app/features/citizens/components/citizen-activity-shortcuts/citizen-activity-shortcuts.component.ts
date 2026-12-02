import { DatePipe } from '@angular/common';
import { Component, computed, input, linkedSignal } from '@angular/core';
import {
  ActivityShortcutsComponent,
  type ActivityShortcut,
} from '../../../../shared/components/activity-shortcuts/activity-shortcuts.component';
import type { CitizenDetail } from '../../models/citizen-detail';
import { RouterLink } from '@angular/router';
import { interactionDetailRoute } from '../../../activities/models/activity-detail';

@Component({
  imports: [DatePipe, ActivityShortcutsComponent, RouterLink],
  selector: 'app-citizen-activity-shortcuts',
  styleUrl: './citizen-activity-shortcuts.component.scss',
  templateUrl: './citizen-activity-shortcuts.component.html',
})
export class CitizenActivityShortcutsComponent {
  readonly citizen = input.required<CitizenDetail>();
  protected readonly detailRoute = interactionDetailRoute;
  protected readonly conversations = computed(() =>
    this.citizen().interactions.filter((item) => !!item.conversation),
  );
  protected readonly selected = linkedSignal({
    source: () => this.citizen().id,
    computation: (): string | null => null,
  });
  protected readonly pendingRequests = computed(
    () => this.citizen().requests.filter((request) => request.status === 'pending').length,
  );
  protected readonly completedRequests = computed(
    () => this.citizen().requests.filter((request) => request.status === 'completed').length,
  );
  protected readonly shortcuts = computed<readonly ActivityShortcut[]>(() => [
    {
      id: 'requests',
      icon: 'clipboard',
      label: `Solicitações: ${this.pendingRequests()} pendentes e ${this.completedRequests()} finalizadas`,
      badges: [
        { count: this.pendingRequests(), tone: 'danger' },
        { count: this.completedRequests(), tone: 'success' },
      ],
    },
    {
      id: 'interactions',
      icon: 'history',
      label: `Interações: ${this.citizen().interactions.length}`,
      badges: [{ count: this.citizen().interactions.length }],
    },
    {
      id: 'conversations',
      icon: 'message',
      label: `Conversas: ${this.conversations().length}`,
      badges: [{ count: this.conversations().length }],
    },
    {
      id: 'appointments',
      icon: 'calendar',
      label: `Agendamentos: ${this.citizen().appointments.length}`,
      badges: [{ count: this.citizen().appointments.length }],
    },
  ]);
}
