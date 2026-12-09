import { DestroyRef, DOCUMENT, inject, Service, signal } from '@angular/core';
import { SessionContext } from '../backend/session-context';

interface BrowserAlert {
  readonly id: string;
  readonly href: string | null;
  readonly kind: 'mention' | 'backup';
  readonly unread: boolean;
}

@Service()
export class BrowserNotificationsService {
  private readonly document = inject(DOCUMENT);
  private readonly session = inject(SessionContext);
  readonly permission = signal<NotificationPermission | 'unsupported'>(this.currentPermission());
  private registered: Promise<ServiceWorkerRegistration> | null = null;
  private actorId: string | null = null;
  private seen = new Set<string>();

  constructor() {
    const update = () => this.permission.set(this.currentPermission());
    const window = this.document.defaultView;
    window?.addEventListener('focus', update);
    this.document.addEventListener('visibilitychange', update);
    inject(DestroyRef).onDestroy(() => {
      window?.removeEventListener('focus', update);
      this.document.removeEventListener('visibilitychange', update);
    });
  }

  async requestPermission(): Promise<void> {
    if (this.currentPermission() !== 'default') return;
    try {
      this.permission.set(await Notification.requestPermission());
    } catch {
      this.permission.set(this.currentPermission());
    }
  }

  receive(actorId: string | null, alerts: readonly BrowserAlert[]): void {
    if (actorId !== this.actorId) {
      this.actorId = actorId;
      this.seen = new Set(alerts.map(({ id }) => id));
      return;
    }
    if (!actorId) return;
    const newUnread = alerts.filter(({ id, unread }) => unread && !this.seen.has(id));
    this.seen = new Set(alerts.map(({ id }) => id));
    if (newUnread.length && this.currentPermission() === 'granted')
      void this.deliver(actorId, newUnread);
  }

  private currentPermission(): NotificationPermission | 'unsupported' {
    return typeof Notification !== 'undefined' && this.document.defaultView?.isSecureContext
      ? Notification.permission
      : 'unsupported';
  }

  private async deliver(actorId: string, alerts: readonly BrowserAlert[]): Promise<void> {
    const worker = this.document.defaultView?.navigator.serviceWorker;
    let registration: ServiceWorkerRegistration | null = null;
    if (worker) {
      try {
        this.registered ??= worker
          .register(new URL('crm-notifications-sw.js', this.document.baseURI))
          .then((registered) => (registered.active ? registered : worker.ready));
        registration = await this.registered;
      } catch {
        this.registered = null;
      }
    }
    for (const alert of alerts) {
      if (this.session.profile()?.actor.id !== actorId || this.currentPermission() !== 'granted')
        return;
      const body =
        alert.kind === 'mention'
          ? 'Você foi mencionado no CRM.'
          : 'Há um aviso de backup local no CRM.';
      const url = new URL(alert.href?.slice(1) ?? '', this.document.baseURI).href;
      const options = {
        body,
        icon: new URL('favicon.ico', this.document.baseURI).href,
        tag: `gabinete-${alert.id}`,
        data: { url },
      };
      try {
        if (registration) await registration.showNotification('Gabinete CRM', options);
        else {
          const notification = new Notification('Gabinete CRM', options);
          notification.onclick = () => {
            this.document.defaultView?.focus();
            if (this.session.profile()?.actor.id === actorId)
              this.document.defaultView?.location.assign(url);
            notification.close();
          };
        }
      } catch {
        // A central continua disponível se o navegador bloquear a entrega ao sistema.
      }
    }
  }
}
