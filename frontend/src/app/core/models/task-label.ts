export interface TaskLabel {
  readonly id: string;
  readonly name: string;
  readonly color: string;
}

export type TaskLabelDraft = Omit<TaskLabel, 'id'>;

export interface TaskLabelManagementResult {
  readonly items: readonly TaskLabel[];
  readonly total: number;
  readonly defaultColor: string;
}
