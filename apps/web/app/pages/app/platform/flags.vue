<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import { formatInZone } from '@imp/ui/app/utils/datetime';
import { t, type AppTextKey } from '../../../i18n';
import { toApiError } from '../../../modules/auth/errors';
import { browserZone } from '../../../modules/campaigns/logic';
import PlatformShell from '../../../modules/platform/components/PlatformShell.vue';
import type { FlagItem, FlagStatus } from '../../../modules/platform/types';
import { usePlatform } from '../../../modules/platform/usePlatform';
import { CONSOLE_PAGE_SIZE } from '../../../utils/paginate';

/**
 * Accounts raised for duplicate participation or a shared network (client-rendered, no-store). A flag never
 * blocks anyone; a reviewer marks each reviewed or dismissed, and the first to do so wins. Other accounts that
 * match are only counted, never named.
 */
definePageMeta({ middleware: 'auth', portal: 'business' });
useHead({ title: t('platform.flags.title') });

const platform = usePlatform();
const zone = browserZone();

const status = ref<FlagStatus>('OPEN');
const items = ref<FlagItem[]>([]);
const total = ref(0);
const page = ref(1);
const loading = ref(true);
const loadingPage = ref(false);
const forbidden = ref(false);
const failed = ref(false);
const notice = ref('');

async function load(initial = false) {
  (initial ? loading : loadingPage).value = true;
  failed.value = false;
  try {
    if (initial) await platform.me();
    const r = await platform.flags(
      status.value,
      CONSOLE_PAGE_SIZE,
      (page.value - 1) * CONSOLE_PAGE_SIZE,
    );
    items.value = r.items;
    total.value = r.total;
  } catch (e) {
    if ((e as { status?: number }).status === 403) forbidden.value = true;
    else failed.value = true;
  } finally {
    loading.value = false;
    loadingPage.value = false;
  }
}
onMounted(() => load(true));
watch(status, () => {
  page.value = 1;
  void load();
});
watch(page, () => load());

const statusOptions = (['OPEN', 'REVIEWED', 'DISMISSED'] as const).map((s) => ({
  value: s,
  label: t(`platform.flags.status.${s}` as const),
}));
const when = (iso: string) => formatInZone(new Date(iso), zone);

async function resolve(id: string, to: 'REVIEWED' | 'DISMISSED') {
  notice.value = '';
  try {
    await platform.resolveFlag(id, { status: to, note: '' });
    notice.value = t('platform.flag.resolved');
    await load();
  } catch (e) {
    notice.value = t(
      `platform.error.${toApiError(e).status === 404 ? 'notFound' : 'generic'}` as const,
    );
  }
}

const columns = [
  { key: 'person', label: t('platform.col.person') },
  { key: 'signal', label: t('platform.col.signal') },
  { key: 'business', label: t('platform.col.business'), priority: 'medium' as const },
  { key: 'raised', label: t('platform.col.joined'), priority: 'low' as const },
  { key: 'actions', label: t('platform.col.actions') },
];
const rows = computed(() =>
  items.value.map((f) => ({
    id: f.id,
    person: f.userName,
    kind: f.kind,
    accounts: f.accounts,
    business: f.businessName,
    campaign: f.campaignTitle,
    raised: when(f.createdAt),
    open: f.status === 'OPEN',
  })),
);
</script>

<template>
  <PlatformShell current="flags">
    <header class="page-head">
      <h1 class="ui-text-h1">{{ t('platform.flags.title') }}</h1>
      <p class="ui-text-body ui-text-hint">{{ t('platform.flags.subtitle') }}</p>
    </header>

    <UiSystemState v-if="forbidden" kind="forbidden" />
    <UiSystemState v-else-if="failed && items.length === 0" kind="generic" @action="load(true)" />
    <UiSkeleton v-else-if="loading" variant="card" />

    <template v-else>
      <UiBanner v-if="notice" class="notice" tone="info" role="status">{{ notice }}</UiBanner>
      <section class="table-card" aria-labelledby="flags-title">
        <div class="table-card__head">
          <h2 id="flags-title" class="ui-text-h3">
            {{ t('platform.flags.title') }}
            <span class="ui-text-hint ui-text-body-s">({{ total }})</span>
          </h2>
          <UiSegmentedControl
            v-model="status"
            :label="t('platform.flags.filter')"
            :options="statusOptions"
          />
        </div>
        <UiDataTable
          flush
          :name="t('platform.flags.title')"
          :columns="columns"
          :rows="rows"
          row-key="id"
          :loading="loadingPage"
        >
          <template #foot>
            <UiPagination
              v-model:page="page"
              :total="total"
              :page-size="CONSOLE_PAGE_SIZE"
              :label="t('platform.flags.title')"
            />
          </template>
          <template #cell-person="{ row }">
            <span class="ui-text-label">{{ row.person }}</span>
          </template>
          <template #cell-signal="{ row }">
            <UiBadge
              :tone="row.kind === 'DUPLICATE_DEVICE' ? 'danger' : 'warning'"
              icon="alert-triangle"
            >
              {{ t(`platform.flag.kind.${row.kind}` as AppTextKey) }}
            </UiBadge>
            <span class="ui-text-caption ui-text-hint block">
              {{ t('platform.flag.accounts', { n: Number(row.accounts) }) }}
            </span>
          </template>
          <template #cell-business="{ row }">
            <span class="ui-text-label">{{ row.business }}</span>
            <span class="ui-text-caption ui-text-hint block">{{ row.campaign }}</span>
          </template>
          <template #cell-actions="{ row }">
            <div v-if="row.open" class="actions">
              <UiButton size="xs" variant="secondary" @click="resolve(String(row.id), 'REVIEWED')">
                {{ t('platform.flag.reviewed') }}
              </UiButton>
              <UiButton size="xs" variant="tertiary" @click="resolve(String(row.id), 'DISMISSED')">
                {{ t('platform.flag.dismiss') }}
              </UiButton>
            </div>
          </template>
          <template #empty>
            <UiEmptyState
              :title="t('platform.flags.empty.title')"
              :description="t('platform.flags.empty.body')"
              icon="shield-check"
              :heading-level="3"
            />
          </template>
        </UiDataTable>
      </section>
    </template>
  </PlatformShell>
</template>

<style scoped>
.page-head {
  margin-block-end: var(--ui-space-8);
}
.page-head p,
.page-head h1 {
  margin: 0;
}
.notice {
  margin-block-end: var(--ui-space-6);
}
.table-card {
  background: var(--ui-color-surface);
  border: 1px solid var(--ui-color-border);
  border-radius: var(--ui-radius-lg);
  overflow: hidden;
}
.table-card__head {
  display: flex;
  flex-wrap: wrap;
  align-items: flex-end;
  justify-content: space-between;
  gap: var(--ui-space-4);
  padding: var(--ui-space-5) var(--ui-space-6);
  border-block-end: 1px solid var(--ui-color-border);
}
.table-card__head h2 {
  margin: 0;
}
.block {
  display: block;
}
.actions {
  display: flex;
  flex-wrap: wrap;
  gap: var(--ui-space-2);
}
</style>
