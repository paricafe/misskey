<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<template>
<div>
	<Transition :name="prefer.s.animation ? '_transition_zoom' : ''" mode="out-in">
		<MkLoading v-if="fetching"/>
		<div v-else-if="stats != null" :class="$style.container">
			<div :class="$style.root">
				<div class="item _panel users">
					<div class="icon"><i class="ti ti-users"></i></div>
					<div class="body">
						<div class="value">
							<MkNumber :value="stats.originalUsersCount" style="margin-right: 0.5em;"/>
							<MkNumberDiff v-if="usersComparedToThePrevDay != null" v-tooltip="i18n.ts.dayOverDayChanges" class="diff" :value="usersComparedToThePrevDay"></MkNumberDiff>
						</div>
						<div class="label">Users</div>
					</div>
				</div>
				<div class="item _panel notes">
					<div class="icon"><i class="ti ti-pencil"></i></div>
					<div class="body">
						<div class="value">
							<MkNumber :value="stats.originalNotesCount" style="margin-right: 0.5em;"/>
							<MkNumberDiff v-if="notesComparedToThePrevDay != null" v-tooltip="i18n.ts.dayOverDayChanges" class="diff" :value="notesComparedToThePrevDay"></MkNumberDiff>
						</div>
						<div class="label">Notes</div>
					</div>
				</div>
				<div class="item _panel instances">
					<div class="icon"><i class="ti ti-planet"></i></div>
					<div class="body">
						<div class="value">
							<MkNumber :value="stats.instances" style="margin-right: 0.5em;"/>
						</div>
						<div class="label">Instances</div>
					</div>
				</div>
				<div class="item _panel emojis">
					<div class="icon"><i class="ti ti-icons"></i></div>
					<div class="body">
						<div class="value">
							<MkNumber :value="customEmojis.length" style="margin-right: 0.5em;"/>
						</div>
						<div class="label">Custom emojis</div>
					</div>
				</div>
				<div class="item _panel online">
					<div class="icon"><i class="ti ti-access-point"></i></div>
					<div class="body">
						<div class="value">
							<MkNumber :value="onlineUsersCount" style="margin-right: 0.5em;"/>
						</div>
						<div class="label">Online</div>
					</div>
				</div>
			</div>

			<div v-if="activeClientWindow != null" class="_panel" :class="$style.clientCard" data-client-usage-stats="true">
				<div :class="$style.clientHead">
					<div :class="$style.clientTitle">
						<span :class="$style.clientIcon"><i class="ti ti-layout-board-split"></i></span>
						<span>{{ i18n.ts._pakki.adminClientDistribution }}</span>
					</div>
					<div :class="$style.windowTabs" role="tablist">
						<button
							v-for="tab in windowOptions"
							:key="tab.key"
							type="button"
							class="_button"
							role="tab"
							:aria-selected="clientWindow === tab.key"
							:class="[$style.windowTab, { [$style.windowTabActive]: clientWindow === tab.key }]"
							@click="clientWindow = tab.key"
						>{{ tab.label }}</button>
					</div>
				</div>

				<div :class="$style.dimBlock">
					<div :class="$style.dimHeader">
						<span :class="$style.dimLabel">{{ i18n.ts._pakki.adminUiEdition }}</span>
						<span :class="$style.dimSub"><MkNumber :value="activeClientWindow.ui.total"/></span>
					</div>
					<div :class="$style.ratioTrack">
						<div :class="[$style.segBar, $style.barPakki]" :style="{ width: `${uiPercentages[0]}%` }"></div>
						<div :class="[$style.segBar, $style.barClassic]" :style="{ width: `${uiPercentages[1]}%` }"></div>
					</div>
					<div :class="$style.legendRow">
						<div :class="$style.legendItems">
							<span :class="$style.legItem">
								<span :class="[$style.dot, $style.barPakki]"></span>
								<span :class="$style.legName">{{ i18n.ts.pakki }}</span>
								<span :class="$style.legVal"><MkNumber :value="activeClientWindow.ui.pakki"/></span>
								<span :class="$style.legPct">({{ uiPercentages[0] }}%)</span>
							</span>
							<span :class="$style.legItem">
								<span :class="[$style.dot, $style.barClassic]"></span>
								<span :class="$style.legName">{{ i18n.ts._pakki.adminClassicVue }}</span>
								<span :class="$style.legVal"><MkNumber :value="activeClientWindow.ui.classic"/></span>
								<span :class="$style.legPct">({{ uiPercentages[1] }}%)</span>
							</span>
						</div>
						<span :class="$style.pillHint">{{ i18n.ts._pakki.adminDualUiUsers }} {{ activeClientWindow.ui.both }}</span>
					</div>
				</div>

				<div :class="$style.dimBlock">
					<div :class="$style.dimHeader">
						<span :class="$style.dimLabel">{{ i18n.ts._pakki.adminAccessPlatform }}</span>
						<span :class="$style.dimSub"><MkNumber :value="activeClientWindow.platform.total"/></span>
					</div>
					<div :class="$style.ratioTrack">
						<div :class="[$style.segBar, $style.barWeb]" :style="{ width: `${platformPercentages[0]}%` }"></div>
						<div :class="[$style.segBar, $style.barPwa]" :style="{ width: `${platformPercentages[1]}%` }"></div>
						<div :class="[$style.segBar, $style.barApp]" :style="{ width: `${platformPercentages[2]}%` }"></div>
					</div>
					<div :class="$style.legendRow">
						<div :class="$style.legendItems">
							<span :class="$style.legItem">
								<span :class="[$style.dot, $style.barWeb]"></span>
								<span :class="$style.legName">{{ i18n.ts._pakki.adminPlatformWeb }}</span>
								<span :class="$style.legVal"><MkNumber :value="activeClientWindow.platform.web"/></span>
								<span :class="$style.legPct">({{ platformPercentages[0] }}%)</span>
							</span>
							<span :class="$style.legItem">
								<span :class="[$style.dot, $style.barPwa]"></span>
								<span :class="$style.legName">{{ i18n.ts._pakki.adminPlatformPwa }}</span>
								<span :class="$style.legVal"><MkNumber :value="activeClientWindow.platform.pwa"/></span>
								<span :class="$style.legPct">({{ platformPercentages[1] }}%)</span>
							</span>
							<span :class="$style.legItem">
								<span :class="[$style.dot, $style.barApp]"></span>
								<span :class="$style.legName">{{ i18n.ts._pakki.adminPlatformApp }}</span>
								<span :class="$style.legVal"><MkNumber :value="activeClientWindow.platform.app"/></span>
								<span :class="$style.legPct">({{ platformPercentages[2] }}%)</span>
							</span>
						</div>
						<span :class="$style.pillHint">{{ i18n.ts._pakki.adminPakkiInPwa }} {{ activeClientWindow.platform.pakkiPwa }}/{{ activeClientWindow.platform.pwa }}</span>
					</div>
				</div>

				<div v-if="activeClientWindow.device != null" :class="$style.dimBlock">
					<div :class="$style.dimHeader">
						<span :class="$style.dimLabel">{{ i18n.ts._telemetry.deviceFormFactor }}</span>
						<span :class="$style.dimSub"><MkNumber :value="activeClientWindow.device.total"/></span>
					</div>
					<div :class="$style.ratioTrack">
						<div :class="[$style.segBar, $style.barPc]" :style="{ width: `${devicePercentages[0]}%` }"></div>
						<div :class="[$style.segBar, $style.barMobile]" :style="{ width: `${devicePercentages[1]}%` }"></div>
					</div>
					<div :class="$style.legendRow">
						<div :class="$style.legendItems">
							<span :class="$style.legItem">
								<span :class="[$style.dot, $style.barPc]"></span>
								<span :class="$style.legName">{{ i18n.ts._telemetry.devicePc }}</span>
								<span :class="$style.legVal"><MkNumber :value="activeClientWindow.device.pc"/></span>
								<span :class="$style.legPct">({{ devicePercentages[0] }}%)</span>
							</span>
							<span :class="$style.legItem">
								<span :class="[$style.dot, $style.barMobile]"></span>
								<span :class="$style.legName">{{ i18n.ts._telemetry.deviceMobile }}</span>
								<span :class="$style.legVal"><MkNumber :value="activeClientWindow.device.mobile"/></span>
								<span :class="$style.legPct">({{ devicePercentages[1] }}%)</span>
							</span>
						</div>
						<span :class="$style.pillHint">{{ i18n.ts._telemetry.dualDeviceUsers }} {{ activeClientWindow.device.both }}</span>
					</div>
				</div>

				<div v-if="clientBreakdownCells.length > 0" :class="$style.clientMatrix">
					<div v-for="cell in clientBreakdownCells" :key="cell.key" :class="$style.clientMatrixCell">
						<span :class="$style.clientMatrixLabel">{{ cell.label }}</span>
						<span :class="$style.clientMatrixVal"><MkNumber :value="cell.value"/></span>
					</div>
				</div>

				<div :class="$style.footnoteRow">
					<span>{{ i18n.ts._pakki.adminClientStatsFootnote }}</span>
				</div>
			</div>

			<div v-if="telemetrySummary?.headline != null" :class="$style.telemetryCard">
				<div :class="$style.telemetryHeader">
					<div :class="$style.telemetryTitle">
						<i class="ti ti-activity"></i>
						<span>{{ i18n.ts._telemetry.summaryTitle }}</span>
						<span v-if="telemetrySummary.regressedCount > 0" :class="$style.telemetryWarn">
							{{ i18n.tsx._telemetry.regressedCount({ count: telemetrySummary.regressedCount }) }}
						</span>
						<span v-else :class="$style.telemetryOk">{{ i18n.ts._telemetry.healthy }}</span>
					</div>
					<MkA to="/admin/telemetry" class="_link" style="font-size: 12px;">
						{{ i18n.ts._telemetry.openDashboard }} →
					</MkA>
				</div>
				<div :class="$style.telemetryGrid">
					<div :class="$style.telemetryCell">
						<span :class="$style.telemetryCellLabel">{{ i18n.ts._telemetry.bootFirstNote }} P75</span>
						<span :class="$style.telemetryCellVal">{{ telemetrySummary.headline.bootFirstNote.count > 0 ? `${telemetrySummary.headline.bootFirstNote.p75}ms` : '—' }}</span>
					</div>
					<div :class="$style.telemetryCell">
						<span :class="$style.telemetryCellLabel">{{ i18n.ts._telemetry.inp }} P75</span>
						<span :class="$style.telemetryCellVal">{{ telemetrySummary.headline.inp.count > 0 ? `${telemetrySummary.headline.inp.p75}ms` : '—' }}</span>
					</div>
					<div :class="$style.telemetryCell">
						<span :class="$style.telemetryCellLabel">{{ i18n.ts._telemetry.apiLatency }} P95</span>
						<span :class="$style.telemetryCellVal">{{ telemetrySummary.headline.apiLatency.count > 0 ? `${telemetrySummary.headline.apiLatency.p95}ms` : '—' }}</span>
					</div>
					<div :class="$style.telemetryCell">
						<span :class="$style.telemetryCellLabel">{{ i18n.ts._telemetry.apiErrorRate }}</span>
						<span :class="$style.telemetryCellVal">{{ telemetrySummary.headline.apiErrorRatePct }}%</span>
					</div>
				</div>
			</div>
		</div>
		<MkError v-else/>
	</Transition>
