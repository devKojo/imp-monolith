import { t, type AppTextKey } from '../../i18n';

export type SitePageId = 'terms' | 'privacy' | 'help' | 'report';

/** How many sections each page has in the string catalogue (`site.<page>.s1.h` and `.p`, and so on). */
const SECTION_COUNT: Record<SitePageId, number> = { terms: 5, privacy: 4, help: 4, report: 3 };

export interface SitePageContent {
  title: string;
  lead: string;
  sections: Array<{ heading: string; body: string }>;
}

/** Copy for the static public pages (terms, privacy, help, report abuse), read from the string catalogue. */
export function sitePageContent(id: SitePageId): SitePageContent {
  const key = (suffix: string) => `site.${id}.${suffix}` as AppTextKey;
  return {
    title: t(key('title')),
    lead: t(key('lead')),
    sections: Array.from({ length: SECTION_COUNT[id] }, (_, i) => ({
      heading: t(key(`s${i + 1}.h`)),
      body: t(key(`s${i + 1}.p`)),
    })),
  };
}
