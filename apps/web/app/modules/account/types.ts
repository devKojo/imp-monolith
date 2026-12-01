/** What GET /api/v1/auth/account returns. */
export type AccountView = {
  user: {
    name: string;
    email: string;
    emailVerified: boolean;
    accountType: 'BUSINESS' | 'PARTICIPANT';
    createdAt: string;
  };
  /** The business the person is working in; null for a participant account. */
  business: {
    name: string;
    status: string;
    role: string;
    /** Whether the person may rename the business. */
    canEdit: boolean;
    createdAt: string;
  } | null;
};