</div>
</template>

<script lang="ts" setup>
import { computed, onMounted, ref } from 'vue';
import * as Misskey from 'misskey-js';
import { misskeyApi, misskeyApiGet } from '@/utility/misskey-api.js';
import MkNumberDiff from '@/components/MkNumberDiff.vue';
import MkNumber from '@/components/MkNumber.vue';
import { i18n } from '@/i18n.js';
import { customEmojis } from '@/custom-emojis.js';
import { prefer } from '@/preferences.js';

type ClientWindowKey = 'online' | 'dau' | 'wau';

function splitPercentages(counts: readonly number[]): number[] {
	const total = counts.reduce((sum, n) => sum + Math.max(0, n), 0);
	if (total <= 0) {
		return counts.map(() => 0);
	}
	const raw = counts.map((n) => (Math.max(0, n) / total) * 100);
	const floored = raw.map((v) => Math.floor(v));
	let remainder = 100 - floored.reduce((sum, v) => sum + v, 0);
	const order = raw
		.map((v, idx) => ({ idx, frac: v - floored[idx], count: counts[idx] }))
		.filter((item) => item.count > 0)
		.sort((a, b) => b.frac - a.frac);
	for (let i = 0; i < order.length && remainder > 0; i++) {
		floored[order[i].idx] += 1;
		remainder -= 1;
	}
	return floored;
}

