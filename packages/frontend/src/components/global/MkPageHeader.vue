<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<template>
<div v-if="show" ref="el" :class="[$style.root]">
	<div :class="[$style.upper, { [$style.slim]: narrow, [$style.thin]: thin_, [$style.pakkiHasCenteredTitle]: isPakkiUi && !thin_ && narrow && hasTitle }]">
		<button
			v-if="showPakkiMobileDrawerTrigger"
			type="button"
			class="_button"
			:class="$style.pakkiMobileAvatarBtn"
			:aria-label="i18n.ts.menu"
			data-pakki-drawer-trigger="true"
			@click="togglePakkiDrawer"
		>
			<img v-if="$i" :src="$i.avatarUrl" :alt="$i.name ?? $i.username" :class="$style.pakkiMobileAvatarImg"/>
			<i v-else class="ti ti-menu-2"></i>
		</button>
		<button
			v-if="showPakkiBack"
			type="button"
			class="_button"
			:class="$style.pakkiBackButton"
			:aria-label="i18n.ts.goBack"
			:title="i18n.ts.goBack"
			@click="goBack"
		>
			<i class="ti ti-arrow-left"></i>
		</button>
		<div v-if="!thin_ && (narrow || deviceKind === 'smartphone') && props.displayMyAvatar && $i" class="_button" :class="{ [$style.pakkiAvatarWrap]: isPakkiUi }" @click="openAccountMenu">
			<MkAvatar :class="$style.avatar" :user="$i"/>
		</div>
		<div v-else-if="!isPakkiUi && !showPakkiBack && !showPakkiMobileDrawerTrigger && !thin_ && narrow && !hideTitle" :class="$style.buttons"></div>

		<template v-if="pageMetadata">
			<div v-if="!hideTitle" :class="$style.titleContainer" @click="top">
				<div v-if="pageMetadata.avatar" :class="$style.titleAvatarContainer">
					<MkAvatar :class="$style.titleAvatar" :user="pageMetadata.avatar" indicator/>
				</div>
				<i v-else-if="pageMetadata.icon" :class="[$style.titleIcon, pageMetadata.icon]"></i>

				<div class="_nowrap" :class="$style.title">
					<MkUserName v-if="pageMetadata.userName" :user="pageMetadata.userName" :nowrap="true"/>
					<div v-else-if="pageMetadata.title" class="_nowrap">{{ pageMetadata.title }}</div>
					<div v-if="pageMetadata.subtitle" :class="$style.subtitle">
						{{ pageMetadata.subtitle }}
					</div>
				</div>
			</div>
			<XTabs v-if="showUpperTabs" :class="$style.tabs" :tab="tab" :tabs="tabs" :rootEl="el" @update:tab="key => emit('update:tab', key)" @tabClick="onTabClick"/>
		</template>
		<div v-if="(isPakkiUi ? (!thin_ && narrow && hasTitle) : (!thin_ && narrow && !hideTitle)) || hasActions" :class="$style.buttons">
			<template v-for="action in actions">
				<button v-tooltip.noDelay="action.text" class="_button" :class="[$style.button, { [$style.highlighted]: action.highlighted }]" @click.stop="action.handler" @touchstart="preventDrag"><i :class="action.icon"></i></button>
			</template>
		</div>
	</div>
	<div v-if="showLowerTabs" :class="[$style.lower, { [$style.slim]: narrow, [$style.thin]: thin_ }]">
		<XTabs :class="$style.tabs" :tab="tab" :tabs="tabs" :rootEl="el" @update:tab="key => emit('update:tab', key)" @tabClick="onTabClick"/>
	</div>
</div>
</template>

<script lang="ts">
import type { PageHeaderItem } from '@/types/page-header.js';
import type { PageMetadata } from '@/page.js';
import type { Tab } from './MkPageHeader.tabs.vue';

export type PageHeaderProps = {
	overridePageMetadata?: PageMetadata;
	tabs?: Tab[];
	tab?: string;
	actions?: PageHeaderItem[] | null;
	thin?: boolean;
	hideTitle?: boolean;
	hideTitleOnDesktop?: boolean;
	canOmitTitle?: boolean;
	displayMyAvatar?: boolean;
};
</script>

