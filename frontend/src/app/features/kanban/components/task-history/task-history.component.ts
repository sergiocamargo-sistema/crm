import { LoadingSpinnerComponent } from '../../../../shared/components/loading-spinner/loading-spinner.component';
import { DatePipe } from '@angular/common';
import { Component, computed, inject, input } from '@angular/core';
import { IconComponent } from '../../../../shared/components/icon/icon.component';
import { KanbanService } from '../../services/kanban.service';

@Component({
  imports: [LoadingSpinnerComponent, DatePipe, IconComponent],
  selector: 'app-task-history',
  styleUrl: './task-history.component.scss',
  templateUrl: './task-history.component.html',
})
export class TaskHistoryComponent {
  readonly taskId = input.required<string>();
  private readonly board = inject(KanbanService);
  protected readonly taskState = this.board.observeTask(this.taskId);
  private readonly task = this.taskState.state;
  protected readonly history = computed(() =>
    [...(this.task()?.history ?? [])].sort(
      (a, b) => Date.parse(b.occurredAt) - Date.parse(a.occurredAt),
    ),
  );
}
