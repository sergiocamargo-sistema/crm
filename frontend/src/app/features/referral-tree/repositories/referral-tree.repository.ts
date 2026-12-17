import { InjectionToken } from '@angular/core';
import type { ReferralTreeBranch, ReferralTreeQuery } from '../models/referral-tree';

export interface ReferralTreeRepository {
  loadBranch(id: string | null, query?: ReferralTreeQuery): Promise<ReferralTreeBranch | null>;
}

export const REFERRAL_TREE_REPOSITORY = new InjectionToken<ReferralTreeRepository>(
  'ReferralTreeRepository',
);
