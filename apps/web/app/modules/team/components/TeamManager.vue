<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { useToast } from '@imp/ui/app/composables/useToast';
import { formatInZone } from '@imp/ui/app/utils/datetime';
import { t } from '../../../i18n';
import { toApiError } from '../../auth/errors';
import { emailProblem, ROLE_LABELS } from '../../auth/validation';
import { teamErrorKey } from '../errors';
import type { TeamRole } from '../types';
import { useTeam } from '../useTeam';

/**
 * Invite people to the business and manage who has been invited. Only owners and administrators
 * reach this (the server enforces it; the page also hides the menu entry from other roles). The
 * roles on offer come from the server, so an administrator never sees a role they cannot give.
 */
const teamState = useTeam();
const team = teamState.team;
const toast = useToast();

const roleLabel = (r: string) => ROLE_LABELS[r] ?? r;
const date = (iso: string) => formatInZone(new Date(iso), 'UTC');

// --- invite form -----------------------------------------------------------------------------
const email = ref('');
const role = ref<string>('');
const emailError = ref<string | undefined>();
const formError = ref('');
const sending = ref(false);

const roleOptions = computed(() =>
  (team.value?.invitableRoles ?? []).map((r) => ({ value: r, label: roleLabel(r) })),
);
watch(
  roleOptions,
  (opts) => {
    if (!opts.some((o) => o.value === role.value)) {
      role.value = (opts.find((o) => o.value === 'CAMPAIGN_MANAGER') ?? opts[0])?.value ?? '';
    }
  },
  { immediate: true },
);

async function invite() {
  formError.value = '';
  emailError.value = emailProblem(email.value);
  if (emailError.value || !role.value) return;
  sending.value = true;
  const to = email.value.trim();
  try {
    await teamState.invite(to, role.value as TeamRole);
    toast.push(t('team.invite.sent', { email: to }), 'success');
    email.value = '';
  } catch (e) {
    formError.value = t(teamErrorKey(toApiError(e)));
  } finally {
    sending.value = false;
  }
}

// --- pending invitations ---------------------------------------------------------------------
const pendingBusy = ref<string | null>(null);
const listError = ref('');
const revoking = ref<{ id: string; email: string } | null>(null);
const revokeOpen = computed({
  get: () => revoking.value !== null,
  set: (open: boolean) => {
    if (!open) revoking.value = null;
  },
});

async function resend(id: string, to: string) {
  listError.value = '';
  pendingBusy.value = id;
  try {
    await teamState.resend(id);
    toast.push(t('team.pending.resent', { email: to }), 'success');
  } catch (e) {
    listError.value = t(teamErrorKey(toApiError(e)));
  } finally {
    pendingBusy.value = null;
  }
}

async function confirmRevoke() {
  const target = revoking.value;
  if (!target) return;
  listError.value = '';
  pendingBusy.value = target.id;
  try {
    await teamState.revoke(target.id);
    toast.push(t('team.pending.revoked', { email: target.email }), 'success');
  } catch (e) {
    listError.value = t(teamErrorKey(toApiError(e)));
  } finally {
    pendingBusy.value = null;
    revoking.value = null;
  }
}

function onAction(action: string, id: string, to: string) {
  if (pendingBusy.value) return;
  if (action === 'resend') void resend(id, to);
  else revoking.value = { id, email: to };
}

const memberColumns = [
  { key: 'name', label: t('team.members.col.name') },
  { key: 'email', label: t('team.members.col.email'), priority: 'medium' as const },
  { key: 'role', label: t('team.members.col.role') },
  { key: 'joined', label: t('team.members.col.joined'), priority: 'low' as const },
];
const memberRows = computed(() =>
  (team.value?.members ?? []).map((m) => ({
    id: m.membershipId,
    name: m.name,
    isYou: m.isYou,
    email: m.email,
    role: roleLabel(m.role),
    joined: date(m.joinedAt),
  })),
);

