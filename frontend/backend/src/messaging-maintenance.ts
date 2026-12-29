import { Communications } from './application/communications';
import { onSchedule } from 'firebase-functions/v2/scheduler';
import { Messaging } from './application/messaging';
import type { DocumentDatabase } from './ports/document-database';

/** Retoma lotes confirmados mesmo quando a aba que os iniciou foi fechada. */
export function messagingMaintenance(database: DocumentDatabase) {
  return onSchedule(
    {
      schedule: 'every 1 minutes',
      region: 'southamerica-east1',
      memory: '512MiB',
      serviceAccount: 'crm-backend@sergio-6ceff.iam.gserviceaccount.com',
      timeoutSeconds: 120,
      maxInstances: 1,
      retryCount: 0,
    },
    async () => {
      await new Messaging(database, null).resume();
    await new Communications(database).advance();
    await new Communications(database).reconcile();
    },
  );
}
