/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useCallback, useMemo, useState } from 'react';
import { pakkiI18n } from '../../../core/runtime.js';
import { pakkiApiWithDialog, pakkiConfirm } from '../../../overlays/PakkiOverlayHost.js';
import { h } from '../../../shell/h.js';
import { PakkiButton } from '../../../ui/PakkiButton.js';
import { PakkiFolder } from '../../../ui/PakkiFolder.js';
import { PakkiPageWithHeader } from '../../../ui/PakkiPageWithHeader.js';
import { PakkiSelect } from '../../../ui/PakkiSelect.js';
import { PakkiSwitch } from '../../../ui/PakkiSwitch.js';
import { PakkiTextarea } from '../../../ui/PakkiTextarea.js';
import { usePakkiPageMetadata } from '../../shared/route-url.js';
import { PakkiSearchMarker } from '../../settings/shell/PakkiSearchMarker.js';
import { PakkiServerRulesSection } from './PakkiServerRulesSection.js';
import {
	renderAdminLoadFallback,
	useAdminMeta,
	useRefreshInstanceMeta,
} from './admin-config-helpers.js';
import styles from './pakki-admin-config.module.scss';
import type { PakkiSelectItem } from '../../../ui/PakkiSelect.js';
import type * as Misskey from 'misskey-js';
import type { ReactNode } from 'react';

type UgcVisibility = Misskey.entities.AdminMetaResponse['ugcVisibilityForVisitor'];

type ListFolderKey =
	| 'preservedUsernames'
	| 'sensitiveWords'
	| 'prohibitedWords'
	| 'prohibitedWordsForNameOfUser'
	| 'hiddenTags'
	| 'silencedHosts'
	| 'mediaSilencedHosts'
	| 'blockedHosts';

type ListFolderSpec = {
	key: ListFolderKey;
	keywords: readonly string[];
	icon: string;
	label: string;
	caption: ReactNode;
};

