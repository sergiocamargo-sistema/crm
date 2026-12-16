import { FeedbackMessageComponent } from '../feedback-message/feedback-message.component';
import { PageLoaderComponent } from '../page-loader/page-loader.component';
import { DismissOnNavigationDirective } from '../../directives/dismiss-on-navigation.directive';
import { DatePipe, NgTemplateOutlet } from '@angular/common';
import { Component, computed, ElementRef, inject, viewChild } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import type { CrmNotification } from '../../../core/models/collaboration';
import { NotificationsService } from '../../../core/services/notifications.service';
import { IconComponent } from '../icon/icon.component';
import { LoadingSpinnerComponent } from '../loading-spinner/loading-spinner.component';

@Component({
  selector: 'app-notifications',
  imports: [
    FeedbackMessageComponent,
    DismissOnNavigationDirective,
    DatePipe,
    NgTemplateOutlet,
    RouterLink,
    IconComponent,
    LoadingSpinnerComponent,
    PageLoaderComponent,
  ],
  templateUrl: './notifications.component.html',
  styleUrl: './notifications.component.scss',
})
export class NotificationsComponent {
  protected readonly notifications = inject(NotificationsService);
  private readonly router = inject(Router);
  protected readonly items = computed(() =>
    this.notifications.items().map((item) => {
      const href = this.notifications.link(item);
      return {
        ...this.describe(item),
        id: item.id,
        createdAt: item.createdAt,
        unread: !item.readAt,
        link: href ? this.router.parseUrl(href) : null,
      };
    }),
  );
  protected readonly unread = this.notifications.unread;
  private readonly panel = viewChild.required<ElementRef<HTMLDialogElement>>('panel');
  private trigger: HTMLElement | null = null;

  protected open(trigger: HTMLElement): void {
    this.trigger = trigger;
    this.notifications.setOpen(true);
    this.notifications.refresh();
    this.panel().nativeElement.showModal();
  }

  protected follow(id: string, unread: boolean): void {
    if (unread) void this.notifications.markRead(id);
  }

  protected dismissForNavigation(): void {
    this.notifications.setOpen(false);
    this.trigger = null;
    this.panel().nativeElement.close();
  }

  protected closed(): void {
    this.notifications.setOpen(false);
    if (this.trigger?.isConnected) this.trigger.focus({ preventScroll: true });
    this.trigger = null;
  }

  private describe(item: CrmNotification) {
    if ('kind' in item)
      return {
        title: 'Backup local pendente',
        message: item.lastCompletedAt
          ? 'Há mais de uma semana sem um backup concluído.'
          : 'Nenhum backup local foi concluído.',
        showTime: !!item.lastCompletedAt,
        icon: 'help' as const,
      };
    const target = 'taskId' in item ? item.taskTitle : item.target.title;
    return {
      title: target,
      message: `${item.actor} mencionou você${
        ('taskId' in item ? item.commentId : item.target.commentId) ? ' em um comentário' : ''
      }.`,
      showTime: true,
      icon: 'message' as const,
    };
  }
}
