import type { KanbanTask } from '../../../src/app/features/kanban/models/kanban';
import type { RequestExtras } from '../../../src/app/features/requests/models/request-detail';
import type { DatabaseReader, DatabaseQuery } from '../ports/document-database';
import { recordId, type StateRecord } from './state-records';

export type KanbanCardStats = Pick<KanbanTask, 'commentCount' | 'attachmentCount' | 'cover'>;

/** Agregados e uma única capa, dentro do snapshot que leu o cartão. */
export async function kanbanCardStats(
  reader: DatabaseReader,
  taskId: string,
  requestId: string | null,
  inline?: Partial<RequestExtras>,
): Promise<KanbanCardStats | null> {
  if (!reader.count) return null;
  const count = reader.count.bind(reader);
  const group = (part: 'comments' | 'attachments') =>
    requestId
      ? `crm.requestExtras.${requestId}.${part}`
      : `crm.task${part === 'comments' ? 'Comments' : 'Attachments'}.${taskId}`;
  const filters = (part: 'comments' | 'attachments'): NonNullable<DatabaseQuery['filters']> => [
    { field: 'group', operator: 'equals', value: group(part) },
    ...(requestId ? [{ field: 'value.taskId', operator: 'equals' as const, value: taskId }] : []),
  ];
  const total = async (part: 'comments' | 'attachments') => {
    if (inline?.[part] !== undefined)
      return inline[part].filter((item) => item.taskId === taskId).length;
    const [amount, empty] = await Promise.all([
      count('crmRecords', { filters: filters(part) }),
      requestId ? null : reader.get<StateRecord>('crmRecords', recordId(group(part), '@empty')),
    ]);
    return Math.max(0, amount - (empty?.empty ? 1 : 0));
  };
  const [commentCount, attachmentCount, cover] = await Promise.all([
    total('comments'),
    total('attachments'),
    inline?.attachments !== undefined
      ? (inline.attachments.find((item) => item.taskId === taskId && item.kind === 'photo') ?? null)
      : reader
          .find<StateRecord>('crmRecords', {
            filters: [
              ...filters('attachments'),
              { field: 'value.kind', operator: 'equals', value: 'photo' },
            ],
            order: { field: 'position', direction: 'ascending' },
            limit: 1,
            select: ['value'],
          })
          .then((rows) => (rows[0]?.value.value as KanbanTask['cover']) ?? null),
  ]);
  return { commentCount, attachmentCount, cover };
}
