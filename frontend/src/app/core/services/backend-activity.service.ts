import { inject, Service } from '@angular/core';
import { BackendActivityStore } from '../stores/backend-activity.store';

@Service()
export class BackendActivityService {
  private readonly store = inject(BackendActivityStore);

  start(): () => void {
    this.store.started();
    let finished = false;
    return () => {
      if (finished) return;
      finished = true;
      this.store.finished();
    };
  }

  async track<T>(action: () => Promise<T>): Promise<T> {
    const finish = this.start();
    try {
      return await action();
    } finally {
      finish();
    }
  }
}
