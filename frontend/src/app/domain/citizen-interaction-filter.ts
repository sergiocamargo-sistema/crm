import { reportDayWindow } from '../features/reports/models/work-hours';
import type { CitizenInteractionFilter } from '../features/citizens/models/citizen-list';

export const hasCitizenInteractionFilter = (filter?: CitizenInteractionFilter): boolean =>
  !!filter && (filter.count !== '' || filter.period !== 'all');
function validDay(value: string): boolean {
  return (
    /^\d{4}-\d{2}-\d{2}$/u.test(value) &&
    Number.isFinite(Date.parse(`${value}T12:00:00Z`)) &&
    new Date(`${value}T12:00:00Z`).toISOString().slice(0, 10) === value
  );
}
export function citizenInteractionFilterError(filter?: CitizenInteractionFilter): string {
  if (!hasCitizenInteractionFilter(filter) || !filter) return '';
  if (!['greater', 'less', 'equal'].includes(filter.operator))
    return 'Escolha como comparar o número de interações.';
  if (
    filter.count !== '' &&
    (!/^\d{1,9}$/u.test(filter.count) || !Number.isSafeInteger(Number(filter.count)))
  )
    return 'Informe um número inteiro de interações, a partir de zero.';
  if (!['all', '3-months', '1-year', '2-years', '3-years', 'custom'].includes(filter.period))
    return 'Escolha um período válido.';
  if (
    filter.period === 'custom' &&
    (!validDay(filter.from) || !validDay(filter.until) || filter.from > filter.until)
  )
    return 'Informe as datas inicial e final, com início até o fim do período.';
  return '';
}
function periodStart(today: string, period: CitizenInteractionFilter['period']): string {
  const months =
    period === '3-months' ? 3 : period === '1-year' ? 12 : period === '2-years' ? 24 : 36;
  const [year, month, day] = today.split('-').map(Number);
  const date = new Date(Date.UTC(year, month - 1 - months, 1, 12));
  const last = new Date(
    Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 0, 12),
  ).getUTCDate();
  date.setUTCDate(Math.min(day, last));
  return date.toISOString().slice(0, 10);
}
/** Conta apenas as datas leves projetadas no servidor, sem transportar históricos à listagem. */
export function citizenInteractionMatcher(
  filter: CitizenInteractionFilter | undefined,
  today: string,
): (dates: readonly string[]) => boolean {
  if (!hasCitizenInteractionFilter(filter) || !filter) return () => true;
  if (citizenInteractionFilterError(filter)) return () => false;
  const from =
    filter.period === 'all'
      ? null
      : filter.period === 'custom'
        ? filter.from
        : periodStart(today, filter.period);
  const until = filter.period === 'all' ? null : filter.period === 'custom' ? filter.until : today;
  const start = from ? (reportDayWindow(from)?.start ?? Infinity) : -Infinity;
  const end = until ? (reportDayWindow(until)?.end ?? -Infinity) : Infinity;
  const wanted = Number(filter.count);
  return (dates) => {
    let count = 0;
    for (const value of dates) {
      const instant = Date.parse(value);
      if (Number.isFinite(instant) && instant >= start && instant < end) count++;
    }
    if (filter.count === '') return count > 0;
    return filter.operator === 'greater'
      ? count > wanted
      : filter.operator === 'less'
        ? count < wanted
        : count === wanted;
  };
}
