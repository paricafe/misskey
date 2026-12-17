/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useCallback, useEffect, useMemo, useState } from 'react';
import { pakkiI18n } from '../../../core/runtime.js';
import { usePakkiAccountDetails, usePakkiSettingsBridge } from '../../../core/settings-context.js';
import { PakkiUserName } from '../../../note/PakkiUserName.js';
import { pakkiConfirm } from '../../../overlays/PakkiOverlayHost.js';
import { cx, h } from '../../../shell/h.js';
import { PakkiAvatar, formatPakkiAcct } from '../../../ui/PakkiAvatar.js';
import { PakkiButton } from '../../../ui/PakkiButton.js';
import { PakkiLoading } from '../../../ui/PakkiLoading.js';
import { PakkiResult } from '../../shared/PakkiResult.js';
import { usePakkiPageMetadata } from '../../shared/route-url.js';
import styles from './pakki-settings-account.module.scss';
import type { PakkiStoredAccountEntry } from '../../../core/settings-context.js';

export type PakkiSettingsAccountsPageProps = {
	onNavigate?: (path: string) => void;
};

function resolveCurrentHost(hostname: string, port: string): string {
	return port ? `${hostname}:${port}` : hostname;
}

export function PakkiSettingsAccountsPage(_props: PakkiSettingsAccountsPageProps) {
	const bridge = usePakkiSettingsBridge();
	const currentAccount = usePakkiAccountDetails();

	const [accounts, setAccounts] = useState<PakkiStoredAccountEntry[]>([]);
	const [loading, setLoading] = useState(true);
	const [loadError, setLoadError] = useState(false);
	const [busyKey, setBusyKey] = useState<string | null>(null);

	const metadata = useMemo(() => ({
		title: pakkiI18n.ts.accounts,
		icon: 'ti ti-users',
	}), []);
	usePakkiPageMetadata(metadata, [metadata.title]);

	const reloadAccounts = useCallback(async () => {
		setLoading(true);
		setLoadError(false);
		try {
			const list = await bridge.accounts.listStored();
			setAccounts(Array.isArray(list) ? list : []);
		} catch {
			setLoadError(true);
		} finally {
			setLoading(false);
		}
	}, [bridge.accounts]);

	useEffect(() => {
		let cancelled = false;
		setLoading(true);
		setLoadError(false);
		void bridge.accounts.listStored()
			.then((list) => {
				if (cancelled) return;
				setAccounts(Array.isArray(list) ? list : []);
				setLoading(false);
			})
			.catch(() => {
				if (cancelled) return;
				setLoadError(true);
				setLoading(false);
			});
		return () => {
			cancelled = true;
		};
	}, [bridge.accounts]);

	const currentHost = resolveCurrentHost(bridge.instanceInfo.hostname, bridge.instanceInfo.port);

	const handleSwitch = useCallback(async (entry: PakkiStoredAccountEntry) => {
		const rowKey = `${entry.host}:${entry.id}`;
		setBusyKey(rowKey);
		try {
			await bridge.accounts.switchAccount(
				entry.host,
				entry.id,
				!entry.token,
				entry.user?.username,
			);
		} finally {
			setBusyKey(null);
		}
	}, [bridge.accounts]);

	const handleRemove = useCallback(async (entry: PakkiStoredAccountEntry) => {
		const display = entry.user?.name || entry.user?.username || entry.id;
		const { canceled } = await pakkiConfirm({
			type: 'warning',
			title: pakkiI18n.ts.remove,
			text: pakkiI18n.tsx.deleteAreYouSure({ x: display }),
		});
		if (canceled) return;
		const rowKey = `${entry.host}:${entry.id}`;
		setBusyKey(rowKey);
		try {
			await bridge.accounts.removeAccount(entry.host, entry.id);
			await reloadAccounts();
		} finally {
			setBusyKey(null);
		}
	}, [bridge.accounts, reloadAccounts]);

	const handleAddExisting = useCallback(async () => {
		await bridge.accounts.addExisting();
		await reloadAccounts();
	}, [bridge.accounts, reloadAccounts]);

	const handleCreateNew = useCallback(async () => {
		await bridge.accounts.createNew();
		await reloadAccounts();
	}, [bridge.accounts, reloadAccounts]);

	const handleSignout = useCallback(async () => {
		const { canceled } = await pakkiConfirm({
			type: 'warning',
			title: pakkiI18n.ts.logoutConfirm,
			text: pakkiI18n.ts.logoutWillClearClientData,
		});
		if (canceled) return;
		await bridge.signout(true);
	}, [bridge]);

	return h('div', { className: styles.pageRoot, 'data-pakki-settings-page': 'accounts' },
		h('div', { className: styles.buttonRow },
			h(PakkiButton, {
				primary: true,
				rounded: true,
				dataTestId: 'accounts-add-existing',
				onClick: () => {
					void handleAddExisting();
				},
			}, h('i', { className: 'ti ti-plus', 'aria-hidden': true }), ' ', pakkiI18n.ts.existingAccount),
			h(PakkiButton, {
				rounded: true,
				dataTestId: 'accounts-create-new',
				onClick: () => {
					void handleCreateNew();
				},
			}, h('i', { className: 'ti ti-user-plus', 'aria-hidden': true }), ' ', pakkiI18n.ts.createAccount),
			h(PakkiButton, {
				danger: true,
				rounded: true,
				dataTestId: 'accounts-signout',
				onClick: () => {
					void handleSignout();
				},
			}, h('i', { className: 'ti ti-power', 'aria-hidden': true }), ' ', pakkiI18n.ts.logout),
		),
		loading
			? h(PakkiLoading)
			: loadError
				? h(PakkiResult, { type: 'error' },
					h(PakkiButton, {
						primary: true,
						rounded: true,
						inline: true,
						onClick: () => {
							void reloadAccounts();
						},
					}, pakkiI18n.ts.retry),
				)
				: accounts.length === 0
					? h(PakkiResult, { type: 'empty', emptyIcon: 'people', text: pakkiI18n.ts.noUsers })
					: h('div', { className: styles.sectionGapSm },
						accounts.map((entry) => {
							const rowKey = `${entry.host}:${entry.id}`;
							const isHostMatch = !entry.host || entry.host === currentHost || entry.host === bridge.instanceInfo.hostname;
							const isCurrent = Boolean(currentAccount && entry.id === currentAccount.id && isHostMatch);
							const handleText = entry.user
								? (entry.host && !isHostMatch ? `@${entry.user.username}@${entry.host}` : formatPakkiAcct(entry.user))
								: `${entry.id}${entry.host ? `@${entry.host}` : ''}`;

							return h('div', {
								key: rowKey,
								className: cx(styles.accountRow, isCurrent && styles.accountRowCurrent),
								'data-pakki-account-id': entry.id,
								'data-pakki-current-account': isCurrent ? 'true' : undefined,
							},
							entry.user
								? h(PakkiAvatar, {
									className: styles.accountAvatar,
									user: entry.user,
									indicator: true,
								})
								: h('div', { className: styles.accountFallbackAvatar },
									h('i', { className: 'ti ti-user', 'aria-hidden': true }),
								),
							h('div', { className: styles.accountMeta },
								h('div', { className: styles.accountNameRow },
									h('span', { className: styles.accountDisplayName },
										entry.user ? h(PakkiUserName, { user: entry.user }) : entry.id,
									),
									isCurrent && h('span', { className: styles.accountCurrentMark }, pakkiI18n.ts.active),
								),
								h('span', { className: cx('_monospace', styles.accountHandle) }, handleText),
							),
							h('div', { className: styles.accountActions },
								h(PakkiButton, {
									small: true,
									rounded: true,
									disabled: isCurrent || busyKey === rowKey,
									dataTestId: `accounts-switch-${entry.id}`,
									onClick: () => {
										void handleSwitch(entry);
									},
								}, pakkiI18n.ts.switch),
								h(PakkiButton, {
									small: true,
									danger: true,
									rounded: true,
									disabled: busyKey === rowKey,
									dataTestId: `accounts-remove-${entry.id}`,
									onClick: () => {
										void handleRemove(entry);
									},
								}, pakkiI18n.ts.remove),
							),
							);
						}),
					),
	);
}