<script lang="ts" setup>
import { onMounted, onUnmounted, ref, inject, useTemplateRef, computed } from 'vue';
import { ui } from '@@/js/config.js';
import { scrollToTop } from '@@/js/scroll.js';
import XTabs from './MkPageHeader.tabs.vue';
import { getAccountMenu } from '@/accounts.js';
import { deviceKind } from '@/utility/device-kind.js';
import { getCurrentUiMode, isPakkiUiMode } from '@/ui/ui-modes.js';
import { isPakkiPeerRoute } from '@pakki/shell/layout-rules.js';
import { canAccessDirectMessages } from '@/utility/direct-message.js';
import { instance } from '@/instance.js';
import { $i } from '@/i.js';
import { DI } from '@/di.js';
import { i18n } from '@/i18n.js';
import { goBackInApp, mainRouter } from '@/router.js';
import * as os from '@/os.js';

const props = withDefaults(defineProps<PageHeaderProps>(), {
	tabs: () => ([] as Tab[]),
});

const emit = defineEmits<{
	(ev: 'update:tab', key: string): void;
}>();

const injectedPageMetadata = inject(DI.pageMetadata, ref(null));
const pageMetadata = computed(() => props.overridePageMetadata ?? injectedPageMetadata.value);
const router = inject(DI.router, null) ?? mainRouter;
const isPakkiUi = computed(() => isPakkiUiMode(ui) || getCurrentUiMode(ui) === 'pakki');
const el = useTemplateRef('el');
const narrow = ref(isPakkiUi.value && (deviceKind === 'smartphone' || (typeof window !== 'undefined' && window.innerWidth < 720)));
const showPakkiMobileDrawerTrigger = computed(() => {
	if (!isPakkiUi.value || thin_ || !(narrow.value || deviceKind === 'smartphone')) return false;
	const fullPath = router.currentRoute.value.path;
	if (fullPath === '/' || fullPath === '' || fullPath === '/timeline') return false;
	const chatAvailable = $i != null && canAccessDirectMessages($i, instance.federation);
	return isPakkiPeerRoute(fullPath, $i != null, chatAvailable);
});
const showPakkiBack = computed(() => {
	if (!isPakkiUi.value || thin_) return false;
	const fullPath = router.currentRoute.value.path;
	if (fullPath === '/' || fullPath === '') return false;
	return !showPakkiMobileDrawerTrigger.value;
});

function togglePakkiDrawer(): void {
	window.dispatchEvent(new CustomEvent('pakki:toggle-drawer'));
}

function goBack(): void {
	goBackInApp('/');
}

const hideTitle = computed(() =>
	inject('shouldOmitHeaderTitle', false)
	|| props.hideTitle
	|| (props.canOmitTitle && props.tabs.length > 0)
	|| (Boolean(props.hideTitleOnDesktop) && isPakkiUi.value && !narrow.value && props.tabs.length > 0),
);
const thin_ = props.thin || inject('shouldHeaderThin', false);

const hasTabs = computed(() => props.tabs.length > 0);
const hasActions = computed(() => props.actions && props.actions.length > 0);
const hasTitle = computed(() => Boolean(pageMetadata.value && !hideTitle.value));
const showUpperTabs = computed(() => hasTabs.value && (isPakkiUi.value ? hideTitle.value : (!narrow.value || hideTitle.value)));
const showLowerTabs = computed(() => hasTabs.value && (isPakkiUi.value ? !hideTitle.value : (narrow.value && !hideTitle.value)));
const show = computed(() => {
	return !hideTitle.value || hasTabs.value || hasActions.value;
});

const preventDrag = (ev: TouchEvent) => {
	ev.stopPropagation();
};

const top = () => {
	if (el.value) {
		scrollToTop(el.value as HTMLElement, { behavior: 'smooth' });
	}
};

async function openAccountMenu(ev: PointerEvent) {
	const menuItems = await getAccountMenu({
		withExtraOperation: true,
	});

	os.popupMenu(menuItems, ev.currentTarget ?? ev.target);
}

function onTabClick(): void {
	top();
}

let ro: ResizeObserver | null;

onMounted(() => {
	if (el.value && el.value.parentElement) {
		narrow.value = el.value.parentElement.offsetWidth < 500;
		ro = new ResizeObserver((entries, observer) => {
			if (el.value && el.value.parentElement && window.document.body.contains(el.value as HTMLElement)) {
				narrow.value = el.value.parentElement.offsetWidth < 500;
			}
		});
		ro.observe(el.value.parentElement as HTMLElement);
	}
});

