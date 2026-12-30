import type { AccessPermission, AccessPermissionOption } from './contracts/user-access';

/** Catálogo de autorização compartilhado pela gestão, navegação e API. */
export const MODULE_ACCESS_OPTIONS: readonly AccessPermissionOption[] = [
  {
    id: 'citizens.access',
    name: 'Acessar Munícipes',
    description: 'Abrir a lista, as fichas e a busca de munícipes.',
    adminOnly: false,
  },
  {
    id: 'tasks.access',
    name: 'Acessar Tarefas',
    description: 'Abrir o quadro e os detalhes das tarefas.',
    adminOnly: false,
  },
  {
    id: 'requests.access',
    name: 'Acessar Solicitações',
    description: 'Abrir a lista e os detalhes das solicitações.',
    adminOnly: false,
  },
  {
    id: 'conversations.access',
    name: 'Acessar Conversas',
    description: 'Acessar conversas e seus detalhes disponíveis.',
    adminOnly: false,
  },
  {
    id: 'bills.access',
    name: 'Acessar Projetos de lei',
    description: 'Exibir o acesso ao módulo de projetos de lei, ainda em preparação.',
    adminOnly: false,
  },
  {
    id: 'laws.access',
    name: 'Acessar Leis',
    description: 'Exibir o acesso ao módulo de leis, ainda em preparação.',
    adminOnly: false,
  },
  {
    id: 'reports.access',
    name: 'Acessar Relatórios',
    description: 'Consultar o relatório de horas trabalhadas.',
    adminOnly: false,
  },
  {
    id: 'automations.access',
    name: 'Acessar Automações',
    description:
      'Consultar modelos, conjuntos, regras e execuções. Alterações exigem Gerenciar automações.',
    adminOnly: false,
  },
  {
    id: 'referrals.access',
    name: 'Acessar Árvore',
    description: 'Consultar os ramos da árvore de indicações.',
    adminOnly: false,
  },
];

/** null nega caminhos desconhecidos; regras específicas precedem as rotas de detalhe. */
export function routePermissions(path: string): readonly AccessPermission[] | null {
  const parts = path.split('/').filter(Boolean);
  if (!parts.length || path === '/sair') return [];
  const read = (
    permission: AccessPermission,
    ...extra: AccessPermission[]
  ): readonly AccessPermission[] => ['records.read', permission, ...extra];
  switch (parts[0]) {
    case 'configuracoes':
      if (parts.length === 2 && parts[1] === 'whatsapp')
        return ['access.manage', 'citizens.access', 'records.read'];
      return parts.length === 1 ||
        (parts.length === 2 && ['usuarios', 'backups', 'whatsapp'].includes(parts[1]))
        ? ['access.manage']
        : null;
    case 'municipes':
      if (parts.length === 1 || parts.length === 2)
        return read(
          'citizens.access',
          ...(['novo', 'enderecos'].includes(parts[1]) ? ['records.write' as const] : []),
        );
      return parts.length === 3 && parts[2] === 'editar'
        ? read('citizens.access', 'records.write')
        : null;
    case 'solicitacoes':
      if (parts.length === 1) return read('requests.access');
      if (parts.length === 2) {
        if (['departamentos', 'padroes', 'etiquetas'].includes(parts[1]))
          return read('requests.access', 'catalogs.manage');
        return read('requests.access', ...(parts[1] === 'nova' ? ['records.write' as const] : []));
      }
      return parts.length === 3 && parts[2] === 'editar'
        ? read('requests.access', 'records.write')
        : null;
    case 'kanban':
      return parts.length === 1
        ? read('tasks.access')
        : parts.length === 2 && parts[1] === 'etiquetas'
          ? read('tasks.access', 'catalogs.manage')
          : null;
    case 'relatorios':
      return parts.length === 1 || (parts.length === 2 && parts[1] === 'horas-trabalhadas')
        ? read('reports.access')
        : null;
    case 'automacoes':
      return parts.length === 1 ? read('automations.access') : null;
    case 'arvore':
      return parts.length <= 2 ? read('referrals.access') : null;
    case 'etiquetas':
      return parts.length === 1 ? read('citizens.access', 'labels.print') : null;
    case 'comunicados':
      return parts.length === 1 || (parts.length === 2 && parts[1] === 'modelos')
        ? ['access.manage', 'citizens.access', 'records.read']
        : null;
    case 'conversas':
      if (parts.length === 1)
        return ['access.manage', 'conversations.access', 'citizens.access', 'records.read'];
      return parts.length <= 2 ? read('conversations.access') : null;
    case 'projetos-de-lei':
      return parts.length === 1 ? read('bills.access') : null;
    case 'leis':
      return parts.length === 1 ? read('laws.access') : null;
    case 'interacoes':
    case 'agendamentos':
      return parts.length === 2 ? read('citizens.access') : null;
    default:
      return null;
  }
}

export function canAccessRoute(
  path: string,
  granted: readonly AccessPermission[],
  canManageUsers: boolean,
): boolean {
  const required = routePermissions(path);
  return (
    required !== null &&
    required.every((permission) =>
      permission === 'access.manage' ? canManageUsers : granted.includes(permission),
    )
  );
}
