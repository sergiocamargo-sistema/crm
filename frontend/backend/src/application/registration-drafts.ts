import { createHash } from 'node:crypto';
import type {
  RegistrationDraftKey,
  RegistrationDraftData,
  SavedRegistrationDraft,
  RegistrationDraftConfirmation,
} from '../../../src/app/domain/contracts/registration-draft';
import type {
  DocumentDatabase,
  DatabaseReader,
  DatabaseTransaction,
} from '../ports/document-database';
import { validateAccess, type MemberAccess, type RequestContext } from './access';
import { requirePermission, requireOperationPermission, appendAudit, auditEntry } from './security';
import type { BackendOperation } from '../../../src/app/domain/contracts/backend-api';
import { ApplicationError } from './error';
import type { FilesService, StoredFile } from './files';

interface StoredDraft extends SavedRegistrationDraft {
  readonly expiresAt: string;
  readonly lastRequestId: string;
  readonly fingerprint: string;
}
const collection = 'crmRegistrationDrafts';
export class RegistrationDrafts {
  constructor(
    private readonly database: DocumentDatabase,
    private readonly files: FilesService,
  ) {}
  private id(context: RequestContext, key: RegistrationDraftKey): string {
    if (!/^[\w-]{1,160}$/u.test(key.slot))
      throw new ApplicationError(400, 'INVALID_DRAFT_KEY', 'Identificação de rascunho inválida.');
    return createHash('sha256')
      .update(JSON.stringify([context.identity.id, key.kind, key.slot]))
      .digest('hex');
  }
  private async authorize(
    reader: DatabaseReader,
    context: RequestContext,
    key: RegistrationDraftKey,
    operation: BackendOperation,
  ): Promise<void> {
    const member = await reader.get<MemberAccess>('teamAccess', context.identity.id);
    validateAccess(context.identity, member);
    requireOperationPermission(member!, operation);
    requirePermission(member!, key.kind === 'citizen' ? 'citizens.access' : 'requests.access');
  }
  async load(
    context: RequestContext,
    key: RegistrationDraftKey,
  ): Promise<SavedRegistrationDraft | null> {
    const id = this.id(context, key);
    return this.database.atomic(async (transaction) => {
      await this.authorize(transaction, context, key, 'loadRegistrationDraft');
      const draft = await transaction.get<StoredDraft>(collection, id);
      return draft && draft.expiresAt > new Date().toISOString()
        ? { version: draft.version, data: draft.data }
        : null;
    });
  }
  async save(
    context: RequestContext,
    key: RegistrationDraftKey,
    version: number | null,
    data: RegistrationDraftData,
    requestId: string,
  ): Promise<number> {
    const id = this.id(context, key);
    if (data.kind !== key.kind || Buffer.byteLength(JSON.stringify(data)) > 200_000)
      throw new ApplicationError(400, 'INVALID_DRAFT', 'O rascunho excede o limite permitido.');
    const links = await this.files.authorizeReferences(context, data);
    const fingerprint = createHash('sha256')
      .update(JSON.stringify([version, data]))
      .digest('hex');
    return this.database.atomic(async (transaction) => {
      await this.authorize(transaction, context, key, 'saveRegistrationDraft');
      const previous = await transaction.get<StoredDraft>(collection, id);
      const files = await Promise.all(
        links.map(({ id }) => transaction.get<StoredFile>('crmFiles', id)),
      );
      if (previous?.lastRequestId === requestId && previous.fingerprint === fingerprint)
        return previous.version;
      const current = previous && previous.expiresAt > new Date().toISOString() ? previous : null;
      if ((current?.version ?? null) !== version)
        throw new ApplicationError(
          409,
          'DRAFT_CONFLICT',
          'Este rascunho mudou em outra aba. Reabra o cadastro antes de continuar.',
        );
      const nextVersion = (previous?.version ?? 0) + 1;
      const expiresAt = new Date(Date.now() + 7 * 86_400_000).toISOString();
      for (let index = 0; index < links.length; index++) {
        const file = files[index];
        if (!file || file.deleting || (!file.attached && file.ownerId !== context.identity.id))
          throw new ApplicationError(
            403,
            'FILE_ACCESS_DENIED',
            'Uma foto não está mais disponível.',
          );
        if (!file.attached)
          transaction.put('crmFiles', links[index].id, { ...file, draftExpiresAt: expiresAt });
      }
      transaction.put(collection, id, {
        version: nextVersion,
        data,
        expiresAt,
        lastRequestId: requestId,
        fingerprint,
      });
      appendAudit(transaction, auditEntry(context, 'saveRegistrationDraft', 'committed'));
      return nextVersion;
    });
  }
  async consume(
    transaction: DatabaseTransaction,
    context: RequestContext,
    confirmation: RegistrationDraftConfirmation,
    kind: RegistrationDraftKey['kind'],
  ): Promise<void> {
    if (confirmation.key.kind !== kind)
      throw new ApplicationError(400, 'INVALID_DRAFT', 'Rascunho incompatível com o cadastro.');
    const id = this.id(context, confirmation.key);
    const current = await transaction.get<StoredDraft>(collection, id);
    if (!current || current.version !== confirmation.version)
      throw new ApplicationError(
        409,
        'DRAFT_CONFLICT',
        'O rascunho mudou. Reabra o cadastro antes de concluir.',
      );
    transaction.remove(collection, id);
  }
  async remove(context: RequestContext, key: RegistrationDraftKey, version: number): Promise<void> {
    const id = this.id(context, key);
    await this.database.atomic(async (transaction) => {
      await this.authorize(transaction, context, key, 'removeRegistrationDraft');
      const draft = await transaction.get<StoredDraft>(collection, id);
      if (!draft) return;
      if (draft.version !== version)
        throw new ApplicationError(409, 'DRAFT_CONFLICT', 'Este rascunho mudou em outra aba.');
      transaction.remove(collection, id);
      appendAudit(transaction, auditEntry(context, 'removeRegistrationDraft', 'committed'));
    });
  }
}
