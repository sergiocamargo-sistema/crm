import { BrowserChannel } from './browser-channel';
import { createHash } from 'node:crypto';
import type {
  MessagingStatus,
  MessagingLimits,
  ImportedChannelContact,
  ContactImportState,
  ContactReviewCommand,
  MessagingImportProgress,
} from '../../../src/app/domain/contracts/messaging';
import {
  citizenPhoneIdentity,
  emptyCitizenDraft,
} from '../../../src/app/features/citizens/models/citizen-registration';
import type { CitizenDetail } from '../../../src/app/features/citizens/models/citizen-detail';
import { createCrmEngine } from '../../../src/app/domain/crm-engine';
import type {
  DocumentDatabase,
  DatabaseReader,
  DatabaseTransaction,
} from '../ports/document-database';
import type { MessagingProvider, ProviderContact } from '../ports/messaging-provider';
import { validateAccess, type RequestContext, type MemberAccess } from './access';
import { requireOperationPermission, requirePermission, appendAudit, auditEntry } from './security';
import { WorkspaceRepository } from './workspace-repository';
import { citizenRegistrationScope } from './workspace-import-scope';
import { ApplicationError, RevisionConflict } from './error';
import { workspaceTeam } from './workspace-team';
import type { StateRecord } from './state-records';

const contacts = 'crmMessagingContacts';
const metadata = 'crmMessagingMeta';
const jobs = 'crmMessagingImports';
const hash = (value: string) => createHash('sha256').update(value).digest('hex');
const normalized = (value: string) =>
  value
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLocaleLowerCase('pt-BR')
    .replace(/\s+/gu, ' ')
    .trim();
interface Contact extends ImportedChannelContact {
  readonly address: string;
  readonly reviewed: boolean;
}
interface Sync {
  readonly cursor: string | null;
  readonly complete: boolean;
  readonly revision: number;
}
interface ImportJob extends MessagingImportProgress {
  readonly cursor: string | null;
  readonly context: RequestContext;
}
const progress = ({
  id,
  state,
  processed,
  created,
  review,
  error,
}: ImportJob): MessagingImportProgress => ({ id, state, processed, created, review, error });
const publicContact = ({
  id,
  name,
  phone,
  state,
  citizenId,
  reason,
  version,
}: Contact): ImportedChannelContact => ({ id, name, phone, state, citizenId, reason, version });
const fail = (message: string): never => {
  throw new ApplicationError(409, 'IMPORT_CONFLICT', message);
};

/** Casos de uso do CRM, independentes do protocolo ou SDK do provedor. */
export class Messaging {
  constructor(
    private readonly database: DocumentDatabase,
    private readonly provider: MessagingProvider | null,
  ) {}

  private async authorize(reader: DatabaseReader, context: RequestContext): Promise<void> {
    const member = await reader.get<MemberAccess>('teamAccess', context.identity.id);
    validateAccess(context.identity, member);
    requireOperationPermission(member!, context.operation!);
    requirePermission(member!, 'citizens.access');
    if (
      ['reviewMessagingContact', 'startMessagingImport', 'advanceMessagingImport'].includes(
        context.operation!,
      )
    )
      requirePermission(member!, 'records.write');
  }

  private channel(): MessagingProvider {
    if (!this.provider)
      throw new ApplicationError(
        503,
        'CHANNEL_UNCONFIGURED',
        'A hospedagem do canal ainda precisa ser configurada.',
      );
    return this.provider;
  }

  private async counts(): Promise<MessagingStatus['counts']> {
    const states: ContactImportState[] = [
      'new',
      'existing',
      'unnamed',
      'review',
      'ignored',
      'imported',
    ];
    const pairs = await Promise.all(
      states.map(async (state) => {
        const query = { filters: [{ field: 'state', operator: 'equals' as const, value: state }] };
        const count = this.database.count
          ? await this.database.count(contacts, query)
          : (await this.database.find(contacts, query)).length;
        return [state, count] as const;
      }),
    );
    return Object.fromEntries(pairs) as unknown as MessagingStatus['counts'];
  }

