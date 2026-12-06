/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import {
	forwardRef,
	useCallback,
	useEffect,
	useImperativeHandle,
	useRef,
	useState,
} from 'react';
import { pakkiApi } from '../../core/api-client.js';
import { useOptionalPakkiBridge, useOptionalPakkiSnapshot } from '../../core/host-context.js';
import { pakkiI18n } from '../../core/runtime.js';
import { PakkiAcct } from '../../mfm/PakkiAcct.js';
import { usePakkiMfmContext } from '../../mfm/mfm-context.js';
import { PakkiUserName } from '../../note/PakkiUserName.js';
import { PakkiModalWindow } from '../../overlays/PakkiModalWindow.js';
import { pakkiSuccess } from '../../overlays/PakkiOverlayHost.js';
import { PakkiPopupMenu } from '../../overlays/PakkiPopupMenu.js';
import { cx, h } from '../../shell/h.js';
import { PakkiAvatar } from '../../ui/PakkiAvatar.js';
import { PakkiButton } from '../../ui/PakkiButton.js';
import { PakkiLoading } from '../../ui/PakkiLoading.js';
import { PakkiSigninForm } from './PakkiSigninForm.js';
import styles from './pakki-auth.module.scss';
import type { PakkiModalWindowHandle } from '../../overlays/PakkiModalWindow.js';
import type { PakkiMenuItemInput } from '../../overlays/PakkiMenu.js';
import type * as Misskey from 'misskey-js';
import type { MouseEvent as ReactMouseEvent, ReactNode } from 'react';

export type PakkiAuthConfirmPhase = 'accountSelect' | 'consent' | 'success' | 'denied' | 'failed';

export type PakkiAuthConfirmHandle = {
	showUI: (state: 'success' | 'denied' | 'failed') => void;
};

export type PakkiAuthConfirmViewProps = {
	name?: string;
	icon?: string;
	permissions?: readonly string[];
	manualWaiting?: boolean;
	waitOnDeny?: boolean;
	additionalConsentInfo?: ReactNode;
	onAccept: (token: string) => void | Promise<void>;
	onDeny: (token: string) => void | Promise<void>;
};

export type PakkiAuthAccountEntry = Misskey.entities.UserDetailed & {
	token: string;
};

function buildFallbackUserFromAccount(acc: {
	id: string;
	username: string;
	user?: Misskey.entities.MeDetailed | null;
	token: string;
}): PakkiAuthAccountEntry {
	if (acc.user) {
		return {
			...acc.user,
			token: acc.token,
		};
	}
	return {
		id: acc.id,
		username: acc.username,
		name: acc.username,
		host: null,
		avatarUrl: '',
		avatarBlurhash: null,
		avatarDecorations: [],
		isBot: false,
		isCat: false,
		emojis: {},
		onlineStatus: 'unknown',
		badgeRoles: [],
		token: acc.token,
	} as unknown as PakkiAuthAccountEntry;
}

