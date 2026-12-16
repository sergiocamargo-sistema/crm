import { FeedbackMessageComponent } from '../../../../shared/components/feedback-message/feedback-message.component';
import { ManagementDialogComponent } from '../../../../shared/components/management-dialog/management-dialog.component';
import { CitizenCategoriesComponent } from '../../../../shared/components/citizen-categories/citizen-categories.component';
import { ToastComponent } from '../../../../shared/components/toast/toast.component';
import { ModuleAccessService } from '../../../../core/services/module-access.service';
import { AuthorizedRouteDirective } from '../../../../shared/directives/authorized-route.directive';
import { PageLoaderComponent } from '../../../../shared/components/page-loader/page-loader.component';
import { LoadingSpinnerComponent } from '../../../../shared/components/loading-spinner/loading-spinner.component';
import { NgOptimizedImage } from '@angular/common';
import {
  afterNextRender,
  Component,
  DestroyRef,
  ElementRef,
  inject,
  signal,
  viewChild,
} from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { IconComponent } from '../../../../shared/components/icon/icon.component';
import { form, FormField } from '@angular/forms/signals';
import { CitizenActionsComponent } from '../../components/citizen-actions/citizen-actions.component';
import { CitizenFiltersComponent } from '../../components/citizen-filters/citizen-filters.component';
import { CitizenListService } from '../../services/citizen-list.service';

@Component({
  imports: [
    FeedbackMessageComponent,
    ManagementDialogComponent,
    CitizenCategoriesComponent,
    ToastComponent,
    AuthorizedRouteDirective,
    NgOptimizedImage,
    RouterLink,
    IconComponent,
    CitizenFiltersComponent,
    CitizenActionsComponent,
    FormField,
    PageLoaderComponent,
    LoadingSpinnerComponent,
  ],
  selector: 'app-citizen-list',
  styleUrl: './citizen-list.component.scss',
  templateUrl: './citizen-list.component.html',
})
export class CitizenListComponent {
  protected readonly list = inject(CitizenListService);
  protected readonly listState = this.list.store;
  protected readonly selectionForm = form(this.listState.selection);
  protected readonly access = inject(ModuleAccessService);
  private readonly assignmentDialog =
    viewChild.required<ManagementDialogComponent>('assignmentDialog');
  protected readonly assignmentPicker = viewChild<CitizenCategoriesComponent>('assignmentPicker');
  private readonly heading = viewChild.required<ElementRef<HTMLHeadingElement>>('pageTitle');
  private readonly router = inject(Router);
  private readonly printDialog = viewChild.required<ElementRef<HTMLDialogElement>>('printDialog');
  private printTrigger: HTMLElement | null = null;
  protected openPrintOptions(trigger: HTMLElement): void {
    this.printTrigger = trigger;
    this.printDialog().nativeElement.showModal();
  }
  protected onPrintOptionsClose(): void {
    if (this.printTrigger?.isConnected) this.printTrigger.focus({ preventScroll: true });
    this.printTrigger = null;
  }
  protected async printLabels(scope: 'selected' | 'results'): Promise<void> {
    try {
      const ids = await this.list.labelRecipientIds(scope);
      if (!ids.length || !this.printDialog().nativeElement.open) return;
      this.printDialog().nativeElement.close();
      await this.router.navigate(['/etiquetas'], { state: { printRecipientIds: ids } });
    } catch (error) {
      this.listState.bulkError.set(
        error instanceof Error ? error.message : 'Não foi possível preparar a impressão.',
      );
    }
  }
  protected readonly failedPhotos = signal<ReadonlySet<string>>(new Set());
  constructor() {
    this.list.activate();
    inject(DestroyRef).onDestroy(() => this.list.deactivate());
    afterNextRender(() => this.heading().nativeElement.focus({ preventScroll: true }));
  }
  protected openLabelAssignment(trigger: HTMLElement): void {
    if (!this.access.has('records.write') || !this.list.prepareLabelAssignment()) return;
    this.assignmentDialog().open(trigger);
  }
  protected async applyLabels(): Promise<void> {
    if (this.assignmentPicker()?.busy()) return;
    if (await this.list.applyAssignmentLabels()) this.assignmentDialog().closeAfterSuccess();
  }
  canLeave(): boolean {
    return !this.listState.labelBusy() && !this.assignmentPicker()?.busy();
  }
  protected reset(): void {
    this.list.reset();
  }
  protected clearSelection(trigger: HTMLButtonElement): void {
    this.list.clearSelection();
    const target = this.listState.resultIds().length ? trigger : this.heading().nativeElement;
    target.focus({ preventScroll: true });
  }
  protected imageFailed(id: string): void {
    this.failedPhotos.update((ids) => new Set([...ids, id]));
  }
}
