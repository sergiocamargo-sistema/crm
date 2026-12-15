import { DATA_TOPICS, type DataTopic } from '../../domain/contracts/operation-impact';
import type { WorkspaceVersion } from '../repositories/workspace-sync.repository';
import { Service, signal, type WritableSignal } from '@angular/core';

@Service()
export class DataConnection {
  readonly revision = signal(0);
  readonly pending = signal(0);
  readonly error = signal('');
  private readonly topicVersions = Object.fromEntries(
    DATA_TOPICS.map((topic) => [topic, signal(0)]),
  ) as Record<DataTopic, WritableSignal<number>>;
  version(topics: readonly DataTopic[] = DATA_TOPICS): string {
    return topics.map((topic) => this.topicVersions[topic]()).join(':');
  }
  private confirmed: WorkspaceVersion | null = null;
  confirmVersion(version: WorkspaceVersion): void {
    this.confirmed = version;
  }
  resetVersion(): void {
    this.confirmed = null;
  }
  hasVersion(version: WorkspaceVersion): boolean {
    return this.confirmed?.epoch === version.epoch && this.confirmed.revision === version.revision;
  }
  refresh(version?: WorkspaceVersion, topics: readonly DataTopic[] = DATA_TOPICS): void {
    for (const topic of topics) this.topicVersions[topic].update((value) => value + 1);
    if (version) this.confirmed = version;
    this.error.set('');
    this.revision.update((value) => value + 1);
  }
}
