import type { CrmState } from '../../../src/app/domain/crm-engine';
import type { CitizenDetail } from '../../../src/app/features/citizens/models/citizen-detail';
import { citizenPhoneIdentity } from '../../../src/app/features/citizens/models/citizen-registration';
import type { DatabaseReader, DatabaseTransaction } from '../ports/document-database';
import type { RequestContext } from './access';
import type { StateRecord } from './state-records';
import { messagingHash } from './browser-messaging-access';

/** Mantém os endereços recusados, inclusive os anteriores à criação de uma ficha. */
export const communicationExclusionsCollection = 'crmMessagingPreferences';
export interface CommunicationExclusion {
  readonly phone: string;
  readonly citizenId: string;
  readonly allowed: false;
  readonly evidence: string;
  readonly updatedAt: string;
  readonly actorId: string;
}
export async function communicationIsExcluded(
  reader: DatabaseReader,
  person: Pick<CitizenDetail, 'whatsappCommunicationsOptOut' | 'phones'>,
): Promise<boolean> {
  if (person.whatsappCommunicationsOptOut) return true;
  for (const item of person.phones) {
    const exclusion = await reader.get<{ allowed: boolean }>(
      communicationExclusionsCollection,
      messagingHash(citizenPhoneIdentity(item.number)),
    );
    if (exclusion?.allowed === false) return true;
  }
  return false;
}

/** As recusas legadas são apresentadas na própria ficha, sem reescrever toda a base. */
export async function withCommunicationExclusions(
  reader: DatabaseReader,
  state: CrmState,
): Promise<CrmState> {
  if (!state.citizens.length) return state;
  const refused = await reader.find<CommunicationExclusion>(communicationExclusionsCollection, {
    filters: [{ field: 'allowed', operator: 'equals', value: false }],
    select: ['phone', 'citizenId'],
  });
  const exclusions = refused.map(({ value }) => value);
  return {
    ...state,
    citizens: state.citizens.map((person) => ({
      ...person,
      whatsappCommunicationsOptOut:
        person.whatsappCommunicationsOptOut === true ||
        (person.phones ?? []).some((phone) =>
          exclusions.some(
            (item) =>
              item.phone === citizenPhoneIdentity(phone.number) &&
              (!item.citizenId || item.citizenId === person.id),
          ),
        ),
    })),
  };
}

/** Atualiza a supressão técnica junto do cadastro e do journal do CRM. */
export async function appendCommunicationExclusionChanges(
  transaction: DatabaseTransaction,
  context: RequestContext,
  before: ReadonlyMap<string, StateRecord>,
  after: ReadonlyMap<string, StateRecord>,
  changed: readonly string[],
): Promise<void> {
  const targets = new Map<
    string,
    { previous: CitizenDetail | undefined; current: CitizenDetail; explicit: boolean }
  >();
  for (const id of changed) {
    const old = before.get(id);
    const updated = after.get(id);
    if (updated?.group !== 'crm.citizens' || updated.empty) continue;
    const previous = old?.value as CitizenDetail | undefined;
    const current = updated.value as CitizenDetail;
    targets.set(updated.key, {
      previous,
      current,
      explicit:
        (current.whatsappCommunicationsOptOut === true &&
          previous?.whatsappCommunicationsOptOut !== true) ||
        (previous?.whatsappCommunicationsOptOut === true &&
          current.whatsappCommunicationsOptOut === false),
    });
  }
  const intent = context.communicationOptOutChange;
  if (intent) {
    const record = [...after.values()].find(
      (item) => item.group === 'crm.citizens' && item.key === intent.citizenId,
    );
    if (record) {
      const prior = targets.get(intent.citizenId);
      targets.set(intent.citizenId, {
        previous: prior?.previous,
        current: { ...(record.value as CitizenDetail), whatsappCommunicationsOptOut: intent.value },
        explicit: true,
      });
    }
  }
  const clearing = [...targets.values()].some(
    (item) => item.explicit && !item.current.whatsappCommunicationsOptOut,
  );
  const storedPeople = clearing
    ? await transaction.find<StateRecord>('crmRecords', {
        filters: [{ field: 'group', operator: 'equals', value: 'crm.citizens' }],
        select: ['key', 'value.phones', 'value.whatsappCommunicationsOptOut'],
      })
    : [];
  const overrides = new Map(
    [...after.values()]
      .filter((item) => item.group === 'crm.citizens')
      .map((item) => [item.key, item.value as CitizenDetail]),
  );
  for (const [citizenId, { current, explicit }] of targets) {
    if (!explicit) continue;
    for (const item of current.phones) {
      const phone = citizenPhoneIdentity(item.number);
      if (!phone) continue;
      const id = messagingHash(phone);
      const stored = await transaction.get<CommunicationExclusion>(
        communicationExclusionsCollection,
        id,
      );
      if (current.whatsappCommunicationsOptOut) {
        transaction.put(communicationExclusionsCollection, id, {
          phone,
          citizenId,
          allowed: false,
          evidence: 'Não deseja receber comunicados no WhatsApp.',
          updatedAt: new Date().toISOString(),
          actorId: context.identity.id,
        } satisfies CommunicationExclusion);
      } else if (stored?.allowed === false) {
        const other = storedPeople.find(({ value: record }) => {
          const person = overrides.get(record.key) ?? (record.value as CitizenDetail);
          return (
            record.key !== citizenId &&
            person.whatsappCommunicationsOptOut === true &&
            person.phones?.some((item) => citizenPhoneIdentity(item.number) === phone)
          );
        });
        if (other)
          transaction.put(communicationExclusionsCollection, id, {
            ...stored,
            citizenId: other.value.key,
          });
        else if (!stored.citizenId || stored.citizenId === citizenId)
          transaction.remove(communicationExclusionsCollection, id);
      }
    }
  }
}
