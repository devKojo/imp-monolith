import type { IconName } from '@imp/ui/app/icons';
import type { Tone } from '@imp/ui/app/status-vocabulary';
import type { AppTextKey } from '../../i18n';

/**
 * Whether a visitor can take part in a campaign right now, worked out from facts the page already has.
 * Pure rules, no I/O. The server still decides when someone actually joins; this only tells the visitor
 * early and honestly, so nobody finds out after clicking.
 *
 * The campaign carries no targeting rules (audience, age, region), so eligibility is about standing,
 * not demographics: is it open, is there room, and can this kind of account take part.
 */

/** Where the visitor stands: the page's own reading of the session and their entry. */
export type Standing = 'signedOut' | 'business' | 'none' | 'inProgress' | 'done';

export type EligibilityInput = {
  /** False when the page has nothing to enter (an unsupported kind, or a campaign with no content). */
  enterable: boolean;
  standing: Standing;
  startsAt: string | null;
  endsAt: string;
  /** Places left in a prize pool; null when the campaign has no pool (no limit). */
  spotsLeft: number | null;
  now: number;
};

export type EligibilityReason =
  | 'eligible'
  | 'signIn'
  | 'inProgress'
  | 'taken'
  | 'business'
  | 'full'
  | 'notStarted'
  | 'closed'
  | 'unavailable';

export type Eligibility = {
  reason: EligibilityReason;
  /** True when the visitor can join (or carry on) as things stand. */
  eligible: boolean;
  /** True when the answer depends on signing in; it cannot be known yet. */
  unknown: boolean;
};

export function computeEligibility(i: EligibilityInput): Eligibility {
  const result = (reason: EligibilityReason, eligible = false, unknown = false): Eligibility => ({
    reason,
    eligible,
    unknown,
  });
  // Facts about the campaign come first: they hold for everybody.
  if (new Date(i.endsAt).getTime() <= i.now) return result('closed');
  if (!i.enterable) return result('unavailable');
  if (i.startsAt && new Date(i.startsAt).getTime() > i.now) return result('notStarted');
  // Then the visitor: people already in keep their place even when the campaign is full.
  if (i.standing === 'done') return result('taken');
  if (i.standing === 'inProgress') return result('inProgress', true);
  if (i.standing === 'business') return result('business');
  if (i.spotsLeft !== null && i.spotsLeft < 1) return result('full');
  if (i.standing === 'signedOut') return result('signIn', false, true);
  return result('eligible', true);
}

/** How each answer is shown: the label, a one-line reason, and a tone paired with an icon. */
export const ELIGIBILITY_VIEW: Record<
  EligibilityReason,
  { label: AppTextKey; why: AppTextKey; tone: Tone; icon: IconName }
> = {
  eligible: {
    label: 'elig.eligible',
    why: 'elig.eligible.why',
    tone: 'success',
    icon: 'check-circle',
  },
  signIn: { label: 'elig.signIn', why: 'elig.signIn.why', tone: 'info', icon: 'info' },
  inProgress: {
    label: 'elig.inProgress',
    why: 'elig.inProgress.why',
    tone: 'success',
    icon: 'check-circle',
  },
  taken: { label: 'elig.taken', why: 'elig.taken.why', tone: 'success', icon: 'check-circle' },
  business: {
    label: 'elig.business',
    why: 'elig.business.why',
    tone: 'danger',
    icon: 'alert-circle',
  },
  full: { label: 'elig.full', why: 'elig.full.why', tone: 'danger', icon: 'alert-circle' },
  notStarted: {
    label: 'elig.notStarted',
    why: 'elig.notStarted.why',
    tone: 'warning',
    icon: 'clock',
  },
  closed: { label: 'elig.closed', why: 'elig.closed.why', tone: 'danger', icon: 'alert-circle' },
  unavailable: {
    label: 'elig.unavailable',
    why: 'elig.unavailable.why',
    tone: 'danger',
    icon: 'alert-circle',
  },
};
