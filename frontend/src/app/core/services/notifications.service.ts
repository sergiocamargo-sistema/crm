import { ReadRequestContext } from '../backend/read-request-context';
import type {
  NotificationSummary,
  NotificationPage,
} from '../../domain/contracts/notification-center';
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
  private refreshAt = 0;
  private readonly readContext = inject(ReadRequestContext);
  private readonly opened = signal(false);
  private readonly appended = signal<readonly CrmNotification[]>([]);
  private readonly cursor = signal<string | null>(null);
  private moreController: AbortController | null = null;
  private readonly summary = new RemoteReadStore<NotificationSummary>(
    () => {
      this.refreshTick();
      return this.repository.loadSummary();
    },
    { unread: 0, alerts: [] },
    undefined,
    undefined,
    ['notifications', 'team', 'backups'],
  );
  private readonly read = new RemoteReadStore<NotificationPage>(
    () => {
      this.refreshTick();
      return this.repository.loadPage({ limit: 20, cursor: null });
    },
    { items: [], nextCursor: null },
    undefined,
    this.opened,
    ['notifications', 'team', 'backups'],
  );
  readonly browserPermission = this.browser.permission.asReadonly();
  readonly loading = this.read.loading.asReadonly();
  readonly error = this.read.error.asReadonly();
  readonly loadingMore = signal(false);
  readonly moreError = signal('');
  readonly hasMore = computed(() => !!this.cursor());
  readonly marking = signal(false);
  readonly markError = signal('');
  readonly items = computed(() => {
    const actor = this.session.profile()?.actor.id;
    return [
      ...new Map(
        [...this.read.state().items, ...this.appended()]
          .filter((item) => item.recipientId === actor)
          .map((item) => [item.id, item]),
      ).values(),
    ];
  });
  readonly unread = computed(() => this.summary.state().unread);

  setOpen(open: boolean): void {
    this.opened.set(open);
    if (!open) this.moreController?.abort();
  }

  async loadMore(): Promise<void> {
    const cursor = this.cursor();
    if (!cursor || !this.opened() || this.loading() || this.loadingMore()) return;
    const first = this.read.state();
    const controller = new AbortController();
    this.moreController = controller;
    this.loadingMore.set(true);
    this.moreError.set('');
    try {
      const page = await this.readContext.run(controller.signal, () =>
        this.repository.loadPage({ limit: 20, cursor }),
      );
      if (controller.signal.aborted || this.read.state() !== first || !this.opened()) return;
      this.appended.update((items) => [...items, ...page.items]);
      this.cursor.set(page.nextCursor);
    } catch (error: unknown) {
      if (!controller.signal.aborted && this.read.state() === first)
        this.moreError.set(
          error instanceof Error ? error.message : 'Não foi possível carregar mais notificações.',
        );
    } finally {
      if (this.moreController === controller) {
        this.moreController = null;
        this.loadingMore.set(false);
      }
    }
  }

  constructor() {
    effect(() => {
      const page = this.read.state();
      this.moreController?.abort();
      this.moreController = null;
      this.loadingMore.set(false);
      this.moreError.set('');
      this.appended.set([]);
      this.cursor.set(page.nextCursor);
    });
    effect(() => {
      const actor = this.session.profile()?.actor.id ?? null;
      if (!actor) {
        this.browser.receive(null, []);
        this.markError.set('');
        return;
      }
      if (this.summary.loading() || this.summary.error()) return;
      const items = this.summary.state().alerts.map((item) => ({
        ...item,
        href: item.href && this.access.canOpen(item.href) ? item.href : null,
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
      this.moreController?.abort();
    });
  }

  link(item: CrmNotification): string | null {
    const { href, fallbackHref } = notificationLink(item);
    return [href, fallbackHref].find((route) => !!route && this.access.canOpen(route)) ?? null;
  }

  refresh(): void {
    if (this.summary.loading() && Date.now() - this.refreshAt < 250) return;
    this.refreshAt = Date.now();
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
      this.refreshAt = 0;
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
