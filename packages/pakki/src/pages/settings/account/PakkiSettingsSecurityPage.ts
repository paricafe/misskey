/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useCallback, useMemo, useState } from 'react';
import { pakkiApi } from '../../../core/api-client.js';
import { pakkiI18n } from '../../../core/runtime.js';
import { usePakkiAccountDetails, usePakkiSettingsBridge } from '../../../core/settings-context.js';
import { PakkiTime } from '../../../mfm/PakkiMfmLeafNodes.js';
import {
	pakkiAlert,
	pakkiApiWithDialog,
	pakkiWaiting,
} from '../../../overlays/PakkiOverlayHost.js';
import { cx, h } from '../../../shell/h.js';
import { PakkiButton } from '../../../ui/PakkiButton.js';
import { PakkiFormSection, PakkiFormSlot } from '../../../ui/PakkiFormPrimitives.js';
import { PakkiInput } from '../../../ui/PakkiInput.js';
import { PakkiLoading } from '../../../ui/PakkiLoading.js';
import { PakkiPaginationControl } from '../../shared/PakkiPaginationControl.js';
import { PakkiResult } from '../../shared/PakkiResult.js';
import { usePakkiPageMetadata } from '../../shared/route-url.js';
import { usePakkiPaginator } from '../../shared/use-pakki-paginator.js';
import { PakkiSettings2fa } from './PakkiSettings2fa.js';
import styles from './pakki-settings-account.module.scss';
import type * as Misskey from 'misskey-js';

export type PakkiSettingsSecurityPageProps = {
	onNavigate?: (path: string) => void;
};

