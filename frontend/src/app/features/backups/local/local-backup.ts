import type {
  BackupChunkRequest,
  BackupCredentials,
  BackupFile,
  LocalBackupOperations,
  LocalBackupSession,
} from '../../../domain/contracts/local-backup';
import { Sha256 } from './sha256';

export interface LocalBackupIdentity {
  readonly id: string;
  readonly secret: string;
  readonly name: string;
}

export interface LocalBackupProgress {
  readonly message: string;
  readonly completedBytes: number;
  readonly totalBytes: number;
  readonly completedFiles: number;
  readonly totalFiles: number;
}

export interface LocalBackupTransport {
  loadLocalBackupFiles(
    input: Parameters<LocalBackupOperations['loadLocalBackupFiles']>[0],
  ): Promise<readonly BackupFile[]>;
  loadLocalBackupChunk(
    input: BackupChunkRequest,
  ): Promise<{ readonly base64: string; readonly size: number }>;
}

interface WritableFile {
  write(data: Uint8Array<ArrayBuffer> | string): Promise<void>;
  close(): Promise<void>;
  abort(): Promise<void>;
}
interface LocalFileHandle {
  getFile(): Promise<File>;
  createWritable(): Promise<WritableFile>;
}
interface LocalDirectoryHandle {
  readonly name: string;
  getDirectoryHandle(name: string, options?: { create: boolean }): Promise<LocalDirectoryHandle>;
  getFileHandle(name: string, options?: { create: boolean }): Promise<LocalFileHandle>;
  queryPermission(options: { mode: 'readwrite' }): Promise<PermissionState>;
  requestPermission(options: { mode: 'readwrite' }): Promise<PermissionState>;
}
interface DirectoryRecord {
  readonly deviceId: string;
  readonly handle: LocalDirectoryHandle;
}
interface CryptoHeader {
  readonly format: 'gabinete-crm-local';
  readonly version: 1;
  readonly deviceId: string;
  readonly kdf: {
    readonly name: 'PBKDF2';
    readonly hash: 'SHA-256';
    readonly iterations: number;
    readonly salt: string;
  };
  readonly verifier: { readonly iv: string; readonly ciphertext: string };
}
interface SavedEntry {
  readonly id: string;
  readonly name: string;
  readonly mimeType: string;
  readonly size: number;
  readonly sha256: string;
  readonly path: string;
}
interface LocalManifest {
  readonly format: 'gabinete-crm-local';
  readonly version: 1;
  readonly session: LocalBackupSession;
  readonly artifacts: readonly SavedEntry[];
  readonly files: readonly SavedEntry[];
}

const encoder = new TextEncoder();
const decoder = new TextDecoder();
const magic = encoder.encode('GCRMENC1\n');
const verifierText = encoder.encode('gabinete-crm-local:passphrase:1');
const chunkLimit = 4 * 1024 * 1024;
const databaseName = 'gabinete-crm-local-backup';
const runningDevices = new Set<string>();

export function localBackupSupported(): boolean {
  return (
    typeof window !== 'undefined' &&
    window.isSecureContext &&
    'showDirectoryPicker' in window &&
    typeof indexedDB !== 'undefined' &&
    !!crypto.subtle
  );
}

export function createLocalBackupIdentity(name: string): LocalBackupIdentity {
  return {
    id: crypto.randomUUID(),
    secret: Array.from(crypto.getRandomValues(new Uint8Array(32)), (value) =>
      value.toString(16).padStart(2, '0'),
    ).join(''),
    name: name.trim(),
  };
}

export async function loadLocalBackupIdentity(): Promise<LocalBackupIdentity | null> {
  return (await stored<LocalBackupIdentity>('identity')) ?? null;
}

export async function saveLocalBackupIdentity(identity: LocalBackupIdentity): Promise<void> {
  await store('identity', identity);
}

