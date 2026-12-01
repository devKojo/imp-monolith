<script setup lang="ts">
import { computed } from 'vue';
import { formatInZone } from '@imp/ui/app/utils/datetime';
import { t, type AppTextKey } from '../../../i18n';
import { ROLE_LABELS } from '../../auth/validation';
import { useAccount } from '../useAccount';
import ActivitySection from './ActivitySection.vue';
import ChangePasswordForm from './ChangePasswordForm.vue';
import NameForm from './NameForm.vue';

/**
 * The profile page body shared by the business console and the participant portal: your details,
 * (for a business account) the business, and the password. Client-rendered, because it is all
 * about the signed-in person.
 */
const profile = useAccount();
const account = profile.account;

const since = computed(() =>
  account.value ? formatInZone(new Date(account.value.user.createdAt), 'UTC') : '',
);
const role = computed(() => {
  const r = account.value?.business?.role ?? '';
  return ROLE_LABELS[r] ?? r;
});
const status = computed(() =>
  t(`account.business.status.${account.value?.business?.status ?? 'ACTIVE'}` as AppTextKey),
);
</script>

<template>
  <UiSystemState v-if="profile.error.value" kind="generic" @action="profile.refresh()" />
  <UiSkeleton v-else-if="!account" variant="card" />

  <div v-else class="profile">
    <UiCard as="section" :title="t('account.details.title')" :heading-level="2">
      <div class="stack">
        <NameForm
          id="account-name"
          :label="t('account.name')"
          :value="account.user.name"
          :empty-message="t('account.error.name')"
          saved-message="account.saved"
          autocomplete="name"
          :save="profile.updateName"
        />
        <div class="facts">
          <div>
            <p class="ui-text-caption">{{ t('account.email') }}</p>
            <p class="ui-text-body">{{ account.user.email }}</p>
            <p class="ui-text-hint">
              {{ account.user.emailVerified ? t('account.verified') : t('account.unverified') }}
              · {{ t('account.email.hint') }}
            </p>
          </div>
          <div>
            <p class="ui-text-caption">{{ t('account.since.label') }}</p>
            <p class="ui-text-body">{{ since }}</p>
          </div>
        </div>
      </div>
    </UiCard>

    <UiCard
      v-if="account.business"
      as="section"
      :title="t('account.business.title')"
      :heading-level="2"
    >
      <div class="stack">
        <NameForm
          id="account-business-name"
          :label="t('account.business.name')"
          :value="account.business.name"
          :empty-message="t('account.error.businessName')"
          saved-message="account.business.saved"
          autocomplete="organization"
          :readonly="!account.business.canEdit"
          :save="profile.renameBusiness"
        />
        <p v-if="!account.business.canEdit" class="ui-text-hint">
          {{ t('account.business.readonly') }}
        </p>
        <div class="facts">
          <div>
            <p class="ui-text-caption">{{ t('account.business.role') }}</p>
            <p class="ui-text-body">{{ role }}</p>
          </div>
          <div>
            <p class="ui-text-caption">{{ t('account.business.status') }}</p>
            <p class="ui-text-body">{{ status }}</p>
          </div>
        </div>
      </div>
    </UiCard>

    <UiCard as="section" :title="t('account.password.title')" :heading-level="2">
      <ChangePasswordForm :email="account.user.email" :change="profile.changePassword" />
    </UiCard>

    <ActivitySection
      kind="mine"
      :title="t('activity.mine.title')"
      :intro="t('activity.mine.intro')"
    />

    <ActivitySection
      v-if="account.business?.role === 'BUSINESS_OWNER'"
      kind="business"
      :title="t('activity.business.title')"
      :intro="t('activity.business.intro')"
    />
  </div>
</template>

<style scoped>
.profile {
  display: grid;
  gap: var(--ui-space-6);
  max-inline-size: 44rem;
}
.stack {
  display: grid;
  gap: var(--ui-space-4);
}
.facts {
  display: grid;
  gap: var(--ui-space-4);
}
@media (min-width: 640px) {
  .facts {
    grid-template-columns: 1fr 1fr;
  }
}
p {
  margin: 0;
}
</style>
