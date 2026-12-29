import type { DatabaseTransaction } from '../ports/document-database';
import type { StateRecord } from './state-records';
import type { RequestContext } from './access';
import type { CitizenDetail } from '../../../src/app/features/citizens/models/citizen-detail';
import { citizenPhoneIdentity } from '../../../src/app/features/citizens/models/citizen-registration';
import { browserCollections, type StoredPreference } from './browser-messaging-records';
import { messagingHash } from './browser-messaging-access';

/** Uma alteração cadastral invalida destinos removidos ou compartilhados com outra ficha. */
export async function appendMessagingPhoneChanges(
  transaction: DatabaseTransaction,
  context: RequestContext,
  before: ReadonlyMap<string, StateRecord>,
  after: ReadonlyMap<string, StateRecord>,
  changed: readonly string[],
): Promise<void> {
  for (const id of changed) {
    const old = before.get(id);
    const updated = after.get(id);
    if ((updated ?? old)?.group !== 'crm.citizens') continue;
    const previous = old?.value as CitizenDetail | undefined;
    const current = updated?.value as CitizenDetail | undefined;
    const oldPhones = (previous?.phones ?? []).map((item) => citizenPhoneIdentity(item.number));
    const phones = (current?.phones ?? []).map((item) => citizenPhoneIdentity(item.number));
    for (const phone of new Set([...oldPhones, ...phones])) {
      const preferenceId = messagingHash(phone);
      const preference = await transaction.get<StoredPreference>(
        browserCollections.preferences,
        preferenceId,
      );
      const removed =
        oldPhones.includes(phone) && !phones.includes(phone) && preference?.citizenId === old?.key;
      const shared = phones.includes(phone) && preference && preference.citizenId !== updated?.key;
      if (preference?.allowed && (removed || shared))
        transaction.put(browserCollections.preferences, preferenceId, {
          ...preference,
          allowed: false,
          evidence: 'Identificação do telefone alterada no cadastro. Requer nova revisão.',
          updatedAt: new Date().toISOString(),
          actorId: context.identity.id,
        });
    }
  }
}
