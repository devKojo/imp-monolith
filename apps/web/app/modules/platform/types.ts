import type { PrizeKind } from '../rewards/types';

export type CrossBusiness = { destinationBusinesses: number; networkBusinesses: number };

/** An award waiting for review or held, as `GET /platform/reviews` returns it. */
export type ReviewItem = {
  awardId: string;
  status: 'PENDING_REVIEW' | 'HELD';
  riskScore: number;
  riskReasons: string[];
  crossBusiness: CrossBusiness;
  businessName: string;
  campaignTitle: string;
  winnerName: string;
  kind: PrizeKind;
  amountMinor: number | null;
  currency: string | null;
  createdAt: string;
};
export type ReviewPage = { items: ReviewItem[]; total: number };

export type ReportStatus = 'OPEN' | 'REVIEWED' | 'DISMISSED';
export type ReportItem = {
  id: string;
  awardId: string;
  status: ReportStatus;
  reason: string;
  details: string;
  severity: number;
  reporterName: string;
  businessName: string;
  campaignTitle: string;
  createdAt: string;
  businessOpenReports: number;
  businessScamScore: number;
  resolution: string;
};
export type ReportPage = { items: ReportItem[]; total: number };

export type Decision = 'release' | 'reject' | 'revoke';

export type FlagStatus = 'OPEN' | 'REVIEWED' | 'DISMISSED';
export type FlagKind = 'DUPLICATE_DEVICE' | 'SHARED_NETWORK';

/** An account raised for review because its join matches other accounts; other accounts are only counted. */
export type FlagItem = {
  id: string;
  status: FlagStatus;
  kind: FlagKind;
  /** Accounts that joined the campaign from the same network (and browser, for a duplicate device). */
  accounts: number;
  userName: string;
  businessName: string;
  campaignTitle: string;
  createdAt: string;
  resolution: string;
};

export type FlagPage = { items: FlagItem[]; total: number };
