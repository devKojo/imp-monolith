/** A role a member can hold in a business (the same values the API uses). */
export type TeamRole =
  | 'BUSINESS_OWNER'
  | 'BUSINESS_ADMINISTRATOR'
  | 'CAMPAIGN_MANAGER'
  | 'CAMPAIGN_OPERATOR'
  | 'ANALYST'
  | 'MODERATOR';

/** What GET /api/v1/auth/team returns to an owner or administrator. */
export type TeamView = {
  members: Array<{
    membershipId: string;
    name: string;
    email: string;
    role: TeamRole;
    joinedAt: string;
    isYou: boolean;
  }>;
  invitations: Array<{
    invitationId: string;
    email: string;
    role: TeamRole;
    /** Name of the person who sent it; may be empty. */
    invitedBy: string;
    expiresAt: string;
    createdAt: string;
  }>;
  /** The roles the signed-in person may offer in a new invitation. */
  invitableRoles: TeamRole[];
};

/** What POST /api/v1/auth/invitations/preview shows to the holder of an invitation link. */
export type InvitationView = {
  businessName: string;
  email: string;
  role: TeamRole;
  /** An account already uses this address. */
  existingAccount: boolean;
  /** That account can manage a business; a participant account cannot. */
  canSignIn: boolean;
};
