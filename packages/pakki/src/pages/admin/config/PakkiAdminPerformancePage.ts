/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useCallback, useMemo, useState } from 'react';
import { pakkiI18n } from '../../../core/runtime.js';
import { pakkiApiWithDialog } from '../../../overlays/PakkiOverlayHost.js';
import { cx, h } from '../../../shell/h.js';
import { PakkiFolder } from '../../../ui/PakkiFolder.js';
import { PakkiInput } from '../../../ui/PakkiInput.js';
import { PakkiPageWithHeader } from '../../../ui/PakkiPageWithHeader.js';
import { PakkiSwitch } from '../../../ui/PakkiSwitch.js';
import { usePakkiPageMetadata } from '../../shared/route-url.js';
import { PakkiSearchMarker } from '../../settings/shell/PakkiSearchMarker.js';
import { usePakkiForm } from '../shared/usePakkiForm.js';
import {
	AdminFormFooter,
	AdminModifiedBadge,
	normalizeNullableNumber,
	renderAdminLoadFallback,
	useAdminMeta,
	useRefreshInstanceMeta,
} from './admin-config-helpers.js';
import styles from './pakki-admin-config.module.scss';
import type * as Misskey from 'misskey-js';

type ImmediatePerformanceToggleKey =
	| 'enableServerMachineStats'
	| 'enableIdenticonGeneration'
	| 'enableChartsForRemoteUser'
	| 'enableStatsForFederatedInstances'
	| 'enableChartsForFederatedInstances'
	| 'showRoleBadgesOfRemoteUsers';

