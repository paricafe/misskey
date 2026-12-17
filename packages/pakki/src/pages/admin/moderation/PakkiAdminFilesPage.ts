/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useCallback, useMemo, useState } from 'react';
import { pakkiI18n } from '../../../core/runtime.js';
import { pakkiApiWithDialog, pakkiConfirm } from '../../../overlays/PakkiOverlayHost.js';
import { cx, h } from '../../../shell/h.js';
import { PakkiInput } from '../../../ui/PakkiInput.js';
import { PakkiPageWithHeader } from '../../../ui/PakkiPageWithHeader.js';
import { PakkiSelect } from '../../../ui/PakkiSelect.js';
import { usePakkiPageMetadata } from '../../shared/route-url.js';
import { usePakkiPaginator } from '../../shared/use-pakki-paginator.js';
import { pakkiLookupFile } from '../shared/PakkiAdminLookup.js';
import { PakkiAdminFileList, useAdminNavigate } from './moderation-helpers.js';
import styles from './pakki-admin-moderation.module.scss';
import type { PakkiSelectItem } from '../../../ui/PakkiSelect.js';
import type { PakkiPageHeaderAction } from '../../../ui/PakkiPageHeader.js';
import type * as Misskey from 'misskey-js';

type FilesOrigin = 'combined' | 'local' | 'remote';

export type PakkiAdminFilesPageProps = {
	onNavigate?: (path: string) => void;
};

export function PakkiAdminFilesPage({ onNavigate }: PakkiAdminFilesPageProps) {
	const navigate = useAdminNavigate(onNavigate);

	const [origin, setOrigin] = useState<FilesOrigin>('local');
	const [searchHost, setSearchHost] = useState('');
	const [userId, setUserId] = useState('');
	const [type, setType] = useState('');
	const [viewMode] = useState<'grid' | 'list'>('grid');

	const reloadKey = useMemo(
		() => JSON.stringify({ origin, searchHost, userId, type }),
		[origin, searchHost, type, userId],
	);

	const paginator = usePakkiPaginator<Misskey.entities.DriveFile>({
		endpoint: 'admin/drive/files',
		initialLimit: 10,
		subsequentLimit: 10,
		reloadKey,
		params: () => ({
			type: type !== '' ? type : null,
			userId: userId !== '' ? userId : null,
			origin,
			hostname: searchHost !== '' ? searchHost : null,
		}),
	});

	const handleClearCache = useCallback(async () => {
		const { canceled } = await pakkiConfirm({
			type: 'warning',
			text: pakkiI18n.ts.clearCachedFilesConfirm,
		});
		if (canceled) return;
		await pakkiApiWithDialog('admin/drive/clean-remote-files', {});
	}, []);

	const originItems = useMemo<readonly PakkiSelectItem<FilesOrigin>[]>(() => [
		{ label: pakkiI18n.ts.all, value: 'combined' },
		{ label: pakkiI18n.ts.local, value: 'local' },
		{ label: pakkiI18n.ts.remote, value: 'remote' },
	], []);

	const metadata = useMemo(() => ({
		title: pakkiI18n.ts.files,
		icon: 'ti ti-cloud',
	}), []);
	usePakkiPageMetadata(metadata);

	const headerActions = useMemo<readonly PakkiPageHeaderAction[]>(() => [
		{
			text: pakkiI18n.ts.lookup,
			icon: 'ti ti-search',
			handler: () => {
				void pakkiLookupFile(navigate);
			},
		},
		{
			text: pakkiI18n.ts.clearCachedFiles,
			icon: 'ti ti-trash',
			handler: () => {
				void handleClearCache();
			},
		},
	], [handleClearCache, navigate]);

	return h(PakkiPageWithHeader, {
		metadata,
		actions: headerActions,
		tabs: [],
	},
	h('div', {
		className: '_spacer',
		style: { ['--MI_SPACER-w' as string]: '900px' },
		'data-pakki-admin-files-page': 'true',
	},
	h('div', { className: cx('_gaps', styles.pageRoot) },
		h('div', { className: styles.filterBar },
			h(PakkiSelect<FilesOrigin>, {
				className: styles.filterField,
				label: pakkiI18n.ts.instance,
				items: originItems,
				value: origin,
				onChange: setOrigin,
			}),
			h(PakkiInput, {
				className: styles.filterField,
				type: 'search',
				debounce: true,
				label: pakkiI18n.ts.host,
				disabled: origin === 'local',
				value: searchHost,
				onChange: (v) => setSearchHost(String(v ?? '')),
			}),
		),
		h('div', { className: styles.filterBar },
			h(PakkiInput, {
				className: styles.filterField,
				type: 'search',
				debounce: true,
				label: pakkiI18n.ts._pakki.adminUserId,
				value: userId,
				onChange: (v) => setUserId(String(v ?? '')),
			}),
			h(PakkiInput, {
				className: styles.filterField,
				type: 'search',
				debounce: true,
				label: pakkiI18n.ts._pakki.adminMime,
				value: type,
				onChange: (v) => setType(String(v ?? '')),
			}),
		),
		h(PakkiAdminFileList, {
			paginator,
			viewMode,
			onNavigate: navigate,
		}),
	),
	),
	);
}
