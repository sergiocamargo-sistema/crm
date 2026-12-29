import { signal } from '@angular/core';
import type {
  ImportedChannelContact,
  MessagingStatus,
  ContactImportState,
  MessagingImportProgress,
} from '../../domain/contracts/messaging';

export class MessagingStore {
  readonly status = signal<MessagingStatus | null>(null);
  readonly contacts = signal<readonly ImportedChannelContact[]>([]);
  readonly next = signal<string | null>(null);
  readonly filter = signal<ContactImportState | null>(null);
  readonly progress = signal<MessagingImportProgress | null>(null);
  readonly busy = signal(false);
  readonly error = signal('');
  readonly notice = signal('');
}
