<script setup lang="ts">
import { ref, watch } from 'vue';
import { useToast } from '@imp/ui/app/composables/useToast';
import { t, type AppTextKey } from '../../../i18n';
import { toApiError } from '../../auth/errors';
import { accountErrorKey } from '../errors';

/**
 * One name field with its own save button, used for the person's name and the business name. The
 * caller says what the field is called, what to check and how to save.
 */
const props = defineProps<{
  id: string;
  label: string;
  value: string;
  /** Message shown when the field is empty. */
  emptyMessage: string;
  savedMessage: AppTextKey;
  readonly?: boolean;
  autocomplete?: string;
  save: (name: string) => Promise<void>;
}>();

const toast = useToast();
const draft = ref(props.value);
watch(
  () => props.value,
  (v) => (draft.value = v),
);
const error = ref('');
const loading = ref(false);

async function submit() {
  error.value = '';
  const name = draft.value.trim();
  if (!name) {
    error.value = props.emptyMessage;
    return;
  }
  if (name === props.value) return;
  loading.value = true;
  try {
    await props.save(name);
    toast.push(t(props.savedMessage), 'success');
  } catch (e) {
    error.value = t(accountErrorKey(toApiError(e)));
  } finally {
    loading.value = false;
  }
}
</script>

<template>
  <form class="name-form" novalidate @submit.prevent="submit">
    <UiTextInput
      :id="id"
      v-model="draft"
      :label="label"
      :readonly="readonly"
      :autocomplete="autocomplete"
      :error="error"
      :maxlength="160"
      required
    />
    <div v-if="!readonly">
      <UiButton
        type="submit"
        variant="secondary"
        :loading="loading"
        :loading-label="t('account.saving')"
      >
        {{ t('account.save') }}
      </UiButton>
    </div>
  </form>
</template>

<style scoped>
.name-form {
  display: grid;
  gap: var(--ui-space-3);
  max-inline-size: 28rem;
}
</style>
