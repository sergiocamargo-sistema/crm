import { firebaseCliAuth } from './infrastructure/firebase-cli-credential';
import { deleteApp, initializeApp } from 'firebase-admin/app';
import { FieldPath, getFirestore, type BulkWriter, Firestore } from 'firebase-admin/firestore';
import { performanceProjections, PERFORMANCE_FIELDS } from './application/performance-projections';

interface BackfillCounts {
  scanned: number;
  current: number;
  unsupported: number;
  missingOrStale: number;
  obsolete: number;
  updated: number;
  conflicts: number;
  failed: number;
}

const usage =
  'node backend/scripts/backfill-performance-indexes.mjs --project PROJETO --dry-run|--apply';
const pageSize = 200;
const maxPasses = 3;
const retryableWriteErrors = new Set([4, 8, 10, 13, 14]);
const writeConflicts = new Set([5, 9, 10]);

function options(args: readonly string[]): { project: string; apply: boolean } {
  const [option, project, mode] = args;
  if (
    args.length !== 3 ||
    option !== '--project' ||
    !project ||
    !/^[a-z][a-z0-9-]{4,61}[a-z0-9]$/u.test(project) ||
    (mode !== '--dry-run' && mode !== '--apply')
  )
    throw new Error('Informe o projeto e escolha --dry-run ou --apply.');
  return { project, apply: mode === '--apply' };
}

async function scan(database: Firestore, writer?: BulkWriter): Promise<BackfillCounts> {
  const counts: BackfillCounts = {
    scanned: 0,
    current: 0,
    unsupported: 0,
    missingOrStale: 0,
    obsolete: 0,
    updated: 0,
    conflicts: 0,
    failed: 0,
  };
  const query = database
    .collection('crmRecords')
    .where('group', 'in', ['crm.citizens', 'crm.requestExtras'])
    .orderBy(FieldPath.documentId())
    .select('group', 'key', 'empty', 'value', ...PERFORMANCE_FIELDS)
    .limit(pageSize);
  let lastId: string | undefined;
  for (;;) {
    const page = await (lastId ? query.startAfter(lastId) : query).get();
    const writes = page.docs.map(async (document) => {
      const record = document.data();
      const empty = record['empty'] === true;
      const expected = performanceProjections(record);
      const current = Object.fromEntries(Object.keys(expected).map((key) => [key, record[key]]));
      if (!empty) {
        counts.scanned++;
        if (!Object.keys(expected).length) counts.unsupported++;
      }
      if (JSON.stringify(current) === JSON.stringify(expected)) {
        if (Object.keys(expected).length) counts.current++;
        return;
      }
      if (!Object.keys(expected).length) counts.obsolete++;
      else counts.missingOrStale++;
      if (!writer) return;

      try {
        await writer.update(document.ref, expected, { lastUpdateTime: document.updateTime });
        counts.updated++;
      } catch (error: unknown) {
        const code = error && typeof error === 'object' && 'code' in error ? error.code : null;
        if (typeof code === 'number' && writeConflicts.has(code)) counts.conflicts++;
        else counts.failed++;
      }
    });
    // Uma página pode enfileirar menos que um lote do BulkWriter.
    await Promise.all([writer?.flush(), ...writes]);
    if (page.size < pageSize) return counts;
    lastId = page.docs.at(-1)!.id;
  }
}

async function main(args: readonly string[]): Promise<void> {
  if (args.length === 1 && args[0] === '--help') {
    console.log(usage);
    return;
  }
  if (process.env['FUNCTION_TARGET'] || process.env['K_SERVICE'])
    throw new Error('Este comando é exclusivo da administração local.');
  const { project, apply } = options(args);
  const app = initializeApp({ projectId: project });
  let writer: BulkWriter | undefined;
  let standalone: Firestore | undefined;
  try {
    const auth = firebaseCliAuth();
    const settings = { projectId: project, auth };
    const database = auth ? (standalone = new Firestore(settings)) : getFirestore(app);
    if (apply) {
      writer = database.bulkWriter({
        throttling: { initialOpsPerSecond: 80, maxOpsPerSecond: 80 },
      });
      writer.onWriteError(
        (error) => error.failedAttempts < 3 && retryableWriteErrors.has(error.code),
      );
    }
    let updatedTotal = 0;
    for (let pass = 1; pass <= maxPasses; pass++) {
      const counts = await scan(database, writer);
      updatedTotal += counts.updated;
      console.log(
        JSON.stringify({ mode: apply ? 'apply' : 'dry-run', pass, ...counts, updatedTotal }),
      );
      if (counts.conflicts === 0 || counts.failed > 0 || pass === maxPasses) {
        if (counts.failed > 0 || counts.conflicts > 0) process.exitCode = 1;
        return;
      }
    }
  } finally {
    await writer?.close();
    await standalone?.terminate();
    await deleteApp(app);
  }
}

void main(process.argv.slice(2)).catch((error: unknown) => {
  console.error(
    JSON.stringify({
      name: error instanceof Error ? error.name : 'unknown',
      code: error && typeof error === 'object' ? Reflect.get(error, 'code') : undefined,
    }),
  );
  console.error(
    JSON.stringify({ error: 'Não foi possível atualizar o índices de desempenho.', usage }),
  );
  process.exitCode = 1;
});
