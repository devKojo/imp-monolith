<script setup lang="ts">
import { formatInZone } from '@imp/ui/app/utils/datetime';
import { t } from '../../../i18n';
import { ROLE_LABELS } from '../../auth/validation';
import {
  ACTIVITY_PAGE_SIZE,
  activityLabelKey,
  actorLabelKey,
  needsAttention,
  type BusinessActivityEntry,
} from '../activity';
import { useActivity } from '../useActivity';

/**
 * A page of the audit trail as a list: what happened, when, and (in the business trail) who did it.
 * Sign-in problems and password changes carry a badge so they stand out when scanning.
 */
const props = defineProps<{ kind: 'mine' | 'business'; title: string; intro: string }>();

const activity = useActivity(props.kind);

const when = (iso: string) => formatInZone(new Date(iso), 'UTC');
const actorOf = (e: BusinessActivityEntry) => {
  const key = actorLabelKey(e.actor);
  return key ? t(key) : (ROLE_LABELS[e.actor] ?? e.actor);
};
const isBusinessEntry = (e: object): e is BusinessActivityEntry => 'actor' in e;
</script>

<template>
  <UiCard as="section" :title="title" :heading-level="2">
    <p class="intro ui-text-hint">{{ intro }}</p>
    <UiSystemState v-if="activity.error.value" kind="generic" @action="activity.refresh()" />
    <UiSkeleton
      v-else-if="activity.pending.value && activity.data.value.total === 0"
      variant="card"
    />
    <UiEmptyState
      v-else-if="activity.data.value.total === 0"
      :title="t('activity.empty.title')"
      :description="t('activity.empty.body')"
    />
    <template v-else>
      <ul class="list" :aria-busy="activity.pending.value">
        <li v-for="e in activity.data.value.items" :key="e.id" class="row">
          <div class="row__main">
            <span class="ui-text-body">{{ t(activityLabelKey(e.action)) }}</span>
            <span v-if="isBusinessEntry(e)" class="ui-text-caption">{{ actorOf(e) }}</span>
          </div>
          <div class="row__side">
            <UiBadge v-if="needsAttention(e.action)" tone="warning">
              {{ t('activity.attention') }}
            </UiBadge>
            <time class="ui-text-caption" :datetime="e.createdAt">{{ when(e.createdAt) }}</time>
          </div>
        </li>
      </ul>
      <UiPagination
        v-model:page="activity.page.value"
        :total="activity.data.value.total"
        :page-size="ACTIVITY_PAGE_SIZE"
        :label="title"
      />
    </template>
  </UiCard>
</template>

<style scoped>
.intro {
  margin: 0 0 var(--ui-space-4);
}
.list {
  list-style: none;
  margin: 0 0 var(--ui-space-4);
  padding: 0;
  display: grid;
}
.row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: var(--ui-space-2) var(--ui-space-4);
  padding-block: var(--ui-space-3);
  border-block-end: 1px solid var(--ui-color-border);
}
.row:last-child {
  border-block-end: 0;
}
.row__main {
  display: grid;
  gap: var(--ui-space-1);
}
.row__side {
  display: flex;
  align-items: center;
  gap: var(--ui-space-3);
}
</style>
