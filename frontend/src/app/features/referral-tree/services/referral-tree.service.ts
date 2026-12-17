import { DataConnection } from '../../../core/backend/data-connection';
import { SessionContext } from '../../../core/backend/session-context';
import { computed, effect, inject, Service, type Signal } from '@angular/core';
import { REFERRAL_TREE_REPOSITORY } from '../repositories/referral-tree.repository';
import type { ReferralTreeQuery } from '../models/referral-tree';
import { ReferralTreeStore } from '../stores/referral-tree.store';

@Service()
export class ReferralTreeService {
  private readonly connection = inject(DataConnection);
  private readonly session = inject(SessionContext);
  private readonly repository = inject(REFERRAL_TREE_REPOSITORY);

  observeBranch(
    id: Signal<string | undefined>,
    query: Signal<ReferralTreeQuery>,
    valid: Signal<boolean>,
  ): ReferralTreeStore {
    const selectedId = computed(() => id() ?? null);
    const key = computed(() => JSON.stringify([selectedId(), query()]));
    const store = new ReferralTreeStore(key);

    effect((onCleanup) => {
      this.connection.revision();
      if (!this.session.profile()) return;
      const id = selectedId();
      const filters = query();
      const currentKey = key();
      const revision = store.reloadVersion();
      if (!valid()) return;
      let active = true;
      const timer = setTimeout(() => {
        void this.repository.loadBranch(id, filters).then(
          (branch) => {
            if (active) store.receive({ key: currentKey, revision, kind: 'loaded', branch });
          },
          () => {
            if (active) store.receive({ key: currentKey, revision, kind: 'failed' });
          },
        );
      }, 250);
      onCleanup(() => {
        active = false;
        clearTimeout(timer);
      });
    });

    return store;
  }
}
