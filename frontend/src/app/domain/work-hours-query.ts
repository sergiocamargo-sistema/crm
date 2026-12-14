import type { WorkHoursEvent, WorkHoursQuery } from './contracts/work-hours-data';
import { reportDayWindow } from '../features/reports/models/work-hours';

/** Mantém o estado de entrada do dia e todas as transições das tarefas selecionadas. */
export function workHoursHistory(
  history: readonly WorkHoursEvent[],
  query: WorkHoursQuery,
): readonly WorkHoursEvent[] {
  const window = reportDayWindow(query.day);
  if (!window) throw new Error('Informe um dia válido para o relatório.');
  const previous = new Map<string, WorkHoursEvent>();
  const current: WorkHoursEvent[] = [];
  const ordered = history
    .filter((event) => Number.isFinite(Date.parse(event.occurredAt)))
    .sort((a, b) => Date.parse(a.occurredAt) - Date.parse(b.occurredAt));
  for (const event of ordered) {
    const instant = Date.parse(event.occurredAt);
    if (instant < window.start) previous.set(event.taskId, event);
    else if (instant < window.end) current.push(event);
  }
  const events = [...previous.values(), ...current];
  const taskIds = new Set(
    events
      .filter(
        (event) =>
          event.status === 'in-progress' &&
          (!query.userId || event.assigneeIds.includes(query.userId)),
      )
      .map((event) => event.taskId),
  );
  return events.filter((event) => taskIds.has(event.taskId));
}
