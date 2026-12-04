import { createHash, timingSafeEqual } from 'node:crypto';
import type {
  BackupArtifact, BackupChunkRequest, BackupCredentials, BackupDevice, BackupFile,
  BackupManagement, BackupVersion, LocalBackupOperations, LocalBackupSession,
} from '../../../src/app/domain/contracts/local-backup';
import type { DatabaseReader, DocumentDatabase } from '../ports/document-database';
import type { FileStorage } from '../ports/file-storage';
import { type MemberAccess, type RequestContext, validateAccess } from './access';
import { appendAudit, auditEntry, canManageUsers } from './security';
import { ApplicationError } from './error';
import { exportBackup, type PortableBackup } from './backup';
import { createSqliteBackup } from './backup-sqlite';
import type { StoredFile } from './files';

const DAY = 86_400_000;
const CHUNK_SIZE = 4 * 1024 * 1024;
const PAGE_SIZE = 100;
const uuidPattern = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/u;
const hashPattern = /^[a-f0-9]{64}$/u;
const digest = (data: string | Uint8Array): string => createHash('sha256').update(data).digest('hex');

interface DeviceRecord extends BackupDevice {
  readonly secretHash: string;
  readonly createdBy: string;
}
interface BackupJob {
  readonly actorId: string;
  readonly deviceId: string;
  readonly createdAt: string;
  readonly expiresAt: string;
  readonly status: 'preparing' | 'ready' | 'complete' | 'failed';
  readonly pageCount: number;
  readonly session: LocalBackupSession | null;
  readonly manifestHash: string | null;
}
interface PreparationLease {
  readonly jobId: string;
  readonly expiresAt: string;
}

/** Only this API service can export a complete workspace to an enrolled admin installation. */
export class LocalBackups {
  constructor(private readonly database: DocumentDatabase, private readonly storage: FileStorage) {}

  async loadBackupManagement(context: RequestContext): Promise<BackupManagement> {
    const read = async (reader: DatabaseReader): Promise<BackupManagement> => {
      await requireAdministrator(reader, context);
      const devices = (await reader.find<DeviceRecord>('crmBackupDevices'))
        .map(({ value }) => publicDevice(value))
        .sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'));
      const lastCompletedAt = devices.filter((item) => !item.revokedAt)
        .map((item) => item.lastCompletedAt).filter((value): value is string => !!value)
        .sort().at(-1) ?? null;
      return {
        version: await currentVersion(reader), devices, lastCompletedAt,
        overdue: !lastCompletedAt || Date.now() - Date.parse(lastCompletedAt) > 7 * DAY,
      };
    };
    return this.database.readSnapshot ? this.database.readSnapshot(read) : read(this.database);
  }

  async registerBackupDevice(
    context: RequestContext,
    input: Parameters<LocalBackupOperations['registerBackupDevice']>[0],
  ): Promise<BackupDevice> {
    validateCredentials({ deviceId: input.id, secret: input.secret });
    const name = input.name.trim();
    if (!name || name.length > 80)
      throw new ApplicationError(400, 'INVALID_DEVICE_NAME', 'Informe um nome para a máquina de até 80 caracteres.');
    return this.database.atomic(async (transaction) => {
      await requireAdministrator(transaction, context);
      const previous = await transaction.get<DeviceRecord>('crmBackupDevices', input.id);
      if (previous) {
        verifyDevice(previous, input.secret);
        return publicDevice(previous);
      }
      const record: DeviceRecord = {
        id: input.id, name, secretHash: digest(input.secret), createdBy: context.identity.id,
        createdAt: new Date().toISOString(), revokedAt: null, lastStartedAt: null,
        lastCompletedAt: null, version: null, manifestHash: null, fileCount: 0, totalBytes: 0,
      };
      transaction.put('crmBackupDevices', input.id, record);
      appendAudit(transaction, auditEntry(context, 'registerBackupDevice', 'committed', { count: 1 }));
      return publicDevice(record);
    });
  }