function isValidClientUsageStats(raw: unknown): raw is Misskey.entities.AdminClientUsageStatsResponse {
	if (raw == null || typeof raw !== 'object' || Array.isArray(raw)) return false;
	const candidate = raw as Partial<Misskey.entities.AdminClientUsageStatsResponse>;
	return candidate.online?.ui != null && candidate.dau?.ui != null && candidate.wau?.ui != null;
}

const stats = ref<Misskey.entities.StatsResponse | null>(null);
const usersComparedToThePrevDay = ref<number | null>(null);
const notesComparedToThePrevDay = ref<number | null>(null);
const onlineUsersCount = ref(0);
const clientStats = ref<Misskey.entities.AdminClientUsageStatsResponse | null>(null);
const telemetrySummary = ref<Misskey.entities.AdminTelemetrySummaryResponse | null>(null);
const clientWindow = ref<ClientWindowKey>('dau');
const fetching = ref(true);

const windowOptions = computed<readonly { key: ClientWindowKey; label: string }[]>(() => [
	{ key: 'online', label: i18n.ts._pakki.adminWindow10m },
	{ key: 'dau', label: i18n.ts._pakki.adminWindow24h },
	{ key: 'wau', label: i18n.ts._pakki.adminWindow7d },
]);

const activeClientWindow = computed(() => clientStats.value?.[clientWindow.value] ?? null);

