<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<template>
<PageWithHeader>
	<div class="_spacer" style="--MI_SPACER-w: 800px;">
		<div class="_gaps">
			<div class="_panel" :class="[$style.link, $style.pariDashCard]">
				<MkA to="/pari-dash" :class="$style.pariDashLink">
					<div :class="$style.pariDashBadge">✦ Pari Cafe 3D</div>
					<div :class="$style.pariDashTitle">{{ i18n.ts._pariDash.title }}</div>
					<div :class="$style.pariDashDesc">{{ i18n.ts._pariDash.subtitle }}</div>
				</MkA>
			</div>
			<div class="_panel" :class="$style.link">
				<MkA to="/bubble-game">
					<img src="/client-assets/drop-and-fusion/logo.png" style="display: block; max-width: 100%; max-height: 200px; margin: auto;"/>
				</MkA>
			</div>
			<div class="_panel" :class="$style.link">
				<MkA to="/reversi">
					<img src="/client-assets/reversi/logo.png" style="display: block; max-width: 100%; max-height: 200px; margin: auto;"/>
				</MkA>
			</div>
		</div>
	</div>
</PageWithHeader>
</template>

<script lang="ts" setup>
import { i18n } from '@/i18n.js';
import { definePage } from '@/page.js';

definePage(() => ({
	title: 'Misskey Games',
	icon: 'ti ti-device-gamepad',
}));
</script>

<style module>
.link:focus-within {
	outline: 2px solid var(--MI_THEME-focus);
	outline-offset: -2px;
}

.pariDashCard {
	background: linear-gradient(135deg, var(--MI_THEME-accentDarken, var(--MI_THEME-accent)) 0%, var(--MI_THEME-accent) 60%, var(--MI_THEME-accentLighten, var(--MI_THEME-accent)) 100%);
	color: var(--MI_THEME-fgOnAccent);
	overflow: hidden;
}

.pariDashLink {
	display: flex;
	flex-direction: column;
	align-items: center;
	text-align: center;
	gap: 8px;
	padding: 28px 20px;
	color: inherit;
	text-decoration: none;
}

.pariDashBadge {
	display: inline-block;
	padding: 3px 12px;
	border-radius: 999px;
	background: color-mix(in srgb, var(--MI_THEME-fgOnAccent) 18%, transparent);
	font-size: 12px;
	font-weight: 800;
	letter-spacing: 0.04em;
}

.pariDashTitle {
	font-size: 24px;
	font-weight: 900;
}

.pariDashDesc {
	font-size: 13px;
	opacity: 0.9;
	max-width: 440px;
	line-height: 1.5;
}
</style>
