import { inject } from '@angular/core';
import { LabelPrintService } from './features/labels/services/label-print.service';
import type { Routes } from '@angular/router';
import { authGuard, signOutGuard } from './core/guards/auth.guard';
import { moduleAccessGuard } from './core/guards/module-access.guard';
import { ModuleAccessService } from './core/services/module-access.service';
import { Router } from '@angular/router';
import { userManagementGuard } from './core/guards/user-management.guard';

const loadReferralTree = () =>
  import('./features/referral-tree/pages/referral-tree/referral-tree.component').then(
    (module) => module.ReferralTreeComponent,
  );

const loadCitizenEditor = () =>
  import('./features/citizens/pages/citizen-editor/citizen-editor.component').then(
    (module) => module.CitizenEditorComponent,
  );
const canLeaveCitizenEditor = (component: { canLeave: () => boolean | Promise<boolean> }) =>
  !inject(ModuleAccessService).canOpen(inject(Router).url) || component.canLeave();

const workspaceRoutes: Routes = [
  {
    path: 'conversas',
    title: 'Conversas · Gabinete Sérgio Camargo',
    canActivate: [userManagementGuard],
    loadComponent: () =>
      import('./features/messaging/pages/browser-conversations/browser-conversations.component').then(
        (module) => module.BrowserConversationsComponent,
      ),
  },
  {
    path: 'comunicados/modelos',
    title: 'Modelos de comunicados · Gabinete Sérgio Camargo',
    canActivate: [userManagementGuard],
    loadComponent: () =>
      import('./features/messaging/pages/communication-templates/communication-templates.component').then(
        (module) => module.CommunicationTemplatesComponent,
      ),
  },
  {
    path: 'comunicados',
    title: 'Envios · Gabinete Sérgio Camargo',
    canActivate: [userManagementGuard],
    loadComponent: () =>
      import('./features/messaging/pages/communication-campaigns/communication-campaigns.component').then(
        (module) => module.CommunicationCampaignsComponent,
      ),
  },

  {
    path: 'configuracoes/whatsapp',
    title: 'WhatsApp · Gabinete Sérgio Camargo',
    canActivate: [userManagementGuard],
    loadComponent: () =>
      import('./features/messaging/pages/messaging-settings/messaging-settings.component').then(
        (module) => module.MessagingSettingsComponent,
      ),
  },
  {
    path: 'configuracoes/backups',
    title: 'Backups locais · Gabinete Sérgio Camargo',
    canActivate: [userManagementGuard],
    loadComponent: () =>
      import('./features/backups/pages/backup-page.component').then(
        (module) => module.BackupPageComponent,
      ),
  },
  { path: 'configuracoes', pathMatch: 'full', redirectTo: 'configuracoes/usuarios' },
  {
    path: 'configuracoes/usuarios',
    title: 'Usuários e permissões · Gabinete Sérgio Camargo',
    canActivate: [userManagementGuard],
    loadComponent: () =>
      import('./features/settings/pages/user-management/user-management.component').then(
        (module) => module.UserManagementComponent,
      ),
  },
  {
    path: 'arvore',
    title: '+20 · Gabinete Sérgio Camargo',
    children: [
      { path: '', pathMatch: 'full', loadComponent: loadReferralTree },
      { path: ':id', loadComponent: loadReferralTree },
    ],
  },
  {
    path: 'automacoes',
    title: 'Automações de tarefas · Gabinete Sérgio Camargo',
    canDeactivate: [canLeaveCitizenEditor],
    loadComponent: () =>
      import('./features/automations/pages/automations/automations.component').then(
        (module) => module.AutomationsComponent,
      ),
  },
  {
    path: 'relatorios/horas-trabalhadas',
    title: 'Horas trabalhadas · Gabinete Sérgio Camargo',
    loadComponent: () =>
      import('./features/reports/pages/work-hours/work-hours.component').then(
        (module) => module.WorkHoursComponent,
      ),
  },
  { path: 'relatorios', pathMatch: 'full', redirectTo: 'relatorios/horas-trabalhadas' },
  {
    path: 'kanban/etiquetas',
    title: 'Categorias das tarefas · Gabinete Sérgio Camargo',
    data: { backRoute: '/kanban', backLabel: 'Voltar para Tarefas' },
    loadComponent: () =>
      import('./features/kanban/pages/task-label-management/task-label-management.component').then(
        (module) => module.TaskLabelManagementComponent,
      ),
  },
  {
    path: 'kanban',
    title: 'Tarefas · Gabinete Sérgio Camargo',
    loadComponent: () =>
      import('./features/kanban/pages/kanban-board/kanban-board.component').then(
        (module) => module.KanbanBoardComponent,
      ),
  },
  {
    path: '',
    title: 'Início · Gabinete Sérgio Camargo',
    loadComponent: () =>
      import('./features/home/pages/home-page/home-page.component').then(
        (module) => module.HomePageComponent,
      ),
  },
  {
    path: 'municipes',
    canDeactivate: [canLeaveCitizenEditor],
    title: 'Munícipes · Gabinete Sérgio Camargo',
    loadComponent: () =>
      import('./features/citizens/pages/citizen-list/citizen-list.component').then(
        (module) => module.CitizenListComponent,
      ),
  },
  {
    path: 'municipes/enderecos',
    title: 'Regularizar endereços · Gabinete Sérgio Camargo',
    loadComponent: () =>
      import('./features/citizens/pages/citizen-address-review/citizen-address-review.component').then(
        (module) => module.CitizenAddressReviewComponent,
      ),
  },
  {
    path: 'municipes/novo',
    title: 'Adicionar munícipe · Gabinete Sérgio Camargo',
    canDeactivate: [canLeaveCitizenEditor],
    loadComponent: loadCitizenEditor,
  },
  {
    path: 'municipes/:id/editar',
    title: 'Editar munícipe · Gabinete Sérgio Camargo',
    canDeactivate: [canLeaveCitizenEditor],
    loadComponent: loadCitizenEditor,
  },
  {
    path: 'municipes/:id',
    title: 'Ficha do munícipe · Gabinete Sérgio Camargo',
    loadComponent: () =>
      import('./features/citizens/pages/citizen-detail/citizen-detail.component').then(
        (module) => module.CitizenDetailComponent,
      ),
  },
  {
    path: 'interacoes/:id',
    title: 'Detalhes da interação · Gabinete Sérgio Camargo',
    data: { kind: 'interaction' },
    loadComponent: () =>
      import('./features/activities/pages/activity-detail/activity-detail.component').then(
        (module) => module.ActivityDetailComponent,
      ),
  },
  {
    path: 'solicitacoes',
    title: 'Solicitações · Gabinete Sérgio Camargo',
    loadComponent: () =>
      import('./features/requests/pages/request-list/request-list.component').then(
        (module) => module.RequestListComponent,
      ),
  },
  {
    path: 'solicitacoes/etiquetas',
    title: 'Categorias · Gabinete Sérgio Camargo',
    data: { backRoute: '/solicitacoes', backLabel: 'Voltar para Solicitações' },
    loadComponent: () =>
      import('./features/kanban/pages/task-label-management/task-label-management.component').then(
        (module) => module.TaskLabelManagementComponent,
      ),
  },
  {
    path: 'solicitacoes/departamentos',
    title: 'Secretarias e departamentos · Gabinete Sérgio Camargo',
    loadComponent: () =>
      import('./features/requests/pages/department-management/department-management.component').then(
        (module) => module.DepartmentManagementComponent,
      ),
  },
  {
    path: 'solicitacoes/padroes',
    title: 'Padrões de solicitação · Gabinete Sérgio Camargo',
    loadComponent: () =>
      import('./features/requests/pages/request-pattern-management/request-pattern-management.component').then(
        (module) => module.RequestPatternManagementComponent,
      ),
  },
  {
    path: 'solicitacoes/nova',
    canDeactivate: [canLeaveCitizenEditor],
    title: 'Nova solicitação · Gabinete Sérgio Camargo',
    loadComponent: () =>
      import('./features/requests/pages/request-editor/request-editor.component').then(
        (module) => module.RequestEditorComponent,
      ),
  },
  {
    path: 'solicitacoes/:id/editar',
    title: 'Editar solicitação · Gabinete Sérgio Camargo',
    loadComponent: () =>
      import('./features/requests/pages/request-editor/request-editor.component').then(
        (module) => module.RequestEditorComponent,
      ),
  },
  {
    path: 'solicitacoes/:id',
    title: 'Detalhes da solicitação · Gabinete Sérgio Camargo',
    loadComponent: () =>
      import('./features/requests/pages/request-detail/request-detail.component').then(
        (module) => module.RequestDetailComponent,
      ),
  },
  {
    path: 'conversas/:id',
    title: 'Detalhes da conversa · Gabinete Sérgio Camargo',
    data: { kind: 'conversation' },
    loadComponent: () =>
      import('./features/activities/pages/activity-detail/activity-detail.component').then(
        (module) => module.ActivityDetailComponent,
      ),
  },
  {
    path: 'agendamentos/:id',
    title: 'Detalhes do agendamento · Gabinete Sérgio Camargo',
    data: { kind: 'appointment' },
    loadComponent: () =>
      import('./features/activities/pages/activity-detail/activity-detail.component').then(
        (module) => module.ActivityDetailComponent,
      ),
  },
  {
    path: 'etiquetas',
    resolve: { configuration: () => inject(LabelPrintService).initialize() },
    title: 'Impressão · Gabinete Sérgio Camargo',
    loadComponent: () =>
      import('./features/labels/pages/label-print/label-print.component').then(
        (module) => module.LabelPrintComponent,
      ),
  },
  { path: '**', redirectTo: '' },
];

export const routes: Routes = [
  {
    path: 'login',
    title: 'Entrar · Gabinete Sérgio Camargo',
    loadComponent: () =>
      import('./features/auth/pages/login/login.component').then((module) => module.LoginComponent),
  },
  {
    path: 'sair',
    canActivate: [signOutGuard],
    loadComponent: () =>
      import('./features/auth/pages/login/login.component').then((module) => module.LoginComponent),
  },
  {
    path: '',
    canActivate: [authGuard],
    canActivateChild: [authGuard, moduleAccessGuard],
    loadComponent: () =>
      import('./layout/authenticated-shell/authenticated-shell.component').then(
        (module) => module.AuthenticatedShellComponent,
      ),
    children: workspaceRoutes,
  },
];