  async status(context: RequestContext): Promise<MessagingStatus> {
    await this.authorize(this.database, context);
    const [connection, limits, sync, counts] = await Promise.all([
      this.provider ? this.provider.connection() : { state: 'unconfigured' as const, qr: null },
      this.database.get<MessagingLimits>(metadata, 'limits'),
      this.database.get<Sync>(metadata, 'sync'),
      this.counts(),
    ]);
    return {
      ...connection,
      browserDevice: (await new BrowserChannel(this.database).status()).device,
      limits: limits ?? { daily: 0, messages: 0, seconds: 0 },
      synchronized: sync?.complete ?? false,
      counts,
    };
  }

  async connect(context: RequestContext): Promise<MessagingStatus> {
    await this.authorize(this.database, context);
    await this.channel().connect();
    return this.status(context);
  }

  async disconnect(context: RequestContext): Promise<void> {
    await this.authorize(this.database, context);
    await this.channel().disconnect();
  }

  async limits(context: RequestContext, limits: MessagingLimits): Promise<void> {
    if (
      ![limits.daily, limits.messages, limits.seconds].every(
        (value) => Number.isSafeInteger(value) && value > 0 && value <= 86_400,
      )
    )
      throw new ApplicationError(
        400,
        'INVALID_LIMITS',
        'Informe limites inteiros positivos de até 86.400.',
      );
    await this.database.atomic(async (transaction) => {
      await this.authorize(transaction, context);
      transaction.put(metadata, 'limits', limits);
      appendAudit(transaction, auditEntry(context, context.operation!, 'committed'));
    });
  }

  private async people(reader: DatabaseReader): Promise<readonly CitizenDetail[]> {
    const records = await reader.find<StateRecord>('crmRecords', {
      filters: [{ field: 'group', operator: 'equals', value: 'crm.citizens' }],
    });
    return records
      .filter(({ value }) => !value.empty)
      .map(({ value }) => value.value as CitizenDetail);
  }

  private classification(
    item: Pick<Contact, 'name' | 'phone'>,
    people: readonly CitizenDetail[],
  ): Pick<Contact, 'state' | 'citizenId' | 'reason'> {
    if (!item.phone)
      return {
        state: 'review',
        citizenId: null,
        reason: 'O canal não forneceu um telefone verificável.',
      };
    const matches = people.filter((person) =>
      person.phones?.some((phone) => citizenPhoneIdentity(phone.number) === item.phone),
    );
    if (
      matches.length === 1 &&
      (!item.name || normalized(matches[0].name) === normalized(item.name))
    )
      return {
        state: 'existing',
        citizenId: matches[0].id,
        reason: 'Telefone único e identidade compatível.',
      };
    if (matches.length)
      return {
        state: 'review',
        citizenId: null,
        reason: 'Confira as fichas com este telefone antes de vincular.',
      };
    if (!item.name || normalized(item.name) === item.phone || !/[\p{L}]/u.test(item.name))
      return {
        state: 'unnamed',
        citizenId: null,
        reason: 'Informe o nome ou selecione uma ficha existente.',
      };
    return {
      state: 'new',
      citizenId: null,
      reason: 'Disponível para cadastro; duplicidade será conferida novamente.',
    };
  }

