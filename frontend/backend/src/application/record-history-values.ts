import { isDeepStrictEqual } from 'node:util';
import type { RecordHistoryChange } from '../../../src/app/domain/contracts/record-history';
import { plain, immutableGroup, type HistoryPatch } from './record-history-capture';

const labels: Readonly<Record<string, string>> = {
  name: 'Nome',
  title: 'Título',
  description: 'Descrição',
  text: 'Texto',
  number: 'Número',
  phones: 'Telefones',
  emails: 'E-mails',
  documents: 'Documentos',
  addresses: 'Endereços',
  address: 'Endereço',
  neighborhood: 'Bairro',
  street: 'Logradouro',
  complement: 'Complemento',
  city: 'Cidade',
  state: 'UF',
  postalCode: 'CEP',
  reference: 'Referência',
  observations: 'Observações',
  categories: 'Categorias',
  cabinetRating: 'Avaliação do gabinete',
  whatsappCommunicationsOptOut: 'Não deseja receber comunicados no WhatsApp',
  birthDate: 'Nascimento',
  occupation: 'Profissão',
  gender: 'Sexo',
  cra: 'CRA',
  photos: 'Fotos',
  personalData: 'Dados pessoais',
  status: 'Situação',
  priority: 'Prioridade',
  department: 'Departamento',
  departmentId: 'Departamento',
  patternId: 'Padrão',
  dueAt: 'Prazo',
  createdAt: 'Data de criação',
  occurredAt: 'Data da interação',
  registeredAt: 'Data de cadastro',
  assigneeIds: 'Responsáveis',
  labelIds: 'Categorias',
  customColumnId: 'Coluna',
  completedAt: 'Conclusão',
  referrerId: 'Indicação',
  citizenId: 'Munícipe solicitante',
  requestId: 'Solicitação',
  taskId: 'Tarefa',
  parentId: 'Comentário respondido',
  label: 'Descrição',
  value: 'Valor',
  issuer: 'Órgão emissor',
  type: 'Tipo',
  kind: 'Tipo',
  direction: 'Direção',
  createdBy: 'Cadastrado por',
  author: 'Autor',
  responsible: 'Responsável',
  channel: 'Canal',
  attachments: 'Anexos',
  comments: 'Comentários',
  tasks: 'Tarefas',
  awareness: 'Munícipes cientes',
  conversation: 'Conversa',
  messages: 'Mensagens',
  sentAt: 'Data da mensagem',
  size: 'Tamanho em bytes',
  mimeType: 'Formato',
  protocol: 'Protocolo',
  socialLinks: 'Redes sociais',
  website: 'Site',
  url: 'Link',
  instagram: 'Instagram',
  facebook: 'Facebook',
};
const hidden = new Set([
  'id',
  'key',
  'history',
  'changes',
  'fileReference',
  'src',
  'callUrl',
  'whatsappUrl',
  'searchText',
  'automation',
  'creationReview',
  'createdByAccessId',
  'createdByUserId',
  'responsibleAccessId',
  'responsibleUserId',
]);
const textLabels: Readonly<Record<string, string>> = {
  pending: 'Pendente',
  completed: 'Concluída',
  'in-progress': 'Em andamento',
  open: 'Aberta',
  closed: 'Encerrada',
  active: 'Ativa',
  passive: 'Passiva',
};

export function historyChanges(
  patches: readonly HistoryPatch[],
  referenceNames: Readonly<Record<string, string>> = {},
): RecordHistoryChange[] {
  const names = new Map<string, string>(Object.entries(referenceNames));
  for (const patch of patches)
    for (const item of [patch.before, patch.after]) {
      const value = item?.value;
      if (plain(value)) {
        const name = value['name'] ?? value['title'];
        if (typeof value['id'] === 'string' && typeof name === 'string')
          names.set(value['id'], name);
        if (plain(value['record']) && typeof value['record']['title'] === 'string')
          names.set(item!.key, value['record']['title']);
      }
    }
  const format = (value: unknown, key: string): string => {
    if (value === null || value === undefined || value === '') return 'Não informado';
    if (typeof value === 'boolean') return value ? 'Sim' : 'Não';
    if (typeof value === 'string') {
      if (names.has(value)) return names.get(value)!;
      if (key.endsWith('Id') || key.endsWith('Ids')) return 'Vínculo com registro cadastrado';
      if (key === 'status' || key === 'direction') return textLabels[value] ?? value;
      return value;
    }
    if (Array.isArray(value))
      return value.length ? value.map((item) => format(item, key)).join('\n') : 'Nenhum';
    if (plain(value)) {
      const lines = Object.entries(value)
        .filter(
          ([field, item]) =>
            !hidden.has(field) &&
            !(field === 'url' && typeof item === 'string' && item.startsWith('crm-file://')),
        )
        .map(
          ([field, item]) =>
            `${key === 'emails' && field === 'address' ? 'E-mail' : (labels[field] ?? 'Informação')}: ${format(item, field)}`,
        );
      if (key === 'phones')
        lines.push(
          `WhatsApp: ${typeof value['whatsappUrl'] === 'string' && value['whatsappUrl'] ? 'Sim' : 'Não'}`,
        );
      return lines.join('\n') || 'Arquivo vinculado';
    }
    return String(value);
  };
  const changes: RecordHistoryChange[] = [];
  const walk = (before: unknown, after: unknown, path: string[], prefix: string): void => {
    if (isDeepStrictEqual(before, after)) return;
    const key = path.at(-1) ?? '';
    if (hidden.has(key)) return;
    if (
      (plain(before) || before === undefined) &&
      (plain(after) || after === undefined) &&
      (plain(before) || plain(after))
    ) {
      const old = plain(before) ? before : {};
      const next = plain(after) ? after : {};
      for (const field of new Set([...Object.keys(old), ...Object.keys(next)]))
        walk(old[field], next[field], [...path, field], prefix);
      return;
    }
    if (
      (before === undefined && Array.isArray(after) && !after.length) ||
      (after === undefined && Array.isArray(before) && !before.length)
    )
      return;
    const label = path
      .filter((part) => part !== 'record')
      .map((part) => labels[part] ?? 'Informação')
      .join(' · ');
    const previousText = format(before, key);
    let nextText = format(after, key);
    if (key === 'photos' && previousText === nextText)
      nextText += '\nArquivo ou ordem das fotos alterado.';
    changes.push({
      id: `${prefix}-${changes.length}`,
      label: label || 'Registro',
      before: previousText,
      after: nextText,
    });
  };
  for (const patch of patches) {
    const item = patch.after ?? patch.before!;
    if (
      patch.hideDetails ||
      immutableGroup(item.group) ||
      item.group.startsWith('config') ||
      item.group.startsWith('crm.kanbanOrder.')
    )
      continue;
    walk(
      patch.display
        ? (patch.display.before ?? undefined)
        : patch.before?.empty
          ? undefined
          : patch.before?.value,
      patch.display
        ? (patch.display.after ?? undefined)
        : patch.after?.empty
          ? undefined
          : patch.after?.value,
      [],
      patch.id,
    );
  }
  return changes;
}