/** Call directly from the click handler, before network or unrelated asynchronous work. */
export async function selectBackupDirectory(deviceId: string): Promise<string> {
  if (!localBackupSupported())
    throw new Error('Use o Chrome ou Edge no computador para selecionar a pasta do backup.');
  const picker = (
    window as unknown as {
      showDirectoryPicker(options: {
        id: string;
        mode: 'readwrite';
      }): Promise<LocalDirectoryHandle>;
    }
  ).showDirectoryPicker;
  const handle = await picker.call(window, { id: 'gabinete-crm-backup', mode: 'readwrite' });
  const marker = await readOptionalJson<CryptoHeader>(handle, 'backup.json');
  if (marker && marker.deviceId !== deviceId)
    throw new Error(
      'Essa pasta pertence a outro cadastro de máquina. Selecione uma nova pasta para esta máquina.',
    );
  await store('directory', { deviceId, handle } satisfies DirectoryRecord);
  return handle.name;
}

/** A renewed browser permission, when required, must also originate in a click. */
export async function authorizeBackupDirectory(deviceId: string): Promise<void> {
  const directory = await directoryFor(deviceId);
  if ((await directory.queryPermission({ mode: 'readwrite' })) === 'granted') return;
  if ((await directory.requestPermission({ mode: 'readwrite' })) !== 'granted')
    throw new Error('Autorize o acesso à pasta para atualizar o backup.');
}

export async function hasBackupDirectory(deviceId: string): Promise<boolean> {
  const record = await stored<DirectoryRecord>('directory');
  return !!record && record.deviceId === deviceId;
}

/** Check the password locally before asking the server to prepare a new snapshot. */
export async function validateBackupPassphrase(
  deviceId: string,
  passphrase: string,
): Promise<void> {
  if (passphrase.length < 12)
    throw new Error('Use uma senha de backup com pelo menos 12 caracteres.');
  const directory = await directoryFor(deviceId);
  if ((await directory.queryPermission({ mode: 'readwrite' })) !== 'granted')
    throw new Error('Permita novamente o acesso à pasta antes de iniciar.');
  await openEncryption(directory, deviceId, passphrase);
}

export async function runLocalBackup(
  session: LocalBackupSession,
  credentials: BackupCredentials,
  passphrase: string,
  full: boolean,
  progress: (value: LocalBackupProgress) => void,
  transport: LocalBackupTransport,
  signal?: AbortSignal,
): Promise<{
  readonly manifestHash: string;
  readonly fileCount: number;
  readonly totalBytes: number;
}> {
  const execute = async () => {
    if (runningDevices.has(credentials.deviceId))
      throw new Error('Já existe um backup em andamento nesta máquina.');
    runningDevices.add(credentials.deviceId);
    try {
      return await writeBackup(session, credentials, passphrase, full, progress, transport, signal);
    } finally {
      runningDevices.delete(credentials.deviceId);
    }
  };
  if (typeof navigator.locks?.request === 'function')
    return navigator.locks.request(
      `gabinete-crm-backup:${credentials.deviceId}`,
      { ifAvailable: true },
      (lock) => {
        if (!lock) throw new Error('Já existe um backup em andamento em outra aba.');
        return execute();
      },
    );
  return execute();
}

