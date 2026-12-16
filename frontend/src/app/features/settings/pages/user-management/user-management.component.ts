import { FeedbackMessageComponent } from '../../../../shared/components/feedback-message/feedback-message.component';
import { OnVisibleDirective } from '../../../../shared/directives/on-visible.directive';
import { PageLoaderComponent } from '../../../../shared/components/page-loader/page-loader.component';
import { LoadingSpinnerComponent } from '../../../../shared/components/loading-spinner/loading-spinner.component';
import { AuthorizedRouteDirective } from '../../../../shared/directives/authorized-route.directive';
import { DatePipe } from '@angular/common';
import {
  afterNextRender,
  Component,
  computed,
  DestroyRef,
  effect,
  ElementRef,
  inject,
  signal,
  viewChild,
} from '@angular/core';
import { disabled, email, form, FormField, maxLength, required } from '@angular/forms/signals';
import { RouterLink } from '@angular/router';
import { SessionContext } from '../../../../core/backend/session-context';
import { MAX_USER_ACCESS_BATCH } from '../../../../domain/contracts/user-management';
import type {
  AccessPermission,
  AccessRole,
  UserAccessBatchPatch,
  UserAccessDraft,
  UserAccessHistory,
  UserAccessRecord,
} from '../../../../domain/contracts/user-management';
import { CheckboxOptionComponent } from '../../../../shared/components/checkbox-option/checkbox-option.component';
import { IconComponent } from '../../../../shared/components/icon/icon.component';
import { ManagementDialogComponent } from '../../../../shared/components/management-dialog/management-dialog.component';
import { ToastComponent } from '../../../../shared/components/toast/toast.component';
import { UserManagementService } from '../../services/user-management.service';

