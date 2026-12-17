import type { CabinetRating } from '../../../core/models/cabinet-rating';

export interface ReferralTreePerson {
  readonly id: string;
  readonly name: string;
  readonly initials: string;
  readonly cabinetRating: CabinetRating | null;
}

export interface ReferralTreeEntry extends ReferralTreePerson {
  readonly childCount: number;
  readonly ratedChildCount?: number;
}

export interface ReferralTreeBranch {
  readonly ancestry: readonly ReferralTreePerson[];
  readonly entries: readonly ReferralTreeEntry[];
}

export interface ReferralTreeQuery {
  readonly scope: 'roots' | 'parents' | 'direct' | 'descendants';
  readonly search: string;
  readonly childrenMoreThan: number | null;
  readonly ratedChildrenMoreThan: number | null;
  readonly rating: CabinetRating | null;
  readonly starsMoreThan?: number | null;
}