async function writeBackup(
  session: LocalBackupSession,
  credentials: BackupCredentials,
  passphrase: string,
  full: boolean,
  progress: (value: LocalBackupProgress) => void,
  transport: LocalBackupTransport,
  signal?: AbortSignal,
): Promise<{
  readonly manifestHash: string;
  readonly fileCount: number;
  readonly totalBytes: number;
}> {
  if (passphrase.length < 12)
    throw new Error('Use uma senha de backup com pelo menos 12 caracteres.');
  const directory = await directoryFor(credentials.deviceId);
  if ((await directory.queryPermission({ mode: 'readwrite' })) !== 'granted')
    throw new Error('Permita novamente o acesso à pasta antes de iniciar.');
  signal?.throwIfAborted();
  const key = await openEncryption(directory, credentials.deviceId, passphrase);
  let completedBytes = 0;
  let completedFiles = 0;
  const report = (message: string) =>
    progress({
      message,
      completedBytes,
      totalBytes: session.totalBytes,
      completedFiles,
      totalFiles: session.fileCount,
    });
  const files: SavedEntry[] = [];
  const artifacts: SavedEntry[] = [];
  const generation = `snapshots/${safeComponent(session.jobId)}`;
  report('Preparando a cópia local…');
  // Place the recovery tool first: no completed package depends on the hosted application.
  const recovery = await fetch(new URL('backup-restore/index.html', document.baseURI), {
    cache: 'no-cache',
    signal,
  });
  if (!recovery.ok)
    throw new Error('Não foi possível salvar a ferramenta de recuperação. Tente novamente.');
  await writePlain(directory, 'RECUPERAR.html', await recovery.text());
  const instructions = await fetch(new URL('backup-restore/FORMATO.md', document.baseURI), {
    cache: 'no-cache',
    signal,
  });
  if (!instructions.ok)
    throw new Error('Não foi possível salvar as instruções de recuperação. Tente novamente.');
  await writePlain(directory, 'LEIA-ME.md', await instructions.text());
  for (const artifact of session.artifacts) {
    signal?.throwIfAborted();
    report(`Copiando ${artifact.name}…`);
    const path = `${generation}/${safeComponent(artifact.name)}.enc`;
    const entry = await downloadEncrypted(
      directory,
      key,
      path,
      {
        ...credentials,
        jobId: session.jobId,
        artifact: artifact.name,
        fileId: null,
        page: 0,
        offset: 0,
      },
      artifact.size,
      artifact.sha256,
      transport,
      (count) => {
        completedBytes += count;
        report(`Copiando ${artifact.name}…`);
      },
      signal,
    );
    artifacts.push({
      ...entry,
      id: artifact.name,
      name: artifact.name,
      mimeType: 'application/octet-stream',
    });
  }
  for (let page = 0; page < session.pageCount; page++) {
    signal?.throwIfAborted();
    const inventory = await transport.loadLocalBackupFiles({
      ...credentials,
      jobId: session.jobId,
      page,
    });
    for (const file of inventory) {
      signal?.throwIfAborted();
      report(`Conferindo ${file.name}…`);
      let entry: SavedEntry | null = null;
      const indexPath = `indices/${safeComponent(file.id)}.enc`;
      if (!full) {
        try {
          const existing = await readEncryptedJson<SavedEntry>(directory, key, indexPath);
          if (
            existing.id === file.id &&
            existing.size === file.size &&
            (!file.sha256 || existing.sha256 === file.sha256)
          ) {
            await verifyEncrypted(directory, key, existing, signal);
            entry = { ...existing, name: file.name, mimeType: file.mimeType };
            completedBytes += file.size;
          }
        } catch (error) {
          if (signal?.aborted) throw error;
          // A missing or damaged local file is transported again; the previous snapshot remains untouched.
        }
      }
      if (!entry) {
        report(`Copiando ${file.name}…`);
        const path = `files/${safeComponent(file.id)}/${crypto.randomUUID()}.enc`;
        const saved = await downloadEncrypted(
          directory,
          key,
          path,
          {
            ...credentials,
            jobId: session.jobId,
            artifact: null,
            fileId: file.id,
            page,
            offset: 0,
          },
          file.size,
          file.sha256,
          transport,
          (count) => {
            completedBytes += count;
            report(`Copiando ${file.name}…`);
          },
          signal,
        );
        entry = { ...saved, id: file.id, name: file.name, mimeType: file.mimeType };
        await writeEncryptedJson(directory, key, indexPath, entry);
      }
      files.push(entry);
      completedFiles++;
      report(`Arquivos preservados: ${completedFiles} de ${session.fileCount}`);
    }
  }
  if (files.length !== session.fileCount || completedBytes !== session.totalBytes)
    throw new Error(
      'O inventário da cópia está incompleto. A última cópia concluída foi preservada.',
    );
  signal?.throwIfAborted();
  const manifest: LocalManifest = {
    format: 'gabinete-crm-local',
    version: 1,
    session,
    artifacts,
    files,
  };
  const text = JSON.stringify(manifest);
  const manifestHash = digest(encoder.encode(text));
  const manifestPath = `${generation}/manifest.json.enc`;
  await writeEncryptedJson(directory, key, manifestPath, manifest);
  const savedManifest = await readEncryptedJson<LocalManifest>(directory, key, manifestPath);
  if (digest(encoder.encode(JSON.stringify(savedManifest))) !== manifestHash)
    throw new Error('Não foi possível confirmar a gravação do manifesto local.');
  signal?.throwIfAborted();
  // This pointer is the commit marker. Previous generations and immutable file blobs are retained.
  await writePlain(
    directory,
    'current.json',
    JSON.stringify(
      {
        format: 'gabinete-crm-local',
        version: 1,
        generation: session.jobId,
        manifestPath,
        manifestHash,
        completedAt: new Date().toISOString(),
      },
      null,
      2,
    ),
  );
  report('Cópia gravada. Confirmando o registro da máquina…');
  return { manifestHash, fileCount: files.length, totalBytes: completedBytes };
}