interface EditorDraft {
  name: string;
  email: string;
  role: AccessRole;
  active: boolean;
  mode: 'profile' | 'custom';
  permissions: readonly AccessPermission[];
}
const emptyEditorDraft = (): EditorDraft => ({
  name: '',
  email: '',
  role: 'member',
  active: true,
  mode: 'profile',
  permissions: [],
});
interface BatchDraft {
  role: '' | AccessRole;
  active: 'keep' | 'activate' | 'deactivate';
  mode: UserAccessBatchPatch['permissions']['mode'];
  permissions: readonly AccessPermission[];
}
const emptyBatchDraft = (): BatchDraft => ({
  role: '',
  active: 'keep',
  mode: 'keep',
  permissions: [],
});
const batchPermissionLabels: Readonly<Record<BatchDraft['mode'], string>> = {
  keep: 'Manter permissões atuais',
  profile: 'Usar permissões do perfil',
  add: 'Adicionar permissões',
  remove: 'Retirar permissões',
  replace: 'Substituir permissões',
};
@Component({
  selector: 'app-user-management',
  imports: [
    FeedbackMessageComponent,
    OnVisibleDirective,
    PageLoaderComponent,
    LoadingSpinnerComponent,
    AuthorizedRouteDirective,
    DatePipe,
    RouterLink,
    FormField,
    IconComponent,
    ManagementDialogComponent,
    CheckboxOptionComponent,
    ToastComponent,
  ],
  templateUrl: './user-management.component.html',
  styleUrl: './user-management.component.scss',
})
export class UserManagementComponent {
  protected readonly service = inject(UserManagementService);
  protected readonly history = this.service.history;
  private readonly session = inject(SessionContext);
  private readonly destroyRef = inject(DestroyRef);
  protected readonly state = this.service.store;
  protected readonly allowed = computed(
    () => this.session.profile()?.access?.canManageUsers === true && !this.state.forbidden(),
  );
  protected readonly searchForm = form(this.state.search);
  protected readonly editing = signal<UserAccessRecord | null>(null);
  protected readonly selection = signal<ReadonlyMap<string, UserAccessRecord>>(new Map());
  protected readonly selectionLimit = MAX_USER_ACCESS_BATCH;
  protected readonly editingBatch = signal<readonly UserAccessRecord[]>([]);
  protected readonly inBatch = computed(() => this.editingBatch().length > 0);
  protected readonly batchDraft = signal<BatchDraft>(emptyBatchDraft());
  protected readonly batchForm = form(this.batchDraft, (schema) => {
    disabled(schema.role, () => this.state.saving() || this.refreshing());
    disabled(schema.active, () => this.state.saving() || this.refreshing());
    disabled(schema.mode, () => this.state.saving() || this.refreshing());
  });
  protected readonly hasBatchChanges = computed(() => {
    const { role, active, mode, permissions } = this.batchDraft();
    if ((mode === 'add' || mode === 'remove') && !permissions.length) return false;
    return !!role || active !== 'keep' || mode !== 'keep';
  });
  protected readonly usesBatchPermissionList = computed(() => {
    const { mode } = this.batchDraft();
    return mode === 'add' || mode === 'remove' || mode === 'replace';
  });
  protected readonly batchPermissionLabel = computed(
    () => batchPermissionLabels[this.batchDraft().mode],
  );
  protected readonly draft = signal<EditorDraft>(emptyEditorDraft());
  protected readonly confirming = signal(false);
  protected readonly attempted = signal(false);
  protected readonly refreshing = signal(false);
  protected readonly status = signal('');
  protected readonly toastMessage = signal('');
  protected readonly ownUser = computed(() => this.editing()?.uid === this.state.actorId());
  protected readonly editorForm = form(this.draft, (schema) => {
    required(schema.name);
    maxLength(schema.name, 120);
    required(schema.email);
    email(schema.email);
    maxLength(schema.email, 254);
    required(schema.role);
    disabled(schema.name, () => this.state.saving() || this.refreshing());
    disabled(schema.email, () => this.state.saving() || this.refreshing());
    disabled(schema.role, () => this.state.saving() || this.refreshing() || this.ownUser());
    disabled(schema.mode, () => this.state.saving() || this.refreshing());
  });
  protected readonly nameError = computed(
    () =>
      this.editorForm.name().invalid() && (this.attempted() || this.editorForm.name().touched()),
  );
  protected readonly emailError = computed(
    () =>
      this.editorForm.email().invalid() && (this.attempted() || this.editorForm.email().touched()),
  );
  protected readonly selectedPermissions = computed(() => {
    if (this.inBatch()) return this.batchDraft().permissions;
    return this.draft().mode === 'profile'
      ? (this.state.roles().find((role) => role.id === this.draft().role)?.permissions ?? [])
      : this.draft().permissions;
  });
  protected readonly removedPermissions = computed(() =>
    (this.editing()?.effectivePermissions ?? []).filter(
      (permission) => !this.selectedPermissions().includes(permission),
    ),
  );
  protected readonly dialogTitle = computed(() =>
    this.confirming()
      ? 'Confirmar alteração de acesso'
      : this.inBatch()
        ? 'Editar usuários em lote'
        : this.editing()
          ? 'Editar usuário'
          : 'Autorizar usuário',
  );
  private readonly dialog = viewChild<ManagementDialogComponent>('editorDialog');
  private readonly heading = viewChild.required<ElementRef<HTMLHeadingElement>>('title');
  private readonly nameInput = viewChild<ElementRef<HTMLInputElement>>('nameInput');
  private readonly emailInput = viewChild<ElementRef<HTMLInputElement>>('emailInput');

  constructor() {
    this.service.activate();
    this.destroyRef.onDestroy(() => this.service.deactivate());
    afterNextRender(() => this.heading().nativeElement.focus({ preventScroll: true }));
    effect(() => {
      if (!this.allowed()) {
        this.status.set('');
        this.toastMessage.set('');
        this.selection.set(new Map());
        this.dialog()?.close();
      }
    });
  }
  protected reload(): void {
    this.service.reload();
  }
  protected toggleUser(user: UserAccessRecord, checked: boolean): void {
    this.selection.update((current) => {
      const selected = new Map(current);
      if (!checked) selected.delete(user.id);
      else if (selected.size < this.selectionLimit) selected.set(user.id, user);
      return selected;
    });
  }

  protected clearSelection(): void {
    this.selection.set(new Map());
  }

