import { describe, expect, it } from 'vitest';
import { renderEmail } from '../../../shared/email/render-email';

describe('renderEmail', () => {
  it('escapes interpolated values and emits a text alternative', () => {
    const { html, text } = renderEmail({
      preheader: 'pre',
      badge: 'Badge',
      title: 'Join <b>Acme</b>',
      paragraphs: ['Hello "you"'],
      details: [{ label: 'Business', value: 'A&B' }],
      cta: { label: 'Go', url: 'https://x.test/a?token=1&b=2' },
      note: { title: 'Note:', body: 'careful' },
    });
    expect(html).not.toContain('<b>Acme</b>');
    expect(html).toContain('Join &#60;b&#62;Acme&#60;/b&#62;');
    expect(html).toContain('A&#38;B');
    expect(html).toContain('href="https://x.test/a?token=1&#38;b=2"');
    expect(text).toContain('https://x.test/a?token=1&b=2');
    expect(text).toContain('Business: A&B');
  });
});
