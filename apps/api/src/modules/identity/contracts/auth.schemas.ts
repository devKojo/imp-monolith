import { z } from 'zod';
import { PASSWORD_MAX_LENGTH } from '../domain/password-policy';

/** Strict objects: unknown keys are rejected (R-API-01). */
export const registerSchema = z
  .object({
    name: z.string().trim().min(1).max(120),
    email: z.string().trim().email().max(254),
    password: z.string().max(PASSWORD_MAX_LENGTH),
    businessName: z.string().trim().min(1).max(160),
    /**
     * Click-through acceptance of the agreement (terms + data processing addendum). A business
     * cannot be activated without it (R-PRV-01), so it is required and the accepted version is
     * recorded in the audit log.
     */
    agreement: z
      .object({ accepted: z.literal(true), version: z.string().trim().min(1).max(40) })
      .strict(),
  })
  .strict();

export const forgotPasswordSchema = z
  .object({ email: z.string().trim().email().max(254) })
  .strict();

export const resetPasswordSchema = z
  .object({
    token: z.string().trim().min(10).max(200),
    password: z.string().max(PASSWORD_MAX_LENGTH),
  })
  .strict();

export const resendVerificationSchema = z
  .object({ email: z.string().trim().email().max(254) })
  .strict();

/** Participants join campaigns with a plain account: no business, no membership (ADR-P001). */
export const registerParticipantSchema = z
  .object({
    name: z.string().trim().min(1).max(120),
    email: z.string().trim().email().max(254),
    password: z.string().max(PASSWORD_MAX_LENGTH),
    agreement: z
      .object({ accepted: z.literal(true), version: z.string().trim().min(1).max(40) })
      .strict(),
  })
  .strict();

export const loginSchema = z
  .object({
    email: z.string().trim().email().max(254),
    password: z.string().min(1).max(PASSWORD_MAX_LENGTH),
    /** Which sign-in page was used; an account only signs in through its own portal. */
    portal: z.enum(['participant', 'business']).default('business'),
  })
  .strict();

export const verifyEmailSchema = z.object({ token: z.string().min(20).max(200) }).strict();

export const switchTenantSchema = z.object({ membershipId: z.string().uuid() }).strict();

export type RegisterInput = z.infer<typeof registerSchema>;
export type LoginInput = z.infer<typeof loginSchema>;

export const updateAccountSchema = z.object({ name: z.string().trim().min(1).max(120) }).strict();

export const changePasswordSchema = z
  .object({
    currentPassword: z.string().min(1).max(PASSWORD_MAX_LENGTH),
    newPassword: z.string().max(PASSWORD_MAX_LENGTH),
  })
  .strict();

export const updateBusinessSchema = z.object({ name: z.string().trim().min(1).max(160) }).strict();

/** Owner cannot be offered: ownership transfer is a separate flow. */
export const inviteMemberSchema = z
  .object({
    email: z.string().trim().email().max(254),
    role: z.enum([
      'BUSINESS_ADMINISTRATOR',
      'CAMPAIGN_MANAGER',
      'CAMPAIGN_OPERATOR',
      'ANALYST',
      'MODERATOR',
    ]),
  })
  .strict();

export const invitationTokenSchema = z
  .object({ token: z.string().trim().min(10).max(200) })
  .strict();

export const acceptInvitationSchema = z
  .object({
    token: z.string().trim().min(10).max(200),
    name: z.string().trim().min(1).max(120),
    password: z.string().max(PASSWORD_MAX_LENGTH),
  })
  .strict();

export const invitationIdParamSchema = z.object({ id: z.string().uuid() }).strict();