async function downloadEncrypted(
  directory: LocalDirectoryHandle,
  key: CryptoKey,
  path: string,
  request: BackupChunkRequest,
  size: number,
  expectedHash: string | null,
  transport: LocalBackupTransport,
  transferred: (count: number) => void,
  signal?: AbortSignal,
): Promise<Pick<SavedEntry, 'path' | 'sha256' | 'size'>> {
  const output = await (await fileAt(directory, path, true)).createWritable();
  const hash = new Sha256();
  let offset = 0;
  let frame = 0;
  try {
    await output.write(magic);
    do {
      signal?.throwIfAborted();
      const chunk = await transport.loadLocalBackupChunk({ ...request, offset });
      const bytes = fromBase64(chunk.base64);
      if (
        chunk.size !== size ||
        bytes.length > chunkLimit ||
        bytes.length > size - offset ||
        (!bytes.length && offset < size)
      )
        throw new Error('O arquivo recebido está incompleto ou foi alterado.');
      hash.update(bytes);
      await writeFrame(output, key, path, frame++, bytes);
      offset += bytes.length;
      transferred(bytes.length);
    } while (offset < size);
    const sha256 = hash.hex();
    if (expectedHash && sha256 !== expectedHash)
      throw new Error('A integridade do arquivo recebido não confere.');
    await output.close();
    const saved = { path, sha256, size };
    await verifyEncrypted(directory, key, saved, signal);
    return saved;
  } catch (error) {
    await output.abort().catch(() => undefined);
    throw error;
  }
}

async function openEncryption(
  directory: LocalDirectoryHandle,
  deviceId: string,
  passphrase: string,
): Promise<CryptoKey> {
  let header = await readOptionalJson<CryptoHeader>(directory, 'backup.json');
  if (
    header &&
    (header.format !== 'gabinete-crm-local' ||
      header.version !== 1 ||
      header.deviceId !== deviceId ||
      header.kdf?.name !== 'PBKDF2' ||
      header.kdf?.hash !== 'SHA-256' ||
      header.kdf.iterations < 210_000 ||
      header.kdf.iterations > 2_000_000)
  )
    throw new Error('Pasta de backup incompatível com esta máquina.');
  const salt = header ? fromBase64(header.kdf.salt) : crypto.getRandomValues(new Uint8Array(32));
  const iterations = header?.kdf.iterations ?? 310_000;
  const material = await crypto.subtle.importKey(
    'raw',
    encoder.encode(passphrase),
    'PBKDF2',
    false,
    ['deriveKey'],
  );
  const key = await crypto.subtle.deriveKey(
    { name: 'PBKDF2', hash: 'SHA-256', salt, iterations },
    material,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  );
  if (header) {
    try {
      const value = await crypto.subtle.decrypt(
        {
          name: 'AES-GCM',
          iv: fromBase64(header.verifier.iv),
          additionalData: encoder.encode('gabinete-crm-local:verifier:1'),
        },
        key,
        fromBase64(header.verifier.ciphertext),
      );
      if (decoder.decode(value) !== decoder.decode(verifierText)) throw new Error('invalid');
    } catch {
      throw new Error('Senha do backup incorreta. Nenhuma cópia existente foi substituída.');
    }
  } else {
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const ciphertext = await crypto.subtle.encrypt(
      { name: 'AES-GCM', iv, additionalData: encoder.encode('gabinete-crm-local:verifier:1') },
      key,
      verifierText,
    );
    header = {
      format: 'gabinete-crm-local',
      version: 1,
      deviceId,
      kdf: { name: 'PBKDF2', hash: 'SHA-256', iterations, salt: toBase64(salt) },
      verifier: { iv: toBase64(iv), ciphertext: toBase64(new Uint8Array(ciphertext)) },
    };
    await writePlain(directory, 'backup.json', JSON.stringify(header, null, 2));
  }
  return key;
}

