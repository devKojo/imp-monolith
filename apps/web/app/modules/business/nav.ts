import type { NavItem } from '@imp/ui/app/components/UiSidebarNav.vue';
import { t } from '../../i18n';

export type ConsoleSection =
  'overview' | 'campaigns' | 'participants' | 'rewards' | 'team' | 'profile';

/** Owners and administrators manage the team; the server enforces it, the menu only follows. */
export const canManageTeam = (role: string | undefined): boolean =>
  role === 'BUSINESS_OWNER' || role === 'BUSINESS_ADMINISTRATOR';

/**
 * The business console navigation. One definition, so every console page shows the same menu. The
 * Team entry appears only for roles that can use it (permission-honest UI, spec 7.3).
 */
export function consoleNav(current: string, role?: string): NavItem[] {
  const items: Array<{ id: ConsoleSection; to: string; icon: NavItem['icon'] }> = [
    { id: 'overview', to: '/app', icon: 'grid' },
    { id: 'campaigns', to: '/app/campaigns', icon: 'rocket' },
    { id: 'participants', to: '/app/participants', icon: 'users' },
    { id: 'rewards', to: '/app/rewards', icon: 'gift' },
    ...(canManageTeam(role)
      ? [{ id: 'team' as const, to: '/app/team', icon: 'shield-check' as const }]
      : []),
    { id: 'profile', to: '/app/profile', icon: 'user' },
  ];
  return items.map((i) => ({
    label: t(`console.nav.${i.id}` as const),
    to: i.to,
    ...(i.icon ? { icon: i.icon } : {}),
    current: i.id === current,
  }));
}
