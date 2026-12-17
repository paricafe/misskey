/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useCallback, useMemo, useRef, useState } from 'react';
import * as Misskey from 'misskey-js';
import { pakkiApi } from '../../../core/api-client.js';
import { useOptionalPakkiSnapshot } from '../../../core/host-context.js';
import { copyPakkiClipboardText, pakkiI18n } from '../../../core/runtime.js';
import { useOptionalPakkiSettingsBridge } from '../../../core/settings-context.js';
import { PakkiModalWindow } from '../../../overlays/PakkiModalWindow.js';
import { pakkiAlert, pakkiToast } from '../../../overlays/PakkiOverlayHost.js';
import { h } from '../../../shell/h.js';
import { PakkiButton } from '../../../ui/PakkiButton.js';
import { PakkiInfo } from '../../../ui/PakkiInfo.js';
import { PakkiInput } from '../../../ui/PakkiInput.js';
import { PakkiSwitch } from '../../../ui/PakkiSwitch.js';
import styles from './pakki-settings-integrations.module.scss';
import type { PakkiModalWindowHandle } from '../../../overlays/PakkiModalWindow.js';

export type PakkiTokenPermission = (typeof Misskey.permissions)[number];

export type PakkiTokenGenerateModalResult = {
	name: string | null;
	permissions: string[];
	token: string;
};

export type PakkiTokenGenerateModalProps = {
	title?: string | null;
	information?: string | null;
	initialName?: string | null;
	initialPermissions?: readonly PakkiTokenPermission[] | null;
	onDone?: (result: PakkiTokenGenerateModalResult) => void;
	onClosed?: () => void;
};

const ACCOUNT_PERMISSION_TARGETS = new Set([
	'account',
	'blocks',
	'following',
	'mutes',
	'notifications',
	'user-groups',
]);

const DRIVE_AND_CHAT_PERMISSION_TARGETS = new Set([
	'drive',
	'messaging',
	'chat',
]);

const CONTENT_PERMISSION_TARGETS = new Set([
	'notes',
	'favorites',
	'reactions',
	'votes',
	'pages',
	'page-likes',
	'channels',
	'gallery',
	'gallery-likes',
	'flash',
	'flash-likes',
	'clip-favorite',
]);

function isAdminPermission(perm: string): boolean {
	return perm.startsWith('read:admin') || perm.startsWith('write:admin');
}

function getPermissionTarget(perm: string): string {
	const colonIdx = perm.indexOf(':');
	return colonIdx >= 0 ? perm.slice(colonIdx + 1) : perm;
}

function getPermissionLabel(perm: string): string {
	const table = pakkiI18n.ts._permissions as Record<string, string | undefined>;
	return table?.[perm] ?? perm;
}

type PermissionGroup = {
	id: string;
	title: string;
	items: PakkiTokenPermission[];
};

function buildStandardPermissionGroups(perms: readonly PakkiTokenPermission[]): PermissionGroup[] {
	const accountItems: PakkiTokenPermission[] = [];
	const contentItems: PakkiTokenPermission[] = [];
	const driveAndChatItems: PakkiTokenPermission[] = [];
	const otherItems: PakkiTokenPermission[] = [];

	for (const perm of perms) {
		const target = getPermissionTarget(perm);
		if (ACCOUNT_PERMISSION_TARGETS.has(target)) {
			accountItems.push(perm);
		} else if (DRIVE_AND_CHAT_PERMISSION_TARGETS.has(target)) {
			driveAndChatItems.push(perm);
		} else if (CONTENT_PERMISSION_TARGETS.has(target)) {
			contentItems.push(perm);
		} else {
			otherItems.push(perm);
		}
	}

	const groups: PermissionGroup[] = [];
	if (accountItems.length > 0) {
		groups.push({ id: 'account', title: pakkiI18n.ts.account, items: accountItems });
	}
	if (contentItems.length > 0) {
		groups.push({ id: 'content', title: pakkiI18n.ts.notes, items: contentItems });
	}
	if (driveAndChatItems.length > 0) {
		groups.push({
			id: 'driveChat',
			title: `${pakkiI18n.ts.drive} / ${pakkiI18n.ts.directMessage_short}`,
			items: driveAndChatItems,
		});
	}
	if (otherItems.length > 0) {
		groups.push({ id: 'other', title: pakkiI18n.ts.other, items: otherItems });
	}
	return groups;
}

