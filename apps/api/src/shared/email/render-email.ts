/**
 * Shared transactional email layout, ported from the "Performance Marketing Nexus" design
 * (imp-monolith/web/email_template). Email clients ignore external CSS, web fonts, SVG and icon
 * fonts, so the layout is table-based with inline styles and system-font fallbacks. Every
 * interpolated value is HTML-escaped. Returns both HTML and a plain-text alternative.
 */

export type EmailDetail = { label: string; value: string };

export type EmailContent = {
  /** Inbox preview text. */
  preheader: string;
  /** Small pill in the header, e.g. "Account security". */
  badge: string;
  title: string;
  /** Paragraphs shown under the title. */
  paragraphs: string[];
  /** Optional key/value summary card. */
  details?: EmailDetail[];
  cta?: { label: string; url: string };
  /** Callout box at the bottom (security reminder, "ignore this email", ...). */
  note?: { title: string; body: string };
};

const C = {
  canvas: '#f9f9ff',
  card: '#ffffff',
  border: '#d0d5dd',
  rule: '#e0e8ff',
  tint: '#f1f3ff',
  primary: '#1d4ed8',
  onPrimary: '#ffffff',
  text: '#101828',
  body: '#434655',
  muted: '#475467',
  badgeBg: '#d6e3fb',
  badgeText: '#3b485a',
} as const;

const FONT = "Inter, -apple-system, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif";

export const escapeHtml = (s: string): string =>
  s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

const paragraph = (text: string): string =>
  `<p style="margin:0 0 12px 0;font:400 16px/24px ${FONT};color:${C.body};">${escapeHtml(text)}</p>`;

const detailsCard = (details: EmailDetail[]): string => {
  const rows = details
    .map(
      (d, i) =>
        `<tr><td style="padding:12px 0;${i > 0 ? `border-top:1px solid ${C.rule};` : ''}">` +
        `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr>` +
        `<td style="font:400 14px/20px ${FONT};color:${C.body};">${escapeHtml(d.label)}</td>` +
        `<td align="right" style="font:600 14px/20px ${FONT};color:${C.text};">${escapeHtml(d.value)}</td>` +
        `</tr></table></td></tr>`,
    )
    .join('');
  return (
    `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" ` +
    `style="margin:0 0 24px 0;background:${C.tint};border:1px solid ${C.rule};border-radius:12px;">` +
    `<tr><td style="padding:8px 20px;"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">${rows}</table></td></tr></table>`
  );
};

const ctaBlock = (cta: { label: string; url: string }): string => {
  const url = escapeHtml(cta.url);
  return (
    `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:0 0 24px 0;">` +
    `<tr><td align="center" style="padding:0 0 12px 0;">` +
    `<a href="${url}" style="display:block;min-height:48px;padding:12px 24px;border-radius:8px;background:${C.primary};color:${C.onPrimary};font:600 14px/24px ${FONT};text-decoration:none;text-align:center;">${escapeHtml(cta.label)} &rarr;</a>` +
    `</td></tr>` +
    `<tr><td align="center" style="font:400 14px/20px ${FONT};color:${C.body};">Or copy and paste this link into your browser:<br>` +
    `<a href="${url}" style="color:${C.primary};word-break:break-all;">${url}</a></td></tr></table>`
  );
};

const noteBlock = (note: { title: string; body: string }): string =>
  `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" ` +
  `style="background:${C.tint};border:1px solid ${C.rule};border-radius:8px;">` +
  `<tr><td style="padding:14px;font:400 14px/20px ${FONT};color:${C.body};">` +
  `<strong style="font-weight:500;color:${C.text};">${escapeHtml(note.title)}</strong> ${escapeHtml(note.body)}</td></tr></table>`;

export function renderEmail(content: EmailContent): { html: string; text: string } {
  const year = new Date().getUTCFullYear();
  const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<meta name="color-scheme" content="light">
<title>${escapeHtml(content.title)}</title>
</head>
<body style="margin:0;padding:0;background:${C.canvas};">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;color:transparent;">${escapeHtml(content.preheader)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:${C.canvas};">
<tr><td align="center" style="padding:16px;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:600px;background:${C.card};border:1px solid ${C.border};border-radius:12px;">
<tr><td style="padding:20px 32px;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr>
<td style="font:700 20px/32px ${FONT};color:${C.text};letter-spacing:-0.01em;">
<span style="display:inline-block;width:32px;height:32px;border-radius:8px;background:${C.primary};color:${C.onPrimary};text-align:center;font:700 16px/32px ${FONT};vertical-align:middle;">I</span>
<span style="vertical-align:middle;padding-left:8px;">IMP</span></td>
<td align="right"><span style="display:inline-block;padding:4px 12px;border-radius:12px;background:${C.badgeBg};color:${C.badgeText};font:600 12px/16px ${FONT};letter-spacing:0.02em;">${escapeHtml(content.badge)}</span></td>
</tr></table></td></tr>
<tr><td style="height:1px;line-height:1px;font-size:1px;background:${C.rule};">&nbsp;</td></tr>
<tr><td style="padding:32px;">
<h1 style="margin:0 0 12px 0;font:700 30px/38px ${FONT};letter-spacing:-0.02em;color:${C.text};">${escapeHtml(content.title)}</h1>
${content.paragraphs.map(paragraph).join('\n')}
<div style="height:12px;line-height:12px;font-size:12px;">&nbsp;</div>
${content.details?.length ? detailsCard(content.details) : ''}
${content.cta ? ctaBlock(content.cta) : ''}
${content.note ? noteBlock(content.note) : ''}
</td></tr>
</table>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:600px;">
<tr><td align="center" style="padding:24px;font:400 12px/16px ${FONT};color:${C.muted};">
This is a transactional message from IMP. You are receiving it because of activity on your account.<br>
&copy; ${year} IMP. All rights reserved.</td></tr></table>
</td></tr></table>
</body>
</html>`;

  const lines = [content.title, '', ...content.paragraphs.flatMap((p) => [p, ''])];
  if (content.details?.length) {
    lines.push(...content.details.map((d) => `${d.label}: ${d.value}`), '');
  }
  if (content.cta) lines.push(`${content.cta.label}:`, content.cta.url, '');
  if (content.note) lines.push(`${content.note.title} ${content.note.body}`, '');
  return { html, text: lines.join('\n').trimEnd() + '\n' };
}
