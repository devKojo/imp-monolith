// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { sitePageContent, type SitePageId } from './pages';

const IDS: SitePageId[] = ['terms', 'privacy', 'help', 'report'];

describe('sitePageContent', () => {
  it.each(IDS)('%s has a title, a lead and complete sections', (id) => {
    const page = sitePageContent(id);
    expect(page.title.length).toBeGreaterThan(0);
    expect(page.lead.length).toBeGreaterThan(0);
    expect(page.sections.length).toBeGreaterThan(0);
    for (const s of page.sections) {
      expect(s.heading).not.toMatch(/^site\./);
      expect(s.body.length).toBeGreaterThan(0);
      expect(s.body).not.toContain('{');
    }
  });
});
