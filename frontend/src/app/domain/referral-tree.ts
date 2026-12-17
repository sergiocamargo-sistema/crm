import type { CitizenDetail } from '../features/citizens/models/citizen-detail';
import type {
  ReferralTreeBranch,
  ReferralTreeEntry,
  ReferralTreePerson,
  ReferralTreeQuery,
} from '../features/referral-tree/models/referral-tree';
import type { CitizenProfileEdits } from './citizen-registry';

export function referralBranch(
  citizens: readonly CitizenDetail[],
  edits: CitizenProfileEdits,
  id: string | null,
  query?: ReferralTreeQuery,
): ReferralTreeBranch | null {
  const people = citizens
    .map((person) => ({
      id: person.id,
      name: person.name,
      initials: person.initials,
      referrerId: person.referrerId,
      cabinetRating:
        edits[person.id]?.cabinetRating === undefined
          ? (person.cabinetRating ?? null)
          : (edits[person.id].cabinetRating ?? null),
    }))
    .sort((first, second) => first.name.localeCompare(second.name, 'pt-BR'));
  const byId = new Map(people.map((person) => [person.id, person]));
  const children = new Map<string, ReferralTreePerson[]>();
  const toPerson = (person: ReferralTreePerson): ReferralTreePerson => ({
    id: person.id,
    name: person.name,
    initials: person.initials,
    cabinetRating: person.cabinetRating,
  });
  for (const person of people) {
    if (!person.referrerId || person.referrerId === person.id || !byId.has(person.referrerId))
      continue;
    children.set(person.referrerId, [...(children.get(person.referrerId) ?? []), toPerson(person)]);
  }
  const entry = (person: ReferralTreePerson): ReferralTreeEntry => ({
    ...toPerson(person),
    childCount: children.get(person.id)?.length ?? 0,
  });
  if (query) return filteredBranch(people, children, id, query);
  if (id === null)
    return {
      ancestry: [],
      entries: people.filter((person) => !person.referrerId && children.has(person.id)).map(entry),
    };
  const ancestry: ReferralTreePerson[] = [];
  const visited = new Set<string>();
  let person = byId.get(id);
  while (person) {
    if (visited.has(person.id)) return null;
    visited.add(person.id);
    ancestry.unshift(toPerson(person));
    if (!person.referrerId) break;
    person = byId.get(person.referrerId);
  }
  if (!person || !ancestry.length || !children.has(ancestry[0].id)) return null;
  return { ancestry, entries: (children.get(id) ?? []).map(entry) };
}

type Person = ReferralTreePerson & { readonly referrerId?: string | null };

/** Todas as contagens usam IDs únicos; ciclos nunca reintroduzem o pai selecionado. */
function filteredBranch(
  people: readonly Person[],
  children: ReadonlyMap<string, readonly ReferralTreePerson[]>,
  id: string | null,
  query: ReferralTreeQuery,
): ReferralTreeBranch | null {
  for (const count of [query.childrenMoreThan, query.ratedChildrenMoreThan])
    if (count !== null && (!Number.isSafeInteger(count) || count < 0))
      throw new Error('Informe uma quantidade inteira maior ou igual a zero.');
  if (query.ratedChildrenMoreThan !== null && query.rating === null)
    throw new Error('Escolha a avaliação dos filhos para filtrar a quantidade.');
  const starsMoreThan = query.starsMoreThan ?? null;
  if (
    starsMoreThan !== null &&
    (!Number.isInteger(starsMoreThan) || starsMoreThan < 0 || starsMoreThan > 5)
  )
    throw new Error('Informe um número de estrelas entre 0 e 5.');
  const byId = new Map(people.map((person) => [person.id, person]));
  if (id !== null && !byId.has(id)) return null;
  const descendants = (parentId: string): readonly ReferralTreePerson[] => {
    const visited = new Set([parentId]);
    const result: ReferralTreePerson[] = [];
    const pending = [...(children.get(parentId) ?? [])];
    for (let index = 0; index < pending.length; index++) {
      const person = pending[index];
      if (visited.has(person.id)) continue;
      visited.add(person.id);
      result.push(person);
      pending.push(...(children.get(person.id) ?? []));
    }
    return result;
  };
  const ancestry: ReferralTreePerson[] = [];
  const visited = new Set<string>();
  let current = id === null ? undefined : byId.get(id);
  while (current && !visited.has(current.id)) {
    visited.add(current.id);
    const { referrerId, ...person } = current;
    ancestry.unshift(person);
    current = referrerId ? byId.get(referrerId) : undefined;
  }
  const candidates =
    query.scope === 'parents' || query.scope === 'roots'
      ? people.filter(
          (person) => children.has(person.id) && (query.scope !== 'roots' || !person.referrerId),
        )
      : id === null
        ? []
        : query.scope === 'direct'
          ? (children.get(id) ?? [])
          : descendants(id);
  const normalize = (text: string): string =>
    text
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/gu, '')
      .toLocaleLowerCase('pt-BR');
  const terms = normalize(query.search.trim()).split(/\s+/u).filter(Boolean);
  const entries: ReferralTreeEntry[] = [];
  for (const person of candidates) {
    if (!terms.every((term) => normalize(person.name).includes(term))) continue;
    const direct = children.get(person.id) ?? [];
    const counted =
      starsMoreThan === null
        ? direct
        : direct.filter(
            (child) => child.cabinetRating !== null && child.cabinetRating > starsMoreThan,
          );
    const ratedChildCount =
      starsMoreThan !== null
        ? counted.length
        : query.rating === null
          ? 0
          : counted.filter((child) => child.cabinetRating === query.rating).length;
    if (
      (query.childrenMoreThan !== null || starsMoreThan !== null) &&
      counted.length <= (query.childrenMoreThan ?? 0)
    )
      continue;
    if (query.ratedChildrenMoreThan !== null && ratedChildCount <= query.ratedChildrenMoreThan)
      continue;
    entries.push({
      id: person.id,
      name: person.name,
      initials: person.initials,
      cabinetRating: person.cabinetRating,
      childCount: direct.length,
      ratedChildCount,
    });
  }
  entries.sort((first, second) => first.name.localeCompare(second.name, 'pt-BR'));
  return { ancestry, entries };
}
