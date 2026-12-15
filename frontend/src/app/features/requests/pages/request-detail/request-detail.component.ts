import { LoadingSpinnerComponent } from '../../../../shared/components/loading-spinner/loading-spinner.component';
import { RecordHistoryComponent } from '../../../../shared/components/record-history/record-history.component';
import { formatPostalAddress } from '../../../../domain/postal-address';
import { AuthorizedRouteDirective } from '../../../../shared/directives/authorized-route.directive';
import { DatePipe, Location } from '@angular/common';
import {
  afterNextRender,
  Component,
  computed,
  DestroyRef,
  DOCUMENT,
  effect,
  ElementRef,
  inject,
  Injector,
  input,
  linkedSignal,
  signal,
  viewChild,
} from '@angular/core';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { toSignal } from '@angular/core/rxjs-interop';
import { IconComponent } from '../../../../shared/components/icon/icon.component';
import { CitizenTimelineComponent } from '../../../citizens/components/citizen-timeline/citizen-timeline.component';
import { NewInteractionComponent } from '../../../citizens/components/new-interaction/new-interaction.component';
import { CitizenBriefComponent } from '../../components/citizen-brief/citizen-brief.component';
import { RequestComposerComponent } from '../../components/request-composer/request-composer.component';
import { RequestAttachmentsComponent } from '../../components/request-attachments/request-attachments.component';
import { RequestAwarenessComponent } from '../../components/request-awareness/request-awareness.component';
import { RequestDetailService } from '../../services/request-detail.service';
import { TeamCollaborationService } from '../../../../core/services/team-collaboration.service';
import { taskStatusLabel } from '../../../../core/models/task';
import { TaskLabelsComponent } from '../../../../shared/components/task-labels/task-labels.component';
import {
  ActivityShortcutsComponent,
  type ActivityShortcut,
} from '../../../../shared/components/activity-shortcuts/activity-shortcuts.component';
import { INTERACTION_TYPES } from '../../../citizens/models/citizen-detail';

@Component({
  imports: [
    LoadingSpinnerComponent,
    RecordHistoryComponent,
    AuthorizedRouteDirective,
    DatePipe,
    RouterLink,
    IconComponent,
    CitizenTimelineComponent,
    NewInteractionComponent,
    CitizenBriefComponent,
    RequestComposerComponent,
    RequestAttachmentsComponent,
    RequestAwarenessComponent,
    TaskLabelsComponent,
    ActivityShortcutsComponent,
  ],
  selector: 'app-request-detail',
  styleUrl: './request-detail.component.scss',
  templateUrl: './request-detail.component.html',
})
export class RequestDetailComponent {
  protected readonly formatAddress = formatPostalAddress;
  protected readonly team = inject(TeamCollaborationService);
  protected readonly taskStatusLabel = taskStatusLabel;
  readonly id = input.required<string>();
  private readonly service = inject(RequestDetailService);
  private readonly patterns = this.service.observePatterns();
  protected readonly taskLabels = this.service.observeTaskLabels();
  private readonly document = inject(DOCUMENT);
  private readonly location = inject(Location);
  private readonly injector = inject(Injector);
  private readonly heading = viewChild<ElementRef<HTMLHeadingElement>>('pageTitle');
  private readonly tasksHeading = viewChild<ElementRef<HTMLHeadingElement>>('tasksHeading');
  private readonly composer = viewChild(RequestComposerComponent);
  private readonly timeline = viewChild(CitizenTimelineComponent);
  private readonly fragment = toSignal(inject(ActivatedRoute).fragment);
  protected readonly requestState = this.service.observeRequest(this.id);
  protected readonly workspace = this.requestState.state;
  protected readonly selectedActivity = linkedSignal({
    source: this.id,
    computation: (): string | null => null,
  });
  protected readonly interactions = computed(() =>
    (this.workspace()?.timeline ?? []).filter(
      (entry) =>
        entry.type !== 'request' && INTERACTION_TYPES.some((type) => type.value === entry.type),
    ),
  );
  protected readonly activityTimeline = computed(() => {
    const timeline = this.workspace()?.timeline ?? [];
    if (this.selectedActivity() === 'comments')
      return timeline.filter((entry) => entry.type === 'comment');
    if (this.selectedActivity() === 'interactions') return this.interactions();
    return timeline;
  });
  protected readonly activityTitle = computed(() => {
    if (this.selectedActivity() === 'comments') return 'Comentários';
    if (this.selectedActivity() === 'interactions') return 'Interações';
    return 'Linha do tempo';
  });
  protected readonly activityShortcuts = computed<readonly ActivityShortcut[]>(() => {
    const extras = this.workspace()?.extras;
    const completed = this.completedTasks();
    const pending = (extras?.tasks.length ?? 0) - completed;
    return [
      {
        id: 'comments',
        icon: 'message',
        label: `Comentários: ${extras?.comments.length ?? 0}`,
        badges: [{ count: extras?.comments.length ?? 0 }],
      },
      {
        id: 'attachments',
        icon: 'attachment',
        label: `Anexos: ${extras?.attachments.length ?? 0}`,
        badges: [{ count: extras?.attachments.length ?? 0 }],
      },
      {
        id: 'tasks',
        icon: 'circleCheck',
        label: `Tarefas: ${pending} pendentes e ${completed} concluídas`,
        badges: [
          { count: pending, tone: 'danger' },
          { count: completed, tone: 'success' },
        ],
      },
      {
        id: 'interactions',
        icon: 'history',
        label: `Interações: ${this.interactions().length}`,
        badges: [{ count: this.interactions().length }],
      },
    ];
  });
  private readonly automationPlans = this.service.observeAutomationPlans(
    computed(() => this.workspace()?.extras.patternId),
    this.id,
    computed(() => this.selectedActivity() === 'tasks'),
  ).state;
  protected readonly availableAutomations = computed(() =>
    this.automationPlans().filter((plan) => plan.enabled),
  );
  protected readonly patternLabel = computed(
    () =>
      this.patterns().find((pattern) => pattern.id === this.workspace()?.extras.patternId)?.name ??
      'Solicitação livre',
  );
  protected readonly completedTasks = computed(
    () => this.workspace()?.extras.tasks.filter((task) => !!task.completedAt).length ?? 0,
  );
  protected readonly status = signal('');
  protected readonly failure = signal('');
  private timer: ReturnType<typeof setTimeout> | undefined;
  private lastNavigation: string | undefined;