onUnmounted(() => {
	if (ro) ro.disconnect();
});
</script>

<style lang="scss" module>
.root {
	background: color(from var(--MI_THEME-pageHeaderBg) srgb r g b / 0.75);
	-webkit-backdrop-filter: var(--MI-blur, blur(15px));
	backdrop-filter: var(--MI-blur, blur(15px));
	border-bottom: solid 0.5px transparent;
	width: 100%;
	color: var(--MI_THEME-pageHeaderFg);
}

@container style(--MI_THEME-pageHeaderBg: var(--MI_THEME-bg)) {
	.root {
		border-bottom: solid 0.5px var(--MI_THEME-divider);
	}
}

.upper,
.lower {
	width: 100%;
	background: transparent;
}

.upper {
	--height: 50px;
	--margin: var(--MI-margin);
	display: flex;
	gap: var(--margin);
	align-items: center;
	height: var(--height);

	.tabs:first-child,
	&:not(.slim) > :not(.titleContainer) ~ .tabs {
		margin-left: auto;
		padding: 0 12px;
	}

	.tabs {
		margin-right: auto;
	}

	&.thin {
		--height: 40px;
		--margin: 8px;

		> .buttons {
			> .button {
				font-size: 0.9em;
			}
		}
	}

	&.slim {
		text-align: center;

		.titleContainer {
			margin: 0 auto;
			max-width: 100%;
		}
	}
}

.lower {
	--height: 40px;
	height: var(--height);
}

.buttons {
	flex-shrink: 0;
	display: flex;
	align-items: center;
	min-width: var(--height);
	height: var(--height);
	&:empty {
		width: var(--height);
	}
}

.avatar {
	$size: 32px;
	display: inline-block;
	width: $size;
	height: $size;
	vertical-align: bottom;
	margin: 0 8px;
}

.button {
	display: flex;
	align-items: center;
	justify-content: center;
	height: var(--height);
	width: calc(var(--height) - 8px);
	box-sizing: border-box;
	position: relative;
	border-radius: 5px;

	&:hover {
		background: rgba(0, 0, 0, 0.05);
	}

	&.highlighted {
		color: var(--MI_THEME-accent);
	}
}

.fullButton {
	& + .fullButton {
		margin-left: 12px;
	}
}

.titleContainer {
	display: flex;
	align-items: center;
	min-width: 0;
	max-width: min(30vw, 400px);
	overflow: clip;
	white-space: nowrap;
	text-align: left;
	font-weight: bold;
	flex-shrink: 1;
	margin-left: 24px;
}

.titleAvatarContainer {
	$size: 32px;
	contain: strict;
	overflow: clip;
	width: $size;
	height: $size;
	padding: 8px;
	flex-shrink: 0;
}

.titleAvatar {
	width: 100%;
	height: 100%;
	pointer-events: none;
}

.titleIcon {
	margin-right: 8px;
	width: 16px;
	text-align: center;
}

.title {
	min-width: 0;
	line-height: 1.1;
}

.subtitle {
	opacity: 0.6;
	font-size: 0.8em;
	font-weight: normal;
	white-space: nowrap;
	overflow: hidden;
	text-overflow: ellipsis;

	&.activeTab {
		text-align: center;

		> .chevron {
			display: inline-block;
			margin-left: 6px;
		}
	}
}

:global(body[data-ui='pakki']:not([data-pakki-viewport='mobile'])) {
	.pakkiMobileAvatarBtn {
		display: none;
	}
}

