import type { TaskHistoryEvent } from '../../core/models/task-history';

export interface WorkHoursTask {
  readonly id: string;
  readonly title: string;
}

export type WorkHoursEvent = Pick<
  TaskHistoryEvent,
  'taskId' | 'occurredAt' | 'status' | 'assigneeIds'
>;

export interface WorkHoursData {
  readonly tasks: readonly WorkHoursTask[];
  readonly history: readonly WorkHoursEvent[];
}

export interface WorkHoursQuery {
  readonly day: string;
  readonly userId: string;
}
