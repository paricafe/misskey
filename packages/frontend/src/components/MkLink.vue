<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<template>
<span v-if="!isValid" style="word-break: break-all;">
	<slot></slot>
</span>
<component
	:is="self ? 'MkA' : 'a'"
	v-else
	ref="el" style="word-break: break-all;" class="_link" :[attr]="resolvedAttrValue" :rel="rel ?? 'nofollow noopener'" :target="target"
	:behavior="props.navigationBehavior"
	:title="url"
	@click.stop
>
	<slot></slot>
	<i v-if="target === '_blank'" class="ti ti-external-link" :class="$style.icon"></i>
</component>
</template>

<script lang="ts" setup>
import { computed, defineAsyncComponent, ref, watch } from 'vue';
import type { Ref } from 'vue';
import { url as local } from '@@/js/config.js';
import { maybeMakeRelative, tryParseUrl } from '@@/js/url.js';
import type { MkABehavior } from '@/components/global/MkA.vue';
import { useTooltip } from '@/composables/use-tooltip.js';
import * as os from '@/os.js';
import { isEnabledUrlPreview } from '@/utility/url-preview.js';

const props = withDefaults(defineProps<{
	url: string;
	rel?: null | string;
	navigationBehavior?: MkABehavior;
}>(), {
});

const parsedUrl = computed(() => {
	const parsed = tryParseUrl(props.url);
	return parsed && (parsed.protocol === 'http:' || parsed.protocol === 'https:') ? parsed : null;
});
const maybeRelativeUrl = computed(() => maybeMakeRelative(props.url, local));
const self = computed(() => parsedUrl.value != null && maybeRelativeUrl.value !== '' && maybeRelativeUrl.value !== props.url);
const isValid = computed(() => parsedUrl.value != null);
const resolvedAttrValue = computed(() => (self.value ? maybeRelativeUrl.value : parsedUrl.value?.href ?? ''));
const attr = computed(() => (self.value ? 'to' : 'href'));
const target = computed(() => (self.value ? null : '_blank'));

const el = ref<HTMLElement | { $el: HTMLElement }>();

if (isEnabledUrlPreview.value) {
	let previewShowing: Ref<boolean> | null = null;
	watch(() => props.url, () => {
		if (previewShowing != null) previewShowing.value = false;
		previewShowing = null;
	});

	useTooltip(el, (showing) => {
		if (!isValid.value) return;
		const anchorElement = el.value instanceof HTMLElement ? el.value : el.value?.$el;
		if (anchorElement == null) return;
		previewShowing = showing;
		const { dispose } = os.popup(defineAsyncComponent(() => import('@/components/MkUrlPreviewPopup.vue')), {
			showing,
			url: props.url,
			anchorElement: anchorElement,
		}, {
			closed: () => dispose(),
		});
	});
}
</script>

<style lang="scss" module>
.icon {
	padding-left: 2px;
	font-size: .9em;
}
</style>