  async synchronize(context: RequestContext, restart: boolean): Promise<MessagingStatus> {
    await this.authorize(this.database, context);
    const sync = await this.database.get<Sync>(metadata, 'sync');
    const active = await this.database.get<{ id: string }>(metadata, 'activeImport');
    if (active) {
      const job = await this.database.get<ImportJob>(jobs, active.id);
      if (job?.state === 'running')
        fail('Aguarde o cadastro em andamento antes de sincronizar novamente.');
    }
    if (sync?.complete && !restart) return this.status(context);
    const page = await this.channel().contacts(restart ? null : (sync?.cursor ?? null));
    const people = await this.people(this.database);
    await this.database.atomic(async (transaction) => {
      await this.authorize(transaction, context);
      const current = await transaction.get<Sync>(metadata, 'sync');
      if ((current?.revision ?? 0) !== (sync?.revision ?? 0))
        fail('Outra sincronização avançou. Atualize para continuar.');
      const currentActive = await transaction.get<{ id: string }>(metadata, 'activeImport');
      const job = currentActive ? await transaction.get<ImportJob>(jobs, currentActive.id) : null;
      if (job?.state === 'running') fail('O cadastro em lote está em andamento.');
      for (const providerContact of page.items) {
        const id = hash(providerContact.phone || providerContact.address);
        const previous = await transaction.get<Contact>(contacts, id);
        if (previous?.reviewed || previous?.state === 'imported') continue;
        const item = this.fromProvider(providerContact, id, previous);
        transaction.put(contacts, id, { ...item, ...this.classification(item, people) });
      }
      transaction.put(metadata, 'sync', {
        cursor: page.next,
        complete: page.next === null,
        revision: (current?.revision ?? 0) + 1,
      } satisfies Sync);
      appendAudit(
        transaction,
        auditEntry(context, context.operation!, 'committed', { count: page.items.length }),
      );
    });
    return this.status(context);
  }

  private fromProvider(item: ProviderContact, id: string, previous: Contact | null): Contact {
    return {
      id,
      address: item.address,
      name: item.name.trim(),
      phone: item.phone,
      version: (previous?.version ?? 0) + 1,
      state: 'review',
      citizenId: null,
      reason: '',
      reviewed: false,
    };
  }

  async list(context: RequestContext, state: ContactImportState | null, after: string | null) {
    await this.authorize(this.database, context);
    const rows = await this.database.find<Contact>(contacts, {
      ...(state
        ? { filters: [{ field: 'state', operator: 'equals' as const, value: state }] }
        : {}),
      order: { field: '__name__', direction: 'ascending' },
      ...(after ? { startAfterId: after } : {}),
      limit: 51,
    });
    return {
      items: rows.slice(0, 50).map(({ value }) => publicContact(value)),
      next: rows.length > 50 ? rows[49].id : null,
    };
  }

  async review(context: RequestContext, command: ContactReviewCommand): Promise<void> {
    await this.database.atomic(async (transaction) => {
      await this.authorize(transaction, context);
      const item = await transaction.get<Contact>(contacts, command.id);
      if (!item || item.version !== command.version) fail('Este contato mudou. Atualize a lista.');
      const active = await transaction.get<{ id: string }>(metadata, 'activeImport');
      const job = active ? await transaction.get<ImportJob>(jobs, active.id) : null;
      if (job?.state === 'running') fail('Aguarde o cadastro em lote terminar antes de revisar.');
      if (item!.state === 'imported')
        fail('Este contato já foi cadastrado. Edite a ficha do munícipe.');
      let next: Contact = { ...item!, reviewed: true, version: item!.version + 1 };
      if (command.decision === 'ignore')
        next = { ...next, state: 'ignored', reason: 'Ignorado pela equipe.' };
      if (command.decision === 'name') {
        const name = (command.name ?? '').trim().replace(/\s+/gu, ' ');
        if (!name || name.length > 120 || !/\p{L}/u.test(name))
          throw new ApplicationError(
            400,
            'INVALID_NAME',
            'Informe um nome com até 120 caracteres.',
          );
        next = {
          ...next,
          name,
          ...this.classification({ ...next, name }, await this.people(transaction)),
        };
      }
      if (command.decision === 'link') {
        const people = await this.people(transaction);
        const person = people.find((person) => person.id === command.citizenId);
        if (
          !person ||
          !next.phone ||
          !person.phones.some((phone) => citizenPhoneIdentity(phone.number) === next.phone)
        )
          throw new ApplicationError(
            422,
            'PHONE_MISMATCH',
            'Confirme primeiro este telefone na ficha selecionada.',
          );
        next = {
          ...next,
          citizenId: person.id,
          name: person.name,
          state: 'existing',
          reason: 'Vínculo confirmado pela equipe.',
        };
      }
      transaction.put(contacts, command.id, next);
      appendAudit(transaction, auditEntry(context, context.operation!, 'committed', { count: 1 }));
    });
  }