const pendingColumns = [
  { key: 'email', label: t('team.pending.col.email') },
  { key: 'role', label: t('team.pending.col.role') },
  { key: 'invitedBy', label: t('team.pending.col.invitedBy'), priority: 'low' as const },
  { key: 'expires', label: t('team.pending.col.expires'), priority: 'medium' as const },
  { key: 'actions', label: t('team.pending.col.actions') },
];
const pendingRows = computed(() =>
  (team.value?.invitations ?? []).map((i) => ({
    id: i.invitationId,
    email: i.email,
    role: roleLabel(i.role),
    invitedBy: i.invitedBy || '—',
    expires: date(i.expiresAt),
  })),
);
</script>

<template>
  <UiSystemState v-if="teamState.error.value" kind="generic" @action="teamState.refresh()" />
  <UiSkeleton v-else-if="!team" variant="card" />

  <div v-else class="team">
    <UiCard as="section" :title="t('team.invite.title')" :heading-level="2">
      <form class="invite" novalidate @submit.prevent="invite">
        <UiTextInput
          id="invite-email"
          v-model="email"
          type="email"
          autocomplete="off"
          :label="t('team.invite.email')"
          :error="emailError"
          :maxlength="254"
          required
        />
        <UiSelect
          id="invite-role"
          v-model="role"
          :label="t('team.invite.role')"
          :hint="t('team.invite.roleHint')"
          :options="roleOptions"
          required
        />
        <p v-if="formError" class="problem ui-text-body-s" role="alert">{{ formError }}</p>
        <div>
          <UiButton
            type="submit"
            icon="mail"
            :loading="sending"
            :loading-label="t('team.invite.sending')"
          >
            {{ t('team.invite.submit') }}
          </UiButton>
        </div>
      </form>
    </UiCard>

    <section class="block" aria-labelledby="pending-title">
      <h2 id="pending-title" class="ui-text-h2">{{ t('team.pending.title') }}</h2>
      <UiBanner v-if="listError" tone="error">{{ listError }}</UiBanner>
      <UiDataTable
        :name="t('team.pending.title')"
        :columns="pendingColumns"
        :rows="pendingRows"
        row-key="id"
      >
        <template #cell-actions="{ row }">
          <UiActionMenu
            :label="t('team.pending.actionsFor', { email: String(row.email) })"
            :items="[
              { id: 'resend', label: t('team.pending.resend'), icon: 'mail' },
              { id: 'revoke', label: t('team.pending.revoke'), icon: 'x-circle' },
            ]"
            @select="onAction($event, String(row.id), String(row.email))"
          />
        </template>
        <template #empty>
          <UiEmptyState
            :title="t('team.pending.empty.title')"
            :description="t('team.pending.empty.body')"
          />
        </template>
      </UiDataTable>
    </section>

    <section class="block" aria-labelledby="members-title">
      <h2 id="members-title" class="ui-text-h2">{{ t('team.members.title') }}</h2>
      <UiDataTable
        :name="t('team.members.title')"
        :columns="memberColumns"
        :rows="memberRows"
        row-key="id"
      >
        <template #cell-name="{ row }">
          <strong class="ui-text-label">{{ row.name }}</strong>
          <UiBadge v-if="row.isYou" tone="info">{{ t('team.members.you') }}</UiBadge>
        </template>
      </UiDataTable>
    </section>

    <UiConfirmDialog
      v-model:open="revokeOpen"
      variant="destructive"
      :title="t('team.revoke.title')"
      :consequence="t('team.revoke.consequence', { email: revoking?.email ?? '' })"
      :confirm-label="t('team.revoke.confirm')"
      :loading="pendingBusy !== null"
      @confirm="confirmRevoke"
    />
  </div>
</template>

<style scoped>
.team {
  display: grid;
  gap: var(--ui-space-8);
}
.invite {
  display: grid;
  gap: var(--ui-space-4);
  max-inline-size: 28rem;
}
.block {
  display: grid;
  gap: var(--ui-space-3);
}
.block h2 {
  margin: 0;
}
.problem {
  margin: 0;
  color: var(--ui-color-danger-text);
}
</style>
