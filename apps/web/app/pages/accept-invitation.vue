<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { t } from '../i18n';
import AuthPage from '../modules/auth/components/AuthPage.vue';
import { useAuth } from '../modules/auth/composables/useAuth';
import { HOME, SIGNIN } from '../modules/auth/constants';
import { toApiError } from '../modules/auth/errors';
import { passwordProblem, nameProblem, ROLE_LABELS } from '../modules/auth/validation';
import { classifyAcceptError } from '../modules/team/errors';
import type { InvitationView } from '../modules/team/types';
import { useTeamApi } from '../modules/team/useTeam';

/**
 * The page behind the emailed invitation link. The token is only read from the address and sent in
 * the request body; it is never stored. The link works once and expires, so a bad or used link shows
 * what to do next instead of a form. Three cases, decided by the server's preview:
 *   - no account for the address: choose a name and password, join, and land in the console;
 *   - a business account exists: sign in (and come back here) or, if already signed in, join;
 *   - a participant account exists: it cannot manage a business, so say what to do instead.
 */
useHead({ title: t('invite.title.generic') });

const route = useRoute();
const api = useTeamApi();
const auth = useAuth();

const token = typeof route.query.token === 'string' ? route.query.token : '';
const loading = ref(true);
const invalid = ref(!token);
const unavailable = ref(false);
const invitation = ref<InvitationView | null>(null);

const name = ref('');
const password = ref('');
const nameError = ref<string | undefined>();
const passwordError = ref<string | undefined>();
const problem = ref('');
const submitting = ref(false);

const signedInAs = computed(() => auth.session.value?.user.email ?? null);
const isBusinessSession = computed(() => auth.session.value?.user.accountType === 'BUSINESS');
const sameAddress = computed(
  () =>
    !!invitation.value &&
    !!signedInAs.value &&
    signedInAs.value.toLowerCase() === invitation.value.email.toLowerCase(),
);
const role = computed(() =>
  invitation.value ? (ROLE_LABELS[invitation.value.role] ?? invitation.value.role) : '',
);
const signinLink = computed(
  () =>
    `${SIGNIN.business}?next=${encodeURIComponent(`/accept-invitation?token=${encodeURIComponent(token)}`)}`,
);

onMounted(async () => {
  if (!token) {
    loading.value = false;
    return;
  }
  try {
    invitation.value = await api.preview(token);
    if (invitation.value.existingAccount) await auth.ensure().catch(() => null);
  } catch (e) {
    const err = toApiError(e);
    invalid.value = err.status === 400;
    unavailable.value = !invalid.value;
  } finally {
    loading.value = false;
  }
});

function fail(e: unknown) {
  const kind = classifyAcceptError(toApiError(e));
  if (kind === 'invalid') invalid.value = true;
  else if (kind === 'signin')
    invitation.value = { ...invitation.value!, existingAccount: true, canSignIn: true };
  else if (kind === 'weak') passwordError.value = t('register.passwordRejected');
  else if (kind === 'breached') passwordError.value = t('register.passwordBreached');
  else if (kind === 'wrong-address') problem.value = t('invite.wrongAddress');
  else problem.value = t('invite.error.generic');
}

/** No account yet: create it, sign in with it, and go to the console. */
async function createAccount() {
  problem.value = '';
  nameError.value = nameProblem(name.value);
  passwordError.value = passwordProblem(password.value, invitation.value?.email ?? '');
  if (nameError.value || passwordError.value || !invitation.value) return;
  submitting.value = true;
  try {
    await api.accept(token, name.value.trim(), password.value);
  } catch (e) {
    fail(e);
    submitting.value = false;
    return;
  }
  try {
    await auth.login(invitation.value.email, password.value, 'business');
    password.value = '';
    await navigateTo(HOME.BUSINESS);
  } catch {
    // The account exists and they have joined; they only need to sign in themselves.
    password.value = '';
    await navigateTo(SIGNIN.business);
  } finally {
    submitting.value = false;
  }
}

