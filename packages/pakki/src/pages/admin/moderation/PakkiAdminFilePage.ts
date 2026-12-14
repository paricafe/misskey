/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useCallback, useEffect, useMemo, useState } from 'react';
import { pakkiApi } from '../../../core/api-client.js';
import { pakkiI18n } from '../../../core/runtime.js';
import { PakkiTime } from '../../../mfm/PakkiMfmLeafNodes.js';
import { PakkiDriveFileThumbnail } from '../../../note/PakkiDriveFileThumbnail.js';
import { formatPakkiBytes } from '../../../note/note-context.js';
import { pakkiApiWithDialog, pakkiConfirm } from '../../../overlays/PakkiOverlayHost.js';
import { cx, h } from '../../../shell/h.js';
import { PakkiButton } from '../../../ui/PakkiButton.js';
import { PakkiObjectView } from '../../../ui/PakkiDisplayPrimitives.js';
import { PakkiFormSection, PakkiKeyValue } from '../../../ui/PakkiFormPrimitives.js';
import { PakkiInfo } from '../../../ui/PakkiInfo.js';
import { PakkiLoading } from '../../../ui/PakkiLoading.js';
import { PakkiPageWithHeader } from '../../../ui/PakkiPageWithHeader.js';
import { PakkiSwitch } from '../../../ui/PakkiSwitch.js';
import { PakkiTabs } from '../../../ui/PakkiTabs.js';
import { PakkiChatMessageItem } from '../../chat/PakkiChatMessageItem.js';
import { PakkiNotesTimeline } from '../../shared/PakkiNotesTimeline.js';
import { PakkiResult } from '../../shared/PakkiResult.js';
import { PakkiUserCardMini } from '../../shared/PakkiUserCard.js';
import { decodePathSegment, usePakkiPageMetadata } from '../../shared/route-url.js';
import { usePakkiPaginator } from '../../shared/use-pakki-paginator.js';
import {
	AdminPaginatedContent,
	useAdminNavigate,
	useAdminPermissions,
} from './moderation-helpers.js';
import styles from './pakki-admin-moderation.module.scss';
import type { PakkiTab } from '../../../ui/PakkiTabs.js';
import type { PakkiPageHeaderAction } from '../../../ui/PakkiPageHeader.js';
import type * as Misskey from 'misskey-js';

export type PakkiAdminFileTab = 'overview' | 'usage' | 'ip' | 'raw';

export type PakkiAdminFilePageProps = {
	fileId: string;
	initialTab?: string;
	onNavigate?: (path: string) => void;
};

function normalizeFileTab(raw: string | undefined, isModerator: boolean): PakkiAdminFileTab {
	if (raw === 'raw') return 'raw';
	if (isModerator && (raw === 'usage' || raw === 'ip')) return raw;
	return 'overview';
}

function AdminFileNotesUsage({ fileId }: { fileId: string }) {
	const paginator = usePakkiPaginator<Misskey.entities.Note>({
		endpoint: 'drive/files/attached-notes',
		initialLimit: 10,
		subsequentLimit: 10,
		reloadKey: fileId,
		params: () => ({ fileId }),
	});

	return h('div', { className: '_gaps' },
		h(PakkiInfo, null, pakkiI18n.ts._fileViewer.thisPageCanBeSeenFromTheAuthor),
		h(PakkiNotesTimeline, { paginator }),
	);
}

function AdminFileChatUsage({
	fileId,
	onNavigate,
}: {
	fileId: string;
	onNavigate: (path: string) => void;
}) {
	const paginator = usePakkiPaginator<Misskey.entities.ChatMessage>({
		endpoint: 'drive/files/attached-chat-messages',
		initialLimit: 10,
		subsequentLimit: 10,
		reloadKey: fileId,
		params: () => ({ fileId }),
	});

	return h('div', { className: '_gaps' },
		h(PakkiInfo, null, pakkiI18n.ts._fileViewer.thisPageCanBeSeenFromTheAuthor),
		h(AdminPaginatedContent<Misskey.entities.ChatMessage>, {
			paginator,
			emptyText: pakkiI18n.ts.nothing,
			renderItems: (items) => h('div', { className: '_gaps_s' },
				items.map((msg) => h(PakkiChatMessageItem, {
					key: msg.id,
					message: msg,
					isSearchResult: true,
					onNavigate,
				})),
			),
		}),
	);
}

