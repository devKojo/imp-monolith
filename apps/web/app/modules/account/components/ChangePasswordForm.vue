<script setup lang="ts">
import { computed, ref } from 'vue';
import { useToast } from '@imp/ui/app/composables/useToast';
import { t } from '../../../i18n';
import { toApiError } from '../../auth/errors';
import {
  compact,
  passwordProblem,
  passwordRules,
  signinPasswordProblem,
} from '../../auth/validation';
import type { FieldErrors } from '../../auth/validation';
import { accountErrorKey } from '../errors';

/**
 * Change the password while signed in. The current password is asked again because this is a
 * sensitive change; the server applies the same rules as sign-up and signs other devices out.
 */
const props = defineProps<{
  email: string;
  change: (current: string, next: string) => Promise<void>;
}>();

const toast = useToast();
const current = ref('');
const next = ref('');
type Field = 'current' | 'next';
const errors = ref<FieldErrors<Field>>({});
const failure = ref('');
const loading = ref(false);

const rules = computed(() => passwordRules(next.value, props.email));

async function submit() {
  failure.value = '';
  errors.value = compact({
    current: signinPasswordProblem(current.value),
    next: passwordProblem(next.value, props.email),
  });
  if (Object.keys(errors.value).length) return;
  loading.value = true;
  try {
    await props.change(current.value, next.value);
    current.value = '';
    next.value = '';
    toast.push(t('account.password.saved'), 'success');
  } catch (e) {
    const key = accountErrorKey(toApiError(e));
    if (key === 'account.password.wrong') errors.value = { current: t(key) };
    else if (key.startsWith('account.password.')) errors.value = { next: t(key) };
    else failure.value = t(key);
  } finally {
    loading.value = false;
  }
}
</script>

<template>
  <form class="form" novalidate @submit.prevent="submit">
    <UiBanner v-if="failure" tone="error" size="xs">{{ failure }}</UiBanner>
    <UiPasswordField
      id="account-current-password"
      v-model="current"
      autocomplete="current-password"
      required
      :label="t('account.password.current')"
      :error="errors.current"
    />
    <UiPasswordField
      id="account-new-password"
      v-model="next"
      autocomplete="new-password"
      required
      :label="t('account.password.new')"
      :hint="t('account.password.hint')"
      :error="errors.next"
      :rules="rules"
    />
    <div>
      <UiButton type="submit" :loading="loading" :loading-label="t('account.saving')">
        {{ t('account.password.submit') }}
      </UiButton>
    </div>
  </form>
</template>

<style scoped>
.form {
  display: grid;
  gap: var(--ui-space-4);
  max-inline-size: 28rem;
}
</style>