const uiPercentages = computed(() => {
	const win = activeClientWindow.value;
	return win ? splitPercentages([win.ui.pakki, win.ui.classic]) : [0, 0];
});

const platformPercentages = computed(() => {
	const win = activeClientWindow.value;
	return win ? splitPercentages([win.platform.web, win.platform.pwa, win.platform.app]) : [0, 0, 0];
});

const devicePercentages = computed(() => {
	const win = activeClientWindow.value;
	return win?.device ? splitPercentages([win.device.pc, win.device.mobile]) : [0, 0];
});

const clientBreakdownCells = computed(() => {
	const clients = activeClientWindow.value?.clients;
	if (!clients) return [];
	return [
		{ key: 'pakkiWebPc', label: `${i18n.ts.pakki} ${i18n.ts._pakki.adminPlatformWeb} ${i18n.ts._telemetry.devicePc}`, value: clients.pakkiWebPc },
		{ key: 'pakkiWebMobile', label: `${i18n.ts.pakki} ${i18n.ts._pakki.adminPlatformWeb} ${i18n.ts._telemetry.deviceMobile}`, value: clients.pakkiWebMobile },
		{ key: 'pakkiPwaPc', label: `${i18n.ts.pakki} ${i18n.ts._pakki.adminPlatformPwa} ${i18n.ts._telemetry.devicePc}`, value: clients.pakkiPwaPc },
		{ key: 'pakkiPwaMobile', label: `${i18n.ts.pakki} ${i18n.ts._pakki.adminPlatformPwa} ${i18n.ts._telemetry.deviceMobile}`, value: clients.pakkiPwaMobile },
		{ key: 'classicWebPc', label: `Classic ${i18n.ts._pakki.adminPlatformWeb} ${i18n.ts._telemetry.devicePc}`, value: clients.classicWebPc },
		{ key: 'classicWebMobile', label: `Classic ${i18n.ts._pakki.adminPlatformWeb} ${i18n.ts._telemetry.deviceMobile}`, value: clients.classicWebMobile },
		{ key: 'classicPwaPc', label: `Classic ${i18n.ts._pakki.adminPlatformPwa} ${i18n.ts._telemetry.devicePc}`, value: clients.classicPwaPc },
		{ key: 'classicPwaMobile', label: `Classic ${i18n.ts._pakki.adminPlatformPwa} ${i18n.ts._telemetry.deviceMobile}`, value: clients.classicPwaMobile },
	];
});

onMounted(async () => {
	const [_stats, _onlineUsersCount, _clientStats, _telemetrySummary] = await Promise.all([
		misskeyApiGet('stats'),
		misskeyApiGet('get-online-users-count').then(res => res.count),
		misskeyApi('admin/client-usage-stats', {}).catch(() => null),
		misskeyApi('admin/telemetry/summary', { range: '24h' }).catch(() => null),
	]);
	stats.value = _stats;
	onlineUsersCount.value = _onlineUsersCount;
	clientStats.value = isValidClientUsageStats(_clientStats) ? _clientStats : null;
	telemetrySummary.value = _telemetrySummary;

	misskeyApiGet('charts/users', { limit: 2, span: 'day' }).then(chart => {
		usersComparedToThePrevDay.value = _stats.originalUsersCount - chart.local.total[1];
	}).catch(() => {});

	misskeyApiGet('charts/notes', { limit: 2, span: 'day' }).then(chart => {
		notesComparedToThePrevDay.value = _stats.originalNotesCount - chart.local.total[1];
	}).catch(() => {});

	fetching.value = false;
});
</script>

