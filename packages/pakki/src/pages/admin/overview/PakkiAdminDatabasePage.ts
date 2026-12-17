/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { pakkiApi } from '../../../core/api-client.js';
import { pakkiI18n } from '../../../core/runtime.js';
import { formatPakkiBytes } from '../../../note/note-context.js';
import { formatPakkiNumber } from '../../../note/pakki-note-actions.js';
import { h } from '../../../shell/h.js';
import { PakkiButton } from '../../../ui/PakkiButton.js';
import { PakkiKeyValue } from '../../../ui/PakkiFormPrimitives.js';
import { PakkiLoading } from '../../../ui/PakkiLoading.js';
import { PakkiPageWithHeader } from '../../../ui/PakkiPageWithHeader.js';
import { PakkiResult } from '../../shared/PakkiResult.js';
import { usePakkiPageMetadata } from '../../shared/route-url.js';
import styles from './pakki-admin-overview.module.scss';
import type * as Misskey from 'misskey-js';

type TableEntry = [string, { count: number; size: number }];

function formatDatabaseError(err: unknown): string {
	if (err instanceof Error) {
		const rec = err as Error & { code?: unknown; status?: unknown; statusCode?: unknown };
		if (rec.status === 403 || rec.statusCode === 403 || rec.code === 'ROLE_PERMISSION_DENIED') {
			return err.message || pakkiI18n.ts.permissionDeniedErrorDescription;
		}
		return err.message || pakkiI18n.ts.somethingHappened;
	}
	if (err && typeof err === 'object') {
		const rec = err as { code?: unknown; message?: unknown; status?: unknown; statusCode?: unknown };
		const msg = typeof rec.message === 'string' && rec.message.length > 0 ? rec.message : null;
		if (
			rec.status === 403
			|| rec.statusCode === 403
			|| rec.code === 'ROLE_PERMISSION_DENIED'
			|| rec.code === 'FORBIDDEN'
		) {
			return msg ?? pakkiI18n.ts.permissionDeniedErrorDescription;
		}
		if (msg) return msg;
	}
	return pakkiI18n.ts.somethingHappened;
}

export function PakkiAdminDatabasePage() {
	const [tables, setTables] = useState<TableEntry[]>([]);
	const [fetching, setFetching] = useState(true);
	const [errorText, setErrorText] = useState<string | null>(null);
	const mountedRef = useRef(true);

	const metadata = useMemo(() => ({
		title: pakkiI18n.ts.database,
		icon: 'ti ti-database',
	}), []);

	usePakkiPageMetadata(metadata);

	const load = useCallback(async () => {
		setFetching(true);
		setErrorText(null);
		try {
			const res = await pakkiApi<Misskey.entities.AdminGetTableStatsResponse>('admin/get-table-stats');
			if (!mountedRef.current) return;
			const entries = res && typeof res === 'object'
				? Object.entries(res).sort((a, b) => b[1].size - a[1].size)
				: [];
			setTables(entries);
			setFetching(false);
		} catch (err) {
			if (!mountedRef.current) return;
			setTables([]);
			setErrorText(formatDatabaseError(err));
			setFetching(false);
		}
	}, []);

	useEffect(() => {
		mountedRef.current = true;
		void load();
		return () => {
			mountedRef.current = false;
		};
	}, [load]);

	return h(PakkiPageWithHeader, {
		metadata,
		actions: [],
		tabs: [],
	},
	h('div', {
		className: '_spacer',
		style: {
			['--MI_SPACER-w' as string]: '800px',
			['--MI_SPACER-min' as string]: '16px',
			['--MI_SPACER-max' as string]: '32px',
		},
		'data-pakki-admin-database': 'true',
	},
	fetching
		? h(PakkiLoading)
		: errorText != null
			? h(PakkiResult, { type: 'error', text: errorText },
				h(PakkiButton, {
					primary: true,
					rounded: true,
					inline: true,
					onClick: () => {
						void load();
					},
				}, pakkiI18n.ts.retry),
			)
			: tables.length === 0
				? h(PakkiResult, { type: 'empty' })
				: h('div', { className: styles.dbTableList },
					tables.map(([name, info]) => h(PakkiKeyValue, {
						key: name,
						oneline: true,
						keyLabel: name,
						value: h('span', { className: styles.tabularValue },
							`${formatPakkiBytes(info.size)} (${formatPakkiNumber(info.count)} recs)`,
						),
					})),
				),
	),
	);
}
