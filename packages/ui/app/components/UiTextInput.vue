<script setup lang="ts">
import { computed } from 'vue';
import type { IconName } from '../icons';
import { uiText } from '../composables/useUiText';
import UiFormField from './UiFormField.vue';
import UiIcon from './UiIcon.vue';

const props = withDefaults(
  defineProps<{
    modelValue: string;
    label: string;
    hint?: string;
    error?: string;
    required?: boolean;
    /** Renders a textarea. */
    multiline?: boolean;
    rows?: number;
    type?: 'text' | 'email' | 'url' | 'password' | 'search' | 'tel' | 'number';
    name?: string;
    /** Correct autocomplete and inputmode prevent friction on mobile (UI-A11Y-04). */
    autocomplete?: string;
    inputmode?: 'text' | 'numeric' | 'decimal' | 'tel' | 'email' | 'url' | 'search';
    maxlength?: number;
    /**
     * Smallest accepted value of a `number` field. When it is zero or more, the minus sign, plus sign and
     * exponent cannot be typed or pasted, and a field with `inputmode="numeric"` takes whole numbers only.
     */
    min?: number;
    /** The counter is shown only when the limit matters (close to it). */
    id?: string;
    disabled?: boolean;
    readonly?: boolean;
    /** Decorative icon inside the control, before the text. */
    icon?: IconName;
    /** Keep the label for assistive tech only (see UiFormField). */
    hideLabel?: boolean;
  }>(),
  { type: 'text', rows: 4 },
);

const emit = defineEmits<{ 'update:modelValue': [value: string] }>();
const slots = defineSlots<{
  /** Control at the inline end of the field (for example a show/hide button). */
  suffix?: () => unknown;
  /** Link on the label row (for example "Forgot password?"). */
  labelAside?: () => unknown;
}>();

const nearLimit = computed(
  () => !!props.maxlength && props.modelValue.length >= props.maxlength * 0.8,
);
const nonNegative = computed(
  () => props.type === 'number' && props.min !== undefined && props.min >= 0,
);
const wholeOnly = computed(() => nonNegative.value && props.inputmode === 'numeric');
/** Characters a number field must not take: sign and exponent (and the decimal point for whole numbers). */
const blocked = computed(() => (wholeOnly.value ? /[-+eE.,]/ : /[-+eE]/));
const onKeydown = (e: KeyboardEvent) => {
  if (
    nonNegative.value &&
    !e.ctrlKey &&
    !e.metaKey &&
    e.key.length === 1 &&
    blocked.value.test(e.key)
  ) {
    e.preventDefault();
  }
};
const onInput = (e: Event) => {
  const el = e.target as HTMLInputElement;
  // A pasted value such as "-5" or "1e3" is cleaned to what a typed one could have been.
  if (nonNegative.value && /[-+eE.,]/.test(el.value) && blocked.value.test(el.value)) {
    el.value = el.value.replace(new RegExp(blocked.value.source, 'g'), '');
  }
  emit('update:modelValue', el.value);
};
</script>

<template>
  <UiFormField
    :id="id"
    :label="label"
    :hint="hint"
    :error="error"
    :required="required"
    :hide-label="hideLabel"
  >
    <template v-if="slots.labelAside" #labelAside><slot name="labelAside" /></template>
    <template #default="field">
      <div class="ui-input" :data-icon="!!icon" :data-suffix="!!slots.suffix">
        <UiIcon v-if="icon" :name="icon" :size="18" class="ui-input__icon" />
        <component
          :is="multiline ? 'textarea' : 'input'"
          :id="field.id"
          class="ui-control"
          :value="modelValue"
          :type="multiline ? undefined : type"
          :rows="multiline ? rows : undefined"
          :name="name"
          :autocomplete="autocomplete"
          :inputmode="inputmode"
          :maxlength="maxlength"
          :min="nonNegative ? min : undefined"
          :step="wholeOnly ? 1 : undefined"
          :required="required"
          :disabled="disabled"
          :readonly="readonly"
          :aria-invalid="field.invalid ? 'true' : undefined"
          :aria-describedby="field.describedBy"
          @keydown="onKeydown"
          @input="onInput"
        />
        <span v-if="slots.suffix" class="ui-input__suffix"><slot name="suffix" /></span>
      </div>
      <p v-if="nearLimit" class="ui-text-body-s ui-text-hint">
        {{ uiText('form.maxLength', { used: modelValue.length, max: maxlength ?? 0 }) }}
      </p>
    </template>
  </UiFormField>
</template>

<style scoped>
.ui-input {
  position: relative;
  display: flex;
  align-items: center;
}
.ui-input__icon {
  position: absolute;
  inset-inline-start: var(--ui-space-3);
  color: var(--ui-color-text-hint);
  pointer-events: none;
}
.ui-input[data-icon='true'] .ui-control {
  padding-inline-start: calc(var(--ui-space-3) + var(--ui-space-6));
}
.ui-input__suffix {
  position: absolute;
  inset-inline-end: var(--ui-space-1);
  display: flex;
}
.ui-input[data-suffix='true'] .ui-control {
  padding-inline-end: calc(var(--ui-space-12) + var(--ui-space-1));
}
</style>
