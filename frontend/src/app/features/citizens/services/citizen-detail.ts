import type {
  CitizenActivitySection,
  CitizenActivityItem,
} from '../../../domain/contracts/citizen-profile';
import { PagedReadStore } from '../../../core/stores/paged-read-store';
import { RemoteReadStore } from '../../../core/stores/read-store';
import { computed, type Signal, inject, Service } from '@angular/core';
import type { CabinetRating } from '../../../core/models/cabinet-rating';
import { CITIZEN_DETAIL_REPOSITORY } from '../repositories/citizen-detail-repository';
import type {
  CitizenDetail,
  NewCitizenInteraction,
  NewConversationInteraction,
  TimelineFilters,
} from '../models/citizen-detail';
import { INTERACTION_CHANNELS } from '../models/citizen-detail';
import type { TimelineEntry } from '../../activities/models/timeline-entry';

const calendarDateFormatter = new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'America/Sao_Paulo',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

export const interactionCalendarDate = (occurredAt: string): string =>
  calendarDateFormatter.format(new Date(occurredAt));

const normalize = (text: string): string =>
  text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLocaleLowerCase('pt-BR');

@Service()
export class CitizenDetailService {
  private readonly repository = inject(CITIZEN_DETAIL_REPOSITORY);

  observeCitizen(id: Signal<string>) {
    return new RemoteReadStore(
      () => this.repository.loadCitizenProfile(id()),
      null,
      id,
      undefined,
      ['citizens', 'requests'],
    );
  }
  observeActivityCounts(id: Signal<string>, enabled: Signal<boolean>, retry: Signal<number>) {
    return new RemoteReadStore(
      () => {
        retry();
        return this.repository.loadCitizenActivityCounts(id());
      },
      null,
      id,
      enabled,
      ['citizens', 'requests'],
    );
  }
  observeActivities(id: Signal<string>, section: Signal<CitizenActivitySection | null>) {
    return new PagedReadStore<CitizenActivityItem>(
      (page) => this.repository.loadCitizenActivityPage(id(), section() ?? 'requests', page),
      {
        key: () => [id(), section()],
        enabled: () => section() !== null,
        limit: 20,
        topics: ['citizens', 'requests'],
      },
    );
  }
  observeTimeline(id: Signal<string>, enabled?: Signal<boolean>) {
    return new RemoteReadStore(() => this.loadTimeline(id()), [], id, enabled);
  }
  observeContactDepartments(enabled: Signal<boolean>, retry: Signal<number>) {
    return new RemoteReadStore(
      async () => {
        retry();
        return [...(await this.repository.listDepartments())].sort((a, b) =>
          a.name.localeCompare(b.name, 'pt-BR'),
        );
      },
      [],
      undefined,
      enabled,
    );
  }

  async loadDetail(citizenId: string): Promise<CitizenDetail | null> {
    return await this.repository.loadDetail(citizenId);
  }
  async loadTimeline(citizenId: string): Promise<readonly TimelineEntry[]> {
    return await this.repository.loadCitizenTimeline(citizenId);
  }

  async saveObservations(citizenId: string, text: string): Promise<void> {
    if (text.length > 5000) throw new Error('A observação deve ter até 5.000 caracteres.');
    await this.repository.saveObservations(citizenId, text.trim());
  }

  async saveWhatsappCommunicationsOptOut(citizenId: string, value: boolean): Promise<void> {
    const result = await this.repository.updateCitizen(citizenId, {
      requestId: crypto.randomUUID(),
      changes: { whatsappCommunicationsOptOut: value },
    });
    if (result.kind === 'review')
      throw new Error(
        'Abra a edição da ficha para revisar os dados antes de salvar a preferência.',
      );
  }
  async saveCabinetRating(citizenId: string, rating: CabinetRating | null): Promise<void> {
    await this.repository.saveCabinetRating(citizenId, rating);
  }

  async registerInteraction(
    citizenId: string,
    interaction: NewConversationInteraction,
  ): Promise<void> {
    const channel = INTERACTION_CHANNELS.find((item) => item.value === interaction.channel);
    if (!channel) throw new Error('Selecione o tipo de interação.');
    const description = interaction.description.trim();
    if (!description || description.length > 1500)
      throw new Error('Descreva o que foi conversado em até 1.500 caracteres.');
    await this.registerContact(citizenId, {
      type: 'conversation',
      channel: channel.value,
      description,
      title: channel.label,
      occurredAt: new Date().toISOString(),
      direction: 'active',
      department: 'Gabinete',
    });
  }

  async registerContact(citizenId: string, contact: NewCitizenInteraction): Promise<void> {
    const request = contact.requestId
      ? (await this.repository.loadDetail(citizenId))?.requests.find(
          (item) => item.id === contact.requestId,
        )
      : null;
    if (contact.requestId && !request)
      throw new Error('A solicitação não pertence a este munícipe.');
    const title = contact.title.trim();
    const description = contact.description.trim();
    if (!title || !description || !Number.isFinite(Date.parse(contact.occurredAt))) {
      throw new Error('Preencha título, descrição e data do contato.');
    }
    const occurredAt = new Date(contact.occurredAt).toISOString();
    if (contact.type === 'request') {
      await this.repository.createRequest(citizenId, {
        title,
        description,
        occurredAt,
        department: contact.department,
        departmentId: contact.departmentId,
        direction: contact.direction,
      });
      return;
    }
    await this.repository.registerContact(citizenId, {
      ...contact,
      ...(request
        ? { protocol: request.protocol, department: request.department || contact.department }
        : {}),
      title,
      description,
      occurredAt,
    });
  }

  filterTimeline(
    interactions: readonly TimelineEntry[],
    filters: TimelineFilters,
  ): readonly TimelineEntry[] {
    const terms = normalize(filters.query.trim()).split(/\s+/).filter(Boolean);
    return interactions
      .filter((interaction) => {
        const date = interactionCalendarDate(interaction.occurredAt);
        const text = normalize(
          `${interaction.title} ${interaction.description} ${interaction.department} ${interaction.author} ${interaction.protocol ?? ''} ${interaction.contextLabel ?? ''}`,
        );
        return (
          (!filters.from || date >= filters.from) &&
          (!filters.to || date <= filters.to) &&
          (!filters.department || interaction.department === filters.department) &&
          (!filters.type || interaction.type === filters.type) &&
          terms.every((term) => text.includes(term))
        );
      })
      .sort((a, b) => Date.parse(b.occurredAt) - Date.parse(a.occurredAt));
  }
}
