<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<template>
<PageWithHeader v-model:tab="tab" :actions="headerActions" :tabs="headerTabs">
	<div class="_spacer" style="--MI_SPACER-w: 1080px; --MI_SPACER-min: 16px; --MI_SPACER-max: 28px;">
		<div :class="$style.root">
			<div :class="$style.toolbar">
				<div :class="$style.filters">
					<select v-model="range" :class="$style.select">
						<option value="24h">{{ t.range24h }}</option>
						<option value="7d">{{ t.range7d }}</option>
						<option value="30d">{{ t.range30d }}</option>
					</select>
					<template v-if="tab !== 'server-errors'">
						<select v-model="client" :class="$style.select">
							<option v-for="c in CLIENT_OPTIONS" :key="c" :value="c">{{ formatClientOption(c) }}</option>
						</select>
						<select v-model="platform" :class="$style.select">
							<option v-for="p in PLATFORM_OPTIONS" :key="p" :value="p">{{ p === 'all' ? `${t.platform}: ${t.all}` : p }}</option>
						</select>
						<select v-model="netClass" :class="$style.select">
							<option v-for="n in NET_OPTIONS" :key="n" :value="n">{{ n === 'all' ? `${t.network}: ${t.all}` : n }}</option>
						</select>
					</template>
				</div>
			</div>

			<div v-if="showOps" :class="$style.opsPanel">
				<div :class="$style.sectionTitle">{{ t.opsSettings }}</div>
				<div :class="$style.opsRow">
					<div :class="$style.opsField">
						<label>{{ t.sampleRate }}</label>
						<input v-model="opsSampleRate" type="number" step="0.05" min="0" max="1">
					</div>
					<div :class="$style.opsField">
						<label>{{ t.retentionDays }}</label>
						<input v-model="opsRetentionDays" type="number" step="1" min="1" max="90">
					</div>
					<MkButton primary :disabled="savingOps" @click="handleSaveOps">{{ i18n.ts.save }}</MkButton>
				</div>
				<div :class="$style.metricLabel">{{ t.sampleRateHint }}</div>
			</div>

			<MkLoading v-if="loading"/>

			<template v-else-if="tab === 'overview'">
				<div v-if="!overview" :class="$style.empty">{{ t.noData }}</div>
				<template v-else>
					<div :class="$style.cardGrid">
						<div :class="$style.metricCard">
							<div :class="$style.metricLabel">{{ t.bootFirstNote }} (P75)</div>
							<div :class="$style.metricValue">{{ fmtMs(overview.headline.bootFirstNote, 'p75') }}</div>
							<div :class="$style.metricMeta">{{ sampleText(overview.headline.bootFirstNote) }}</div>
						</div>
						<div :class="$style.metricCard">
							<div :class="$style.metricLabel">{{ t.inp }} (P75)</div>
							<div :class="$style.metricValue">{{ fmtMs(overview.headline.inp, 'p75') }}</div>
							<div :class="$style.metricMeta">{{ sampleText(overview.headline.inp) }}</div>
						</div>
						<div :class="$style.metricCard">
							<div :class="$style.metricLabel">{{ t.apiLatency }} (P95)</div>
							<div :class="$style.metricValue">{{ fmtMs(overview.headline.apiLatency, 'p95') }}</div>
							<div :class="$style.metricMeta">{{ sampleText(overview.headline.apiLatency) }}</div>
						</div>
						<div :class="$style.metricCard">
							<div :class="$style.metricLabel">{{ t.apiErrorRate }}</div>
							<div :class="$style.metricValue">{{ overview.headline.apiErrorRatePct }}%</div>
							<div :class="$style.metricMeta">{{ t.apiRetryRate }}: {{ fmtRate(overview.headline.apiRetryRatePct) }} · n={{ overview.headline.apiRetrySampleCount }}</div>
						</div>
						<div :class="$style.metricCard">
							<div :class="$style.metricLabel">{{ t.wsDisconnects }}</div>
							<div :class="$style.metricValue">{{ overview.headline.wsFgDisconnects }}</div>
							<div :class="$style.metricMeta">Probe: {{ overview.headline.wsProbeReconnects }}</div>
						</div>
						<div :class="$style.metricCard">
							<div :class="$style.metricLabel">{{ t.uiCrashes }}</div>
							<div :class="$style.metricValue">{{ overview.headline.uiCrashCount }}</div>
							<div :class="$style.metricMeta">{{ t.chunkFails }}: {{ overview.headline.chunkFailCount }} · {{ t.outboxRollbacks }}: {{ overview.headline.outboxRollbackCount }}</div>
						</div>
						<div :class="$style.metricCard">
							<div :class="$style.metricLabel">{{ t.jsHeap }} (P75)</div>
							<div :class="$style.metricValue">{{ fmtMb(overview.headline.jsHeapMb, 'p75') }}</div>
							<div :class="$style.metricMeta">P95: {{ fmtMb(overview.headline.jsHeapMb, 'p95') }} · {{ sampleText(overview.headline.jsHeapMb) }}</div>
						</div>
						<div :class="$style.metricCard">
							<div :class="$style.metricLabel">{{ t.storageUsage }} (P75)</div>
							<div :class="$style.metricValue">{{ fmtMb(overview.headline.storageUsageMb, 'p75') }}</div>
							<div :class="$style.metricMeta">P95: {{ fmtMb(overview.headline.storageUsageMb, 'p95') }} · {{ sampleText(overview.headline.storageUsageMb) }}</div>
						</div>
					</div>

					<div :class="$style.section">
						<div :class="$style.sectionTitle">{{ t.tabOverview }}</div>
						<div :class="$style.tableWrap">
							<table :class="$style.table">
								<thead>
									<tr>
										<th>{{ t.client }}</th>
										<th>{{ t.bootFirstNote }} P75</th>
										<th>LCP P75</th>
										<th>{{ t.inp }} P75</th>
										<th>{{ t.apiLatency }} P95</th>
										<th>{{ t.apiErrorRate }}</th>
										<th>{{ t.jsHeap }} P75</th>
										<th>{{ t.wsDisconnects }}</th>
										<th>{{ t.uiCrashes }}</th>
									</tr>
								</thead>
								<tbody>
									<tr v-for="ck in CLIENT_KEYS" :key="ck">
										<td>{{ ck }}</td>
										<td>{{ fmtMs(overview.byClient[ck].bootFirstNote, 'p75') }}</td>
										<td>{{ fmtMs(overview.byClient[ck].lcp, 'p75') }}</td>
										<td>{{ fmtMs(overview.byClient[ck].inp, 'p75') }}</td>
										<td>{{ fmtMs(overview.byClient[ck].apiLatency, 'p95') }}</td>
										<td>{{ overview.byClient[ck].apiErrorRatePct }}% (n={{ overview.byClient[ck].apiTotal }})</td>
										<td>{{ fmtMb(overview.byClient[ck].jsHeapMb, 'p75') }}</td>
										<td>{{ overview.byClient[ck].wsFgDisconnects }}</td>
										<td>{{ overview.byClient[ck].uiCrashCount }}</td>
									</tr>
								</tbody>
							</table>
						</div>
					</div>

					<div :class="$style.section">
						<div :class="$style.sectionTitle">{{ t.hardwareProfile }}</div>
						<div :class="$style.profileGrid">
							<div v-for="group in profileGroups" :key="group.key" :class="$style.profileCard">
								<div :class="$style.profileTitle">{{ group.title }}</div>
								<div v-if="group.rows.length === 0" :class="$style.metricMeta">{{ t.noData }}</div>
								<div v-else :class="$style.profileList">
									<div v-for="item in group.rows" :key="item.key" :class="$style.profileRow">
										<span :class="$style.profileKey">{{ item.key }}</span>
										<span :class="$style.profileVal">{{ item.count }} ({{ group.total > 0 ? Math.round((item.count / group.total) * 100) : 0 }}%)</span>
									</div>
								</div>
							</div>
						</div>
					</div>
				</template>
			</template>

			<template v-else-if="tab === 'versions'">
				<div v-if="!versionDiff" :class="$style.empty">{{ t.noData }}</div>
				<div v-else :class="$style.section">
					<div :class="$style.filters">
						<span :class="$style.metricLabel">{{ t.currentVersion }}</span>
						<select :value="selectedCurrentVer || versionDiff.currentVersion || ''" :class="$style.select" @change="selectedCurrentVer = ($event.target as HTMLSelectElement).value">
							<option v-for="v in versionDiff.versions" :key="v" :value="v">{{ v }}</option>
						</select>
						<span :class="$style.metricLabel">{{ t.previousVersion }}</span>
						<select :value="effectivePrevSelect" :class="$style.select" @change="onSelectPrevVersion(($event.target as HTMLSelectElement).value)">
							<option value="">{{ autoPrevLabel }}</option>
							<option v-for="v in versionDiff.versions" :key="v" :value="v">{{ v }}</option>
						</select>
					</div>
					<div v-if="versionDiff.items.length === 0" :class="$style.empty">{{ t.noData }}</div>
					<div v-else :class="$style.tableWrap">
						<table :class="$style.table">
							<thead>
								<tr>
									<th>Metric</th>
									<th>{{ versionDiff.previousVersion ?? t.previousVersion }}</th>
									<th>{{ versionDiff.currentVersion ?? t.currentVersion }}</th>
									<th>Delta</th>
									<th>Samples</th>
									<th>Status</th>
								</tr>
							</thead>
							<tbody>
								<tr v-for="item in versionDiff.items" :key="item.metric">
									<td>{{ item.label }} ({{ item.stat }})</td>
									<td>{{ item.previous }}{{ item.unit === 'ms' ? 'ms' : item.unit === 'pct' ? '%' : item.unit === 'mb' ? ' MB' : '' }}</td>
									<td>{{ item.current }}{{ item.unit === 'ms' ? 'ms' : item.unit === 'pct' ? '%' : item.unit === 'mb' ? ' MB' : '' }}</td>
									<td>{{ item.deltaPct == null ? '—' : `${item.deltaPct >= 0 ? '+' : ''}${item.deltaPct}%` }}</td>
									<td>{{ item.previousSamples }} → {{ item.currentSamples }}</td>
									<td>
										<span v-if="item.regressed" :class="$style.badgeWarn">{{ t.regressed }}</span>
										<span v-else-if="item.lowConfidence" :class="$style.badgeMuted">{{ t.lowConfidence }}</span>
										<span v-else :class="$style.badgeOk">{{ t.healthy }}</span>
									</td>
								</tr>
							</tbody>
						</table>
					</div>
				</div>
			</template>

			<template v-else-if="tab === 'performance'">
				<div v-if="!perfData" :class="$style.empty">{{ t.noData }}</div>
				<template v-else>
					<div :class="$style.section">
						<div :class="$style.sectionTitle">{{ t.bootStages }}</div>
						<div :class="$style.cardGrid">
							<div v-for="s in perfData.bootStages" :key="s.stage" :class="$style.metricCard">
								<div :class="$style.metricLabel">{{ s.stage }}</div>
								<div :class="$style.metricValue">{{ fmtMs(s.summary, 'p75') }}</div>
								<div :class="$style.metricMeta">P95: {{ fmtMs(s.summary, 'p95') }} · {{ sampleText(s.summary) }}</div>
							</div>
						</div>
					</div>
					<div :class="$style.section">
						<div :class="$style.sectionTitle">{{ t.routePerformance }}</div>
						<div :class="$style.tableWrap">
							<table :class="$style.table">
								<thead>
									<tr>
										<th>Route</th>
										<th>Nav P75 / P95</th>
										<th>LCP P75</th>
										<th>CLS P75</th>
										<th>Scroll Restore P75</th>
										<th>Aborted</th>
									</tr>
								</thead>
								<tbody>
									<tr v-for="r in perfData.routes" :key="r.routeGroup">
										<td>{{ r.routeGroup }}</td>
										<td>{{ fmtMs(r.navSwitch, 'p75') }} / {{ fmtMs(r.navSwitch, 'p95') }} (n={{ r.navSwitch.count }})</td>
										<td>{{ fmtMs(r.lcp, 'p75') }}</td>
										<td>{{ fmtCls(r.clsX1000) }}</td>
										<td>{{ fmtMs(r.scrollRestore, 'p75') }}</td>
										<td>{{ r.scrollRestoreAborted }}</td>
									</tr>
								</tbody>
							</table>
						</div>
					</div>
					<div :class="$style.section">
						<div :class="$style.sectionTitle">{{ t.clsRegions }}</div>
						<div v-if="perfData.clsRegions.length === 0" :class="$style.empty">{{ t.noData }}</div>
						<div v-else :class="$style.cardGrid">
							<div v-for="r in perfData.clsRegions" :key="r.region" :class="$style.metricCard">
								<div :class="$style.metricLabel">{{ r.region }}</div>
								<div :class="$style.metricValue">{{ fmtCls(r.summary) }}</div>
								<div :class="$style.metricMeta">{{ sampleText(r.summary) }}</div>
							</div>
						</div>
					</div>
					<div v-if="perfData.chunks" :class="$style.section">
						<div :class="$style.sectionTitle">Chunk &amp; Preload</div>
						<div :class="$style.metricMeta">
							Load P75: {{ fmtMs(perfData.chunks.load, 'p75') }} · P95: {{ fmtMs(perfData.chunks.load, 'p95') }} · Retries: {{ perfData.chunks.retryCount }} · Fails: {{ perfData.chunks.failCount }} · Preload Recovery: {{ perfData.chunks.preloadRecoveryCount }}
						</div>
					</div>
					<div v-if="perfData.bootAndCache" :class="$style.section">
						<div :class="$style.sectionTitle">P0 Boot &amp; Cache Health</div>
						<div :class="$style.metricMeta">
							SW Shell Hits: {{ perfData.bootAndCache.swShellHitCount }} · SW Skew Evicts: {{ perfData.bootAndCache.swShellSkewEvictCount }} · SW Boot Prefetch: {{ perfData.bootAndCache.swBootPrefetchHitCount ?? 0 }} / {{ perfData.bootAndCache.swBootPrefetchMissCount ?? 0 }} / {{ perfData.bootAndCache.swBootPrefetchFailCount ?? 0 }} ({{ fmtRate(perfData.bootAndCache.swBootPrefetchHitRatePct) }}, n={{ perfData.bootAndCache.swBootPrefetchTotalCount ?? 0 }}) · TL Snapshot Hits: {{ perfData.bootAndCache.tlSnapshotHitCount }} · TL Snapshot Errors: {{ perfData.bootAndCache.tlSnapshotErrCount }} · Boot Gate Timeouts: {{ perfData.bootAndCache.bootGateTimeoutCount }} · Preload Recovery: {{ perfData.bootAndCache.preloadRecoveryCount }} · Boot Hangs (&gt;15s): {{ perfData.bootAndCache.bootHangCount }}
						</div>
					</div>
				</template>
			</template>

			<template v-else-if="tab === 'interaction'">
				<div v-if="!interData" :class="$style.empty">{{ t.noData }}</div>
				<template v-else>
					<div :class="$style.section">
						<div :class="$style.sectionTitle">{{ t.actionLatency }}</div>
						<div v-if="interData.actions.length === 0" :class="$style.empty">{{ t.noData }}</div>
						<div v-else :class="$style.cardGrid">
							<div v-for="a in interData.actions" :key="a.action" :class="$style.metricCard">
								<div :class="$style.metricLabel">{{ a.action }}</div>
								<div :class="$style.metricValue">{{ fmtMs(a.summary, 'p75') }}</div>
								<div :class="$style.metricMeta">P95: {{ fmtMs(a.summary, 'p95') }} · {{ sampleText(a.summary) }}</div>
							</div>
						</div>
					</div>
					<div :class="$style.section">
						<div :class="$style.sectionTitle">{{ t.scrollAndLoaf }}</div>
						<div :class="$style.tableWrap">
							<table :class="$style.table">
								<thead>
									<tr>
										<th>Route</th>
										<th>INP P75</th>
										<th>Scroll Jank P75</th>
										<th>Dropped &gt;50ms</th>
										<th>LoAF &gt;100 / &gt;250</th>
										<th>JS Heavy %</th>
									</tr>
								</thead>
								<tbody>
									<tr v-for="r in interData.byRoute" :key="r.routeGroup">
										<td>{{ r.routeGroup }}</td>
										<td>{{ fmtMs(r.inp, 'p75') }}</td>
										<td>{{ fmtRatioPct(r.scrollJankRatioX1000) }}</td>
										<td>{{ r.scrollFramesDropped }}</td>
										<td>{{ r.loafOver100ms }} / {{ r.loafOver250ms }}</td>
										<td>{{ r.jsHeavySharePct }}%</td>
									</tr>
								</tbody>
							</table>
						</div>
					</div>
					<div :class="$style.section">
						<div :class="$style.sectionTitle">{{ t.outboxReliability }}</div>
						<div :class="$style.tableWrap">
							<table :class="$style.table">
								<thead>
									<tr>
										<th>Queue</th>
										<th>Enqueued</th>
										<th>Retries</th>
										<th>Rollbacks</th>
										<th>Commit P75</th>
									</tr>
								</thead>
								<tbody>
									<tr v-for="o in interData.outbox" :key="o.kind">
										<td>{{ o.kind }}</td>
										<td>{{ o.enqueued }}</td>
										<td>{{ o.retries }}</td>
										<td>{{ o.rollbacks }} ({{ o.rollbackRatePct }}%)</td>
										<td>{{ fmtMs(o.commitMs, 'p75') }}</td>
									</tr>
								</tbody>
							</table>
						</div>
					</div>
					<div :class="$style.section">
						<div :class="$style.sectionTitle">{{ t.crashBreakdown }}</div>
						<div v-if="interData.crashes.length === 0" :class="$style.empty">{{ t.noData }}</div>
						<div v-else :class="$style.tableWrap">
							<table :class="$style.table">
								<thead>
									<tr>
										<th>Route</th>
										<th>Error Type</th>
										<th>Count</th>
									</tr>
								</thead>
								<tbody>
									<tr v-for="c in interData.crashes" :key="c.scope">
										<td>{{ c.routeGroup }}</td>
										<td>{{ c.errorType }}</td>
										<td>{{ c.count }}</td>
									</tr>
								</tbody>
							</table>
						</div>
					</div>
					<div :class="$style.section">
						<div :class="$style.sectionTitle" style="display: flex; align-items: center; justify-content: space-between; gap: 8px;">
							<span>{{ t.crashFingerprintsTitle }} ({{ interData.crashFingerprints?.uniqueFingerprints ?? 0 }})</span>
							<MkButton :disabled="clearingFrontendErrors || (interData.crashFingerprints?.items ?? []).length === 0" @click="handleClearFrontendErrors">
								<i class="ti ti-trash"></i> {{ t.clearFrontendErrors }}
							</MkButton>
						</div>
						<div :class="$style.metricLabel">{{ t.crashFingerprintsHint }}</div>
						<div v-if="interData.crashFingerprints?.partial" :class="$style.metricLabel">{{ t.partialData }}</div>
						<div v-if="(interData.crashFingerprints?.items ?? []).length === 0" :class="$style.empty">{{ interData.crashFingerprints?.partial ? t.noData : t.noCrashFingerprints }}</div>
						<div v-else :class="$style.serverErrList">
							<div v-for="item in interData.crashFingerprints.items" :key="item.fingerprint" :class="$style.serverErrItem">
								<div :class="$style.serverErrHead">
									<div :class="$style.serverErrMeta">
										<span :class="$style.badgeMuted">{{ item.client }}</span>
										<span :class="$style.badgeMuted">{{ item.platform }}</span>
										<strong>{{ item.route }}</strong>
										<span>{{ item.errorType }}</span>
										<span :class="$style.badgeMuted">v{{ item.lastVersion }}</span>
									</div>
									<div :class="$style.serverErrMeta">
										<strong>x{{ item.count }}</strong>
										<span :class="$style.metricLabel">{{ item.lastSeen.replace('T', ' ').slice(0, 19) }}</span>
									</div>
								</div>
								<div :class="$style.serverErrMsg">{{ item.sampleMessage }}</div>
								<div v-if="item.topFrame" :class="$style.metricLabel">{{ item.topFrame }}</div>
								<details v-if="item.stack">
									<summary :class="$style.metricLabel" style="cursor: pointer;">Stack trace</summary>
									<pre :class="$style.serverErrStack">{{ item.stack }}</pre>
								</details>
							</div>
						</div>
					</div>
				</template>
			</template>

			<template v-else-if="tab === 'network'">
				<div v-if="!netData" :class="$style.empty">{{ t.noData }}</div>
				<template v-else>
					<div :class="$style.cardGrid">
						<div v-for="row in flowRows(netData, t)" :key="row.label" :class="$style.metricCard">
							<div :class="$style.metricLabel">{{ row.label }}</div>
							<div :class="$style.metricValue">{{ row.value }}</div>
							<div v-if="row.detail" :class="$style.metricMeta">{{ row.detail }}</div>
						</div>
					</div>
					<div :class="$style.section">
						<div :class="$style.sectionTitle">{{ t.apiBreakdown }}</div>
						<div :class="$style.metricLabel">{{ t.retryHint }}</div>
						<div :class="$style.tableWrap">
							<table :class="$style.table">
								<thead>
									<tr>
										<th>Endpoint</th>
										<th>Total</th>
										<th>E2E P75 / P95</th>
										<th>Server P95</th>
										<th>Net P95</th>
										<th>Fail %</th>
										<th>{{ t.apiRetryRate }}</th>
										<th>{{ t.apiRecovery }}</th>
										<th>4xx / 429 / 5xx</th>
										<th>{{ t.apiTimeouts }}</th>
										<th>{{ t.apiInvalidJson }}</th>
										<th>{{ t.apiNetworkRead }}</th>
										<th>{{ t.retryCauses }}</th>
										<th>Dedup %</th>
									</tr>
								</thead>
								<tbody>
									<tr v-for="a in netData.apis" :key="a.endpoint">
										<td>{{ a.endpoint }}</td>
										<td>{{ a.total }}</td>
										<td>{{ fmtMs(a.latency, 'p75') }} / {{ fmtMs(a.latency, 'p95') }}</td>
										<td>{{ fmtMs(a.serverMs, 'p95') }}</td>
										<td>{{ fmtMs(a.networkMs, 'p95') }}</td>
										<td>{{ a.total ? fmtRate(a.failureRatePct) : '—' }}</td>
										<td>{{ fmtRate(a.retryRatePct) }} (n={{ a.retrySampleCount }})</td>
										<td>{{ fmtRate(a.recoveryRatePct) }}</td>
										<td>{{ a.err4xx }} / {{ a.rateLimited }} / {{ a.err5xx }}</td>
										<td>{{ a.timeouts }}</td>
										<td>{{ a.invalidJson }}</td>
										<td>{{ a.networkErrors }} / {{ a.streamErrors }}</td>
										<td>{{ causeCounts(a) }}</td>
										<td>{{ a.dedupRatePct }}%</td>
									</tr>
								</tbody>
							</table>
						</div>
					</div>
					<div v-if="netData.origins?.hasOriginData" :class="$style.section">
						<div :class="$style.sectionTitle">{{ t.originComparison }}</div>
						<div :class="$style.tableWrap">
							<table :class="$style.table">
								<thead>
									<tr>
										<th>Origin</th>
										<th>Batches</th>
										<th>TTFB P75</th>
										<th>{{ t.bootFirstNote }} P75</th>
										<th>LCP P75</th>
										<th>{{ t.apiLatency }} P95</th>
										<th>Server P95</th>
										<th>Net P95</th>
										<th>{{ t.apiErrorRate }}</th>
									</tr>
								</thead>
								<tbody>
									<tr v-for="originKey in (['primary', 'mirror'] as const)" :key="originKey">
										<td>{{ originKey === 'primary' ? t.originPrimary : t.originMirror }}</td>
										<td>{{ netData.origins[originKey].batches }}</td>
										<td>{{ fmtMs(netData.origins[originKey].bootTtfb, 'p75') }}</td>
										<td>{{ fmtMs(netData.origins[originKey].bootFirstNote, 'p75') }}</td>
										<td>{{ fmtMs(netData.origins[originKey].lcp, 'p75') }}</td>
										<td>{{ fmtMs(netData.origins[originKey].apiLatency, 'p95') }}</td>
										<td>{{ fmtMs(netData.origins[originKey].apiServer, 'p95') }}</td>
										<td>{{ fmtMs(netData.origins[originKey].apiNetwork, 'p95') }}</td>
										<td>{{ netData.origins[originKey].apiTotal ? `${netData.origins[originKey].apiErrorRatePct}% (n=${netData.origins[originKey].apiTotal})` : '—' }}</td>
									</tr>
								</tbody>
							</table>
						</div>
					</div>
					<div :class="$style.section">
						<div :class="$style.sectionTitle">{{ t.wsHealth }}</div>
						<div :class="$style.cardGrid">
							<div :class="$style.metricCard">
								<div :class="$style.metricLabel">Connect P75</div>
								<div :class="$style.metricValue">{{ fmtMs(netData.websocket.connect, 'p75') }}</div>
							</div>
							<div :class="$style.metricCard">
								<div :class="$style.metricLabel">Pong RTT P75</div>
								<div :class="$style.metricValue">{{ fmtMs(netData.websocket.pongRtt, 'p75') }}</div>
							</div>
							<div :class="$style.metricCard">
								<div :class="$style.metricLabel">Resume P75</div>
								<div :class="$style.metricValue">{{ fmtMs(netData.websocket.resumeRecover, 'p75') }}</div>
							</div>
							<div :class="$style.metricCard">
								<div :class="$style.metricLabel">{{ t.wsDisconnects }}</div>
								<div :class="$style.metricValue">{{ netData.websocket.fgDisconnects }} / probe:{{ netData.websocket.probeTimeoutReconnects }}</div>
							</div>
						</div>
					</div>
					<div :class="$style.section">
						<div :class="$style.sectionTitle">{{ t.mediaHealth }}</div>
						<div :class="$style.cardGrid">
							<div v-for="m in netData.media" :key="m.group" :class="$style.metricCard">
								<div :class="$style.metricLabel">Media: {{ m.group }}</div>
								<div :class="$style.metricValue">{{ fmtMs(m.load, 'p75') }}</div>
								<div :class="$style.metricMeta">Fail: {{ m.fails }} ({{ m.failRatePct }}%)</div>
							</div>
							<div :class="$style.metricCard">
								<div :class="$style.metricLabel">HTTP Cache Hit P75</div>
								<div :class="$style.metricValue">{{ fmtRatioPct(netData.httpCacheHitRatioX1000) }}</div>
							</div>
							<div :class="$style.metricCard">
								<div :class="$style.metricLabel">{{ t.pwaHandoff }}</div>
								<div :class="$style.metricValue">{{ netData.pwaHandoff.successRatePct }}%</div>
								<div :class="$style.metricMeta">P75: {{ fmtMs(netData.pwaHandoff.duration, 'p75') }}</div>
							</div>
						</div>
					</div>
				</template>
			</template>

			<template v-else-if="tab === 'server-errors'">
				<div v-if="!srvErrData" :class="$style.empty">{{ t.noData }}</div>
				<template v-else>
					<div :class="$style.cardGrid">
						<div :class="$style.metricCard">
							<div :class="$style.metricLabel">{{ t.serverErrorsTotal }}</div>
							<div :class="$style.metricValue">{{ srvErrData.totalCount ?? 0 }}</div>
						</div>
						<div :class="$style.metricCard">
							<div :class="$style.metricLabel">{{ t.serverErrorsFatal }}</div>
							<div :class="$style.metricValue">
								{{ srvErrData.fatalCount ?? 0 }}
								<span v-if="(srvErrData.fatalCount ?? 0) > 0" :class="$style.badgeWarn" style="margin-left: 6px;">!</span>
							</div>
						</div>
						<div :class="$style.metricCard">
							<div :class="$style.metricLabel">{{ t.serverErrorsUnique }}</div>
							<div :class="$style.metricValue">{{ srvErrData.uniqueFingerprints ?? 0 }}</div>
						</div>
					</div>
					<div v-if="srvErrData.partial || !srvErrData.runtime" :class="$style.metricLabel">{{ t.partialData }}</div>
					<div v-if="srvErrData.runtime" :class="$style.section">
						<div :class="$style.sectionTitle">{{ t.runtime }}</div>
						<div v-if="!srvErrData.runtime.trend.length" :class="$style.empty">{{ t.noData }}</div>
						<div v-if="srvErrData.runtime.apis.length" :class="$style.tableWrap" style="max-height: 48vh;">
							<table :class="$style.table">
								<thead>
									<tr><th>Endpoint</th><th>Total</th><th>4xx / 429 / 5xx</th><th>P95</th><th>{{ t.apiFailures }}</th></tr>
								</thead>
								<tbody>
									<tr v-for="a in srvErrData.runtime.apis" :key="a.endpoint">
										<td>{{ a.endpoint }}</td>
										<td>{{ a.total }}</td>
										<td>{{ a.err4xx }} / {{ a.rateLimited }} / {{ a.err5xx }}</td>
										<td>{{ fmtMs(a.latency, 'p95') }}</td>
										<td><span v-for="(n, stage) in a.failureStages" :key="stage">{{ stage }} × {{ n }} </span></td>
									</tr>
								</tbody>
							</table>
						</div>
						<details>
							<summary>{{ t.collectionHealth }}</summary>
							<div v-for="row in runtimeRows(srvErrData.runtime)" :key="row.label" :class="$style.profileRow">
								<span>{{ row.label }}</span><span>{{ row.value }}</span>
							</div>
						</details>
					</div>
					<div v-if="(srvErrData.byLogger ?? []).length > 0" :class="$style.section">
						<div :class="$style.sectionTitle">{{ t.serverErrorsByLogger }}</div>
						<div :class="$style.profileGrid">
							<div v-for="row in (srvErrData.byLogger ?? []).slice(0, 12)" :key="row.logger" :class="$style.profileCard">
								<div :class="$style.profileRow">
									<span :class="$style.profileKey">{{ row.logger }}</span>
									<span :class="$style.profileVal">{{ row.count }} ({{ row.unique }})</span>
								</div>
							</div>
						</div>
					</div>
					<div :class="$style.section">
						<div :class="$style.sectionTitle" style="display: flex; align-items: center; justify-content: space-between; gap: 8px;">
							<span>{{ t.serverErrorsTitle }}</span>
							<MkButton :disabled="clearingServerErrors || (srvErrData.items ?? []).length === 0" @click="handleClearServerErrors">
								<i class="ti ti-trash"></i> {{ t.clearServerErrors }}
							</MkButton>
						</div>
						<div :class="$style.metricLabel">{{ t.serverErrorsHint }}</div>
						<div v-if="(srvErrData.items ?? []).length === 0" :class="$style.empty">{{ srvErrData.partial ? t.noData : t.noServerErrors }}</div>
						<div v-else :class="$style.serverErrList">
							<div v-for="item in srvErrData.items" :key="item.fingerprint" :class="$style.serverErrItem">
								<div :class="$style.serverErrHead">
									<div :class="$style.serverErrMeta">
										<span :class="item.level === 'fatal' ? $style.badgeWarn : $style.badgeMuted">{{ item.level.toUpperCase() }}</span>
										<strong>{{ item.logger }}</strong>
										<span>{{ item.errorType }}</span>
										<span :class="$style.badgeMuted">v{{ item.lastVersion }}</span>
									</div>
									<div :class="$style.serverErrMeta">
										<strong>x{{ item.count }}</strong>
										<span :class="$style.metricLabel">{{ item.lastSeen.replace('T', ' ').slice(0, 19) }}</span>
									</div>
								</div>
								<div :class="$style.serverErrMsg">{{ item.sampleMessage }}</div>
								<details v-if="item.stack">
									<summary :class="$style.metricLabel" style="cursor: pointer;">Stack trace</summary>
									<pre :class="$style.serverErrStack">{{ item.stack }}</pre>
								</details>
							</div>
						</div>
					</div>
				</template>
			</template>
		</div>
	</div>
