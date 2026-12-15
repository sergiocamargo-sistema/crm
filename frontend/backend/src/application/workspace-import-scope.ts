import type { RegistrationMemory } from '../../../src/app/domain/citizen-registration';
import type { CitizenRegistrationCommand } from '../../../src/app/features/citizens/models/citizen-registration';
import type { WorkspaceScope } from './workspace-records';

export function citizenRegistrationScope(
  command: Pick<CitizenRegistrationCommand, 'requestId' | 'review'>,
): WorkspaceScope {
  return async (records) => {
    const [priorReview] = await Promise.all([
      records.one<RegistrationMemory['reviews'][number]>(
        'crm.registration.reviews',
        command.requestId,
      ),
      records.one('crm.registration.completed', command.requestId),
      records.one('config', 'registrationConfiguration'),
      records.group('crm.categoryCatalog'),
      // A assinatura da revisão inclui todos os candidatos, na ordem persistida.
      records.group('crm.citizens'),
    ]);
    const tokens = [...new Set([priorReview?.[1], command.review?.token])]
      .filter((token) => token !== undefined)
      .filter((token) => token !== command.requestId);
    await Promise.all(tokens.map((token) => records.one('crm.registration.reviews', token)));
  };
}

export function citizenAvatarScope(citizenId: string): WorkspaceScope {
  return async (records) => {
    await Promise.all([
      records.one('crm.citizens', citizenId),
      records.one('crm.profileEdits', citizenId),
      records.one('config', 'registrationConfiguration'),
    ]);
  };
}

export function requestCreationScope(citizenId: string | null, occurredAt: string): WorkspaceScope {
  const year = occurredAt.slice(0, 4);
  return async (records) => {
    const requestGroup = { field: 'group', operator: 'equals', value: 'crm.requests' } as const;
    await Promise.all([
      citizenId ? records.one('crm.citizens', citizenId) : Promise.resolve(),
      records.groups(
        'crm.departments',
        'crm.requestPatterns',
        'crm.taskLabels',
        'crm.kanbanColumns',
        'crm.automation.rules',
        'crm.automation.sets',
        'crm.automation.templates',
      ),
      // O domínio calcula o próximo número sobre os protocolos deste ano.
      records.find(
        [
          requestGroup,
          { field: 'value.record.protocol', operator: 'greater-than', value: `${year}-` },
          { field: 'value.record.protocol', operator: 'at-most', value: `${year}.` },
        ],
        { order: { field: 'value.record.protocol', direction: 'ascending' } },
      ),
      // Preservar o primeiro lugar para a solicitação nova, mesmo que seja de outro ano.
      records.find([requestGroup], {
        order: { field: 'position', direction: 'ascending' },
        limit: 1,
      }),
      ...['crm.taskHistory', 'crm.automation.runs'].map((group) =>
        records.find([{ field: 'group', operator: 'equals', value: group }], {
          order: { field: 'position', direction: 'descending' },
          limit: 1,
        }),
      ),
    ]);
  };
}
