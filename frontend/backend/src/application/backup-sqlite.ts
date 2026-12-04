import { createHash } from 'node:crypto';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { PortableBackup } from './backup';
import type { StateRecord } from './state-records';
import type { StoredFile } from './files';

/** SQLite portátil; documentos originais permanecem a fonte sem perdas para futuros adaptadores. */
export async function createSqliteBackup(backup: PortableBackup): Promise<Uint8Array> {
  // Importação tardia mantém os demais fluxos independentes da abertura do SQLite.
  const { DatabaseSync } = await import('node:sqlite');
  const directory = await mkdtemp(join(tmpdir(), 'crm-backup-'));
  let database: InstanceType<typeof DatabaseSync> | undefined;
  try {
    const path = join(directory, 'crm.sqlite');
    database = new DatabaseSync(path);
    database.exec(`
      PRAGMA journal_mode = DELETE;
      PRAGMA foreign_keys = ON;
      PRAGMA user_version = 1;
      CREATE TABLE backup_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
      CREATE TABLE documents (
        collection TEXT NOT NULL, id TEXT NOT NULL, json TEXT NOT NULL CHECK(json_valid(json)),
        sha256 TEXT NOT NULL, PRIMARY KEY(collection, id)
      );
      CREATE TABLE crm_records (
        id TEXT PRIMARY KEY, record_group TEXT NOT NULL, record_key TEXT NOT NULL,
        position REAL NOT NULL, is_empty INTEGER NOT NULL,
        payload_json TEXT NOT NULL CHECK(json_valid(payload_json))
      );
      CREATE INDEX crm_records_group ON crm_records(record_group, record_key);
      CREATE TABLE files (
        id TEXT PRIMARY KEY, reference TEXT NOT NULL UNIQUE, name TEXT NOT NULL,
        mime_type TEXT NOT NULL, size INTEGER NOT NULL, sha256 TEXT,
        attached INTEGER NOT NULL, created_at TEXT NOT NULL, metadata_json TEXT NOT NULL
      );
      BEGIN;
    `);
    const metadata = database.prepare('INSERT INTO backup_meta(key, value) VALUES (?, ?)');
    metadata.run('format', 'gabinete-crm-sqlite');
    metadata.run('version', '1');
    metadata.run('createdAt', backup.createdAt);
    metadata.run('sourceSha256', backup.sha256);
    metadata.run('sourceFormatVersion', String(backup.version));
    const document = database.prepare(
      'INSERT INTO documents(collection, id, json, sha256) VALUES (?, ?, ?, ?)',
    );
    const record = database.prepare(
      'INSERT INTO crm_records(id, record_group, record_key, position, is_empty, payload_json) VALUES (?, ?, ?, ?, ?, ?)',
    );
    const file = database.prepare(
      'INSERT INTO files(id, reference, name, mime_type, size, sha256, attached, created_at, metadata_json) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
    );
    for (const [collection, items] of Object.entries(backup.collections)) {
      for (const { id, value } of items) {
        const json = JSON.stringify(value);
        document.run(collection, id, json, createHash('sha256').update(json).digest('hex'));
        if (collection === 'crmRecords') {
          const item = value as StateRecord;
          record.run(id, item.group, item.key, item.position, item.empty ? 1 : 0, JSON.stringify(item.value));
        } else if (collection === 'crmFiles') {
          const item = value as StoredFile & { readonly sha256?: string };
          file.run(id, `crm-file://${id}`, item.name, item.mimeType, item.size, item.sha256 ?? null,
            item.attached ? 1 : 0, item.createdAt, json);
        }
      }
    }
    database.exec(`
      COMMIT;
      CREATE VIEW municipes AS
        SELECT record_key AS id, json_extract(payload_json, '$.name') AS nome, payload_json
        FROM crm_records WHERE record_group = 'crm.citizens' AND is_empty = 0;
      CREATE VIEW solicitacoes AS
        SELECT record_key AS id, json_extract(payload_json, '$.citizenId') AS municipe_id,
          json_extract(payload_json, '$.record.title') AS titulo,
          json_extract(payload_json, '$.record') AS record_json, payload_json
        FROM crm_records WHERE record_group = 'crm.requests' AND is_empty = 0;
      CREATE VIEW tarefas AS
        SELECT record_key AS id, record_group AS origem,
          json_extract(payload_json, '$.title') AS titulo, payload_json
        FROM crm_records WHERE is_empty = 0 AND
          (record_group = 'crm.independentTasks' OR
            (record_group LIKE 'crm.requestExtras.%' AND record_group LIKE '%.tasks'));
      CREATE VIEW comentarios AS
        SELECT record_key AS id, record_group AS origem, position, payload_json
        FROM crm_records WHERE is_empty = 0 AND
          (record_group LIKE 'crm.taskComments.%' OR
            (record_group LIKE 'crm.requestExtras.%' AND record_group LIKE '%.comments'));
      CREATE VIEW anexos AS
        SELECT record_key AS id, record_group AS origem, position, payload_json
        FROM crm_records WHERE is_empty = 0 AND
          (record_group LIKE 'crm.taskAttachments.%' OR
            (record_group LIKE 'crm.requestExtras.%' AND record_group LIKE '%.attachments'));
      CREATE VIEW usuarios AS
        SELECT id, json_extract(json, '$.name') AS nome,
          json_extract(json, '$.email') AS email, json AS payload_json
        FROM documents WHERE collection = 'teamAccess';
    `);
    database.close();
    database = undefined;
    return await readFile(path);
  } finally {
    try {
      database?.close();
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  }
}