/** A signed-in business account joins, then works in the new business straight away. */
async function join() {
  problem.value = '';
  const csrf = auth.session.value?.csrfToken;
  if (!csrf) return void (await navigateTo(signinLink.value));
  submitting.value = true;
  try {
    const { membershipId } = await api.join(token, csrf);
    await auth.refresh();
    await auth.switchTenant(membershipId);
    await navigateTo(HOME.BUSINESS);
  } catch (e) {
    fail(e);
  } finally {
    submitting.value = false;
  }
}

const title = computed(() => {
  if (invalid.value) return t('invite.invalid.title');
  if (unavailable.value) return t('invite.unavailable.title');
  if (!invitation.value) return t('invite.title.generic');
  return t('invite.title', { business: invitation.value.businessName });
});
const subtitle = computed(() =>
  invitation.value && !invalid.value
    ? t('invite.subtitle', { role: role.value, email: invitation.value.email })
    : undefined,
);
</script>

<template>
  <AuthPage
    variant="business"
    :breadcrumbs="[{ label: t('nav.discover'), to: '/discover' }, { label: t('invite.crumb') }]"
    :title="title"
    :subtitle="subtitle"
  >
    <UiSkeleton v-if="loading" variant="card" />

    <template v-else-if="invalid">
      <p class="ui-text-body" role="alert">{{ t('invite.invalid.body') }}</p>
      <UiButton size="xs" to="/business/signin" block icon-trailing="arrow-right">
        {{ t('invite.invalid.cta') }}
      </UiButton>
    </template>

    <template v-else-if="unavailable || !invitation">
      <p class="ui-text-body" role="alert">{{ t('invite.unavailable.body') }}</p>
    </template>

    <template v-else-if="invitation.existingAccount && !invitation.canSignIn">
      <p class="ui-text-body" role="alert">{{ t('invite.participant.body') }}</p>
    </template>

    <template v-else-if="invitation.existingAccount">
      <template v-if="isBusinessSession && sameAddress">
        <p class="ui-text-body">{{ t('invite.join.body', { email: invitation.email }) }}</p>
        <p v-if="problem" class="problem ui-text-body-s" role="alert">{{ problem }}</p>
        <UiButton
          size="xs"
          block
          :loading="submitting"
          :loading-label="t('invite.joining')"
          @click="join"
        >
          {{ t('invite.join.cta', { business: invitation.businessName }) }}
        </UiButton>
      </template>
      <template v-else>
        <p class="ui-text-body">
          {{
            signedInAs
              ? t('invite.otherAccount', { email: signedInAs, invited: invitation.email })
              : t('invite.signin.body', { email: invitation.email })
          }}
        </p>
        <UiButton size="xs" :to="signinLink" block icon-trailing="arrow-right">
          {{ t('invite.signin.cta') }}
        </UiButton>
      </template>
    </template>

    <form v-else class="form" novalidate @submit.prevent="createAccount">
      <UiTextInput
        id="invite-name"
        v-model="name"
        autocomplete="name"
        required
        :label="t('invite.name')"
        :error="nameError"
        :maxlength="120"
      />
      <UiPasswordField
        id="invite-password"
        v-model="password"
        autocomplete="new-password"
        required
        :label="t('invite.password')"
        :hint="t('register.passwordHint')"
        :error="passwordError"
      />
      <p v-if="problem" class="problem ui-text-body-s" role="alert">{{ problem }}</p>
      <UiButton
        size="xs"
        type="submit"
        block
        :loading="submitting"
        :loading-label="t('invite.joining')"
      >
        {{ t('invite.submit', { business: invitation.businessName }) }}
      </UiButton>
    </form>
  </AuthPage>
</template>

<style scoped>
.form {
  display: flex;
  flex-direction: column;
  gap: var(--ui-space-4);
}
.problem {
  margin: 0;
  color: var(--ui-color-danger-text);
  text-align: center;
}
</style>
