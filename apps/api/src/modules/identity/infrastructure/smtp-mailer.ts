import { createTransport, type Transporter } from 'nodemailer';
import type { Mailer } from '../application/ports';
import { renderEmail, type EmailContent } from '../../../shared/email/render-email';

export type SmtpConfig = {
  host: string;
  port: number;
  secure: boolean;
  user: string;
  pass: string;
  /** Display From header; defaults to the authenticated address. */
  from?: string | undefined;
  /** Public site origin used to build links. */
  publicUrl: string;
  transport?: Transporter;
};

/**
 * Sends transactional mail through SMTP (Gmail: smtp.gmail.com with an App Password). Addresses
 * are never logged (R-PRV-06).
 */
export class SmtpMailer implements Mailer {
  private readonly transport: Transporter;

  constructor(private readonly cfg: SmtpConfig) {
    this.transport =
      cfg.transport ??
      createTransport({
        host: cfg.host,
        port: cfg.port,
        secure: cfg.secure,
        auth: { user: cfg.user, pass: cfg.pass },
        connectionTimeout: 10_000,
        socketTimeout: 15_000,
      });
  }

  private async send(to: string, subject: string, content: EmailContent): Promise<void> {
    const { html, text } = renderEmail(content);
    await this.transport.sendMail({
      from: this.cfg.from ?? this.cfg.user,
      to,
      subject,
      text,
      html,
    });
  }

  private link(path: string, token: string): string {
    return `${this.cfg.publicUrl.replace(/\/$/, '')}${path}?token=${encodeURIComponent(token)}`;
  }

  async sendVerificationEmail(to: string, token: string): Promise<void> {
    await this.send(to, 'Verify your email address', {
      preheader: 'Confirm your email address to finish setting up IMP.',
      badge: 'Account',
      title: 'Verify your email address',
      paragraphs: ['Welcome to IMP. Confirm your email address to finish creating your account.'],
      details: [{ label: 'Link validity', value: '24 hours' }],
      cta: { label: 'Confirm email address', url: this.link('/verify-email', token) },
      note: {
        title: 'Not you?',
        body: 'If you did not create an account, you can ignore this email.',
      },
    });
  }

  async sendPasswordResetEmail(to: string, token: string): Promise<void> {
    await this.send(to, 'Reset your password', {
      preheader: 'Choose a new password for your IMP account.',
      badge: 'Account security',
      title: 'Reset your password',
      paragraphs: ['We received a request to reset your IMP password.'],
      details: [
        { label: 'Link validity', value: '1 hour' },
        { label: 'Uses', value: 'Works once' },
      ],
      cta: { label: 'Choose a new password', url: this.link('/reset-password', token) },
      note: {
        title: 'Security reminder:',
        body: 'If you did not ask for this, ignore this email. Your password stays the same.',
      },
    });
  }

  async sendPasswordChangedEmail(to: string): Promise<void> {
    await this.send(to, 'Your password was changed', {
      preheader: 'Your IMP password was just changed.',
      badge: 'Account security',
      title: 'Your password was changed',
      paragraphs: [
        'The password for your IMP account was just changed, and you were signed out everywhere.',
      ],
      note: {
        title: 'Was this not you?',
        body: 'Reset your password again right away. If this was you, no action is needed.',
      },
    });
  }

  async sendInvitationEmail(to: string, token: string, businessName: string): Promise<void> {
    await this.send(to, `You are invited to join ${businessName} on IMP`, {
      preheader: `You have been invited to help manage ${businessName} on IMP.`,
      badge: 'Team invitation',
      title: `Join ${businessName} on IMP`,
      paragraphs: [`You have been invited to help manage ${businessName} on IMP.`],
      details: [
        { label: 'Business', value: businessName },
        { label: 'Link validity', value: '7 days' },
        { label: 'Uses', value: 'Works once' },
      ],
      cta: { label: 'Accept the invitation', url: this.link('/accept-invitation', token) },
      note: { title: 'Not expecting this?', body: 'You can safely ignore this email.' },
    });
  }
}