function ModerationContent({ meta }: { meta: Misskey.entities.AdminMetaResponse }) {
	const refreshInstanceMeta = useRefreshInstanceMeta();

	const [enableRegistration, setEnableRegistration] = useState(!meta.disableRegistration);
	const [emailRequiredForSignup, setEmailRequiredForSignup] = useState(meta.emailRequiredForSignup);
	const [approvalRequiredForSignup, setApprovalRequiredForSignup] = useState(meta.approvalRequiredForSignup);
	const [ugcVisibilityForVisitor, setUgcVisibilityForVisitor] = useState<UgcVisibility>(meta.ugcVisibilityForVisitor);

	const [lists, setLists] = useState<Record<ListFolderKey, string>>(() => ({
		preservedUsernames: (meta.preservedUsernames ?? []).join('\n'),
		sensitiveWords: (meta.sensitiveWords ?? []).join('\n'),
		prohibitedWords: (meta.prohibitedWords ?? []).join('\n'),
		prohibitedWordsForNameOfUser: (meta.prohibitedWordsForNameOfUser ?? []).join('\n'),
		hiddenTags: (meta.hiddenTags ?? []).join('\n'),
		silencedHosts: (meta.silencedHosts ?? []).join('\n'),
		mediaSilencedHosts: (meta.mediaSilencedHosts ?? []).join('\n'),
		blockedHosts: (meta.blockedHosts ?? []).join('\n'),
	}));

	const ugcVisibilityItems = useMemo<readonly PakkiSelectItem<UgcVisibility>[]>(() => [
		{ label: pakkiI18n.ts._serverSettings._userGeneratedContentsVisibilityForVisitor.all, value: 'all' },
		{ label: pakkiI18n.ts._serverSettings._userGeneratedContentsVisibilityForVisitor.localOnly, value: 'local' },
		{ label: pakkiI18n.ts._serverSettings._userGeneratedContentsVisibilityForVisitor.none, value: 'none' },
	], []);

	const updateMetaImmediate = useCallback(async (patch: Misskey.entities.AdminUpdateMetaRequest) => {
		await pakkiApiWithDialog('admin/update-meta', patch as Record<string, unknown>);
		await refreshInstanceMeta();
	}, [refreshInstanceMeta]);

	const onChangeEnableRegistration = useCallback(async (next: boolean) => {
		if (next) {
			const { canceled } = await pakkiConfirm({
				type: 'warning',
				text: pakkiI18n.ts.acknowledgeNotesAndEnable,
			});
			if (canceled) return;
		}
		setEnableRegistration(next);
		try {
			await updateMetaImmediate({ disableRegistration: !next });
		} catch {
			setEnableRegistration(!next);
		}
	}, [updateMetaImmediate]);

	const onChangeEmailRequiredForSignup = useCallback(async (next: boolean) => {
		setEmailRequiredForSignup(next);
		try {
			await updateMetaImmediate({ emailRequiredForSignup: next });
		} catch {
			setEmailRequiredForSignup(!next);
		}
	}, [updateMetaImmediate]);

	const onChangeApprovalRequiredForSignup = useCallback(async (next: boolean) => {
		setApprovalRequiredForSignup(next);
		try {
			await updateMetaImmediate({ approvalRequiredForSignup: next });
		} catch {
			setApprovalRequiredForSignup(!next);
		}
	}, [updateMetaImmediate]);

	const onChangeUgcVisibility = useCallback(async (next: UgcVisibility) => {
		const prev = ugcVisibilityForVisitor;
		setUgcVisibilityForVisitor(next);
		try {
			await updateMetaImmediate({ ugcVisibilityForVisitor: next });
		} catch {
			setUgcVisibilityForVisitor(prev);
		}
	}, [ugcVisibilityForVisitor, updateMetaImmediate]);

	const listFolders: readonly ListFolderSpec[] = [
		{
			key: 'preservedUsernames',
			keywords: ['preserved', 'usernames'],
			icon: 'ti ti-lock-star',
			label: pakkiI18n.ts.preservedUsernames,
			caption: pakkiI18n.ts.preservedUsernamesDescription,
		},
		{
			key: 'sensitiveWords',
			keywords: ['sensitive', 'words'],
			icon: 'ti ti-message-exclamation',
			label: pakkiI18n.ts.sensitiveWords,
			caption: h('span', null, pakkiI18n.ts.sensitiveWordsDescription, h('br'), pakkiI18n.ts.sensitiveWordsDescription2),
		},
		{
			key: 'prohibitedWords',
			keywords: ['prohibited', 'words'],
			icon: 'ti ti-message-x',
			label: pakkiI18n.ts.prohibitedWords,
			caption: h('span', null, pakkiI18n.ts.prohibitedWordsDescription, h('br'), pakkiI18n.ts.prohibitedWordsDescription2),
		},
		{
			key: 'prohibitedWordsForNameOfUser',
			keywords: ['prohibited', 'name', 'user'],
			icon: 'ti ti-user-x',
			label: pakkiI18n.ts.prohibitedWordsForNameOfUser,
			caption: h('span', null, pakkiI18n.ts.prohibitedWordsForNameOfUserDescription, h('br'), pakkiI18n.ts.prohibitedWordsDescription2),
		},
		{
			key: 'hiddenTags',
			keywords: ['hidden', 'tags', 'hashtags'],
			icon: 'ti ti-eye-off',
			label: pakkiI18n.ts.hiddenTags,
			caption: pakkiI18n.ts.hiddenTagsDescription,
		},
		{
			key: 'silencedHosts',
			keywords: ['silenced', 'servers', 'hosts'],
			icon: 'ti ti-eye-off',
			label: pakkiI18n.ts.silencedInstances,
			caption: pakkiI18n.ts.silencedInstancesDescription,
		},
		{
			key: 'mediaSilencedHosts',
			keywords: ['media', 'silenced', 'servers', 'hosts'],
			icon: 'ti ti-eye-off',
			label: pakkiI18n.ts.mediaSilencedInstances,
			caption: pakkiI18n.ts.mediaSilencedInstancesDescription,
		},
		{
			key: 'blockedHosts',
			keywords: ['blocked', 'servers', 'hosts'],
			icon: 'ti ti-ban',
			label: pakkiI18n.ts.blockedInstances,
			caption: pakkiI18n.ts.blockedInstancesDescription,
		},
	];

	const initialServerRules = (meta as { serverRules?: readonly string[] }).serverRules;

	return h('div', { className: '_gaps_m' },
		h(PakkiSearchMarker, { keywords: ['open', 'registration'] },
			h(PakkiSwitch, {
				checked: enableRegistration,
				label: pakkiI18n.ts._serverSettings.openRegistration,
				caption: h('span', null,
					pakkiI18n.ts._serverSettings.thisSettingWillAutomaticallyOffWhenModeratorsInactive,
					h('br'),
					h('i', { className: 'ti ti-alert-triangle', style: { color: 'var(--MI_THEME-warn)' }, 'aria-hidden': true }),
					' ',
					pakkiI18n.ts._serverSettings.openRegistrationWarning,
				),
				onChange: (next) => {
					void onChangeEnableRegistration(next);
				},
			}),
		),
		h(PakkiSearchMarker, { keywords: ['email', 'required', 'signup'] },
			h(PakkiSwitch, {
				checked: emailRequiredForSignup,
				label: `${pakkiI18n.ts.emailRequiredForSignup} (${pakkiI18n.ts.recommended})`,
				onChange: (next) => {
					void onChangeEmailRequiredForSignup(next);
				},
			}),
		),
		h(PakkiSearchMarker, { keywords: ['approval', 'reason', 'signup'] },
			h(PakkiSwitch, {
				checked: approvalRequiredForSignup,
				label: pakkiI18n.ts.approvalRequiredForSignup,
				onChange: (next) => {
					void onChangeApprovalRequiredForSignup(next);
				},
			}),
		),
		h(PakkiSearchMarker, { keywords: ['ugc', 'content', 'visibility', 'visitor', 'guest'] },
			h(PakkiSelect<UgcVisibility>, {
				value: ugcVisibilityForVisitor,
				items: ugcVisibilityItems,
				label: pakkiI18n.ts._serverSettings.userGeneratedContentsVisibilityForVisitor,
				caption: h('div', null,
					h('div', null, pakkiI18n.ts._serverSettings.userGeneratedContentsVisibilityForVisitor_description),
					h('div', null,
						h('i', { className: 'ti ti-alert-triangle', style: { color: 'var(--MI_THEME-warn)' }, 'aria-hidden': true }),
						' ',
						pakkiI18n.ts._serverSettings.userGeneratedContentsVisibilityForVisitor_description2,
					),
				),
				onChange: (next) => {
					void onChangeUgcVisibility(next);
				},
			}),
		),
		h(PakkiServerRulesSection, { initialRules: initialServerRules }),
		listFolders.map((folder) => h(PakkiSearchMarker, { key: folder.key, keywords: folder.keywords },
			h(PakkiFolder, {
				icon: h('i', { className: folder.icon, 'aria-hidden': true }),
				label: folder.label,
			},
			h('div', { className: '_gaps' },
				h(PakkiTextarea, {
					value: lists[folder.key],
					caption: folder.caption,
					onChange: (next) => setLists((prev) => ({
						...prev,
						[folder.key]: String(next ?? ''),
					})),
				}),
				h(PakkiButton, {
					primary: true,
					dataTestId: `moderation-save-${folder.key}`,
					onClick: () => {
						void updateMetaImmediate({
							[folder.key]: lists[folder.key].split('\n'),
						} as Misskey.entities.AdminUpdateMetaRequest).catch(() => {
							// Error dialog is already presented by pakkiApiWithDialog.
						});
					},
				}, pakkiI18n.ts.save),
			),
			),
		)),
	);
}

export function PakkiAdminModerationPage() {
	const { meta, loading, error, reload } = useAdminMeta();

	const metadata = useMemo(() => ({
		title: pakkiI18n.ts.moderation,
		icon: 'ti ti-shield',
	}), []);
	usePakkiPageMetadata(metadata, [metadata.title]);

	const fallback = renderAdminLoadFallback({ loading, error, onRetry: reload });

	return h(PakkiPageWithHeader, {
		metadata,
		tabs: [],
	},
	h('div', {
		className: `_spacer ${styles.pageSpacer}`,
		'data-pakki-admin-page': 'moderation',
	},
	h(PakkiSearchMarker, {
		path: '/admin/moderation',
		label: pakkiI18n.ts.moderation,
		keywords: ['moderation'],
		icon: 'ti ti-shield',
		inlining: ['serverRules'],
	},
	fallback ?? (meta && h(ModerationContent, { meta })),
	),
	),
	);
}
