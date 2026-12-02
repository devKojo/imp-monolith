<script setup lang="ts">
import { onMounted, ref } from 'vue';
import { uiText } from '../composables/useUiText';
import UiAvatar from './UiAvatar.vue';
import UiBadge from './UiBadge.vue';
import UiButton from './UiButton.vue';
import UiSidebarNav, { type NavItem } from './UiSidebarNav.vue';
import UiSkipLink from './UiSkipLink.vue';

/**
 * Business console frame: a fixed-width sidebar (brand, navigation, account card) and a slim header
 * (search, actions) above one <main> landmark. Below lg the sidebar becomes a drawer. It sets the
 * dashboard control size (32 px) for everything inside. At lg and up the sidebar collapses to an icon
 * rail; the choice is remembered in this browser (a display preference, never personal data). Compare UiDashboardShell, which follows the
 * spec's top-bar wireframe; this one follows the console design reference (ADR-F013).
 */
defineProps<{
  brandName: string;
  /** Small tag after the brand ("v2.4"); optional. */
  brandTag?: string;
  /** Names the side of the product this is ("Business"), shown as a badge under the brand. */
  portalLabel?: string;
  nav: NavItem[];
  userName: string;
  userRole: string;
  navLabel?: string;
}>();

const emit = defineEmits<{ account: [] }>();
const drawer = ref(false);
const KEY = 'imp.sidebar.collapsed';
const collapsed = ref(false);
// Read after mount so the server and first browser render agree; storage can be blocked, so it is optional.
onMounted(() => {
  try {
    collapsed.value = localStorage.getItem(KEY) === '1';
  } catch {
    /* the preference just is not remembered */
  }
});
function toggleCollapsed() {
  collapsed.value = !collapsed.value;
  try {
    localStorage.setItem(KEY, collapsed.value ? '1' : '0');
  } catch {
    /* the preference just is not remembered */
  }
}
function onKey(e: KeyboardEvent) {
  if (e.key === 'Escape') drawer.value = false;
}
</script>

<template>
  <div class="ui-console" data-portal="business" @keydown="onKey">
    <UiSkipLink />
    <aside class="ui-console__side" :data-open="drawer" :data-collapsed="collapsed">
      <div class="ui-console__brand">
        <slot name="brand">
          <strong class="ui-text-h3">{{ brandName }}</strong>
        </slot>
        <span v-if="brandTag" class="ui-console__tag ui-text-caption">{{ brandTag }}</span>
        <UiButton
          variant="tertiary"
          size="xs"
          icon="sidebar"
          class="ui-console__collapse"
          :aria-expanded="!collapsed"
          :title="collapsed ? uiText('nav.expand') : uiText('nav.collapse')"
          @click="toggleCollapsed"
        >
          <span class="ui-sr-only">{{
            collapsed ? uiText('nav.expand') : uiText('nav.collapse')
          }}</span>
        </UiButton>
      </div>
      <p v-if="portalLabel" class="ui-console__portal">
        <UiBadge icon="building" shape="pill" variant="outline">{{ portalLabel }}</UiBadge>
      </p>
      <UiSidebarNav :items="nav" :label="navLabel" :collapsed="collapsed" />
      <div class="ui-console__account">
        <UiButton
          variant="tertiary"
          block
          class="ui-console__account-btn"
          :title="collapsed ? userName : undefined"
          @click="emit('account')"
        >
          <span class="ui-console__account-inner">
            <UiAvatar :name="userName" size="sm" tone="soft" />
            <span class="ui-console__who">
              <span class="ui-console__name ui-text-label">{{ userName }}</span>
              <span class="ui-console__role ui-text-caption">{{ userRole }}</span>
            </span>
          </span>
          <span class="ui-sr-only"> ({{ uiText('nav.userMenu') }})</span>
        </UiButton>
      </div>
    </aside>
    <div class="ui-console__frame">
      <header class="ui-console__header">
        <span class="ui-console__menu">
          <UiButton
            variant="tertiary"
            icon="menu"
            :aria-expanded="drawer"
            @click="drawer = !drawer"
          >
            <span class="ui-sr-only">{{
              drawer ? uiText('nav.closeMenu') : uiText('nav.openMenu')
            }}</span>
          </UiButton>
        </span>
        <div class="ui-console__search"><slot name="search" /></div>
        <div class="ui-console__actions"><slot name="actions" /></div>
      </header>
      <div class="ui-console__banners"><slot name="banner" /></div>
      <main id="main" tabindex="-1" class="ui-console__main"><slot /></main>
    </div>
  </div>
</template>

