<script setup lang="ts">
import { t } from '../../i18n';
import ParticipantShell from '../../modules/participant/components/ParticipantShell.vue';
import AccountProfile from '../../modules/account/components/AccountProfile.vue';

/** Participant portal: the signed-in person's profile. */
definePageMeta({ middleware: 'auth', portal: 'participant' });
useHead({ title: t('account.title') });
</script>

<template>
  <ParticipantShell current="profile">
    <header class="page-head">
      <h1 class="ui-text-h1">{{ t('account.title') }}</h1>
      <p class="ui-text-body ui-text-hint">{{ t('account.subtitle') }}</p>
    </header>
    <AccountProfile />
  </ParticipantShell>
</template>

<style scoped>
.page-head {
  margin-block-end: var(--ui-space-6);
}
.page-head p {
  margin: 0;
}
</style>
