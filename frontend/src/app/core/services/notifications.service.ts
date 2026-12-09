import {
  computed,
  DestroyRef,
  DOCUMENT,
  effect,
  inject,
  Service,
  signal,
  untracked,
} from '@angular/core';
import { SessionContext } from '../backend/session-context';
import { notificationLink, type CrmNotification } from '../models/collaboration';
import { NOTIFICATIONS_REPOSITORY } from '../repositories/notifications.repository';
import { RemoteReadStore } from '../stores/read-store';
import { ModuleAccessService } from './module-access.service';
import { BrowserNotificationsService } from './browser-notifications.service';

@Service()
export class NotificationsService {
  private readonly repository = inject(NOTIFICATIONS_REPOSITORY);
  private readonly session = inject(SessionContext);
  private readonly access = inject(ModuleAccessService);
  private readonly browser = inject(BrowserNotificationsService);
  private readonly document = inject(DOCUMENT);
  private readonly refreshTick = signal(0);
  private readonly read = new RemoteReadStore<readonly CrmNotification[]>(() => {
    this.refreshTick();
    return this.repository.load();
  }, []);
  readonly browserPermission = this.browser.permission.asReadonly();
  readonly loading = this.read.loading.asReadonly();
  readonly error = this.read.error.asReadonly();
  readonly marking = signal(false);
  readonly markError = signal('');
  readonly items = computed(() => {
    const actor = this.session.profile()?.actor.id;
    return this.read.state().filter((item) => item.recipientId === actor);
  });
  readonly unread = computed(() => this.items().filter((item) => !item.readAt).length);

  constructor() {
    effect(() => {
      const actor = this.session.profile()?.actor.id ?? null;
      if (!actor) {
        this.browser.receive(null, []);
        this.markError.set('');
        return;
      }
      if (this.loading() || this.error()) return;
      const items = this.items().map((item) => ({
        id: item.id,
        kind: 'kind' in item ? ('backup' as const) : ('mention' as const),
        unread: !item.readAt,
        href: this.link(item),
      }));
      untracked(() => this.browser.receive(actor, items));
    });
    const window = this.document.defaultView;
    const refreshOnFocus = () => {
      if (this.session.profile() && this.document.visibilityState === 'visible') this.refresh();
    };
    const timer = window?.setInterval(() => {
      if (
        this.session.profile() &&
        (this.document.visibilityState === 'visible' || this.browserPermission() === 'granted')
      )
        this.refresh();
    }, 30_000);
    window?.addEventListener('focus', refreshOnFocus);
    this.document.addEventListener('visibilitychange', refreshOnFocus);
    inject(DestroyRef).onDestroy(() => {
      window?.removeEventListener('focus', refreshOnFocus);
      this.document.removeEventListener('visibilitychange', refreshOnFocus);
      window?.clearInterval(timer);
    });
  }

  link(item: CrmNotification): string | null {
    const { href, fallbackHref } = notificationLink(item);
    return [href, fallbackHref].find((route) => !!route && this.access.canOpen(route)) ?? null;
  }

  refresh(): void {
    this.refreshTick.update((value) => value + 1);
  }

  enableBrowserNotifications(): Promise<void> {
    return this.browser.requestPermission();
  }

  async markRead(id: string | null): Promise<boolean> {
    if (this.marking()) return false;
    const actor = this.session.profile()?.actor.id;
    if (!actor) return false;
    this.marking.set(true);
    this.markError.set('');
    try {
      await this.repository.markRead(id);
      this.refresh();
      return true;
    } catch (error: unknown) {
      if (this.session.profile()?.actor.id === actor)
        this.markError.set(
          error instanceof Error
            ? error.message
            : 'Não foi possível marcar a notificação como lida.',
        );
      return false;
    } finally {
      this.marking.set(false);
    }
  }
}
