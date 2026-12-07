import { inject, Service } from '@angular/core';
import { RECORD_HISTORY_REPOSITORY } from '../repositories/record-history.repository';
import { RecordHistoryStore } from '../stores/record-history.store';
import { PagedReadStore } from '../../core/stores/paged-read-store';
import { ModuleAccessService } from '../../core/services/module-access.service';
import type {
  RecordHistoryChange,
  RecordHistoryEntry,
  RecordHistorySubject,
} from '../../domain/contracts/record-history';

/** Cada histórico tem store própria; mutações e consultas passam exclusivamente por este service. */
@Service()
export class RecordHistoryService {
  private readonly repository = inject(RECORD_HISTORY_REPOSITORY);
  private readonly access = inject(ModuleAccessService);
  readonly store = new RecordHistoryStore();
  readonly pages = new PagedReadStore<RecordHistoryEntry>(
    (page) => this.repository.loadRecordHistory(this.subject(), page),
    {
      key: () => this.store.subject(),
      enabled: () => !!this.store.subject() && this.allowed(),
      limit: 15,
    },
  );
  readonly changes = new PagedReadStore<RecordHistoryChange>(
    (page) =>
      this.repository.loadRecordHistoryChanges(this.subject(), this.store.selected()!.id, page),
    {
      key: () => [this.store.subject(), this.store.selected()?.id],
      enabled: () => !!this.store.subject() && !!this.store.selected() && this.allowed(),
      limit: 15,
    },
  );
  allowed(): boolean {
    const subject = this.store.subject();
    return (
      !!subject && this.access.canOpen(subject.kind === 'citizen' ? '/municipes' : '/solicitacoes')
    );
  }
  private subject(): RecordHistorySubject {
    const subject = this.store.subject();
    if (!subject) throw new Error('Registro não informado.');
    return subject;
  }
  openSubject(subject: RecordHistorySubject): void {
    if (JSON.stringify(subject) === JSON.stringify(this.store.subject())) return;
    this.store.subject.set(subject);
    this.store.selected.set(null);
    this.store.error.set('');
    this.store.success.set('');
  }
  select(entry: RecordHistoryEntry): void {
    if (this.store.busy()) return;
    this.store.selected.set(entry);
    this.store.error.set('');
  }
  clearForAccessLoss(): void {
    this.store.selected.set(null);
    this.store.error.set('');
    this.store.success.set('');
  }
  close(): void {
    if (this.store.busy()) return;
    this.store.selected.set(null);
    this.store.error.set('');
  }
  async revert(): Promise<boolean> {
    const selected = this.store.selected();
    if (!selected || this.store.busy() || !selected.canRevert || !this.allowed()) return false;
    const subject = this.subject();
    this.store.busy.set(true);
    this.store.error.set('');
    try {
      await this.repository.revertRecordHistory(subject, selected.id);
      if (JSON.stringify(subject) !== JSON.stringify(this.store.subject()) || !this.allowed())
        return false;
      this.store.success.set('Alteração revertida. A reversão foi registrada no histórico.');
      return true;
    } catch (error) {
      if (JSON.stringify(subject) === JSON.stringify(this.store.subject()))
        this.store.error.set(
          error instanceof Error ? error.message : 'Não foi possível reverter a alteração.',
        );
      return false;
    } finally {
      this.store.busy.set(false);
    }
  }
}