</PageWithHeader>
</template>

<script lang="ts" setup>
import { computed, onMounted, ref, watch } from 'vue';
import type * as Misskey from 'misskey-js';
import {
	downloadTelemetryBundleJson,
	formatTelemetryBundleMarkdown,
} from '@@/js/telemetry/export-format.js';
import { causeCounts, flowRows, fmtRate, runtimeRows } from '@@/js/telemetry/diagnostic-display.js';
import MkButton from '@/components/MkButton.vue';
import MkLoading from '@/components/global/MkLoading.vue';
import { misskeyApi } from '@/utility/misskey-api.js';
import { copyToClipboard } from '@/utility/copy-to-clipboard.js';
import * as os from '@/os.js';
import { i18n } from '@/i18n.js';
import { definePage } from '@/page.js';

type TelemetryTabKey = 'overview' | 'versions' | 'performance' | 'interaction' | 'network' | 'server-errors';
type RangeKey = '24h' | '7d' | '30d';
type QuantileSummary = {
	count: number;
	avg: number;
	p50: number;
	p75: number;
	p95: number;
	p99: number;
	max: number;
	lowConfidence: boolean;
};

const CLIENT_KEYS = [
	'pakki-web-pc',
	'pakki-web-mobile',
	'pakki-pwa-pc',
	'pakki-pwa-mobile',
	'classic-web-pc',
	'classic-web-mobile',
	'classic-pwa-pc',
	'classic-pwa-mobile',
] as const;
const CLIENT_OPTIONS = ['all', 'all-pc', 'all-mobile', ...CLIENT_KEYS] as const;
const PLATFORM_OPTIONS = [
	'all', 'mobile-webkit', 'mobile-chromium', 'mobile-other',
	'desktop-chromium', 'desktop-webkit', 'desktop-gecko', 'desktop-other',
] as const;
const NET_OPTIONS = ['all', 'slow', 'medium', 'fast', 'unknown'] as const;
const BASELINE_VERSION_STORAGE_KEY = 'pari:telemetry:baselineVersion';

