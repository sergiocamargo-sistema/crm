import { TaskLabelsComponent } from '../../../../shared/components/task-labels/task-labels.component';
import { formatPostalAddress } from '../../../../domain/postal-address';
import { AuthorizedRouteDirective } from '../../../../shared/directives/authorized-route.directive';
import { PageLoaderComponent } from '../../../../shared/components/page-loader/page-loader.component';
import { LoadingSpinnerComponent } from '../../../../shared/components/loading-spinner/loading-spinner.component';
import { DatePipe } from '@angular/common';
import {
  afterNextRender,
  Component,
  DestroyRef,
  ElementRef,
  inject,
  signal,
  viewChild,
} from '@angular/core';
import { form, FormField, maxLength } from '@angular/forms/signals';
import { RouterLink } from '@angular/router';
import { IconComponent } from '../../../../shared/components/icon/icon.component';
import { FilterSelectionComponent } from '../../../../shared/components/filter-selection/filter-selection.component';
import type { DepartmentFilterMode } from '../../models/department-options';
import type { RequestListFilters } from '../../models/request-list';
import { RequestListService } from '../../services/request-list.service';

@Component({
  imports: [
    TaskLabelsComponent,
    AuthorizedRouteDirective,
    PageLoaderComponent,
    LoadingSpinnerComponent,
    DatePipe,
    FilterSelectionComponent,
    FormField,
    IconComponent,
    RouterLink,
  ],
  selector: 'app-request-list',
  templateUrl: './request-list.component.html',
  styleUrl: './request-list.component.scss',
})
export class RequestListComponent {
  protected readonly formatAddress = formatPostalAddress;
  private readonly service = inject(RequestListService);
  protected readonly state = this.service.store;
  protected readonly filters = form(this.state.query, (schema) => {
    maxLength(schema.address.street, 300);
    maxLength(schema.address.neighborhood, 300);
    maxLength(schema.address.city, 300);
    maxLength(schema.address.state, 2);
    maxLength(schema.address.postalCode, 9);
  });
  private readonly heading = viewChild.required<ElementRef<HTMLHeadingElement>>('pageTitle');
  protected readonly filtersOpen = signal(false);
  private initialFilters: RequestListFilters | undefined;
  private readonly filterButton = viewChild.required<ElementRef<HTMLButtonElement>>('filterButton');

  constructor() {
    this.service.activate();
    inject(DestroyRef).onDestroy(() => this.service.deactivate());
    afterNextRender(() => this.heading().nativeElement.focus({ preventScroll: true }));
  }

  protected openFilters(dialog: HTMLDialogElement): void {
    this.initialFilters = this.state.query();
    this.service.loadFilters();
    this.filtersOpen.set(true);
    dialog.showModal();
  }

  protected closeFilters(): void {
    this.filtersOpen.set(false);
    const button = this.filterButton().nativeElement;
    if (this.initialFilters !== this.state.query())
      this.heading().nativeElement.scrollIntoView({ block: 'start' });
    button.focus({ preventScroll: true });
  }

  protected setLabelFilter(id: string, selected: boolean): void {
    this.service.setLabelFilter(id, selected);
  }
  protected resetFilters(): void {
    this.service.reset();
  }
  protected setDepartmentFilter(mode: DepartmentFilterMode, id: string, selected: boolean): void {
    this.service.setDepartmentFilter(mode, id, selected);
  }
}