  async current(context: RequestContext): Promise<MessagingImportProgress | null> {
    await this.authorize(this.database, context);
    const active = await this.database.get<{ id: string }>(metadata, 'activeImport');
    const job = active ? await this.database.get<ImportJob>(jobs, active.id) : null;
    return job ? progress(job) : null;
  }

  async start(context: RequestContext, requestId: string): Promise<MessagingImportProgress> {
    return this.database.atomic(async (transaction) => {
      await this.authorize(transaction, context);
      const active = await transaction.get<{ id: string }>(metadata, 'activeImport');
      const current = active ? await transaction.get<ImportJob>(jobs, active.id) : null;
      if (
        current?.state === 'running' ||
        current?.id === hash(`${context.identity.id}:${requestId}`)
      )
        return progress(current);
      const sync = await transaction.get<Sync>(metadata, 'sync');
      if (!sync?.complete) fail('Conclua a sincronização antes de cadastrar os novos contatos.');
      const job: ImportJob = {
        id: hash(`${context.identity.id}:${requestId}`),
        state: 'running',
        processed: 0,
        created: 0,
        review: 0,
        error: null,
        cursor: null,
        context: { ...context, users: [], operation: 'advanceMessagingImport' },
      };
      transaction.put(jobs, job.id, job);
      transaction.put(metadata, 'activeImport', { id: job.id });
      appendAudit(transaction, auditEntry(context, context.operation!, 'committed'));
      return progress(job);
    });
  }

  async cancel(context: RequestContext, id: string): Promise<void> {
    await this.database.atomic(async (transaction) => {
      await this.authorize(transaction, context);
      const job = await transaction.get<ImportJob>(jobs, id);
      if (job?.state === 'running') transaction.put(jobs, id, { ...job, state: 'cancelled' });
      appendAudit(transaction, auditEntry(context, context.operation!, 'committed'));
    });
  }

  async advance(context: RequestContext, id: string): Promise<MessagingImportProgress> {
    await this.authorize(this.database, context);
    const job = await this.database.get<ImportJob>(jobs, id);
    if (!job)
      throw new ApplicationError(404, 'IMPORT_NOT_FOUND', 'Cadastro em lote não encontrado.');
    if (job.state !== 'running') return progress(job);
    // A autoria do lote permanece a de quem o confirmou, inclusive após retomar em outra aba.
    const ownerContext = job.context;
    await this.authorize(this.database, ownerContext);
    const rows = await this.database.find<Contact>(contacts, {
      order: { field: '__name__', direction: 'ascending' },
      ...(job.cursor ? { startAfterId: job.cursor } : {}),
      limit: 6,
    });
    for (const row of rows.slice(0, 5)) await this.importOne(ownerContext, id, row.id);
    return this.database.atomic(async (transaction) => {
      await this.authorize(transaction, ownerContext);
      const current = (await transaction.get<ImportJob>(jobs, id))!;
      if (rows.length < 6 && current.state === 'running') {
        const completed = { ...current, state: 'completed' as const };
        transaction.put(jobs, id, completed);
        return progress(completed);
      }
      return progress(current);
    });
  }

