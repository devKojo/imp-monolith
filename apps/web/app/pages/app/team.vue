<script setup lang="ts">
import { computed } from 'vue';
import { t } from '../../i18n';
import { useAuth } from '../../modules/auth/composables/useAuth';
import BusinessShell from '../../modules/business/components/BusinessShell.vue';
import { canManageTeam } from '../../modules/business/nav';
import TeamManager from '../../modules/team/components/TeamManager.vue';

/** Business console: invite colleagues and manage pending invitations (owners and administrators). */
definePageMeta({ middleware: 'auth', portal: 'business' });
useHead({ title: t('team.title') });

const session = useAuth().session;
const allowed = computed(() => canManageTeam(session.value?.active?.role));
</script>

<template>
  <BusinessShell current="team">
    <header class="page-head">
      <h1 class="ui-text-h1">{{ t('team.title') }}</h1>
      <p class="ui-text-body ui-text-hint">{{ t('team.subtitle') }}</p>
    </header>
    <TeamManager v-if="allowed" />
    <UiSystemState v-else kind="forbidden" />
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