function loadSavedBaselineVersion(): string {
	try {
		return typeof window !== 'undefined' ? (window.localStorage.getItem(BASELINE_VERSION_STORAGE_KEY) ?? '') : '';
	} catch {
		return '';
	}
}

function saveBaselineVersion(version: string): void {
	try {
		if (typeof window === 'undefined') return;
		if (version) {
			window.localStorage.setItem(BASELINE_VERSION_STORAGE_KEY, version);
		} else {
			window.localStorage.removeItem(BASELINE_VERSION_STORAGE_KEY);
		}
	} catch {
		// Ignore storage access errors
	}
}

const t = i18n.ts._telemetry;

const tab = ref<TelemetryTabKey>('overview');
const range = ref<RangeKey>('7d');
const client = ref<typeof CLIENT_OPTIONS[number]>('all');
const platform = ref<typeof PLATFORM_OPTIONS[number]>('all');
const netClass = ref<typeof NET_OPTIONS[number]>('all');

const overview = ref<Misskey.entities.AdminTelemetryOverviewResponse | null>(null);
const versionDiff = ref<Misskey.entities.AdminTelemetryCompareVersionsResponse | null>(null);
const selectedCurrentVer = ref('');
const selectedPrevVer = ref(loadSavedBaselineVersion());
const breakdown = ref<Misskey.entities.AdminTelemetryBreakdownResponse | null>(null);