  async revokeBackupDevice(context: RequestContext, id: string): Promise<void> {
    if (!uuidPattern.test(id)) throw invalidBackup();
    await this.database.atomic(async (transaction) => {
      await requireAdministrator(transaction, context);
      const previous = await transaction.get<DeviceRecord>('crmBackupDevices', id);
      if (!previous || previous.revokedAt) return;
      transaction.put('crmBackupDevices', id, { ...previous, revokedAt: new Date().toISOString() });
      appendAudit(transaction, auditEntry(context, 'revokeBackupDevice', 'committed', { count: 1 }));
    });
  }

  async prepareLocalBackup(
    context: RequestContext, input: BackupCredentials, requestId: string,
  ): Promise<LocalBackupSession> {
    validateCredentials(input);
    const jobId = `backup-${digest(`${context.identity.id}:${requestId}`).slice(0, 40)}`;
    const createdAt = new Date().toISOString();
    const expiresAt = new Date(Date.now() + DAY).toISOString();
    const previous = await this.database.atomic(async (transaction) => {
      const device = await requireDevice(transaction, context, input);
      const existing = await transaction.get<BackupJob>('crmBackupJobs', jobId);
      if (existing) {
        checkJob(existing, context, input);
        if (existing.session && ['ready', 'complete'].includes(existing.status)) return existing.session;
        throw new ApplicationError(409, 'BACKUP_PREPARING', 'A preparação desta cópia ainda não foi concluída. Tente novamente.');
      }
      // A full JSON/SQLite export is memory intensive; the lease covers all admins and instances.
      const lease = await transaction.get<PreparationLease>('crmBackupMeta', 'preparation');
      if (lease && lease.expiresAt > new Date().toISOString())
        throw new ApplicationError(409, 'BACKUP_BUSY', 'Outra cópia está sendo preparada. Aguarde um momento e tente novamente.');
      transaction.put<PreparationLease>('crmBackupMeta', 'preparation', {
        jobId, expiresAt: new Date(Date.now() + 90_000).toISOString(),
      });
      transaction.put<BackupJob>('crmBackupJobs', jobId, {
        actorId: context.identity.id, deviceId: input.deviceId, createdAt, expiresAt,
        status: 'preparing', pageCount: 0, session: null, manifestHash: null,
      });
      transaction.put('crmBackupDevices', device.id, { ...device, lastStartedAt: createdAt });
      appendAudit(transaction, auditEntry(context, 'prepareLocalBackup', 'committed', { count: 1 }));
      return null;
    });
    if (previous) return previous;
    try {
      const backup = await exportBackup(this.database, (reader) => requireDevice(reader, context, input).then(() => undefined));
      const inventory = fileInventory(backup);
      const pageCount = Math.ceil(inventory.length / PAGE_SIZE);
      await this.updateJob(context, input, jobId, (job) => ({ ...job, pageCount }));
      const artifacts: BackupArtifact[] = [];
      const data = Buffer.from(JSON.stringify(backup));
      // The HTTP flow is deliberately bounded; the local ADC CLI remains available for bigger databases.
      if (data.length > 64 * 1024 * 1024)
        throw new ApplicationError(413, 'BACKUP_TOO_LARGE', 'Este banco exige o exportador administrativo local. A cópia anterior foi preservada.');
      await this.writeArtifact(jobId, 'dados.json', data, 'application/json', artifacts);
      await this.writeArtifact(jobId, 'crm.sqlite', await createSqliteBackup(backup), 'application/vnd.sqlite3', artifacts);
      for (let page = 0; page < pageCount; page++)
        await this.storage.write(inventoryPath(jobId, page), Buffer.from(JSON.stringify(inventory.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE))), 'application/json');
      const session: LocalBackupSession = {
        jobId, createdAt: backup.createdAt, expiresAt, version: snapshotVersion(backup),
        snapshotHash: backup.sha256, artifacts, fileCount: inventory.length, pageCount,
        totalBytes: inventory.reduce((sum, file) => sum + file.size, 0) + artifacts.reduce((sum, artifact) => sum + artifact.size, 0),
      };
      await this.updateJob(context, input, jobId, (job) => ({ ...job, status: 'ready', session }));
      return session;
    } catch (error) {
      // Cleanup is independent of the user's session and also covers termination by the function timeout.
      await this.database.atomic(async (transaction) => {
        const job = await transaction.get<BackupJob>('crmBackupJobs', jobId);
        if (job?.status === 'preparing') transaction.put('crmBackupJobs', jobId, { ...job, status: 'failed' });
      }).catch(() => undefined);
      throw error;
    } finally {
      // Releasing our own lease is housekeeping, independent of a session revoked during export.
      // A timeout can terminate this process; the 90s deadline then releases the slot automatically.
      await this.database.atomic(async (transaction) => {
        const lease = await transaction.get<PreparationLease>('crmBackupMeta', 'preparation');
        if (lease?.jobId === jobId) transaction.remove('crmBackupMeta', 'preparation');
      }).catch(() => undefined);
    }
  }

  async loadLocalBackupFiles(
    context: RequestContext,
    input: Parameters<LocalBackupOperations['loadLocalBackupFiles']>[0],
  ): Promise<readonly BackupFile[]> {
    const job = await this.authorizedJob(context, input);
    return this.readInventory(job, input.jobId, input.page);
  }

  async loadLocalBackupChunk(context: RequestContext, input: BackupChunkRequest): Promise<{ base64: string; size: number }> {
    const job = await this.authorizedJob(context, input);
    if (!Number.isSafeInteger(input.offset) || input.offset < 0 || (!!input.artifact === !!input.fileId)) throw invalidBackup();
    let path: string;
    let size: number;
    if (input.artifact) {
      const artifact = job.session!.artifacts.find((item) => item.name === input.artifact);
      if (!artifact) throw invalidBackup();
      path = artifactPath(input.jobId, artifact.name);
      size = artifact.size;
    } else {
      const page = await this.readInventory(job, input.jobId, input.page);
      const file = page.find((item) => item.id === input.fileId);
      if (!file) throw invalidBackup();
      path = `crm/${file.id}`;
      size = file.size;
    }
    if (input.offset > size) throw invalidBackup();
    const bytes = input.offset === size ? new Uint8Array() : await this.storage.readBytes(path, input.offset, Math.min(CHUNK_SIZE, size - input.offset));
    if (bytes.length !== Math.min(CHUNK_SIZE, size - input.offset))
      throw new ApplicationError(409, 'BACKUP_FILE_CHANGED', 'Um arquivo não pôde ser copiado por inteiro. A cópia anterior foi preservada.');
    await requireDevice(this.database, context, input);
    return { base64: Buffer.from(bytes).toString('base64'), size };
  }

  async completeLocalBackup(
    context: RequestContext,
    input: Parameters<LocalBackupOperations['completeLocalBackup']>[0],
  ): Promise<BackupDevice> {
    validateCredentials(input);
    if (!/^backup-[a-f0-9]{40}$/u.test(input.jobId) || !hashPattern.test(input.manifestHash) || !hashPattern.test(input.snapshotHash)) throw invalidBackup();
    return this.database.atomic(async (transaction) => {
      const device = await requireDevice(transaction, context, input);
      const job = await transaction.get<BackupJob>('crmBackupJobs', input.jobId);
      if (!job) throw invalidBackup();
      checkJob(job, context, input);
      if (!job.session || !['ready', 'complete'].includes(job.status)) throw invalidBackup();
      if (job.session.snapshotHash !== input.snapshotHash || job.session.fileCount !== input.fileCount || job.session.totalBytes !== input.totalBytes)
        throw new ApplicationError(409, 'BACKUP_INCOMPLETE', 'Os dados e arquivos precisam estar completos antes de confirmar a cópia.');
      if (job.status === 'complete') {
        if (job.manifestHash !== input.manifestHash) throw invalidBackup();
        return publicDevice(device);
      }
      const now = new Date().toISOString();
      const previousJobIsNewer = !!device.lastCompletedAt && !!device.version &&
        (device.version.epoch === job.session.version.epoch &&
          (device.version.revision > job.session.version.revision ||
            (device.version.revision === job.session.version.revision && device.version.accessRevision > job.session.version.accessRevision)));
      const updated: DeviceRecord = previousJobIsNewer ? device : {
        ...device, lastCompletedAt: now, version: job.session.version, manifestHash: input.manifestHash,
        fileCount: input.fileCount, totalBytes: input.totalBytes,
      };
      transaction.put('crmBackupDevices', device.id, updated);
      transaction.put('crmBackupJobs', input.jobId, { ...job, status: 'complete', manifestHash: input.manifestHash });
      appendAudit(transaction, auditEntry(context, 'completeLocalBackup', 'committed', { count: input.fileCount, revision: job.session.version.revision }));
      return publicDevice(updated);
    });
  }

  private async authorizedJob(context: RequestContext, input: BackupCredentials & { readonly jobId: string }): Promise<BackupJob> {
    validateCredentials(input);
    if (!/^backup-[a-f0-9]{40}$/u.test(input.jobId)) throw invalidBackup();
    return this.database.atomic(async (transaction) => {
      await requireDevice(transaction, context, input);
      const job = await transaction.get<BackupJob>('crmBackupJobs', input.jobId);
      if (!job) throw invalidBackup();
      checkJob(job, context, input);
      if (!job.session || !['ready', 'complete'].includes(job.status)) throw invalidBackup();
      return job;
    });
  }

  private async readInventory(job: BackupJob, jobId: string, page: number): Promise<readonly BackupFile[]> {
    if (!Number.isSafeInteger(page) || page < 0 || page >= job.pageCount) throw invalidBackup();
    // Bounded inventory chunks contain metadata only, never credentials or signed URLs.
    return JSON.parse(Buffer.from(await this.storage.readBytes(inventoryPath(jobId, page), 0, 256 * 1024)).toString('utf8')) as BackupFile[];
  }

  private async updateJob(context: RequestContext, input: BackupCredentials, jobId: string, update: (job: BackupJob) => BackupJob): Promise<void> {
    await this.database.atomic(async (transaction) => {
      await requireDevice(transaction, context, input);
      const job = await transaction.get<BackupJob>('crmBackupJobs', jobId);
      if (!job) throw invalidBackup();
      checkJob(job, context, input);
      transaction.put('crmBackupJobs', jobId, update(job));
    });
  }

  private async writeArtifact(jobId: string, name: string, bytes: Uint8Array, mime: string, artifacts: BackupArtifact[]): Promise<void> {
    await this.storage.write(artifactPath(jobId, name), bytes, mime);
    artifacts.push({ name, size: bytes.length, sha256: digest(bytes) });
  }
}