export function PakkiSettingsSecurityPage(_props: PakkiSettingsSecurityPageProps) {
	const bridge = usePakkiSettingsBridge();
	const account = usePakkiAccountDetails();

	const [newPassword, setNewPassword] = useState('');
	const [retypedPassword, setRetypedPassword] = useState('');
	const [passwordMismatch, setPasswordMismatch] = useState(false);
	const [changingPassword, setChangingPassword] = useState(false);

	const metadata = useMemo(() => ({
		title: pakkiI18n.ts.security,
		icon: 'ti ti-lock',
	}), []);
	usePakkiPageMetadata(metadata, [metadata.title]);

	const signinPaginator = usePakkiPaginator<Misskey.entities.Signin>({
		endpoint: 'i/signin-history',
		params: {},
		initialLimit: 5,
		enabled: Boolean(account),
	});

	const handlePasswordSubmit = useCallback(async () => {
		if (changingPassword || !newPassword) return;
		if (newPassword !== retypedPassword) {
			setPasswordMismatch(true);
			void pakkiAlert({
				type: 'error',
				text: pakkiI18n.ts.retypedNotMatch,
			});
			return;
		}
		setPasswordMismatch(false);

		const auth = await bridge.authenticate();
		if (auth.canceled) return;

		setChangingPassword(true);
		try {
			await pakkiApiWithDialog('i/change-password', {
				currentPassword: auth.password,
				token: auth.token,
				newPassword,
			});
			setNewPassword('');
			setRetypedPassword('');
		} catch {
		} finally {
			setChangingPassword(false);
		}
	}, [bridge, changingPassword, newPassword, retypedPassword]);

	const handleRegenerateToken = useCallback(async () => {
		const auth = await bridge.authenticate();
		if (auth.canceled) return;

		const doneWaiting = pakkiWaiting();
		const autoBackup = Boolean(bridge.prefs.get<boolean>('enablePreferencesAutoCloudBackup'));
		if (autoBackup) {
			try {
				await bridge.prefs.forceCloudBackup();
			} catch {
			}
		}

		try {
			await pakkiApi('i/regenerate-token', {
				password: auth.password,
				token: auth.token,
			});
			doneWaiting({ success: true });
			await bridge.signout(false);
		} catch (err) {
			doneWaiting();
			void pakkiAlert({
				type: 'error',
				text: err instanceof Error ? err.message : pakkiI18n.ts.somethingHappened,
			});
		}
	}, [bridge]);

	if (!account) {
		return h(PakkiResult, { type: 'empty', text: pakkiI18n.ts.signinRequired });
	}

	return h('div', { className: styles.pageRoot, 'data-pakki-settings-page': 'security' },
		h(PakkiFormSection, {
			first: true,
			label: pakkiI18n.ts.password,
		},
		h('div', { className: styles.sectionGap },
			h(PakkiInput, {
				type: 'password',
				withPasswordToggle: true,
				autocomplete: 'new-password',
				value: newPassword,
				label: pakkiI18n.ts.newPassword,
				onChange: (next) => {
					setNewPassword(String(next));
					setPasswordMismatch(false);
				},
			}),
			h(PakkiInput, {
				type: 'password',
				withPasswordToggle: true,
				autocomplete: 'new-password',
				value: retypedPassword,
				label: pakkiI18n.ts.newPasswordRetype,
				caption: passwordMismatch
					? h('span', {
						'data-pakki-keep-caption': 'true',
						className: styles.inlineStatusError,
					}, pakkiI18n.ts.retypedNotMatch)
					: undefined,
				onChange: (next) => {
					setRetypedPassword(String(next));
					setPasswordMismatch(false);
				},
			}),
			h('div', { className: styles.buttonRow },
				h(PakkiButton, {
					primary: true,
					wait: changingPassword,
					disabled: newPassword.length === 0 || retypedPassword.length === 0,
					dataTestId: 'security-change-password',
					onClick: () => {
						void handlePasswordSubmit();
					},
				}, pakkiI18n.ts.changePassword),
			),
		),
		),
		h(PakkiSettings2fa),
		h(PakkiFormSection, {
			label: pakkiI18n.ts.signinHistory,
		},
		h('div', { className: styles.sectionGap },
			h(PakkiPaginationControl, { paginator: signinPaginator }),
			signinPaginator.fetching
				? h(PakkiLoading)
				: signinPaginator.error
					? h(PakkiResult, { type: 'error' },
						h(PakkiButton, {
							primary: true,
							rounded: true,
							inline: true,
							onClick: () => {
								void signinPaginator.init();
							},
						}, pakkiI18n.ts.retry),
					)
					: signinPaginator.items.length === 0
						? h(PakkiResult, { type: 'empty' })
						: h('div', { className: styles.sectionGapSm },
							signinPaginator.items.map((item) => h('div', {
								key: item.id,
								className: styles.signinRow,
								'data-pakki-signin-id': item.id,
							},
							h('i', {
								className: item.success
									? cx('ti ti-check', styles.signinIconSucc)
									: cx('ti ti-circle-x', styles.signinIconFail),
								'aria-hidden': true,
							}),
							h('span', {
								className: cx(
									styles.signinStatusText,
									item.success ? styles.inlineStatusOk : styles.inlineStatusError,
								),
							}, item.success ? pakkiI18n.ts.online : pakkiI18n.ts.error),
							h('code', { className: cx('_monospace', styles.signinIp) }, item.ip),
							h('span', { className: styles.signinTime },
								h(PakkiTime, { time: item.createdAt }),
							),
							)),
							signinPaginator.canFetchOlder && h('div', { className: styles.buttonRowCenter },
								h(PakkiButton, {
									rounded: true,
									wait: signinPaginator.moreFetching,
									dataTestId: 'security-signin-load-more',
									onClick: () => {
										void signinPaginator.fetchOlder();
									},
								}, pakkiI18n.ts.loadMore),
							),
						),
		),
		),
		h(PakkiFormSection, null,
			h(PakkiFormSlot, {
				caption: pakkiI18n.ts.regenerateLoginTokenDescription,
			},
			h(PakkiButton, {
				danger: true,
				dataTestId: 'security-regenerate-token',
				onClick: () => {
					void handleRegenerateToken();
				},
			}, h('i', { className: 'ti ti-refresh', 'aria-hidden': true }), ' ', pakkiI18n.ts.regenerateLoginToken),
			),
		),
	);
}