<style lang="scss" module>
.container {
	display: flex;
	flex-direction: column;
	gap: 12px;
}

.root {
	display: grid;
	grid-template-columns: repeat(auto-fill, minmax(190px, 1fr));
	grid-gap: 12px;

	&:global {
		> .item {
			display: flex;
			box-sizing: border-box;
			padding: 12px;

			> .icon {
				display: grid;
				place-items: center;
				height: 100%;
				aspect-ratio: 1;
				margin-right: 12px;
				background: var(--MI_THEME-accentedBg);
				color: var(--MI_THEME-accent);
				border-radius: 10px;
			}

			&.users {
				> .icon {
					background: #0088d726;
					color: #3d96c1;
				}
			}

			&.notes {
				> .icon {
					background: #86b30026;
					color: #86b300;
				}
			}

			&.instances {
				> .icon {
					background: #e96b0026;
					color: #d76d00;
				}
			}

			&.emojis {
				> .icon {
					background: #d5ba0026;
						color: #dfc300;
				}
			}

			&.online {
				> .icon {
					background: #8a00d126;
					color: #c01ac3;
				}
			}

			> .body {
				padding: 2px 0;

				> .value {
					font-size: 1.2em;
					font-weight: bold;

					> .diff {
						font-size: 0.65em;
						font-weight: normal;
					}
				}

				> .label {
					font-size: 0.8em;
					opacity: 0.5;
				}
			}
		}
	}
}

.clientCard {
	padding: 14px 16px;
	box-sizing: border-box;
	min-width: 0;
}

.clientHead {
	display: flex;
	align-items: center;
	justify-content: space-between;
	flex-wrap: wrap;
	gap: 8px;
	margin-bottom: 12px;
}

.clientTitle {
	display: inline-flex;
	align-items: center;
	gap: 8px;
	font-weight: bold;
	font-size: 0.92em;
	color: var(--MI_THEME-fgHighlighted);
}

.clientIcon {
	width: 26px;
	height: 26px;
	border-radius: 7px;
	background: var(--MI_THEME-accentedBg);
	color: var(--MI_THEME-accent);
	display: grid;
	place-items: center;
	flex-shrink: 0;
}

.windowTabs {
	display: inline-flex;
	background: color-mix(in srgb, var(--MI_THEME-fg) 7%, transparent);
	padding: 2px;
	border-radius: 8px;
	gap: 2px;
}

.windowTab {
	font-size: 0.8em;
	font-weight: 600;
	padding: 3px 9px;
	border-radius: 6px;
	color: color-mix(in srgb, var(--MI_THEME-fg) 65%, transparent);
	font-variant-numeric: tabular-nums;
	transition: background-color 140ms ease, color 140ms ease;
}

.windowTabActive {
	background: var(--MI_THEME-panel);
	color: var(--MI_THEME-fgHighlighted);
	box-shadow: 0 1px 2px var(--MI_THEME-shadow);
}

.dimBlock + .dimBlock {
	margin-top: 12px;
	padding-top: 12px;
	border-top: 1px solid var(--MI_THEME-divider);
}

.dimHeader {
	display: flex;
	align-items: baseline;
	justify-content: space-between;
	gap: 8px;
	margin-bottom: 6px;
	font-size: 0.84em;
}

.dimLabel {
	font-weight: bold;
}

.dimSub {
	font-size: 0.94em;
	color: color-mix(in srgb, var(--MI_THEME-fg) 62%, transparent);
	font-variant-numeric: tabular-nums;
}

.ratioTrack {
	height: 8px;
	width: 100%;
	border-radius: 999px;
	background: color-mix(in srgb, var(--MI_THEME-fg) 9%, transparent);
	display: flex;
	overflow: hidden;
	gap: 2px;
	margin-bottom: 8px;
}

.segBar {
	height: 100%;
	transition: width 220ms ease;
}

.barPakki {
	background: var(--MI_THEME-accent);
}

.barClassic {
	background: var(--MI_THEME-link);
}

.barWeb {
	background: var(--MI_THEME-link);
}

.barPwa {
	background: var(--MI_THEME-renote);
}