  protected openBatch(trigger: HTMLElement): void {
    if (this.state.saving() || this.state.loading() || this.selection().size < 2) return;
    const visible = new Map(this.state.users().map((user) => [user.id, user]));
    this.editingBatch.set(
      [...this.selection().values()].map((user) => visible.get(user.id) ?? user),
    );
    this.batchForm().reset(emptyBatchDraft());
    this.open(null, trigger);
  }

  protected open(user: UserAccessRecord | null, trigger: HTMLElement): void {
    if (this.state.saving()) return;
    this.editing.set(user);
    this.attempted.set(false);
    this.confirming.set(false);
    this.status.set('');
    this.toastMessage.set('');
    this.service.clearActionError();
    this.editorForm().reset({
      name: user?.name ?? '',
      email: user?.email ?? '',
      role: user?.role ?? 'member',
      active: user?.active ?? true,
      mode: user?.permissions === null || !user ? 'profile' : 'custom',
      permissions: [...(user?.permissions ?? user?.effectivePermissions ?? [])],
    });
    this.dialog()?.open(trigger);
  }
  protected close(): void {
    this.dialog()?.close();
  }
  protected onEditorClosed(): void {
    this.editing.set(null);
    this.editingBatch.set([]);
    this.batchForm().reset(emptyBatchDraft());
    this.editorForm().reset(emptyEditorDraft());
    this.confirming.set(false);
    this.attempted.set(false);
    this.status.set('');
    this.service.clearActionError();
  }
  protected backToEdit(): void {
    this.confirming.set(false);
    this.dialog()?.focusInitial();
  }
  protected setActive(active: boolean): void {
    this.draft.update((draft) => ({ ...draft, active }));
  }
  protected togglePermission(permission: AccessPermission, checked: boolean): void {
    if (this.inBatch()) {
      this.batchDraft.update((draft) => ({
        ...draft,
        permissions: checked
          ? [...new Set([...draft.permissions, permission])]
          : draft.permissions.filter((value) => value !== permission),
      }));
      return;
    }
    this.draft.update((draft) => {
      const permissions = checked
        ? [...new Set([...draft.permissions, permission])]
        : draft.permissions.filter((value) => value !== permission);
      return {
        ...draft,
        permissions:
          permissions.includes('records.read') && permissions.includes('citizens.access')
            ? permissions
            : permissions.filter((value) => value !== 'search.sync'),
      };
    });
  }
  protected changeRole(): void {
    if (this.draft().role === 'member')
      this.draft.update((draft) => ({
        ...draft,
        permissions: draft.permissions.filter(
          (permission) =>
            !this.state.permissions().find((option) => option.id === permission)?.adminOnly,
        ),
      }));
  }
  protected useCustomPermissions(): void {
    this.draft.update((draft) => ({
      ...draft,
      permissions: [
        ...(this.state.roles().find((role) => role.id === draft.role)?.permissions ?? []),
      ],
    }));
  }
  protected permissionDisabled(permission: { id: AccessPermission; adminOnly: boolean }): boolean {
    if (this.state.saving() || this.refreshing()) return true;
    if (this.inBatch()) return false;
    const selected = this.selectedPermissions();
    return (
      this.draft().mode === 'profile' ||
      (permission.adminOnly &&
        this.draft().role !== 'admin' &&
        !selected.includes(permission.id)) ||
      (this.ownUser() && permission.id === 'access.manage') ||
      (permission.id === 'search.sync' &&
        !selected.includes('search.sync') &&
        (!selected.includes('records.read') || !selected.includes('citizens.access')))
    );
  }