async function verifyEncrypted(
  directory: LocalDirectoryHandle,
  key: CryptoKey,
  entry: Pick<SavedEntry, 'path' | 'size' | 'sha256'>,
  signal?: AbortSignal,
): Promise<void> {
  const hash = new Sha256();
  let size = 0;
  await decryptFrames(
    directory,
    key,
    entry.path,
    (value) => {
      hash.update(value);
      size += value.length;
    },
    signal,
  );
  if (size !== entry.size || hash.hex() !== entry.sha256)
    throw new Error('Arquivo local ausente ou danificado.');
}

async function writeEncryptedJson(
  directory: LocalDirectoryHandle,
  key: CryptoKey,
  path: string,
  value: unknown,
): Promise<void> {
  const bytes = encoder.encode(JSON.stringify(value));
  const output = await (await fileAt(directory, path, true)).createWritable();
  try {
    await output.write(magic);
    for (
      let offset = 0, frame = 0;
      offset < bytes.length || frame === 0;
      offset += chunkLimit, frame++
    )
      await writeFrame(output, key, path, frame, bytes.slice(offset, offset + chunkLimit));
    await output.close();
  } catch (error) {
    await output.abort().catch(() => undefined);
    throw error;
  }
}

async function readEncryptedJson<T>(
  directory: LocalDirectoryHandle,
  key: CryptoKey,
  path: string,
): Promise<T> {
  const chunks: Uint8Array[] = [];
  await decryptFrames(directory, key, path, (value) => {
    chunks.push(value);
  });
  const blob = new Blob(chunks.map((value) => value.slice().buffer));
  return JSON.parse(await blob.text()) as T;
}

async function writeFrame(
  output: WritableFile,
  key: CryptoKey,
  path: string,
  index: number,
  bytes: Uint8Array<ArrayBuffer>,
): Promise<void> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ciphertext = await crypto.subtle.encrypt(
    {
      name: 'AES-GCM',
      iv,
      additionalData: encoder.encode(`gabinete-crm-local:1:${path}:${index}`),
    },
    key,
    bytes,
  );
  const length = new Uint8Array(4);
  new DataView(length.buffer).setUint32(0, 12 + ciphertext.byteLength);
  await output.write(length);
  await output.write(iv);
  await output.write(new Uint8Array(ciphertext));
}