const effectivePrevSelect = computed(() => {
	const vd = versionDiff.value;
	if (!vd) return '';
	const effectiveCurrent = selectedCurrentVer.value || vd.currentVersion || '';
	return selectedPrevVer.value && vd.versions.includes(selectedPrevVer.value) && selectedPrevVer.value !== effectiveCurrent
		? selectedPrevVer.value
		: '';
});

const autoPrevLabel = computed(() => {
	const vd = versionDiff.value;
	if (!vd) return i18n.ts.auto;
	const effectiveCurrent = selectedCurrentVer.value || vd.currentVersion || '';
	const autoVer = vd.versions.find((v) => v !== effectiveCurrent) ?? '';
	return autoVer ? `${i18n.ts.auto} (${autoVer})` : i18n.ts.auto;
});

function onSelectPrevVersion(next: string) {
	saveBaselineVersion(next);
	selectedPrevVer.value = next;
}

const loading = ref(true);
const exporting = ref(false);
const showOps = ref(false);
const opsSampleRate = ref('1');
const opsRetentionDays = ref('30');
const savingOps = ref(false);
const clearingServerErrors = ref(false);
const clearingFrontendErrors = ref(false);

const perfData = computed(() => breakdown.value?.performance as any);
const interData = computed(() => breakdown.value?.interaction as any);
const netData = computed(() => breakdown.value?.network as any);
const srvErrData = computed(() => breakdown.value?.serverErrors as any);
const profileGroups = computed(() => {
	const hp = overview.value?.hardwareProfile;
	const makeGroup = (key: string, title: string, rows: Array<{ key: string; count: number }>) => ({
		key,
		title,
		rows,
		total: rows.reduce((sum, item) => sum + item.count, 0),
	});
	return [
		makeGroup('os', t.osFamily, hp?.os ?? []),
		makeGroup('browser', t.browserFamily, hp?.browser ?? []),
		makeGroup('cpu', t.cpuCores, hp?.cpuTier ?? []),
		makeGroup('mem', t.deviceMemory, hp?.memTier ?? []),
	];
});