:global(body[data-ui='pakki']) {
	.pakkiMobileAvatarBtn {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		flex-shrink: 0;
		width: 34px;
		height: 34px;
		margin-left: 0;
		padding: 0;
		border-radius: var(--pakki-radius-sm);
		corner-shape: var(--pakki-corner);
		background: transparent;
		color: var(--MI_THEME-fg);
		font-size: 19px;
		-webkit-tap-highlight-color: transparent;
		transition: background-color 140ms var(--pakki-ease-out);

		@media (hover: hover) and (pointer: fine) {
			&:hover {
				background: var(--pakki-surface-control);
			}
		}

		&:active {
			background: var(--pakki-surface-control);
		}
	}

	.pakkiMobileAvatarImg {
		width: 32px;
		height: 32px;
		border-radius: var(--pakki-radius-avatar);
		corner-shape: var(--pakki-corner);
		object-fit: cover;
	}

	.pakkiBackButton {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		flex-shrink: 0;
		width: 36px;
		height: 36px;
		margin-left: 0;
		border-radius: var(--pakki-radius-sm);
		corner-shape: var(--pakki-corner);
		background: var(--pakki-surface-control);
		color: var(--MI_THEME-fg);
		font-size: 1.1rem;
		-webkit-tap-highlight-color: transparent;
		transition: background-color 140ms var(--pakki-ease-out);

		@media (hover: hover) and (pointer: fine) {
			&:hover {
				background: var(--pakki-surface-control-hover);
			}
		}

		&:active {
			background: var(--pakki-surface-control-hover);
		}
	}

	.root {
		background: var(--pakki-glass);
		border-bottom: none;
		-webkit-backdrop-filter: saturate(180%) blur(20px);
		backdrop-filter: saturate(180%) blur(20px);
		color: var(--MI_THEME-fg);
	}

	.pakkiAvatarWrap {
		grid-column: 1;
		justify-self: start;

		> .avatar {
			margin: 0;
		}
	}

	.upper {
		--height: 54px;
		padding: 0 12px;
		box-sizing: border-box;
		gap: 8px;

		&.slim {
			--height: 48px;
			padding: 0 10px;
		}

		&.pakkiHasCenteredTitle {
			display: grid;
			grid-template-columns: minmax(0, 1fr) auto minmax(0, 1fr);
			align-items: center;
			gap: 8px;

			> .pakkiMobileAvatarBtn,
			> .pakkiBackButton,
			> .pakkiAvatarWrap {
				grid-column: 1;
				justify-self: start;
				margin-left: 0;
			}

			> .titleContainer {
				grid-column: 2;
				justify-self: center;
				margin: 0 auto;
				max-width: 100%;
			}

			> .buttons {
				grid-column: 3;
				justify-self: end;
				margin-left: 0;
			}
		}

		.tabs {
			min-width: 0;
			flex: 0 1 auto;
			margin-left: auto;
			margin-right: auto;
			padding: 0 12px;
		}
	}

	.lower {
		display: flex;
		align-items: center;
		justify-content: center;
		width: 100%;
		box-sizing: border-box;
		height: auto;
		min-height: calc(var(--height) + 8px);
		border-top: none;
		padding: 0 10px 8px;

		> .tabs {
			width: 100%;
			max-width: 100%;
		}
	}

	.buttons {
		margin-left: auto;
		justify-content: flex-end;
		gap: 6px;
		min-width: 0;

		&:empty {
			display: none;
		}
	}

	.titleContainer {
		margin-left: 2px;
		max-width: 100%;
	}

	.pakkiBackButton + .titleContainer,
	.pakkiMobileAvatarBtn + .titleContainer {
		margin-left: 2px;
	}

	.title {
		font-size: 1.02rem;
		font-weight: 700;
		letter-spacing: -0.01em;
	}

	.subtitle {
		color: var(--pakki-fg-muted);
		opacity: 1;
	}

	.button {
		width: 36px;
		height: 36px;
		margin-left: 0;
		border-radius: var(--pakki-radius-sm);
		corner-shape: var(--pakki-corner);
		background: var(--pakki-surface-control);
		color: var(--pakki-fg-muted);
		-webkit-tap-highlight-color: transparent;

		@media (hover: hover) and (pointer: fine) {
			&:hover {
				background: var(--pakki-surface-control-hover);
				color: var(--MI_THEME-fg);
			}
		}

		&:active {
			background: var(--pakki-surface-control-hover);
			color: var(--MI_THEME-fg);
		}

		&.highlighted {
			color: var(--pakki-cta-fg);
			background: var(--pakki-cta-bg);

			@media (hover: hover) and (pointer: fine) {
				&:hover {
					background: var(--pakki-cta-hover);
					color: var(--pakki-cta-fg);
				}
			}

			&:active {
				background: var(--pakki-cta-hover);
				color: var(--pakki-cta-fg);
			}
		}
	}
}

:global(body[data-ui='pakki'][data-pakki-viewport='mobile']) .root {
	background: var(--MI_THEME-bg);
	-webkit-backdrop-filter: none;
	backdrop-filter: none;
}
</style>