<style scoped>
.ui-console {
  --ui-control-target: var(--ui-target-dashboard);
  display: flex;
  min-block-size: 100vh;
  background: var(--ui-color-surface-page);
}
.ui-console__side {
  position: sticky;
  inset-block-start: 0;
  z-index: 20;
  display: none;
  flex: none;
  flex-direction: column;
  gap: var(--ui-space-4);
  inline-size: 248px;
  block-size: 100vh;
  overflow: hidden;
  transition: inline-size 0.2s ease;
  padding: var(--ui-space-3);
  background: var(--ui-color-surface);
  border-inline-end: 1px solid var(--ui-color-border);
}
.ui-console__side[data-open='true'] {
  position: fixed;
  inset-block: 0;
  inset-inline-start: 0;
  display: flex;
  box-shadow: var(--ui-elevation-3);
}
@media (min-width: 1024px) {
  .ui-console__side {
    display: flex;
  }
  .ui-console__side[data-collapsed='true'] {
    inline-size: 72px;
    align-items: stretch;
  }
  /* Collapsed: the brand name, portal badge and account text give way to the icons and the avatar. */
  .ui-console__side[data-collapsed='true']
    :is(.ui-console__tag, .ui-console__portal, .ui-console__who) {
    display: none;
  }
  .ui-console__side[data-collapsed='true'] .ui-console__brand {
    flex-direction: column-reverse;
    padding-inline: 0;
  }
  .ui-console__side[data-collapsed='true'] .ui-console__brand :is(strong, .ui-console__tag) {
    display: none;
  }
  .ui-console__side[data-collapsed='true'] .ui-console__account-btn,
  .ui-console__side[data-collapsed='true'] .ui-console__account-inner {
    justify-content: center;
  }
  .ui-console__menu {
    display: none;
  }
}
.ui-console__brand {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--ui-space-2);
  padding: var(--ui-space-3) var(--ui-space-3) var(--ui-space-2);
}
.ui-console__tag {
  padding: 0 var(--ui-space-2);
  background: var(--ui-color-surface-subtle);
  border-radius: var(--ui-radius-sm);
  color: var(--ui-color-text-secondary);
}
.ui-console__account {
  margin-block-start: auto;
  padding: var(--ui-space-1);
  background: var(--ui-color-surface-page);
  border: 1px solid var(--ui-color-border);
  border-radius: var(--ui-radius-lg);
}
.ui-console__account-btn {
  justify-content: flex-start;
}
.ui-console__account-inner {
  display: flex;
  align-items: center;
  gap: var(--ui-space-3);
  text-align: start;
}
.ui-console__who {
  display: flex;
  flex-direction: column;
  min-inline-size: 0;
}
.ui-console__name,
.ui-console__role {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.ui-console__role {
  color: var(--ui-color-text-hint);
  font-weight: 400;
}
.ui-console__frame {
  display: flex;
  flex: 1;
  flex-direction: column;
  min-inline-size: 0;
}
.ui-console__header {
  position: sticky;
  inset-block-start: 0;
  z-index: 10;
  display: flex;
  align-items: center;
  gap: var(--ui-space-4);
  padding: var(--ui-space-3) var(--ui-space-8);
  background: var(--ui-color-surface);
  border-block-end: 1px solid var(--ui-color-border);
}
.ui-console__search {
  flex: 1;
  max-inline-size: 400px;
}
.ui-console__actions {
  display: flex;
  align-items: center;
  gap: var(--ui-space-3);
  margin-inline-start: auto;
}
.ui-console__main {
  flex: 1;
  inline-size: 100%;
  max-inline-size: 1280px;
  margin-inline: auto;
  padding: var(--ui-space-8);
}
.ui-console__main:focus {
  outline: none;
}
/* The collapse control only makes sense beside a sidebar that is always shown. */
@media (max-width: 1023px) {
  .ui-console__collapse {
    display: none;
  }
}
@media (prefers-reduced-motion: reduce) {
  .ui-console__side {
    transition: none;
  }
}
@media (max-width: 767px) {
  .ui-console__header {
    padding-inline: var(--ui-space-4);
  }
  .ui-console__main {
    padding: var(--ui-space-5) var(--ui-space-4);
  }
}

/* A strip across the top that says whose side this is: the participant portal is brand blue, the business
   console is dark. Together with the labelled badge beside the brand, the two are never confused. */
.ui-console[data-portal='business']::before {
  content: '';
  position: fixed;
  inset-block-start: 0;
  inset-inline: 0;
  z-index: 60;
  block-size: var(--ui-space-1);
  background: var(--ui-color-surface-inverse);
  pointer-events: none;
}
.ui-console__portal {
  margin: 0;
  padding-inline: var(--ui-space-4);
}
</style>