function formatClientOption(v: typeof CLIENT_OPTIONS[number]): string {
	if (v === 'all') return `${t.client}: ${t.all}`;
	if (v === 'all-pc') return `${t.client}: ${t.allPc}`;
	if (v === 'all-mobile') return `${t.client}: ${t.allMobile}`;
	return v;
}

function fmtMs(q?: QuantileSummary, field: 'p50' | 'p75' | 'p95' = 'p75'): string {
	if (!q || q.count <= 0) return '—';
	return `${q[field]}ms`;
}

function fmtMb(q?: QuantileSummary, field: 'p50' | 'p75' | 'p95' = 'p75'): string {
	if (!q || q.count <= 0) return '—';
	return `${q[field]} MB`;
}

function fmtCls(q?: QuantileSummary): string {
	if (!q || q.count <= 0) return '—';
	return (q.p75 / 1000).toFixed(3);
}

function fmtRatioPct(q?: QuantileSummary): string {
	if (!q || q.count <= 0) return '—';
	return `${(q.p75 / 10).toFixed(1)}%`;
}

function sampleText(q?: QuantileSummary): string {
	if (!q || q.count <= 0) return 'n=0';
	return q.lowConfidence ? `n=${q.count} · ${t.lowConfidence}` : `n=${q.count}`;
}