.barApp {
	background: color-mix(in oklch, var(--MI_THEME-link) 52%, var(--MI_THEME-love));
}

.barPc {
	background: var(--MI_THEME-accent);
}

.barMobile {
	background: var(--MI_THEME-renote);
}

.clientMatrix {
	display: grid;
	grid-template-columns: repeat(auto-fit, minmax(128px, 1fr));
	gap: 6px;
	margin-top: 10px;
	padding-top: 10px;
	border-top: 1px solid var(--MI_THEME-divider);
}

.clientMatrixCell {
	display: flex;
	align-items: baseline;
	justify-content: space-between;
	gap: 6px;
	padding: 5px 8px;
	border-radius: 7px;
	background: color-mix(in srgb, var(--MI_THEME-fg) 5%, transparent);
	font-size: 0.78em;
	font-variant-numeric: tabular-nums;
}

.clientMatrixLabel {
	color: color-mix(in srgb, var(--MI_THEME-fg) 72%, transparent);
	white-space: nowrap;
	overflow: hidden;
	text-overflow: ellipsis;
}

.clientMatrixVal {
	font-weight: bold;
	color: var(--MI_THEME-fgHighlighted);
	flex-shrink: 0;
}

.legendRow {
	display: flex;
	flex-wrap: wrap;
	align-items: center;
	justify-content: space-between;
	gap: 6px 12px;
	font-variant-numeric: tabular-nums;
}

.legendItems {
	display: flex;
	flex-wrap: wrap;
	align-items: center;
	gap: 8px 14px;
}

.legItem {
	display: inline-flex;
	align-items: center;
	gap: 5px;
	font-size: 0.84em;
}

.dot {
	width: 7px;
	height: 7px;
	border-radius: 999px;
	flex-shrink: 0;
}

.legName {
	color: color-mix(in srgb, var(--MI_THEME-fg) 68%, transparent);
	font-weight: 500;
}

.legVal {
	color: var(--MI_THEME-fgHighlighted);
	font-weight: bold;
}

.legPct {
	color: color-mix(in srgb, var(--MI_THEME-fg) 60%, transparent);
	font-size: 0.94em;
}

.pillHint {
	font-size: 0.78em;
	padding: 1px 8px;
	border-radius: 999px;
	background: color-mix(in srgb, var(--MI_THEME-fg) 8%, transparent);
	color: color-mix(in srgb, var(--MI_THEME-fg) 72%, transparent);
}

.footnoteRow {
	display: flex;
	align-items: center;
	justify-content: space-between;
	flex-wrap: wrap;
	gap: 6px;
	margin-top: 10px;
	padding-top: 8px;
	border-top: 1px dashed var(--MI_THEME-divider);
	font-size: 0.78em;
	color: color-mix(in srgb, var(--MI_THEME-fg) 60%, transparent);
}

.telemetryCard {
	padding: 12px 14px;
	border-radius: 10px;
	background: var(--MI_THEME-panel);
	border: 1px solid var(--MI_THEME-divider);
	display: flex;
	flex-direction: column;
	gap: 10px;
}

.telemetryHeader {
	display: flex;
	align-items: center;
	justify-content: space-between;
	gap: 8px;
}

.telemetryTitle {
	font-weight: 700;
	font-size: 0.92em;
	display: flex;
	align-items: center;
	gap: 6px;
}

.telemetryWarn {
	padding: 1px 6px;
	border-radius: 999px;
	font-size: 11px;
	font-weight: 600;
	color: var(--MI_THEME-error);
	background: color-mix(in srgb, var(--MI_THEME-error) 16%, transparent);
}

.telemetryOk {
	padding: 1px 6px;
	border-radius: 999px;
	font-size: 11px;
	font-weight: 600;
	color: var(--MI_THEME-success);
	background: color-mix(in srgb, var(--MI_THEME-success) 16%, transparent);
}

.telemetryGrid {
	display: grid;
	grid-template-columns: repeat(auto-fit, minmax(120px, 1fr));
	gap: 8px;
}

.telemetryCell {
	padding: 8px 10px;
	border-radius: 8px;
	background: var(--MI_THEME-bg);
	display: flex;
	flex-direction: column;
	gap: 2px;
}

.telemetryCellLabel {
	font-size: 11px;
	opacity: 0.72;
}

.telemetryCellVal {
	font-size: 15px;
	font-weight: 700;
	font-variant-numeric: tabular-nums;
}
</style>
