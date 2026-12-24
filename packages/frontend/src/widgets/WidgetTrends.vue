<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<template>
<MkContainer :showHeader="widgetProps.showHeader" data-testid="mkw-trends" class="mkw-trends">
	<template #icon><i class="ti ti-hash"></i></template>
	<template #header>{{ i18n.ts._widgets.trends }}</template>

	<div ref="rootEl" class="wbrkwala">
		<MkLoading v-if="fetching"/>
		<TransitionGroup v-else tag="div" :name="prefer.s.animation ? 'chart' : ''" class="tags">
			<div v-for="stat in stats" :key="stat.tag">
				<div class="tag">
					<MkA class="a" :to="`/tags/${ encodeURIComponent(stat.tag) }`" :title="stat.tag">#{{ stat.tag }}</MkA>
					<p>{{ i18n.tsx.nUsersMentioned({ n: stat.usersCount }) }}</p>
				</div>
				<MkMiniChart class="chart" :src="stat.chart"/>
			</div>
		</TransitionGroup>
	</div>
</MkContainer>
</template>

<script lang="ts" setup>
import { onMounted, onUnmounted, ref } from 'vue';
import * as Misskey from 'misskey-js';
import { host } from '@@/js/config.js';
import { useInterval } from '@@/js/use-interval.js';
import { useWidgetPropsManager } from './widget.js';
import type { WidgetComponentEmits, WidgetComponentExpose, WidgetComponentProps } from './widget.js';
import type { FormWithDefault, GetFormResultType } from '@/utility/form.js';
import MkContainer from '@/components/MkContainer.vue';
import MkMiniChart from '@/components/MkMiniChart.vue';
import { misskeyApiGet } from '@/utility/misskey-api.js';
import { onFrontendBootSettled } from '@/utility/route-warmup.js';
import { readCachedWidgetTrends, writeCachedWidgetTrends } from '@/utility/widget-swr-cache.js';
import { i18n } from '@/i18n.js';
import { prefer } from '@/preferences.js';

const name = 'trends';

const widgetPropsDef = {
	showHeader: {
		type: 'boolean',
		label: i18n.ts._widgetOptions.showHeader,
		default: true,
	},
} satisfies FormWithDefault;

type WidgetProps = GetFormResultType<typeof widgetPropsDef>;

const props = defineProps<WidgetComponentProps<WidgetProps>>();
const emit = defineEmits<WidgetComponentEmits<WidgetProps>>();

const { widgetProps, configure } = useWidgetPropsManager(name,
	widgetPropsDef,
	props,
	emit,
);

const rootEl = ref<HTMLElement | null>(null);
const cachedTrends = readCachedWidgetTrends(host);
const stats = ref<Misskey.entities.HashtagsTrendResponse>(cachedTrends ?? []);
const fetching = ref(cachedTrends == null);

let unmounted = false;
let detachBootSettled: (() => void) | null = null;
let waitingResize = false;

function isWidgetVisible(): boolean {
	const el = rootEl.value;
	if (!el || !el.isConnected) return false;
	let cur: HTMLElement | null = el;
	while (cur) {
		const style = window.getComputedStyle(cur);
		if (style.display === 'none' || style.visibility === 'hidden') return false;
		cur = cur.parentElement;
	}
	return true;
}

const fetchTrends = () => {
	return misskeyApiGet('hashtags/trend', {}, { silent: true }).then(res => {
		if (unmounted) return;
		stats.value = res;
		fetching.value = false;
		writeCachedWidgetTrends(host, res);
	}).catch(() => {
		if (unmounted) return;
		fetching.value = false;
	});
};

const onResizeCheckVisible = () => {
	if (!waitingResize || unmounted) return;
	if (!isWidgetVisible()) return;
	waitingResize = false;
	window.removeEventListener('resize', onResizeCheckVisible);
	void fetchTrends();
};

const startInitialFetchWhenVisible = () => {
	if (unmounted) return;
	if (isWidgetVisible()) {
		void fetchTrends();
		return;
	}
	if (!waitingResize) {
		waitingResize = true;
		window.addEventListener('resize', onResizeCheckVisible, { passive: true });
	}
};

onMounted(() => {
	detachBootSettled = onFrontendBootSettled(startInitialFetchWhenVisible);
});

onUnmounted(() => {
	unmounted = true;
	detachBootSettled?.();
	detachBootSettled = null;
	if (waitingResize) {
		waitingResize = false;
		window.removeEventListener('resize', onResizeCheckVisible);
	}
});

useInterval(() => {
	if (unmounted || !isWidgetVisible()) return;
	void fetchTrends();
}, 1000 * 60, {
	immediate: false,
	afterMounted: true,
});

defineExpose<WidgetComponentExpose>({
	name,
	configure,
	id: props.widget ? props.widget.id : null,
});
</script>

<style lang="scss" scoped>
.wbrkwala {
	height: (62px + 1px) + (62px + 1px) + (62px + 1px) + (62px + 1px) + 62px;
	overflow: hidden;

	> .tags {
		.chart-move {
			transition: transform 1s ease;
		}

		> div {
			display: flex;
			align-items: center;
			padding: 14px 16px;
			border-bottom: solid 0.5px var(--MI_THEME-divider);

			> .tag {
				flex: 1;
				overflow: hidden;
				font-size: 0.9em;
				color: var(--MI_THEME-fg);

				> .a {
					display: block;
					width: 100%;
					white-space: nowrap;
					overflow: hidden;
					text-overflow: ellipsis;
					line-height: 18px;
				}

				> p {
					margin: 0;
					font-size: 75%;
					opacity: 0.7;
					line-height: 16px;
				}
			}

			> .chart {
				height: 30px;
			}
		}
	}
}
</style>