export function PakkiTokenGenerateModal({
	title = null,
	information = null,
	initialName = null,
	initialPermissions = null,
	onDone,
	onClosed,
}: PakkiTokenGenerateModalProps) {
	const dialogRef = useRef<PakkiModalWindowHandle | null>(null);
	const settingsBridge = useOptionalPakkiSettingsBridge();
	const snapshot = useOptionalPakkiSnapshot();

	const iAmAdmin = Boolean(settingsBridge?.account.get()?.isAdmin || snapshot?.user?.isAdmin);

	const defaultPermissions = useMemo(
		() => Misskey.permissions.filter((p) => !isAdminPermission(p)),
		[],
	);
	const adminPermissions = useMemo(
		() => Misskey.permissions.filter((p) => isAdminPermission(p)),
		[],
	);

	const standardGroups = useMemo(
		() => buildStandardPermissionGroups(defaultPermissions),
		[defaultPermissions],
	);

	const [name, setName] = useState<string>(initialName ?? '');
	const [selectedMap, setSelectedMap] = useState<Record<string, boolean>>(() => {
		const next: Record<string, boolean> = {};
		const initialSet = initialPermissions ? new Set<string>(initialPermissions) : null;
		for (const p of defaultPermissions) {
			next[p] = initialSet ? initialSet.has(p) : false;
		}
		if (iAmAdmin || initialSet) {
			for (const p of adminPermissions) {
				next[p] = initialSet ? initialSet.has(p) : false;
			}
		}
		return next;
	});

	const [generating, setGenerating] = useState(false);
	const [generatedToken, setGeneratedToken] = useState<string | null>(null);

	const showAdminGroup = iAmAdmin || Boolean(initialPermissions?.some((p) => isAdminPermission(p)));

	const togglePermission = useCallback((perm: string, checked: boolean) => {
		setSelectedMap((prev) => ({
			...prev,
			[perm]: checked,
		}));
	}, []);

	const enableAll = useCallback(() => {
		setSelectedMap((prev) => {
			const next = { ...prev };
			for (const p of defaultPermissions) next[p] = true;
			if (showAdminGroup) {
				for (const p of adminPermissions) next[p] = true;
			}
			return next;
		});
	}, [adminPermissions, defaultPermissions, showAdminGroup]);

	const disableAll = useCallback(() => {
		setSelectedMap((prev) => {
			const next = { ...prev };
			for (const p of defaultPermissions) next[p] = false;
			if (showAdminGroup) {
				for (const p of adminPermissions) next[p] = false;
			}
			return next;
		});
	}, [adminPermissions, defaultPermissions, showAdminGroup]);

	const handleClose = useCallback(() => {
		dialogRef.current?.close();
	}, []);

	const handleOk = useCallback(async () => {
		if (generating || generatedToken != null) return;
		const selectedPermissions = [
			...defaultPermissions.filter((p) => Boolean(selectedMap[p])),
			...(showAdminGroup ? adminPermissions.filter((p) => Boolean(selectedMap[p])) : []),
		];
		const resolvedName = name.trim() === '' ? null : name.trim();

		setGenerating(true);
		try {
			const res = await pakkiApi<{ token: string }>('miauth/gen-token', {
				session: null,
				name: resolvedName,
				permission: selectedPermissions,
			});
			setGeneratedToken(res.token);
			onDone?.({
				name: resolvedName,
				permissions: selectedPermissions,
				token: res.token,
			});
		} catch (err: unknown) {
			void pakkiAlert({
				type: 'error',
				title: pakkiI18n.ts.error,
				text: err instanceof Error ? err.message : pakkiI18n.ts.somethingHappened,
			});
		} finally {
			setGenerating(false);
		}
	}, [adminPermissions, defaultPermissions, generatedToken, generating, name, onDone, selectedMap, showAdminGroup]);

	const handleCopyToken = useCallback(() => {
		if (!generatedToken) return;
		copyPakkiClipboardText(generatedToken);
		pakkiToast(pakkiI18n.ts.copiedToClipboard);
	}, [generatedToken]);

	return h(PakkiModalWindow, {
		ref: dialogRef,
		width: 440,
		height: 520,
		withOkButton: generatedToken == null,
		okButtonDisabled: generating,
		header: title || pakkiI18n.ts.generateAccessToken,
		onClose: handleClose,
		onClick: handleClose,
		onEsc: handleClose,
		onClosed,
		onOk: () => {
			void handleOk();
		},
	},
	generatedToken != null
		? h('div', { className: styles.modalBody, 'data-testid': 'token-generated-view' },
			h(PakkiInfo, null, pakkiI18n.ts.accessToken),
			h('div', { className: styles.tokenResultBox },
				h('code', {
					className: cxTokenCode(),
					'data-testid': 'generated-access-token',
				}, generatedToken),
				h('div', { className: styles.buttonRow },
					h(PakkiButton, {
						primary: true,
						inline: true,
						dataTestId: 'copy-generated-token',
						onClick: handleCopyToken,
					}, h('i', { className: 'ti ti-copy', 'aria-hidden': true }), ' ', pakkiI18n.ts.copy),
					h(PakkiButton, {
						inline: true,
						dataTestId: 'close-generated-token',
						onClick: handleClose,
					}, pakkiI18n.ts.done),
				),
			),
		)
		: h('div', { className: styles.modalBody },
			information && h(PakkiInfo, { warn: true }, information),
			h(PakkiInput, {
				value: name,
				label: pakkiI18n.ts.name,
				onChange: (next) => setName(String(next)),
			}),
			h('div', { className: styles.permSectionHeader }, pakkiI18n.ts.permission),
			h('div', { className: styles.buttonRow },
				h(PakkiButton, {
					inline: true,
					dataTestId: 'token-disable-all',
					onClick: disableAll,
				}, pakkiI18n.ts.disableAll),
				h(PakkiButton, {
					inline: true,
					dataTestId: 'token-enable-all',
					onClick: enableAll,
				}, pakkiI18n.ts.enableAll),
			),
			standardGroups.map((group) => h('div', {
				key: group.id,
				className: styles.permGroup,
				'data-perm-group': group.id,
			},
			h('div', { className: styles.permGroupTitle }, group.title),
			group.items.map((kind) => h(PakkiSwitch, {
				key: kind,
				checked: Boolean(selectedMap[kind]),
				onChange: (checked) => togglePermission(kind, checked),
			}, getPermissionLabel(kind))),
			)),
			showAdminGroup && h('div', {
				className: styles.adminPermissions,
				'data-perm-group': 'admin',
			},
			h('div', { className: styles.adminPermissionsHeader }, pakkiI18n.ts.adminPermission),
			adminPermissions.map((kind) => h(PakkiSwitch, {
				key: kind,
				checked: Boolean(selectedMap[kind]),
				onChange: (checked) => togglePermission(kind, checked),
			}, getPermissionLabel(kind))),
			),
		),
	);
}

function cxTokenCode(): string {
	return `_selectable ${styles.tokenCode}`;
}