  constructor() {
    effect(() => {
      const loading = this.requestState.loading();
      const id = this.id();
      const fragment = this.fragment();
      const workspace = this.workspace();
      const navigation = JSON.stringify([id, fragment]);
      if (loading || navigation === this.lastNavigation) return;
      this.lastNavigation = navigation;
      if (fragment === 'request-attachments') this.selectedActivity.set('attachments');
      else if (
        fragment === 'request-tasks' ||
        workspace?.extras.tasks.some((task) => task.id === fragment)
      )
        this.selectedActivity.set('tasks');
      this.status.set('');
      this.failure.set('');
      afterNextRender(
        () => {
          if (fragment === 'request-timeline') this.timeline()?.setExpanded(true);
          const target = fragment ? this.document.getElementById(fragment) : null;
          if (target) {
            if (target.tagName === 'DETAILS') (target as HTMLDetailsElement).open = true;
            target.focus({ preventScroll: true });
            target.scrollIntoView({ block: 'start' });
          } else this.heading()?.nativeElement.focus({ preventScroll: true });
        },
        { injector: this.injector },
      );
    });
    inject(DestroyRef).onDestroy(() => clearTimeout(this.timer));
  }
  protected selectActivity(section: string | null): void {
    this.selectedActivity.set(section);
    afterNextRender(
      () => this.timeline()?.setExpanded(section === 'comments' || section === 'interactions'),
      { injector: this.injector },
    );
  }
  protected reply(id: string, trigger: HTMLElement): void {
    const comment = this.workspace()?.extras.comments.find((item) => item.id === id);
    if (comment) this.composer()?.openComment(trigger, comment.taskId, id);
  }
  protected replyFromTimeline(id: string): void {
    const trigger = this.document.activeElement;
    if (trigger && 'focus' in trigger) this.reply(id, trigger as HTMLElement);
  }
  protected async completeTask(taskId: string, completed: boolean): Promise<void> {
    this.failure.set('');
    try {
      await this.service.completeTask(this.id(), taskId, completed);
      this.saved();
    } catch (error: unknown) {
      this.failure.set(
        error instanceof Error ? error.message : 'Não foi possível atualizar a tarefa.',
      );
    }
  }
  protected async startAutomation(ruleId: string): Promise<void> {
    this.failure.set('');
    try {
      await this.service.startAutomation(this.id(), ruleId);
      this.announce('Automação iniciada.');
      afterNextRender(() => this.tasksHeading()?.nativeElement.focus({ preventScroll: true }), {
        injector: this.injector,
      });
    } catch (error: unknown) {
      this.failure.set(
        error instanceof Error ? error.message : 'Não foi possível iniciar a automação.',
      );
    }
  }
  protected saved(): void {
    this.announce('Registro adicionado ao histórico da solicitação.');
  }
  private announce(message: string): void {
    this.status.set(message);
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.status.set(''), 6000);
  }
  protected async copyLink(): Promise<void> {
    const window = this.document.defaultView;
    try {
      if (!window?.navigator.clipboard) throw new Error('Clipboard unavailable');
      await window.navigator.clipboard.writeText(
        new URL(
          this.location.prepareExternalUrl(`/solicitacoes/${encodeURIComponent(this.id())}`),
          this.document.baseURI,
        ).href,
      );
      this.announce('Link da solicitação copiado.');
    } catch {
      this.announce('Não foi possível copiar. Copie o link na barra de endereço.');
    }
  }
}