async function decryptFrames(
  directory: LocalDirectoryHandle,
  key: CryptoKey,
  path: string,
  consume: (bytes: Uint8Array<ArrayBuffer>) => void | Promise<void>,
  signal?: AbortSignal,
): Promise<void> {
  const file = await (await fileAt(directory, path, false)).getFile();
  if ((await file.slice(0, magic.length).text()) !== decoder.decode(magic))
    throw new Error('Formato de arquivo inválido.');
  let offset = magic.length;
  let frame = 0;
  while (offset < file.size) {
    signal?.throwIfAborted();
    const header = await file.slice(offset, offset + 4).arrayBuffer();
    if (header.byteLength !== 4) throw new Error('Arquivo incompleto.');
    const length = new DataView(header).getUint32(0);
    offset += 4;
    if (length < 28 || length > chunkLimit + 28 || offset + length > file.size)
      throw new Error('Arquivo incompleto.');
    const bytes = new Uint8Array(await file.slice(offset, offset + length).arrayBuffer());
    const plaintext = await crypto.subtle.decrypt(
      {
        name: 'AES-GCM',
        iv: bytes.slice(0, 12),
        additionalData: encoder.encode(`gabinete-crm-local:1:${path}:${frame++}`),
      },
      key,
      bytes.slice(12),
    );
    await consume(new Uint8Array(plaintext));
    offset += length;
  }
  if (frame === 0) throw new Error('Arquivo incompleto.');
}

async function directoryFor(deviceId: string): Promise<LocalDirectoryHandle> {
  const record = await stored<DirectoryRecord>('directory');
  if (!record || record.deviceId !== deviceId)
    throw new Error('Selecione a pasta de backup desta máquina.');
  return record.handle;
}

async function fileAt(
  directory: LocalDirectoryHandle,
  path: string,
  create: boolean,
): Promise<LocalFileHandle> {
  const parts = path.split('/').map(safeComponent);
  const filename = parts.pop()!;
  let parent = directory;
  for (const part of parts) parent = await parent.getDirectoryHandle(part, { create });
  return parent.getFileHandle(filename, { create });
}

function safeComponent(value: string): string {
  if (!value || value === '.' || value === '..' || /[\\/\u0000-\u001f]/u.test(value))
    throw new Error('Caminho de backup inválido.');
  return value;
}

async function writePlain(
  directory: LocalDirectoryHandle,
  path: string,
  text: string,
): Promise<void> {
  const stream = await (await fileAt(directory, path, true)).createWritable();
  try {
    await stream.write(text);
    await stream.close();
  } catch (error) {
    await stream.abort().catch(() => undefined);
    throw error;
  }
}

async function readOptionalJson<T>(
  directory: LocalDirectoryHandle,
  path: string,
): Promise<T | null> {
  try {
    return JSON.parse(await (await (await fileAt(directory, path, false)).getFile()).text()) as T;
  } catch (error) {
    if (error instanceof DOMException && error.name === 'NotFoundError') return null;
    throw error;
  }
}

function digest(bytes: Uint8Array): string {
  const hash = new Sha256();
  hash.update(bytes);
  return hash.hex();
}
function fromBase64(value: string): Uint8Array<ArrayBuffer> {
  return Uint8Array.from(atob(value), (character) => character.charCodeAt(0));
}
function toBase64(value: Uint8Array): string {
  let text = '';
  for (const byte of value) text += String.fromCharCode(byte);
  return btoa(text);
}

async function storageDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(databaseName, 1);
    request.onupgradeneeded = () => request.result.createObjectStore('settings');
    request.onsuccess = () => resolve(request.result);
    request.onerror = () =>
      reject(new Error('O navegador não permitiu guardar a configuração local do backup.'));
  });
}
async function stored<T>(key: string): Promise<T | undefined> {
  const database = await storageDatabase();
  try {
    return await new Promise((resolve, reject) => {
      const transaction = database.transaction('settings', 'readonly');
      const request = transaction.objectStore('settings').get(key);
      request.onsuccess = () => resolve(request.result as T | undefined);
      request.onerror = () => reject(request.error);
    });
  } finally {
    database.close();
  }
}
async function store(key: string, value: unknown): Promise<void> {
  const database = await storageDatabase();
  try {
    await new Promise<void>((resolve, reject) => {
      const transaction = database.transaction('settings', 'readwrite');
      transaction.objectStore('settings').put(value, key);
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(transaction.error);
      transaction.onabort = () => reject(transaction.error);
    });
  } finally {
    database.close();
  }
}