  private async importOne(
    context: RequestContext,
    jobId: string,
    contactId: string,
  ): Promise<void> {
    const workspace = new WorkspaceRepository(this.database);
    for (let attempt = 0; attempt < 4; attempt++) {
      const item = await this.database.get<Contact>(contacts, contactId);
      if (!item) return;
      const command = {
        requestId: `whatsapp-${contactId}`,
        draft: {
          ...emptyCitizenDraft(),
          name: item.name,
          observations: 'Contato importado do WhatsApp',
          phones: [
            { key: 'whatsapp', number: `+${item.phone}`, label: 'WhatsApp', whatsapp: true },
          ],
        },
        photos: [],
      };
      const snapshot =
        item.state === 'new' ? await workspace.load(citizenRegistrationScope(command)) : null;
      const engine = snapshot
        ? createCrmEngine(structuredClone(snapshot.state.crm), workspaceTeam(context, []))
        : null;
      const result = engine ? await engine.createCitizen(command) : null;
      const apply = async (transaction: DatabaseTransaction) => {
        await this.authorize(transaction, context);
        const currentJob = await transaction.get<ImportJob>(jobs, jobId);
        const currentItem = await transaction.get<Contact>(contacts, contactId);
        if (
          !currentJob ||
          currentJob.state !== 'running' ||
          (currentJob.cursor && currentJob.cursor >= contactId)
        )
          return false;
        if (!currentItem || currentItem.version !== item.version) throw new RevisionConflict();
        const created = result?.kind === 'created';
        if (result)
          transaction.put(contacts, contactId, {
            ...item,
            state: created ? 'imported' : 'review',
            citizenId: created ? result.id : null,
            version: item.version + 1,
            reviewed: true,
            reason: created
              ? 'Cadastrado na base de munícipes.'
              : 'O cadastro identificou possível duplicidade. Vincule a ficha ou revise.',
          });
        transaction.put(jobs, jobId, {
          ...currentJob,
          cursor: contactId,
          processed: currentJob.processed + 1,
          created: currentJob.created + Number(created),
          review: currentJob.review + Number(result?.kind === 'review'),
        });
        return true;
      };
      try {
        if (snapshot && engine && result) {
          const fingerprint = hash(JSON.stringify(command));
          await workspace.commit(
            context,
            snapshot,
            { ...snapshot.state, crm: engine.snapshot() },
            `whatsapp-import-${jobId}-${contactId}`,
            fingerprint,
            result,
            [],
            [],
            async (transaction) => {
              const current = await transaction.get<ImportJob>(jobs, jobId);
              const contact = await transaction.get<Contact>(contacts, contactId);
              if (
                !current ||
                current.state !== 'running' ||
                (current.cursor && current.cursor >= contactId)
              )
                throw new ApplicationError(
                  409,
                  'IMPORT_ITEM_FINISHED',
                  'Este item já foi processado ou o lote foi encerrado.',
                );
              if (contact?.version !== item.version) throw new RevisionConflict();
            },
            undefined,
            async (transaction) => {
              await apply(transaction);
            },
          );
        } else await this.database.atomic(apply);
        return;
      } catch (error) {
        if (error instanceof ApplicationError && error.code === 'IMPORT_ITEM_FINISHED') return;
        if (!(error instanceof RevisionConflict) || attempt === 3) throw error;
      }
    }
  }

  async resume(): Promise<void> {
    const active = await this.database.get<{ id: string }>(metadata, 'activeImport');
    const job = active ? await this.database.get<ImportJob>(jobs, active.id) : null;
    if (!job || job.state !== 'running') return;
    try {
      await this.advance(job.context, job.id);
    } catch (error) {
      await this.database.atomic(async (transaction) => {
        const current = await transaction.get<ImportJob>(jobs, job.id);
        if (current?.state === 'running')
          transaction.put(jobs, job.id, {
            ...current,
            state: 'blocked',
            error:
              error instanceof ApplicationError
                ? error.message
                : 'O lote precisa de revisão antes de continuar.',
          });
      });
    }
  }
}