  protected permissionName(permission: AccessPermission): string {
    return this.state.permissions().find((option) => option.id === permission)?.name ?? permission;
  }
  protected roleName(role: AccessRole): string {
    return this.state.roles().find((option) => option.id === role)?.name ?? role;
  }
  protected historyDescription(event: UserAccessHistory): string {
    const changes: string[] = [];
    if (!event.before) return 'Acesso autorizado';
    if (event.before.name !== event.after.name) changes.push('Nome atualizado');
    if (event.before.active !== event.after.active)
      changes.push(event.after.active ? 'Acesso ativado' : 'Acesso desativado');
    if (event.before.role !== event.after.role)
      changes.push(
        `Perfil: ${this.roleName(event.before.role)} → ${this.roleName(event.after.role)}`,
      );
    if (JSON.stringify(event.before.permissions) !== JSON.stringify(event.after.permissions))
      changes.push('Permissões atualizadas');
    return changes.join(' · ') || 'Acesso atualizado';
  }
  protected permissionSummary(permissions: readonly AccessPermission[] | null): string {
    return permissions === null
      ? 'Padrão do perfil'
      : permissions.length
        ? permissions.map((permission) => this.permissionName(permission)).join(', ')
        : 'Nenhuma permissão';
  }
  protected async refreshDraft(): Promise<void> {
    const current = this.editing();
    if ((!current && !this.inBatch()) || this.refreshing()) return;
    this.refreshing.set(true);
    if (!current) {
      const batch = await this.service.latestBatch(this.editingBatch().map(({ id }) => id));
      if (!this.destroyRef.destroyed) {
        if (batch) {
          this.editingBatch.set(batch);
          this.selection.set(new Map(batch.map((user) => [user.id, user])));
          this.backToEdit();
          this.status.set('Usuários recarregados. Revise o lote antes de confirmar.');
        }
        this.refreshing.set(false);
      }
      return;
    }
    const latest = await this.service.latest(current.id, current.email);
    if (!this.destroyRef.destroyed && latest) {
      this.editing.set(latest);
      this.status.set(
        'Dados atuais recarregados. Seu rascunho foi preservado; revise antes de salvar.',
      );
    }
    if (!this.destroyRef.destroyed) this.refreshing.set(false);
  }
  protected async save(event: SubmitEvent): Promise<void> {
    event.preventDefault();
    if (this.state.saving() || this.refreshing() || this.state.conflict()) return;
    if (this.inBatch()) {
      await this.saveBatch();
      return;
    }
    this.attempted.set(true);
    if (this.editorForm().invalid()) {
      (this.editorForm.name().invalid()
        ? this.nameInput()
        : this.emailInput()
      )?.nativeElement.focus();
      return;
    }
    if (
      !this.confirming() &&
      this.editing()?.active &&
      (!this.draft().active || this.removedPermissions().length > 0)
    ) {
      this.confirming.set(true);
      this.dialog()?.focusInitial();
      return;
    }
    const editing = this.editing();
    const draft = this.draft();
    const command: UserAccessDraft = {
      name: draft.name,
      email: draft.email,
      role: draft.role,
      active: draft.active,
      permissions: draft.mode === 'profile' ? null : draft.permissions,
    };
    const saved = await this.service.save(editing?.id ?? null, editing?.version ?? null, command);
    if (this.destroyRef.destroyed || !saved) return;
    this.dialog()?.closeAfterSuccess();
    this.toastMessage.set(
      editing
        ? `Acesso de ${saved.name} atualizado com sucesso.`
        : `${saved.name} cadastrado com sucesso.`,
    );
  }
  private async saveBatch(): Promise<void> {
    if (!this.hasBatchChanges()) return;
    if (!this.confirming()) {
      this.confirming.set(true);
      this.dialog()?.focusInitial();
      return;
    }
    const { role, active, mode, permissions } = this.batchDraft();
    const result = await this.service.saveBatch(
      this.editingBatch().map(({ id, version }) => ({ id, version })),
      {
        role: role || null,
        active: active === 'keep' ? null : active === 'activate',
        permissions:
          mode === 'keep' || mode === 'profile' ? { mode } : { mode, values: permissions },
      },
    );
    if (this.destroyRef.destroyed || !result) return;
    this.clearSelection();
    this.dialog()?.closeAfterSuccess();
    this.toastMessage.set(
      result.changedCount
        ? `${result.changedCount} ${result.changedCount === 1 ? 'acesso atualizado' : 'acessos atualizados'}.`
        : 'Os acessos selecionados já tinham essa configuração.',
    );
  }
}