async function fetchActiveTab() {
	loading.value = true;
	try {
		const baseFilter = {
			range: range.value,
			client: client.value,
			platform: platform.value,
			netClass: netClass.value,
		};
		if (tab.value === 'overview') {
			const res = await misskeyApi('admin/telemetry/overview', baseFilter);
			overview.value = res;
			opsSampleRate.value = String(res.config.sampleRate);
			opsRetentionDays.value = String(res.config.retentionDays);
		} else if (tab.value === 'versions') {
			const res = await misskeyApi('admin/telemetry/compare-versions', {
				...baseFilter,
				...(selectedCurrentVer.value ? { currentVersion: selectedCurrentVer.value } : {}),
				...(selectedPrevVer.value ? { previousVersion: selectedPrevVer.value } : {}),
			});
			versionDiff.value = res;
		} else {
			breakdown.value = await misskeyApi('admin/telemetry/breakdown', {
				...baseFilter,
				tab: tab.value,
			});
		}
	} catch (err) {
		os.alert({ type: 'error', text: err instanceof Error ? err.message : i18n.ts.somethingHappened });
	} finally {
		loading.value = false;
	}
}

async function handleExportJson() {
	if (exporting.value) return;
	exporting.value = true;
	try {
		const effectiveCurrentVer = selectedCurrentVer.value || versionDiff.value?.currentVersion || undefined;
		const effectivePrevVer = selectedPrevVer.value || versionDiff.value?.previousVersion || undefined;
		const bundle = await misskeyApi('admin/telemetry/export', {
			range: range.value,
			client: client.value,
			platform: platform.value,
			netClass: netClass.value,
			...(effectiveCurrentVer ? { currentVersion: effectiveCurrentVer } : {}),
			...(effectivePrevVer ? { previousVersion: effectivePrevVer } : {}),
		});
		downloadTelemetryBundleJson(bundle, range.value);
	} catch (err) {
		os.alert({ type: 'error', text: err instanceof Error ? err.message : i18n.ts.somethingHappened });
	} finally {
		exporting.value = false;
	}
}

