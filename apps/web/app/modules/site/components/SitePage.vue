<script setup lang="ts">
import { computed } from 'vue';
import { t } from '../../../i18n';
import SessionActions from '../../auth/components/SessionActions.vue';
import { BRAND_NAME } from '../../auth/constants';
import { siteFooter } from '../footer';
import { sitePageContent, type SitePageId } from '../pages';

/**
 * Frame for the static public pages linked from every footer and from sign-up: terms, privacy,
 * help and report abuse. Server-rendered, no per-user data.
 */
const props = defineProps<{ page: SitePageId }>();

const content = computed(() => sitePageContent(props.page));
const footer = siteFooter();

useHead({ title: content.value.title });
</script>

<template>
  <UiPublicShell
    :brand-name="BRAND_NAME"
    :footer-tagline="footer.tagline"
    :footer-columns="footer.columns"
    :copyright="footer.copyright"
  >
    <template #nav>
      <UiLink to="/discover">{{ t('nav.discover') }}</UiLink>
    </template>
    <template #actions>
      <SessionActions />
    </template>

    <article class="site-page" :aria-labelledby="`site-${page}-title`">
      <h1 :id="`site-${page}-title`" class="ui-text-display">{{ content.title }}</h1>
      <p class="site-page__lead ui-text-caption">{{ content.lead }}</p>
      <section v-for="s in content.sections" :key="s.heading" class="site-page__section">
        <h2 class="ui-text-h2">{{ s.heading }}</h2>
        <p>{{ s.body }}</p>
      </section>
      <p>
        <UiLink to="/discover">{{ t('site.back') }}</UiLink>
      </p>
    </article>
  </UiPublicShell>
</template>

<style scoped>
.site-page {
  display: grid;
  gap: var(--ui-space-4);
  padding-block: var(--ui-space-8);
}
.site-page__lead {
  margin: 0;
}
.site-page__section {
  display: grid;
  gap: var(--ui-space-2);
}
.site-page__section p {
  margin: 0;
}
</style>
