<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
import type { IconName } from '../icons';
import { uiText } from '../composables/useUiText';
import UiButton from './UiButton.vue';
import UiIcon from './UiIcon.vue';

/**
 * Persistent conditions (spec 5): sits above content and pushes it down; stays until resolved or
 * dismissed where that is safe. Blocking errors use `error` (announced assertively); the others are
 * announced politely. Toasts are for transient success only.
 *
 * Warnings are compact (`size="xs"`), can be closed and close themselves after 5 seconds; the timer
 * waits while the banner is hovered or focused so a link inside it stays usable. Override with
 * `size`, `dismissible` and `auto-dismiss-ms` (0 keeps the banner until it is closed or resolved).
 */
const props = withDefaults(
  defineProps<{
    tone?: 'info' | 'warning' | 'error' | 'system' | 'elevation';
    title?: string;
    /** `xs` is a single compact line of text. Warnings default to `xs`. */
    size?: 'md' | 'xs';
    /** Shows a close button. Warnings default to true. */
    dismissible?: boolean;
    /** Closes the banner after this many milliseconds; 0 turns it off. Warnings default to 5000. */
    autoDismissMs?: number;
  }>(),
  { tone: 'info', size: undefined, dismissible: undefined, autoDismissMs: undefined },
);

const emit = defineEmits<{ dismiss: [] }>();
const icon = computed<IconName>(
  () =>
    ({
      info: 'info',
      warning: 'alert-triangle',
      error: 'alert-circle',
      system: 'info',
      elevation: 'lock',
    })[props.tone] as IconName,
);
const isWarning = computed(() => props.tone === 'warning');
const sizeOf = computed(() => props.size ?? (isWarning.value ? 'xs' : 'md'));
const canClose = computed(() => props.dismissible ?? isWarning.value);
const delay = computed(() => props.autoDismissMs ?? (isWarning.value ? 5000 : 0));

const visible = ref(true);
let timer: ReturnType<typeof setTimeout> | undefined;
function close() {
  stop();
  visible.value = false;
  emit('dismiss');
}
function stop() {
  clearTimeout(timer);
  timer = undefined;
}
function start() {
  stop();
  if (delay.value > 0) timer = setTimeout(close, delay.value);
}
onMounted(start);
onBeforeUnmount(stop);
const fallbackTitle = computed(() => uiText(`banner.${props.tone}` as const));
</script>

<template>
  <div
    v-if="visible"
    class="ui-banner"
    :data-tone="tone"
    :data-size="sizeOf"
    :role="tone === 'error' ? 'alert' : 'status'"
    @mouseenter="stop"
    @mouseleave="start"
    @focusin="stop"
    @focusout="start"
  >
    <UiIcon :name="icon" :size="sizeOf === 'xs' ? 16 : 20" />
    <div class="ui-banner__body">
      <p v-if="title ?? fallbackTitle" class="ui-banner__title">{{ title ?? fallbackTitle }}</p>
      <div class="ui-banner__text"><slot /></div>
      <div v-if="$slots.actions" class="ui-banner__actions"><slot name="actions" /></div>
    </div>
    <UiButton
      v-if="canClose"
      variant="tertiary"
      :size="sizeOf === 'xs' ? 'xs' : 'md'"
      icon="x"
      @click="close"
    >
      <span class="ui-sr-only">{{ uiText('common.dismiss') }}</span>
    </UiButton>
  </div>
</template>

<style scoped>
.ui-banner {
  display: flex;
  align-items: flex-start;
  gap: var(--ui-space-3);
  padding: var(--ui-space-3) var(--ui-space-4);
  border: 1px solid color-mix(in srgb, currentcolor 24%, transparent);
  border-radius: var(--ui-radius-lg);
}
.ui-banner[data-size='xs'] {
  align-items: center;
  gap: var(--ui-space-2);
  padding: var(--ui-space-1) var(--ui-space-2);
  border-radius: var(--ui-radius-md);
  font-size: var(--ui-font-caption-size);
}
.ui-banner[data-size='xs'] .ui-banner__body {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  column-gap: var(--ui-space-2);
}
.ui-banner[data-size='xs'] .ui-banner__actions {
  margin-block-start: 0;
}
.ui-banner__body {
  flex: 1;
  min-inline-size: 0;
}
.ui-banner__title {
  margin: 0;
  font-weight: 700;
}
.ui-banner__text {
  overflow-wrap: anywhere;
}
.ui-banner__actions {
  margin-block-start: var(--ui-space-2);
}
[data-tone='info'] {
  background: var(--ui-color-info-bg);
  color: var(--ui-color-info-text);
}
[data-tone='system'] {
  background: var(--ui-color-surface-subtle);
  color: var(--ui-color-text-secondary);
}
[data-tone='warning'],
[data-tone='elevation'] {
  background: var(--ui-color-warning-bg);
  color: var(--ui-color-warning-text);
}
[data-tone='error'] {
  background: var(--ui-color-danger-bg);
  color: var(--ui-color-danger-text);
}
</style>