async function requireAdministrator(reader: DatabaseReader, context: RequestContext): Promise<void> {
  const member = await reader.get<MemberAccess>('teamAccess', context.identity.id);
  validateAccess(context.identity, member);
  if (!member || !canManageUsers(member))
    throw new ApplicationError(403, 'BACKUP_ACCESS_DENIED', 'Somente administradores podem gerenciar e executar backups.');
}
async function requireDevice(reader: DatabaseReader, context: RequestContext, input: BackupCredentials): Promise<DeviceRecord> {
  await requireAdministrator(reader, context);
  const device = await reader.get<DeviceRecord>('crmBackupDevices', input.deviceId);
  if (!device) throw invalidBackup();
  verifyDevice(device, input.secret);
  return device;
}
function validateCredentials(input: BackupCredentials): void {
  if (!uuidPattern.test(input.deviceId) || !/^[A-Za-z0-9_-]{32,128}$/u.test(input.secret)) throw invalidBackup();
}
function verifyDevice(device: DeviceRecord, secret: string): void {
  const expected = Buffer.from(device.secretHash, 'hex');
  const provided = Buffer.from(digest(secret), 'hex');
  if (device.revokedAt || expected.length !== provided.length || !timingSafeEqual(expected, provided))
    throw new ApplicationError(403, 'BACKUP_DEVICE_REVOKED', 'Esta máquina não está autorizada para realizar backups. Cadastre uma nova instalação.');
}
function checkJob(job: BackupJob, context: RequestContext, input: BackupCredentials): void {
  if (job.actorId !== context.identity.id || job.deviceId !== input.deviceId) throw invalidBackup();
  if (job.expiresAt <= new Date().toISOString())
    throw new ApplicationError(410, 'BACKUP_EXPIRED', 'A preparação desta cópia expirou. Inicie uma nova atualização.');
}
function publicDevice(record: DeviceRecord): BackupDevice {
  const { secretHash: _secret, createdBy: _actor, ...device } = record;
  return device;
}
async function currentVersion(reader: DatabaseReader): Promise<BackupVersion> {
  const [head, access] = await Promise.all([
    reader.get<{ epoch: string; revision: number }>('crmMeta', 'head'),
    reader.get<{ revision: number }>('crmAccessMeta', 'head'),
  ]);
  return { epoch: head?.epoch ?? 'uninitialized', revision: head?.revision ?? 0, accessRevision: access?.revision ?? 0 };
}
function snapshotVersion(backup: PortableBackup): BackupVersion {
  const head = backup.collections['crmMeta'].find(({ id }) => id === 'head')?.value as { epoch: string; revision: number } | undefined;
  const access = backup.collections['crmAccessMeta'].find(({ id }) => id === 'head')?.value as { revision: number } | undefined;
  return { epoch: head?.epoch ?? 'uninitialized', revision: head?.revision ?? 0, accessRevision: access?.revision ?? 0 };
}
function fileInventory(backup: PortableBackup): BackupFile[] {
  return backup.collections['crmFiles'].flatMap(({ id, value }) => {
    const file = value as StoredFile;
    if (!file.attached || file.deleting) return [];
    if (!uuidPattern.test(id) || file.path !== `crm/${id}` || !Number.isSafeInteger(file.size) || file.size < 1)
      throw new ApplicationError(409, 'BACKUP_INVALID_FILE', 'Há um arquivo com metadados incompatíveis com o backup. A cópia anterior foi preservada.');
    return [{ id, name: file.name, mimeType: file.mimeType, size: file.size, sha256: file.sha256 ?? null }];
  });
}
function artifactPath(jobId: string, name: string): string { return `local-backups/${jobId}/${name}`; }
function inventoryPath(jobId: string, page: number): string { return `local-backups/${jobId}/inventory-${page}.json`; }
function invalidBackup(): ApplicationError { return new ApplicationError(400, 'INVALID_BACKUP', 'A identificação ou os dados desta cópia são inválidos.'); }

/** Called by the existing daily job. Never touches originals under crm/. */
export async function cleanupLocalBackups(database: DocumentDatabase, storage: FileStorage): Promise<void> {
  const now = new Date().toISOString();
  const jobs = await database.find<BackupJob>('crmBackupJobs', {
    filters: [{ field: 'expiresAt', operator: 'at-most', value: now }], limit: 200,
  });
  for (const { id, value: job } of jobs) {
    for (const name of ['dados.json', 'crm.sqlite']) await storage.remove(artifactPath(id, name));
    for (let page = 0; page < job.pageCount; page++) await storage.remove(inventoryPath(id, page));
    await database.atomic(async (transaction) => {
      const current = await transaction.get<BackupJob>('crmBackupJobs', id);
      if (current && current.expiresAt <= now) transaction.remove('crmBackupJobs', id);
    });
  }
}
