// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { activityLabelKey, actorLabelKey, createActivityApi, needsAttention } from './activity';

describe('activityLabelKey', () => {
  it('has words for the actions the API writes', () => {
    expect(activityLabelKey('auth.login_succeeded')).toBe('activity.auth.login_succeeded');
    expect(activityLabelKey('account.password_changed')).toBe('activity.account.password_changed');
    expect(activityLabelKey('campaign.launched')).toBe('activity.campaign.launched');
  });

  it('falls back for an action it does not know yet', () => {
    expect(activityLabelKey('something.new')).toBe('activity.unknown');
  });
});

describe('needsAttention', () => {
  it('flags sign-in problems and password changes only', () => {
    for (const a of ['auth.login_failed', 'auth.account_locked', 'account.password_changed']) {
      expect(needsAttention(a)).toBe(true);
    }
    expect(needsAttention('auth.login_succeeded')).toBe(false);
    expect(needsAttention('campaign.created')).toBe(false);
  });
});

describe('actorLabelKey', () => {
  it('names you, the system and former members, and leaves roles to the caller', () => {
    expect(actorLabelKey('you')).toBe('activity.actor.you');
    expect(actorLabelKey('system')).toBe('activity.actor.system');
    expect(actorLabelKey('former')).toBe('activity.actor.former');
    expect(actorLabelKey('CAMPAIGN_MANAGER')).toBeNull();
  });
});

describe('createActivityApi', () => {
  it('asks for one page of the right trail', async () => {
    const urls: string[] = [];
    const api = createActivityApi((async (url: string) => {
      urls.push(url);
      return { items: [], total: 0 };
    }) as never);
    await api.mine(10, 20);
    await api.business(5, 0);
    expect(urls).toEqual([
      '/api/v1/account/activity/me?limit=10&offset=20',
      '/api/v1/account/activity/business?limit=5&offset=0',
    ]);
  });
});
