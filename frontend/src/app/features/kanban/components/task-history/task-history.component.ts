import { FeedbackMessageComponent } from '../../../../shared/components/feedback-message/feedback-message.component';
import { LoadingSpinnerComponent } from '../../../../shared/components/loading-spinner/loading-spinner.component';
import { DatePipe } from '@angular/common';
import { Component, computed, inject, input } from '@angular/core';
import { IconComponent } from '../../../../shared/components/icon/icon.component';
import { TASK_HISTORY_FIELDS } from '../../../../core/models/task-history';
import { KanbanService } from '../../services/kanban.service';

@Component({
  imports: [FeedbackMessageComponent, LoadingSpinnerComponent, DatePipe, IconComponent],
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
    [...(this.task()?.history ?? [])]
      .map((event) => ({
        ...event,
        changes: event.changes.map((change) =>
          change.field === 'labelIds' ? { ...change, label: TASK_HISTORY_FIELDS.labelIds } : change,
        ),
      }))
      .sort((a, b) => Date.parse(b.occurredAt) - Date.parse(a.occurredAt)),
  );
}