export function PakkiAdminFilePage({
	fileId: rawFileId,
	initialTab,
	onNavigate,
}: PakkiAdminFilePageProps) {
	const fileId = useMemo(() => decodePathSegment(rawFileId), [rawFileId]);
	const navigate = useAdminNavigate(onNavigate);
	const { isAdmin, isModerator } = useAdminPermissions();

	const [tab, setTab] = useState<PakkiAdminFileTab>(() => normalizeFileTab(initialTab, isModerator));
	const [usageTab, setUsageTab] = useState<'note' | 'chat'>('note');
	const [loading, setLoading] = useState(true);
	const [error, setError] = useState(false);
	const [file, setFile] = useState<Misskey.entities.DriveFile | null>(null);
	const [info, setInfo] = useState<Misskey.entities.AdminDriveShowFileResponse | null>(null);
	const [isSensitive, setIsSensitive] = useState(false);

	useEffect(() => {
		if (!isModerator && (tab === 'usage' || tab === 'ip')) {
			setTab('overview');
		}
	}, [isModerator, tab]);

	useEffect(() => {
		let cancelled = false;
		setLoading(true);
		setError(false);

		void Promise.all([
			pakkiApi<Misskey.entities.DriveFile>('drive/files/show', { fileId }),
			pakkiApi<Misskey.entities.AdminDriveShowFileResponse>('admin/drive/show-file', { fileId }),
		])
			.then(([fileRes, infoRes]) => {
				if (cancelled) return;
				setFile(fileRes);
				setInfo(infoRes);
				setIsSensitive(Boolean(fileRes.isSensitive));
				setLoading(false);
			})
			.catch(() => {
				if (cancelled) return;
				setError(true);
				setLoading(false);
			});

		return () => {
			cancelled = true;
		};
	}, [fileId]);

	const handleDelete = useCallback(async () => {
		if (!file) return;
		const { canceled } = await pakkiConfirm({
			type: 'warning',
			text: pakkiI18n.tsx.removeAreYouSure({ x: file.name }),
		});
		if (canceled) return;
		await pakkiApiWithDialog('drive/files/delete', { fileId: file.id });
	}, [file]);

	const handleToggleSensitive = useCallback(async () => {
		if (!file) return;
		const nextSensitive = !isSensitive;
		const { canceled } = await pakkiConfirm({
			type: 'warning',
			text: isSensitive ? pakkiI18n.ts.unmarkAsSensitiveConfirm : pakkiI18n.ts.markAsSensitiveConfirm,
		});
		if (canceled) return;

		setIsSensitive(nextSensitive);
		setFile((prev) => (prev ? { ...prev, isSensitive: nextSensitive } : prev));
		await pakkiApiWithDialog('drive/files/update', {
			fileId: file.id,
			isSensitive: nextSensitive,
		});
	}, [file, isSensitive]);

	const metadata = useMemo(() => ({
		title: file ? `${pakkiI18n.ts.file}: ${file.name}` : pakkiI18n.ts.file,
		icon: 'ti ti-file',
	}), [file]);
	usePakkiPageMetadata(metadata, [file?.id, file?.name]);

	const headerActions = useMemo<readonly PakkiPageHeaderAction[]>(() => (
		file
			? [{
				text: pakkiI18n.ts.openInNewTab,
				icon: 'ti ti-external-link',
				handler: () => {
					if (file.url) {
						window.open(file.url, '_blank', 'noopener');
					}
				},
			}]
			: []
	), [file]);

	const headerTabs = useMemo<readonly PakkiTab<PakkiAdminFileTab>[]>(() => [
		{ key: 'overview', title: pakkiI18n.ts.overview, icon: 'ti ti-info-circle' },
		...(isModerator ? [
			{ key: 'usage' as const, title: pakkiI18n.ts._fileViewer.usage, icon: 'ti ti-plus' },
			{ key: 'ip' as const, title: 'IP', icon: 'ti ti-password' },
		] : []),
		{ key: 'raw', title: pakkiI18n.ts._pakki.rawData, icon: 'ti ti-code' },
	], [isModerator]);

	const usageSubTabs = useMemo<readonly PakkiTab<'note' | 'chat'>[]>(() => [
		{ key: 'note', title: pakkiI18n.ts.note },
		{ key: 'chat', title: pakkiI18n.ts.chat },
	], []);

	const renderBody = () => {
		if (loading) return h(PakkiLoading);
		if (error || !file || !info) return h(PakkiResult, { type: 'error' });

		if (tab === 'usage' && isModerator) {
			return h('div', { className: '_gaps_m' },
				h(PakkiTabs<'note' | 'chat'>, {
					tabs: usageSubTabs,
					tab: usageTab,
					onTabChange: (next) => setUsageTab(next as 'note' | 'chat'),
				}),
				usageTab === 'note'
					? h(AdminFileNotesUsage, { fileId: file.id })
					: h(AdminFileChatUsage, { fileId: file.id, onNavigate: navigate }),
			);
		}

		if (tab === 'ip' && isModerator) {
			if (!isAdmin) {
				return h(PakkiInfo, { warn: true }, pakkiI18n.ts.requireAdminForView);
			}
			const headers = info.requestHeaders as Record<string, unknown> | null | undefined;
			return h('div', { className: '_gaps_m' },
				info.requestIp && h(PakkiKeyValue, {
					keyLabel: 'IP',
					copy: info.requestIp,
					oneline: true,
					className: '_monospace',
					value: info.requestIp,
				}),
				headers && h(PakkiFormSection, { label: pakkiI18n.ts._pakki.adminHeaders },
					h('div', { className: '_gaps_s' },
						Object.entries(headers).map(([k, v]) => h(PakkiKeyValue, {
							key: k,
							keyLabel: k,
							className: '_monospace',
							value: String(v),
						})),
					),
				),
			);
		}

		if (tab === 'raw') {
			return h('div', { className: '_gaps_m' },
				h(PakkiObjectView, { value: info }),
			);
		}

		return h('div', { className: '_gaps_m' },
			h('a', {
				href: file.url,
				target: '_blank',
				rel: 'noopener',
				className: styles.filePreviewLink,
			},
			h(PakkiDriveFileThumbnail, {
				className: styles.filePreviewThumb,
				file,
				fit: 'contain',
			}),
			),
			h('div', { className: '_gaps_s' },
				h(PakkiKeyValue, {
					keyLabel: pakkiI18n.ts._pakki.adminMime,
					copy: file.type,
					oneline: true,
					value: h('span', { className: '_monospace' }, file.type),
				}),
				h(PakkiKeyValue, {
					keyLabel: pakkiI18n.ts._pakki.adminSize,
					oneline: true,
					value: h('span', { className: '_monospace' }, formatPakkiBytes(file.size)),
				}),
				h(PakkiKeyValue, {
					keyLabel: 'ID',
					copy: file.id,
					oneline: true,
					value: h('span', { className: '_monospace' }, file.id),
				}),
				h(PakkiKeyValue, {
					keyLabel: 'MD5',
					copy: file.md5,
					oneline: true,
					value: h('span', { className: '_monospace' }, file.md5),
				}),
				h(PakkiKeyValue, {
					keyLabel: pakkiI18n.ts.createdAt,
					oneline: true,
					value: h('span', { className: '_monospace' }, h(PakkiTime, { time: file.createdAt, mode: 'detail' })),
				}),
			),
			file.user && h(PakkiUserCardMini, {
				user: file.user,
				link: true,
				href: `/admin/user/${file.user.id}`,
				onNavigate: navigate,
			}),
			h('div', null,
				h(PakkiSwitch, {
					checked: isSensitive,
					label: pakkiI18n.ts.sensitive,
					onChange: () => {
						void handleToggleSensitive();
					},
				}),
			),
			h('div', null,
				h(PakkiButton, {
					danger: true,
					onClick: () => {
						void handleDelete();
					},
				}, h('i', { className: 'ti ti-trash', 'aria-hidden': true }), ' ', pakkiI18n.ts.delete),
			),
		);
	};

	return h(PakkiPageWithHeader, {
		metadata,
		tabs: headerTabs,
		tab,
		actions: headerActions,
		onTabChange: (next) => setTab(next as PakkiAdminFileTab),
	},
	h('div', {
		className: '_spacer',
		style: {
			['--MI_SPACER-w' as string]: '600px',
			['--MI_SPACER-min' as string]: '16px',
			['--MI_SPACER-max' as string]: '32px',
		},
		'data-pakki-admin-file-page': fileId,
	}, h('div', { className: cx(styles.pageRoot) }, renderBody())),
	);
}
