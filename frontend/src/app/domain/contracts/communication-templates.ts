import type { CitizenListQuery } from '../../features/citizens/models/citizen-list';

export type CommunicationAudience =
  | { readonly kind: 'all'; readonly label: string }
  | { readonly kind: 'selected'; readonly label: string; readonly citizenIds: readonly string[] }
  | { readonly kind: 'query'; readonly label: string; readonly query: CitizenListQuery };

export interface CommunicationMedia {
  readonly key: string;
  readonly kind: 'image' | 'video' | 'audio' | 'document' | 'sticker';
  readonly url: string;
  readonly fileReference?: string;
  readonly name: string;
  readonly mimeType: string;
  readonly size: number;
  readonly sha256?: string;
  readonly caption: string;
  readonly voice?: boolean;
}
export type CommunicationPart =
  | {
      readonly key: string;
      readonly kind: 'text';
      readonly text: string;
      readonly linkPreview: boolean;
    }
  | CommunicationMedia
  | {
      readonly key: string;
      readonly kind: 'location';
      readonly latitude: number;
      readonly longitude: number;
      readonly name: string;
      readonly address: string;
    }
  | {
      readonly key: string;
      readonly kind: 'contact';
      readonly name: string;
      readonly phone: string;
    };

export interface CommunicationTemplateDraft {
  readonly name: string;
  readonly parts: readonly CommunicationPart[];
  readonly audience: CommunicationAudience;
}
export interface CommunicationTemplate extends CommunicationTemplateDraft {
  readonly id: string;
  readonly version: number;
  readonly updatedAt: string;
}
export interface CommunicationTemplateCatalog {
  readonly fields: readonly {
    readonly key: string;
    readonly label: string;
    readonly example: string;
  }[];
  readonly mediaKinds: readonly {
    readonly value: CommunicationPart['kind'];
    readonly label: string;
  }[];
}
export interface CommunicationTemplateOperations {
  loadCommunicationAudienceMembers(
    ids: readonly string[],
  ): Promise<readonly { readonly id: string; readonly name: string }[]>;
  loadCommunicationTemplateCatalog(): Promise<CommunicationTemplateCatalog>;
  loadCommunicationTemplates(): Promise<readonly CommunicationTemplate[]>;
  saveCommunicationTemplate(
    id: string | null,
    draft: CommunicationTemplateDraft,
    expectedVersion: number | null,
  ): Promise<CommunicationTemplate>;
  deleteCommunicationTemplate(id: string, expectedVersion: number): Promise<void>;
}
