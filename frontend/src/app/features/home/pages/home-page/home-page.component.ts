import { FeedbackMessageComponent } from '../../../../shared/components/feedback-message/feedback-message.component';
import { Component, computed, inject, signal } from '@angular/core';
import { ModuleAccessService } from '../../../../core/services/module-access.service';
import { NgOptimizedImage } from '@angular/common';
import { IconComponent, type IconName } from '../../../../shared/components/icon/icon.component';
import { TeamCollaborationService } from '../../../../core/services/team-collaboration.service';
import { RouterLink } from '@angular/router';

interface HomeModule {
  readonly id: string;
  readonly label: string;
  readonly icon: IconName;
  readonly route?: string;
}

@Component({
  selector: 'app-home-page',
  imports: [FeedbackMessageComponent, IconComponent, NgOptimizedImage, RouterLink],
  templateUrl: './home-page.component.html',
  styleUrl: './home-page.component.scss',
})
export class HomePageComponent {
  private readonly access = inject(ModuleAccessService);
  protected readonly firstName = inject(TeamCollaborationService).actor.name.split(' ')[0];
  protected readonly selectedModule = signal('');
  private readonly moduleCatalog: readonly HomeModule[] = [
    { id: 'municipes', label: 'Munícipes', icon: 'users', route: '/municipes' },
    { id: 'kanban', label: 'Tarefas', icon: 'kanban', route: '/kanban' },
    { id: 'solicitacoes', label: 'Solicitações', icon: 'clipboard', route: '/solicitacoes' },
    { id: 'conversas', label: 'Conversas', icon: 'message', route: '/conversas' },
    { id: 'comunicados', label: 'Envios', icon: 'bell', route: '/comunicados' },
    { id: 'projetos-de-lei', label: 'Projetos de lei', icon: 'filePen' },
    { id: 'leis', label: 'Leis', icon: 'scales' },
    {
      id: 'relatorios',
      label: 'Relatórios',
      icon: 'chart',
      route: '/relatorios/horas-trabalhadas',
    },
    {
      id: 'configuracoes',
      label: 'Configurações',
      icon: 'settings',
      route: '/configuracoes/usuarios',
    },
    { id: 'automacoes', label: 'Automações', icon: 'workflow', route: '/automacoes' },
    { id: 'arvore', label: '+20', icon: 'tree', route: '/arvore' },
  ];
  protected readonly modules = computed(() =>
    this.moduleCatalog.filter((module) => this.access.canOpen(module.route ?? '/' + module.id)),
  );

  protected selectModule(label: string): void {
    this.selectedModule.set(label);
  }
  protected dismissNotice(): void {
    this.selectedModule.set('');
  }
}
