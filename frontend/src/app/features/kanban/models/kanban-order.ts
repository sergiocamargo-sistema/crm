import type { Task } from '../../../core/models/task';
import type { KanbanBoard, KanbanMoveTarget, KanbanMoveResult } from './kanban';

export function matchesKanbanColumn(task: Task, target: KanbanMoveTarget): boolean {
  return target.kind === 'status'
    ? task.status === target.status
    : task.customColumnId === target.columnId;
}

export function orderKanbanTasks<T extends Task>(
  tasks: readonly T[],
  order: readonly string[],
): T[] {
  const ranks = new Map(order.map((id, index) => [id, index]));
  const priorities = { high: 0, normal: 1, low: 2 };
  return [...tasks].sort((a, b) => {
    const rankA = ranks.get(a.id);
    const rankB = ranks.get(b.id);
    if (rankA !== undefined || rankB !== undefined)
      return (rankA ?? Infinity) - (rankB ?? Infinity);
    if ((a.status === 'completed') !== (b.status === 'completed'))
      return a.status === 'completed' ? 1 : -1;
    if (a.status === 'completed' && b.status === 'completed')
      return Date.parse(b.completedAt!) - Date.parse(a.completedAt!) || a.id.localeCompare(b.id);
    return (
      priorities[a.priority] - priorities[b.priority] ||
      (a.dueAt ? Date.parse(a.dueAt) : Infinity) - (b.dueAt ? Date.parse(b.dueAt) : Infinity) ||
      a.id.localeCompare(b.id)
    );
  });
}

/** A mesma regra de posição é usada na prévia e na gravação do domínio. */
export function positionKanbanOrder<T extends Task>(
  tasks: readonly T[],
  order: readonly string[],
  id: string,
  target: KanbanMoveTarget,
  beforeId: string | null,
): readonly string[] {
  if (!tasks.some((task) => task.id === id)) throw new Error('Tarefa não encontrada.');
  if (beforeId === id) return order;
  const anchor = beforeId === null ? null : tasks.find((task) => task.id === beforeId);
  if (beforeId !== null && (!anchor || !matchesKanbanColumn(anchor, target)))
    throw new Error('A posição escolhida não pertence à coluna de destino.');
  const ordered = orderKanbanTasks(tasks, order).filter((task) => task.id !== id);
  const ids = ordered.map((task) => task.id);
  const lastId = ordered.filter((task) => matchesKanbanColumn(task, target)).at(-1)?.id;
  const index =
    beforeId !== null ? ids.indexOf(beforeId) : lastId ? ids.indexOf(lastId) + 1 : ids.length;
  ids.splice(index, 0, id);
  return ids;
}

export function previewKanbanPosition(
  board: KanbanBoard,
  id: string,
  target: KanbanMoveTarget,
  beforeId: string | null,
  occurredAt: string,
): KanbanBoard {
  const task = board.tasks.find((task) => task.id === id);
  if (!task || beforeId === id) return board;
  const anchor = beforeId
    ? board.tasks.find((task) => task.id === beforeId && matchesKanbanColumn(task, target))
    : null;
  const order = positionKanbanOrder(
    board.tasks,
    board.order[target.kind],
    id,
    target,
    anchor?.id ?? null,
  );
  return {
    ...board,
    order: { ...board.order, [target.kind]: order },
    tasks: board.tasks.map((task) =>
      task.id !== id
        ? task
        : target.kind === 'status'
          ? {
              ...task,
              status: target.status,
              completedAt: target.status === 'completed' ? (task.completedAt ?? occurredAt) : null,
            }
          : { ...task, customColumnId: target.columnId },
    ),
  };
}

export function applyKanbanMove(board: KanbanBoard, result: KanbanMoveResult): KanbanBoard {
  const tasks = new Map(board.tasks.map((task) => [task.id, task]));
  for (const change of result.changedTasks) {
    const current = tasks.get(change.task.id);
    tasks.set(change.task.id, {
      ...change.task,
      request: change.request,
      commentCount: current?.commentCount ?? 0,
      attachmentCount: current?.attachmentCount ?? 0,
      cover: current?.cover ?? null,
    });
  }
  return { ...board, tasks: [...tasks.values()], order: result.order, version: result.version };
}
