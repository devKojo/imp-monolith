<script setup lang="ts">
import { t } from '../../i18n';
import BusinessShell from '../../modules/business/components/BusinessShell.vue';
import AccountProfile from '../../modules/account/components/AccountProfile.vue';

/** Business console: the signed-in person's profile and the business they work in. */
definePageMeta({ middleware: 'auth', portal: 'business' });
useHead({ title: t('account.title') });
</script>

<template>
  <BusinessShell current="profile">
    <header class="page-head">
      <h1 class="ui-text-h1">{{ t('account.title') }}</h1>
      <p class="ui-text-body ui-text-hint">{{ t('account.subtitle') }}</p>
    </header>
    <AccountProfile />
  </BusinessShell>
</template>

<style scoped>
.page-head {
  margin-block-end: var(--ui-space-6);
}
.page-head p {
  margin: 0;
}
</style>