async function handleCopySummary() {
	if (exporting.value) return;
	exporting.value = true;
	try {
		const effectiveCurrentVer = selectedCurrentVer.value || versionDiff.value?.currentVersion || undefined;
		const effectivePrevVer = selectedPrevVer.value || versionDiff.value?.previousVersion || undefined;
		const bundle = await misskeyApi('admin/telemetry/export', {
			range: range.value,
			client: client.value,
			platform: platform.value,
			netClass: netClass.value,
			...(effectiveCurrentVer ? { currentVersion: effectiveCurrentVer } : {}),
			...(effectivePrevVer ? { previousVersion: effectivePrevVer } : {}),
		});
		copyToClipboard(formatTelemetryBundleMarkdown(bundle));
		os.success();
	} catch (err) {
		os.alert({ type: 'error', text: err instanceof Error ? err.message : i18n.ts.somethingHappened });
	} finally {
		exporting.value = false;
	}
}

async function handleSaveOps() {
	const rate = Number(opsSampleRate.value);
	const days = Math.trunc(Number(opsRetentionDays.value));
	if (!Number.isFinite(rate) || rate < 0 || rate > 1 || !Number.isFinite(days) || days < 1 || days > 90) {
		os.alert({ type: 'error', text: `${t.sampleRate} / ${t.retentionDays}` });
		return;
	}
	savingOps.value = true;
	try {
		await misskeyApi('admin/update-meta', {
			clientTelemetrySampleRate: rate,
			clientTelemetryRetentionDays: days,
		});
		os.success();
		showOps.value = false;
		await fetchActiveTab();
	} catch (err) {
		os.alert({ type: 'error', text: err instanceof Error ? err.message : i18n.ts.somethingHappened });
	} finally {
		savingOps.value = false;
	}
}

async function handleClearServerErrors() {
	if (clearingServerErrors.value) return;
	const { canceled } = await os.confirm({
		type: 'warning',
		text: t.clearServerErrors,
	});
	if (canceled) return;
	clearingServerErrors.value = true;
	try {
		await misskeyApi('admin/telemetry/clear-server-errors', {});
		os.success();
		await fetchActiveTab();
	} catch (err) {
		os.alert({ type: 'error', text: err instanceof Error ? err.message : i18n.ts.somethingHappened });
	} finally {
		clearingServerErrors.value = false;
	}
}

async function handleClearFrontendErrors() {
	if (clearingFrontendErrors.value) return;
	const { canceled } = await os.confirm({
		type: 'warning',
		text: t.clearFrontendErrors,
	});
	if (canceled) return;
	clearingFrontendErrors.value = true;
	try {
		await misskeyApi('admin/telemetry/clear-frontend-errors', {});
		os.success();
		await fetchActiveTab();
	} catch (err) {
		os.alert({ type: 'error', text: err instanceof Error ? err.message : i18n.ts.somethingHappened });
	} finally {
		clearingFrontendErrors.value = false;
	}
}

watch([tab, range, client, platform, netClass, selectedCurrentVer, selectedPrevVer], () => {
	void fetchActiveTab();
});

onMounted(() => {
	void fetchActiveTab();
});

