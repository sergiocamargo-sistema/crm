import { prepareMediaUpload } from './media-upload';
import type { CommunicationMedia } from '../../../src/app/domain/contracts/communication-templates';
import { createHash, randomUUID } from 'node:crypto';
import type { FileStorage } from '../ports/file-storage';
import type { DocumentDatabase } from '../ports/document-database';
import { validateAccess, type RequestContext, type MemberAccess } from './access';
import { ApplicationError } from './error';
import { verifiedContentType } from './file-content';
import { appendAudit, auditEntry, requirePermission } from './security';
import {
  attachmentType,
  MAX_ATTACHMENT_SIZE,
} from '../../../src/app/features/requests/models/attachment-files';

export interface StoredFile {
  readonly path: string;
  readonly ownerId: string;
  readonly name: string;
  readonly mimeType: string;
  readonly size: number;
  readonly createdAt: string;
  readonly attached: boolean;
  readonly deleting?: boolean;
  readonly draftExpiresAt?: string;
  readonly sha256?: string;
}

export function validateFileUpload(name: string, mime: string, data: Uint8Array): string {
  if (
    !name.trim() ||
    name.length > 255 ||
    /[\u0000-\u001f/\\]/u.test(name) ||
    !attachmentType(name, mime) ||
    !data.length ||
    data.length > MAX_ATTACHMENT_SIZE
  )
    throw new ApplicationError(400, 'INVALID_FILE', 'Escolha um arquivo válido de até 20 MB.');
  return verifiedContentType(name, data);
}

export class FilesService {
  private readonly urls = new Map<string, { url: string; expires: number }>();
  private readonly pendingUrls = new Map<string, Promise<string>>();
  private signing = 0;
  private readonly signingQueue: Array<() => void> = [];

  private async readUrl(id: string): Promise<string> {
    const cached = this.urls.get(id);
    if (cached && cached.expires > Date.now() + 60_000) return cached.url;
    const pending = this.pendingUrls.get(id);
    if (pending) return pending;
    const request = this.signUrl(id).finally(() => this.pendingUrls.delete(id));
    this.pendingUrls.set(id, request);
    return request;
  }

  private async signUrl(id: string): Promise<string> {
    if (this.signing >= 12) await new Promise<void>((resolve) => this.signingQueue.push(resolve));
    else this.signing++;
    try {
      const file = await this.database.get<StoredFile>('crmFiles', id);
      if (!file || file.deleting) return '';
      const expires = Date.now() + (file.mimeType.startsWith('audio/') ? 60 : 10) * 60_000;
      const url = await this.storage.signedReadUrl(file.path, new Date(expires), file.mimeType);
      if (this.urls.size > 1000) this.urls.clear();
      this.urls.set(id, { url, expires });
      return url;
    } finally {
      const next = this.signingQueue.shift();
      if (next) next();
      else this.signing--;
    }
  }

  constructor(
    private readonly database: DocumentDatabase,
    private readonly storage: FileStorage,
  ) {}