function PerformanceContent({ meta }: { meta: Misskey.entities.AdminMetaResponse }) {
	const refreshInstanceMeta = useRefreshInstanceMeta();

	const [toggles, setToggles] = useState<Record<ImmediatePerformanceToggleKey, boolean>>({
		enableServerMachineStats: meta.enableServerMachineStats,
		enableIdenticonGeneration: meta.enableIdenticonGeneration,
		enableChartsForRemoteUser: meta.enableChartsForRemoteUser,
		enableStatsForFederatedInstances: meta.enableStatsForFederatedInstances,
		enableChartsForFederatedInstances: meta.enableChartsForFederatedInstances,
		showRoleBadgesOfRemoteUsers: meta.showRoleBadgesOfRemoteUsers,
	});

	const saveMeta = useCallback(async (payload: Misskey.entities.AdminUpdateMetaRequest) => {
		await pakkiApiWithDialog('admin/update-meta', payload as Record<string, unknown>);
		await refreshInstanceMeta();
	}, [refreshInstanceMeta]);

	const onToggleImmediate = useCallback(async (key: ImmediatePerformanceToggleKey, next: boolean) => {
		setToggles((prev) => ({ ...prev, [key]: next }));
		try {
			await saveMeta({ [key]: next } as Misskey.entities.AdminUpdateMetaRequest);
		} catch {
			setToggles((prev) => ({ ...prev, [key]: !next }));
		}
	}, [saveMeta]);

	const fttForm = usePakkiForm<{
		enableFanoutTimeline: boolean;
		enableFanoutTimelineDbFallback: boolean;
		perLocalUserUserTimelineCacheMax: number | null;
		perRemoteUserUserTimelineCacheMax: number | null;
		perUserHomeTimelineCacheMax: number | null;
		perUserListTimelineCacheMax: number | null;
	}>({
		enableFanoutTimeline: meta.enableFanoutTimeline,
		enableFanoutTimelineDbFallback: meta.enableFanoutTimelineDbFallback,
		perLocalUserUserTimelineCacheMax: meta.perLocalUserUserTimelineCacheMax,
		perRemoteUserUserTimelineCacheMax: meta.perRemoteUserUserTimelineCacheMax,
		perUserHomeTimelineCacheMax: meta.perUserHomeTimelineCacheMax,
		perUserListTimelineCacheMax: meta.perUserListTimelineCacheMax,
	}, useCallback(async (state) => {
		await saveMeta({
			enableFanoutTimeline: state.enableFanoutTimeline,
			enableFanoutTimelineDbFallback: state.enableFanoutTimelineDbFallback,
			perLocalUserUserTimelineCacheMax: state.perLocalUserUserTimelineCacheMax ?? 0,
			perRemoteUserUserTimelineCacheMax: state.perRemoteUserUserTimelineCacheMax ?? 0,
			perUserHomeTimelineCacheMax: state.perUserHomeTimelineCacheMax ?? 0,
			perUserListTimelineCacheMax: state.perUserListTimelineCacheMax ?? 0,
		});
	}, [saveMeta]));

	const rbtForm = usePakkiForm({
		enableReactionsBuffering: meta.enableReactionsBuffering,
	}, useCallback(async (state) => {
		await saveMeta({
			enableReactionsBuffering: state.enableReactionsBuffering,
		});
	}, [saveMeta]));

	const remoteNotesCleaningForm = usePakkiForm<{
		enableRemoteNotesCleaning: boolean;
		remoteNotesCleaningExpiryDaysForEachNotes: number | null;
		remoteNotesCleaningMaxProcessingDurationInMinutes: number | null;
	}>({
		enableRemoteNotesCleaning: meta.enableRemoteNotesCleaning,
		remoteNotesCleaningExpiryDaysForEachNotes: meta.remoteNotesCleaningExpiryDaysForEachNotes,
		remoteNotesCleaningMaxProcessingDurationInMinutes: meta.remoteNotesCleaningMaxProcessingDurationInMinutes,
	}, useCallback(async (state) => {
		await saveMeta({
			enableRemoteNotesCleaning: state.enableRemoteNotesCleaning,
			remoteNotesCleaningExpiryDaysForEachNotes: state.remoteNotesCleaningExpiryDaysForEachNotes ?? 0,
			remoteNotesCleaningMaxProcessingDurationInMinutes: state.remoteNotesCleaningMaxProcessingDurationInMinutes ?? 0,
		});
	}, [saveMeta]));

	const immediateToggleSpecs: ReadonlyArray<{ key: ImmediatePerformanceToggleKey; label: string }> = [
		{ key: 'enableServerMachineStats', label: pakkiI18n.ts.enableServerMachineStats },
		{ key: 'enableIdenticonGeneration', label: pakkiI18n.ts.enableIdenticonGeneration },
		{ key: 'enableChartsForRemoteUser', label: pakkiI18n.ts.enableChartsForRemoteUser },
		{ key: 'enableStatsForFederatedInstances', label: pakkiI18n.ts.enableStatsForFederatedInstances },
		{ key: 'enableChartsForFederatedInstances', label: pakkiI18n.ts.enableChartsForFederatedInstances },
		{ key: 'showRoleBadgesOfRemoteUsers', label: pakkiI18n.ts.showRoleBadgesOfRemoteUsers },
	];

	return h('div', { className: '_gaps' },
		immediateToggleSpecs.map((spec) => h(PakkiSearchMarker, { key: spec.key },
			h('div', { className: cx('_panel', styles.switchPanel) },
				h(PakkiSwitch, {
					checked: toggles[spec.key],
					label: spec.label,
					caption: pakkiI18n.ts.turnOffToImprovePerformance,
					onChange: (next) => {
						void onToggleImmediate(spec.key, next);
					},
				}),
			),
		)),
		h(PakkiSearchMarker, null,
			h(PakkiFolder, {
				defaultOpen: true,
				icon: h('i', { className: 'ti ti-bolt', 'aria-hidden': true }),
				label: 'Misskey® Fan-out Timeline Technology™ (FTT)',
				suffix: fttForm.saved.enableFanoutTimeline ? pakkiI18n.ts.enabled : pakkiI18n.ts.disabled,
				footer: fttForm.hasModified ? h(AdminFormFooter, { form: fttForm }) : undefined,
			},
			h('div', { className: '_gaps' },
				h(PakkiSearchMarker, null,
					h(PakkiSwitch, {
						checked: fttForm.values.enableFanoutTimeline,
						label: h('span', null, pakkiI18n.ts.enable, h(AdminModifiedBadge, { modified: fttForm.modifiedStates.enableFanoutTimeline })),
						caption: h('span', null,
							pakkiI18n.ts._serverSettings.fanoutTimelineDescription,
							h('br'),
							h('a', {
								href: 'https://misskey-hub.net/docs/for-admin/features/ftt/',
								target: '_blank',
								rel: 'noopener noreferrer',
								className: '_link',
							}, pakkiI18n.ts.details),
						),
						onChange: (next) => fttForm.setField('enableFanoutTimeline', next),
					}),
				),
				fttForm.values.enableFanoutTimeline && [
					h(PakkiSearchMarker, { key: 'ftt-fallback', keywords: ['db', 'database', 'fallback'] },
						h(PakkiSwitch, {
							checked: fttForm.values.enableFanoutTimelineDbFallback,
							label: h('span', null, pakkiI18n.ts._serverSettings.fanoutTimelineDbFallback, h(AdminModifiedBadge, { modified: fttForm.modifiedStates.enableFanoutTimelineDbFallback })),
							caption: pakkiI18n.ts._serverSettings.fanoutTimelineDbFallbackDescription,
							onChange: (next) => fttForm.setField('enableFanoutTimelineDbFallback', next),
						}),
					),
					h(PakkiSearchMarker, { key: 'ftt-local' },
						h(PakkiInput, {
							type: 'number',
							value: fttForm.values.perLocalUserUserTimelineCacheMax,
							label: h('span', null, 'perLocalUserUserTimelineCacheMax', h(AdminModifiedBadge, { modified: fttForm.modifiedStates.perLocalUserUserTimelineCacheMax })),
							onChange: (next) => fttForm.setField('perLocalUserUserTimelineCacheMax', normalizeNullableNumber(next)),
						}),
					),
					h(PakkiSearchMarker, { key: 'ftt-remote' },
						h(PakkiInput, {
							type: 'number',
							value: fttForm.values.perRemoteUserUserTimelineCacheMax,
							label: h('span', null, 'perRemoteUserUserTimelineCacheMax', h(AdminModifiedBadge, { modified: fttForm.modifiedStates.perRemoteUserUserTimelineCacheMax })),
							onChange: (next) => fttForm.setField('perRemoteUserUserTimelineCacheMax', normalizeNullableNumber(next)),
						}),
					),
					h(PakkiSearchMarker, { key: 'ftt-home' },
						h(PakkiInput, {
							type: 'number',
							value: fttForm.values.perUserHomeTimelineCacheMax,
							label: h('span', null, 'perUserHomeTimelineCacheMax', h(AdminModifiedBadge, { modified: fttForm.modifiedStates.perUserHomeTimelineCacheMax })),
							onChange: (next) => fttForm.setField('perUserHomeTimelineCacheMax', normalizeNullableNumber(next)),
						}),
					),
					h(PakkiSearchMarker, { key: 'ftt-list' },
						h(PakkiInput, {
							type: 'number',
							value: fttForm.values.perUserListTimelineCacheMax,
							label: h('span', null, 'perUserListTimelineCacheMax', h(AdminModifiedBadge, { modified: fttForm.modifiedStates.perUserListTimelineCacheMax })),
							onChange: (next) => fttForm.setField('perUserListTimelineCacheMax', normalizeNullableNumber(next)),
						}),
					),
				],
			),
			),
		),
		h(PakkiSearchMarker, null,
			h(PakkiFolder, {
				defaultOpen: true,
				icon: h('i', { className: 'ti ti-bolt', 'aria-hidden': true }),
				label: 'Misskey® Reactions Boost Technology™ (RBT)',
				suffix: rbtForm.saved.enableReactionsBuffering ? pakkiI18n.ts.enabled : pakkiI18n.ts.disabled,
				footer: rbtForm.hasModified ? h(AdminFormFooter, { form: rbtForm }) : undefined,
			},
			h('div', { className: '_gaps_m' },
				h(PakkiSearchMarker, null,
					h(PakkiSwitch, {
						checked: rbtForm.values.enableReactionsBuffering,
						label: h('span', null, pakkiI18n.ts.enable, h(AdminModifiedBadge, { modified: rbtForm.modifiedStates.enableReactionsBuffering })),
						caption: pakkiI18n.ts._serverSettings.reactionsBufferingDescription,
						onChange: (next) => rbtForm.setField('enableReactionsBuffering', next),
					}),
				),
			),
			),
		),
		h(PakkiSearchMarker, null,
			h(PakkiFolder, {
				defaultOpen: true,
				icon: h('i', { className: 'ti ti-recycle', 'aria-hidden': true }),
				label: pakkiI18n.ts._pakki.adminRemoteCleaning,
				suffix: remoteNotesCleaningForm.saved.enableRemoteNotesCleaning ? pakkiI18n.ts.enabled : pakkiI18n.ts.disabled,
				footer: remoteNotesCleaningForm.hasModified
					? h(AdminFormFooter, { form: remoteNotesCleaningForm })
					: undefined,
			},
			h('div', { className: '_gaps_m' },
				h(PakkiSwitch, {
					checked: remoteNotesCleaningForm.values.enableRemoteNotesCleaning,
					label: h('span', null, pakkiI18n.ts.enable, h(AdminModifiedBadge, { modified: remoteNotesCleaningForm.modifiedStates.enableRemoteNotesCleaning })),
					caption: pakkiI18n.ts._serverSettings.remoteNotesCleaning_description,
					onChange: (next) => remoteNotesCleaningForm.setField('enableRemoteNotesCleaning', next),
				}),
				remoteNotesCleaningForm.values.enableRemoteNotesCleaning && [
					h(PakkiInput, {
						key: 'rnc-days',
						type: 'number',
						value: remoteNotesCleaningForm.values.remoteNotesCleaningExpiryDaysForEachNotes,
						label: h('span', null, `${pakkiI18n.ts._serverSettings.remoteNotesCleaningExpiryDaysForEachNotes} (${pakkiI18n.ts.inDays})`, h(AdminModifiedBadge, { modified: remoteNotesCleaningForm.modifiedStates.remoteNotesCleaningExpiryDaysForEachNotes })),
						suffix: pakkiI18n.ts._time.day,
						onChange: (next) => remoteNotesCleaningForm.setField('remoteNotesCleaningExpiryDaysForEachNotes', normalizeNullableNumber(next)),
					}),
					h(PakkiInput, {
						key: 'rnc-mins',
						type: 'number',
						value: remoteNotesCleaningForm.values.remoteNotesCleaningMaxProcessingDurationInMinutes,
						label: h('span', null, `${pakkiI18n.ts._serverSettings.remoteNotesCleaningMaxProcessingDuration} (${pakkiI18n.ts.inMinutes})`, h(AdminModifiedBadge, { modified: remoteNotesCleaningForm.modifiedStates.remoteNotesCleaningMaxProcessingDurationInMinutes })),
						suffix: pakkiI18n.ts._time.minute,
						onChange: (next) => remoteNotesCleaningForm.setField('remoteNotesCleaningMaxProcessingDurationInMinutes', normalizeNullableNumber(next)),
					}),
				],
			),
			),
		),
	);
}

export function PakkiAdminPerformancePage() {
	const { meta, loading, error, reload } = useAdminMeta();

	const metadata = useMemo(() => ({
		title: pakkiI18n.ts.performance,
		icon: 'ti ti-bolt',
	}), []);
	usePakkiPageMetadata(metadata, [metadata.title]);

	const fallback = renderAdminLoadFallback({ loading, error, onRetry: reload });

	return h(PakkiPageWithHeader, {
		metadata,
		actions: [],
		tabs: [],
	},
	h('div', {
		className: `_spacer ${styles.pageSpacer}`,
		'data-pakki-admin-page': 'performance',
	},
	h(PakkiSearchMarker, {
		path: '/admin/performance',
		label: pakkiI18n.ts.performance,
		keywords: ['performance'],
		icon: 'ti ti-bolt',
	},
	fallback ?? (meta && h(PerformanceContent, { meta })),
	),
	),
	);
}