const headerActions = computed(() => [
	{
		icon: 'ti ti-download',
		text: t.exportBundle,
		highlighted: true,
		handler: () => { void handleExportJson(); },
	},
	{
		icon: 'ti ti-copy',
		text: t.copySummary,
		handler: () => { void handleCopySummary(); },
	},
	{
		icon: 'ti ti-adjustments',
		text: t.opsSettings,
		highlighted: showOps.value,
		handler: () => { showOps.value = !showOps.value; },
	},
	{
		icon: 'ti ti-refresh',
		text: t.refresh,
		handler: () => { void fetchActiveTab(); },
	},
]);
const headerTabs = computed(() => [
	{ key: 'overview', title: t.tabOverview, icon: 'ti ti-dashboard' },
	{ key: 'versions', title: t.tabVersions, icon: 'ti ti-git-compare' },
	{ key: 'performance', title: t.tabPerformance, icon: 'ti ti-gauge' },
	{ key: 'interaction', title: t.tabInteraction, icon: 'ti ti-pointer' },
	{ key: 'network', title: t.tabNetwork, icon: 'ti ti-network' },
	{ key: 'server-errors', title: t.tabServerErrors, icon: 'ti ti-bug' },
]);

definePage(() => ({
	title: t.title,
	icon: 'ti ti-activity',
}));
</script>

<style lang="scss" module>
.root {
	display: flex;
	flex-direction: column;
	gap: 14px;
}

.toolbar {
	display: flex;
	flex-wrap: wrap;
	align-items: center;
	justify-content: space-between;
	gap: 10px;
}

.filters {
	display: flex;
	flex-wrap: wrap;
	align-items: center;
	gap: 8px;
}

.select {
	border: 1px solid var(--MI_THEME-divider);
	background: var(--MI_THEME-panel);
	color: var(--MI_THEME-fg);
	border-radius: 8px;
	padding: 6px 10px;
	font-size: 13px;
}

.cardGrid {
	display: grid;
	grid-template-columns: repeat(auto-fill, minmax(180px, 1fr));
	gap: 10px;
}

.metricCard, .section {
	padding: 12px 14px;
	border-radius: 10px;
	background: var(--MI_THEME-panel);
	border: 1px solid var(--MI_THEME-divider);
	display: flex;
	flex-direction: column;
	gap: 6px;
}

.metricLabel {
	font-size: 12px;
	opacity: 0.75;
}

.metricValue {
	font-size: 20px;
	font-weight: 700;
	font-variant-numeric: tabular-nums;
}

.metricMeta {
	font-size: 11px;
	opacity: 0.7;
}

.sectionTitle {
	font-size: 14px;
	font-weight: 700;
}

.tableWrap {
	width: 100%;
	overflow-x: auto;
}

.table {
	width: 100%;
	border-collapse: collapse;
	font-size: 12.5px;
	font-variant-numeric: tabular-nums;

	th, td {
		text-align: left;
		padding: 7px 10px;
		border-bottom: 1px solid var(--MI_THEME-divider);
		white-space: nowrap;
	}
}

.badgeWarn {
	padding: 1px 6px;
	border-radius: 999px;
	font-size: 11px;
	font-weight: 600;
	color: var(--MI_THEME-error);
	background: color-mix(in srgb, var(--MI_THEME-error) 16%, transparent);
}

.badgeMuted {
	padding: 1px 6px;
	border-radius: 999px;
	font-size: 11px;
	background: var(--MI_THEME-bg);
	opacity: 0.75;
}

.badgeOk {
	padding: 1px 6px;
	border-radius: 999px;
	font-size: 11px;
	font-weight: 600;
	color: var(--MI_THEME-success);
	background: color-mix(in srgb, var(--MI_THEME-success) 16%, transparent);
}

.opsPanel {
	padding: 12px 14px;
	border-radius: 10px;
	background: var(--MI_THEME-panel);
	border: 1px solid var(--MI_THEME-accent);
	display: flex;
	flex-direction: column;
	gap: 10px;
}

.opsRow {
	display: flex;
	flex-wrap: wrap;
	align-items: flex-end;
	gap: 12px;
}

.opsField {
	display: flex;
	flex-direction: column;
	gap: 4px;
	min-width: 160px;

	label {
		font-size: 12px;
		opacity: 0.8;
	}

	input {
		border: 1px solid var(--MI_THEME-divider);
		background: var(--MI_THEME-bg);
		color: var(--MI_THEME-fg);
		border-radius: 8px;
		padding: 6px 10px;
		font-size: 13px;
	}
}

.empty {
	padding: 20px;
	text-align: center;
	opacity: 0.7;
}

.profileGrid {
	display: grid;
	grid-template-columns: repeat(auto-fit, minmax(210px, 1fr));
	gap: 10px;
}

.profileCard {
	padding: 10px 12px;
	border-radius: 8px;
	background: var(--MI_THEME-bg);
	display: flex;
	flex-direction: column;
	gap: 6px;
}

.profileTitle {
	font-size: 12px;
	font-weight: 700;
	opacity: 0.85;
}

.profileList {
	display: flex;
	flex-direction: column;
	gap: 4px;
}

.profileRow {
	display: flex;
	align-items: baseline;
	justify-content: space-between;
	gap: 8px;
	font-size: 12px;
	font-variant-numeric: tabular-nums;
}

.profileKey {
	opacity: 0.8;
}

.profileVal {
	font-weight: 600;
}

.serverErrList {
	display: flex;
	flex-direction: column;
	gap: 8px;
}

.serverErrItem {
	padding: 10px 12px;
	border-radius: 8px;
	background: var(--MI_THEME-bg);
	border: 1px solid var(--MI_THEME-divider);
	display: flex;
	flex-direction: column;
	gap: 6px;
}

.serverErrHead {
	display: flex;
	flex-wrap: wrap;
	align-items: center;
	justify-content: space-between;
	gap: 6px 10px;
	font-size: 12.5px;
}

.serverErrMeta {
	display: flex;
	flex-wrap: wrap;
	align-items: center;
	gap: 6px;
}

.serverErrMsg {
	font-size: 12.5px;
	word-break: break-word;
}

.serverErrStack {
	margin: 4px 0 0;
	padding: 8px 10px;
	border-radius: 6px;
	background: var(--MI_THEME-panel);
	font-size: 11px;
	line-height: 1.45;
	overflow-x: auto;
	white-space: pre-wrap;
	word-break: break-all;
}
</style>