  async prepareCommunicationMedia(part: CommunicationMedia): Promise<CommunicationMedia> {
    const reference = part.fileReference || part.url;
    if (!/^crm-file:\/\/[a-f0-9-]{36}$/u.test(reference))
      throw new ApplicationError(
        422,
        'INVALID_FILE',
        'O anexo do comunicado precisa ser revisado.',
      );
    const file = await this.database.get<StoredFile>('crmFiles', reference.slice(11));
    if (!file || !file.attached || file.deleting || file.size > MAX_ATTACHMENT_SIZE)
      throw new ApplicationError(422, 'INVALID_FILE', 'O anexo do comunicado não está disponível.');
    return {
      ...part,
      fileReference: reference,
      url: await this.storage.signedReadUrl(
        file.path,
        new Date(Date.now() + 10 * 60000),
        file.mimeType,
      ),
      name: file.name,
      mimeType: file.mimeType,
      size: file.size,
      sha256: file.sha256,
    };
  }
  async upload(
    context: RequestContext,
    name: string,
    mime: string,
    data: Uint8Array,
  ): Promise<{ reference: string; name: string; mimeType: string; size: number }> {
    const verifiedMime = validateFileUpload(name, mime, data);
    requirePermission(context.member, 'files.upload');
    const prepared = await prepareMediaUpload(name, verifiedMime, data);
    name = prepared.name;
    data = prepared.data;
    const storedMime = validateFileUpload(name, prepared.mimeType, data);
    const id = randomUUID();
    const metadata: StoredFile = {
      path: `crm/${id}`,
      ownerId: context.identity.id,
      name,
      mimeType: storedMime,
      size: data.length,
      createdAt: new Date().toISOString(),
      attached: false,
      sha256: createHash('sha256').update(data).digest('hex'),
    };
    await this.storage.write(metadata.path, data, storedMime);
    try {
      await this.database.atomic(async (transaction) => {
        const member = await transaction.get<MemberAccess>('teamAccess', context.identity.id);
        validateAccess(context.identity, member);
        requirePermission(member!, 'files.upload');
        transaction.put('crmFiles', id, metadata);
        appendAudit(transaction, auditEntry(context, 'files.upload', 'committed', { count: 1 }));
      });
    } catch (error) {
      await this.storage.remove(metadata.path);
      throw error;
    }
    return { reference: `crm-file://${id}`, name, mimeType: storedMime, size: data.length };
  }
  async authorizeReferences(
    context: RequestContext,
    value: unknown,
  ): Promise<readonly { id: string; metadata: StoredFile }[]> {
    const ids = this.references(value);
    return Promise.all(
      [...ids].map(async (id) => {
        const metadata = await this.database.get<StoredFile>('crmFiles', id);
        if (
          !metadata ||
          metadata.deleting ||
          (!metadata.attached && metadata.ownerId !== context.identity.id)
        )
          throw new ApplicationError(
            403,
            'FILE_ACCESS_DENIED',
            'O arquivo não está disponível para esta operação.',
          );
        return { id, metadata: { ...metadata, attached: true } };
      }),
    );
  }
  references(value: unknown): ReadonlySet<string> {
    const ids = new Set<string>();
    const visit = (item: unknown, key = ''): void => {
      if (typeof item === 'string' && ['src', 'url'].includes(key)) {
        if (item.startsWith('blob:'))
          throw new ApplicationError(400, 'LOCAL_FILE', 'Envie o arquivo antes de salvar.');
        if (item.startsWith('crm-file://')) {
          const id = item.slice(11);
          if (!/^[a-f0-9-]{36}$/u.test(id))
            throw new ApplicationError(400, 'INVALID_FILE', 'Referência de arquivo inválida.');
          ids.add(id);
        }
      } else if (Array.isArray(item)) item.forEach((nested) => visit(nested));
      else if (item && typeof item === 'object')
        Object.entries(item).forEach(([field, nested]) => visit(nested, field));
    };
    visit(value);
    return ids;
  }

  async hydrate(value: unknown, field = ''): Promise<unknown> {
    if (
      typeof value === 'string' &&
      ['src', 'url'].includes(field) &&
      value.startsWith('crm-file://')
    ) {
      return this.readUrl(value.slice(11));
    }
    if (Array.isArray(value)) return Promise.all(value.map((item) => this.hydrate(item)));
    if (value && typeof value === 'object') {
      const original = value as Record<string, unknown>;
      const reference = [original['src'], original['url']].find(
        (item) => typeof item === 'string' && item.startsWith('crm-file://'),
      );
      return {
        ...Object.fromEntries(
          await Promise.all(
            Object.entries(value).map(async ([key, item]) => [
              key,
              key === 'fileReference' ? item : await this.hydrate(item, key),
            ]),
          ),
        ),
        ...(reference ? { fileReference: reference } : {}),
      };
    }
    return value;
  }
}