export const PakkiAuthConfirmView = forwardRef<PakkiAuthConfirmHandle, PakkiAuthConfirmViewProps>(({
	name,
	icon,
	permissions = [],
	manualWaiting = false,
	waitOnDeny = false,
	additionalConsentInfo,
	onAccept,
	onDeny,
}, ref) => {
	const bridge = useOptionalPakkiBridge();
	const snapshot = useOptionalPakkiSnapshot();
	const mfmCtx = usePakkiMfmContext();

	const [waiting, setWaiting] = useState(true);
	const [phase, setPhase] = useState<PakkiAuthConfirmPhase>('accountSelect');
	const [accounts, setAccounts] = useState<PakkiAuthAccountEntry[]>([]);
	const [extraAccounts, setExtraAccounts] = useState<PakkiAuthAccountEntry[]>([]);
	const [selectedUserId, setSelectedUserId] = useState<string | null>(null);
	const [addMenuAnchor, setAddMenuAnchor] = useState<HTMLElement | null>(null);
	const [fallbackSigninOpen, setFallbackSigninOpen] = useState(false);
	const fallbackModalRef = useRef<PakkiModalWindowHandle | null>(null);

	useImperativeHandle(ref, () => ({
		showUI: (nextPhase) => {
			setPhase(nextPhase);
			setWaiting(false);
		},
	}), []);

	const loadAccounts = useCallback(async () => {
		setWaiting(true);
		try {
			const loaded = await bridge?.actions.loadAuthAccounts?.() ?? [];
			const localHost = snapshot?.localHost;
			const eligible = loaded.filter((acc) => (
				typeof acc.token === 'string'
				&& acc.token.length > 0
				&& (!localHost || !acc.host || acc.host === localHost)
			));

			const nextMap = new Map<string, PakkiAuthAccountEntry>();
			const idsToFetch = eligible.map((acc) => acc.id);
			if (idsToFetch.length > 0) {
				const fetched = await pakkiApi<Misskey.entities.UserDetailed[]>('users/show', {
					userIds: idsToFetch,
				}).catch(() => []);

				for (const user of fetched) {
					const matched = eligible.find((acc) => acc.id === user.id);
					if (!matched || !matched.token || nextMap.has(user.id)) continue;
					nextMap.set(user.id, { ...user, token: matched.token });
				}
			}

			for (const acc of eligible) {
				if (!nextMap.has(acc.id) && acc.token) {
					nextMap.set(acc.id, buildFallbackUserFromAccount({
						id: acc.id,
						username: acc.username,
						user: acc.user,
						token: acc.token,
					}));
				}
			}

			for (const extra of extraAccounts) {
				if (!nextMap.has(extra.id)) {
					nextMap.set(extra.id, extra);
				}
			}

			const merged = Array.from(nextMap.values());
			setAccounts(merged);
			return merged;
		} finally {
			setWaiting(false);
		}
	}, [bridge, extraAccounts, snapshot?.localHost]);

	useEffect(() => {
		void loadAccounts();
	}, [loadAccounts]);

	const selectedAccount = accounts.find((item) => item.id === selectedUserId) ?? null;

	const handleAddExisting = useCallback(async () => {
		if (!bridge?.actions.addAccountWithSignin) {
			setFallbackSigninOpen(true);
			return;
		}
		const added = await bridge.actions.addAccountWithSignin();
		if (added) {
			void pakkiSuccess();
			const updated = await loadAccounts();
			if (updated.some((acc) => acc.id === added.id)) {
				setSelectedUserId(added.id);
			}
		}
	}, [bridge, loadAccounts]);

	const handleCreateNew = useCallback(async () => {
		if (!bridge?.actions.addAccountWithSignup) {
			bridge?.actions.navigate('/signup');
			return;
		}
		const added = await bridge.actions.addAccountWithSignup();
		if (added) {
			void pakkiSuccess();
			const updated = await loadAccounts();
			if (updated.some((acc) => acc.id === added.id)) {
				setSelectedUserId(added.id);
			}
		}
	}, [bridge, loadAccounts]);

	const addMenuItems: PakkiMenuItemInput[] = [
		{
			type: 'button',
			text: pakkiI18n.ts.existingAccount,
			icon: 'ti ti-login',
			action: () => {
				setAddMenuAnchor(null);
				void handleAddExisting();
			},
		},
		{
			type: 'button',
			text: pakkiI18n.ts.createAccount,
			icon: 'ti ti-user-plus',
			action: () => {
				setAddMenuAnchor(null);
				void handleCreateNew();
			},
		},
	];

	const handleClickAdd = useCallback((ev: ReactMouseEvent<HTMLElement>) => {
		setSelectedUserId(null);
		setAddMenuAnchor(ev.currentTarget);
	}, []);

	const handleChooseAccount = useCallback(() => {
		if (!selectedAccount) return;
		setPhase('consent');
	}, [selectedAccount]);

	const handleSwitchAccount = useCallback(() => {
		setSelectedUserId(null);
		setPhase('accountSelect');
	}, []);

	const handleReject = useCallback(() => {
		if (!selectedAccount) return;
		if (waitOnDeny) {
			setWaiting(true);
		}
		void onDeny(selectedAccount.token);
	}, [onDeny, selectedAccount, waitOnDeny]);

	const handleAccept = useCallback(() => {
		if (!selectedAccount) return;
		setWaiting(true);
		void onAccept(selectedAccount.token);
	}, [onAccept, selectedAccount]);

	const effectiveWaiting = waiting || manualWaiting;
	const resolvedIconUrl = icon
		? (mfmCtx?.getProxiedImageUrl ? mfmCtx.getProxiedImageUrl(icon, 'preview') : icon)
		: null;
	const permissionDict = pakkiI18n.ts._permissions as Record<string, string>;

	return h('div', {
		className: styles.signinRoot,
		'data-pakki-auth-confirm': phase,
	},
	phase === 'accountSelect' && h('div', { className: styles.cardBody, 'data-testid': 'auth-account-select' },
		h('div', { className: styles.consentHeader },
			h('div', { className: styles.stepAvatarBadge }, h('i', { className: 'ti ti-user', 'aria-hidden': true })),
			h('div', { className: styles.appTitle }, pakkiI18n.ts.pleaseSelectAccount),
		),
		h('div', null,
			h('div', { className: styles.accountListLabel }, pakkiI18n.ts.selectAccount),
			h('div', { className: styles.accountList, role: 'radiogroup', 'aria-label': pakkiI18n.ts.selectAccount },
				accounts.map((account) => {
					const isSelected = selectedUserId === account.id;
					return h('label', {
						key: account.id,
						className: cx(styles.accountOption, isSelected && styles.accountOptionSelected),
						'data-testid': `auth-account-${account.id}`,
					},
					h('input', {
						type: 'radio',
						name: 'accountSelector',
						value: account.id,
						checked: isSelected,
						className: styles.accountRadioInput,
						onChange: () => setSelectedUserId(account.id),
					}),
					h(PakkiAvatar, { user: account, className: styles.accountAvatar }),
					h('div', { className: styles.accountMeta },
						h('div', { className: styles.accountDisplayName }, h(PakkiUserName, { user: account })),
						h('div', { className: styles.accountAcct }, h(PakkiAcct, { user: account })),
					),
					);
				}),
				h('button', {
					type: 'button',
					className: cx('_button', styles.accountOption),
					'data-testid': 'auth-add-account',
					onClick: handleClickAdd,
				},
				h('div', { className: styles.accountAddBadge }, h('i', { className: 'ti ti-user-plus', 'aria-hidden': true })),
				h('div', { className: styles.accountMeta },
					h('div', { className: styles.accountDisplayName }, pakkiI18n.ts.addAccount),
				),
				),
			),
		),
		h('div', { className: styles.centerRow },
			h(PakkiButton, {
				rounded: true,
				gradate: true,
				disabled: !selectedAccount,
				dataTestId: 'auth-choose-account',
				onClick: handleChooseAccount,
			}, pakkiI18n.ts.continue, ' ', h('i', { className: 'ti ti-arrow-right', 'aria-hidden': true })),
		),
	),
	phase === 'consent' && selectedAccount && h('div', { className: styles.cardBody, 'data-testid': 'auth-consent' },
		h('div', { className: styles.consentHeader },
			resolvedIconUrl
				? h('img', { src: resolvedIconUrl, alt: name ?? '', className: styles.appIcon })
				: h('div', { className: styles.stepAvatarBadge }, h('i', { className: 'ti ti-apps', 'aria-hidden': true })),
			h('div', { className: styles.appTitle },
				name ? pakkiI18n.tsx._auth.shareAccess({ name }) : pakkiI18n.ts._auth.shareAccessAsk,
			),
		),
		permissions.length > 0 && h('div', { className: styles.permissionCard, 'data-testid': 'auth-permissions' },
			h('div', null, name ? pakkiI18n.tsx._auth.permission({ name }) : pakkiI18n.ts._auth.permissionAsk),
			h('ul', { className: styles.permissionList },
				permissions.map((perm) => h('li', { key: perm }, permissionDict[perm] ?? perm)),
			),
		),
		additionalConsentInfo,
		h('div', null,
			h('div', { className: styles.accountListLabel },
				h('span', null, pakkiI18n.ts._auth.scopeUser),
				h('button', {
					type: 'button',
					className: '_textButton',
					'data-testid': 'auth-switch-account',
					onClick: handleSwitchAccount,
				}, pakkiI18n.ts.switchAccount),
			),
			h('div', { className: styles.accountList },
				h('div', { className: cx(styles.accountOption, styles.accountOptionStatic) },
					h(PakkiAvatar, { user: selectedAccount, className: styles.accountAvatar }),
					h('div', { className: styles.accountMeta },
						h('div', { className: styles.accountDisplayName }, h(PakkiUserName, { user: selectedAccount })),
						h('div', { className: styles.accountAcct }, h(PakkiAcct, { user: selectedAccount })),
					),
				),
			),
		),
		h('div', { className: styles.centerRow },
			h(PakkiButton, {
				rounded: true,
				dataTestId: 'auth-reject',
				onClick: handleReject,
			}, pakkiI18n.ts.reject),
			h(PakkiButton, {
				rounded: true,
				gradate: true,
				dataTestId: 'auth-accept',
				onClick: handleAccept,
			}, pakkiI18n.ts.accept),
		),
	),
	phase === 'success' && h('div', { className: styles.cardBody, 'data-testid': 'auth-success' },
		h('div', { className: styles.consentHeader },
			h('div', { className: styles.stepAvatarBadge }, h('i', { className: 'ti ti-check', 'aria-hidden': true })),
			h('div', { className: styles.appTitle }, pakkiI18n.ts._auth.accepted),
			h('div', { className: styles.mutedText }, pakkiI18n.ts._auth.pleaseGoBack),
		),
	),
	phase === 'denied' && h('div', { className: styles.cardBody, 'data-testid': 'auth-denied' },
		h('div', { className: styles.consentHeader },
			h('div', { className: styles.stepAvatarBadge }, h('i', { className: 'ti ti-x', 'aria-hidden': true })),
			h('div', { className: styles.appTitle }, pakkiI18n.ts._auth.denied),
		),
	),
	phase === 'failed' && h('div', { className: styles.cardBody, 'data-testid': 'auth-failed' },
		h('div', { className: styles.consentHeader },
			h('div', { className: styles.stepAvatarBadge }, h('i', { className: 'ti ti-x', 'aria-hidden': true })),
			h('div', { className: styles.appTitle }, pakkiI18n.ts.somethingHappened),
		),
	),
	effectiveWaiting && h('div', { className: styles.waitingOverlay, 'data-testid': 'auth-waiting' },
		h(PakkiLoading),
	),
	addMenuAnchor != null && h(PakkiPopupMenu, {
		items: addMenuItems,
		anchorElement: addMenuAnchor,
		onClosed: () => setAddMenuAnchor(null),
	}),
	fallbackSigninOpen && h(PakkiModalWindow, {
		ref: fallbackModalRef,
		width: 440,
		height: 500,
		header: pakkiI18n.ts.login,
		onClose: () => fallbackModalRef.current?.close(),
		onClosed: () => setFallbackSigninOpen(false),
	},
	h('div', { className: styles.cardBody },
		h(PakkiSigninForm, {
			autoSet: false,
			onLogin: async (res) => {
				const user = await pakkiApi<Misskey.entities.UserDetailed>('users/show', { userId: res.id }).catch(() => null);
				const entry: PakkiAuthAccountEntry = user
					? { ...user, token: res.i }
					: buildFallbackUserFromAccount({ id: res.id, username: res.id, token: res.i });
				setExtraAccounts((prev) => [...prev.filter((x) => x.id !== entry.id), entry]);
				setSelectedUserId(entry.id);
				fallbackModalRef.current?.close();
			},
		}),
	),
	),
	);
});
