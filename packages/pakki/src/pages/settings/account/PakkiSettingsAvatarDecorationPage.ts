/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useCallback, useEffect, useMemo, useState } from 'react';
import { pakkiApi } from '../../../core/api-client.js';
import { pakkiI18n } from '../../../core/runtime.js';
import { usePakkiAccountDetails, usePakkiSettingsBridge } from '../../../core/settings-context.js';
import { PakkiModalWindow } from '../../../overlays/PakkiModalWindow.js';
import { pakkiApiWithDialog, pakkiConfirm } from '../../../overlays/PakkiOverlayHost.js';
import { cx, h } from '../../../shell/h.js';
import { PakkiAvatar } from '../../../ui/PakkiAvatar.js';
import { PakkiButton } from '../../../ui/PakkiButton.js';
import { PakkiCondensedLine } from '../../../ui/PakkiCondensedLine.js';
import { PakkiFolder } from '../../../ui/PakkiFolder.js';
import { PakkiInfo } from '../../../ui/PakkiInfo.js';
import { PakkiLoading } from '../../../ui/PakkiLoading.js';
import { PakkiRange } from '../../../ui/PakkiRange.js';
import { PakkiSwitch } from '../../../ui/PakkiSwitch.js';
import { PakkiResult } from '../../shared/PakkiResult.js';
import { usePakkiPageMetadata } from '../../shared/route-url.js';
import styles from './pakki-settings-account.module.scss';
import type { PakkiAvatarDecorationItem } from '../../../ui/PakkiAvatar.js';
import type * as Misskey from 'misskey-js';

export type PakkiSettingsAvatarDecorationPageProps = {
	onNavigate?: (path: string) => void;
};

type AvatarDecorationCatalogItem = Misskey.entities.GetAvatarDecorationsResponse[number];

type EditingDecorationState = {
	decoration: AvatarDecorationCatalogItem;
	usingIndex: number | null;
	angle: number;
	flipH: boolean;
	offsetX: number;
	offsetY: number;
};

export function groupDecorationsByCategory<T extends { category?: string | null }>(
	decorations: readonly T[],
): Array<[string, T[]]> {
	const grouped = new Map<string, T[]>();
	for (const item of decorations) {
		const category = item.category ?? '';
		const bucket = grouped.get(category);
		if (bucket) {
			bucket.push(item);
		} else {
			grouped.set(category, [item]);
		}
	}
	return Array.from(grouped.entries());
}

function isDecorationLocked(
	decoration: Pick<AvatarDecorationCatalogItem, 'roleIdsThatCanBeUsedThisDecoration'>,
	roleIds: ReadonlySet<string>,
): boolean {
	if (decoration.roleIdsThatCanBeUsedThisDecoration.length === 0) return false;
	return !decoration.roleIdsThatCanBeUsedThisDecoration.some((id) => roleIds.has(id));
}

export function PakkiSettingsAvatarDecorationPage(_props: PakkiSettingsAvatarDecorationPageProps) {
	const bridge = usePakkiSettingsBridge();
	const account = usePakkiAccountDetails();

	const [loading, setLoading] = useState(true);
	const [loadError, setLoadError] = useState(false);
	const [catalog, setCatalog] = useState<AvatarDecorationCatalogItem[]>([]);
	const [reloadSeq, setReloadSeq] = useState(0);
	const [editing, setEditing] = useState<EditingDecorationState | null>(null);
	const [mutating, setMutating] = useState(false);

	const metadata = useMemo(() => ({
		title: pakkiI18n.ts.avatarDecorations,
		icon: 'ti ti-sparkles',
	}), []);
	usePakkiPageMetadata(metadata, [metadata.title]);

	useEffect(() => {
		let cancelled = false;
		setLoading(true);
		setLoadError(false);

		void pakkiApi<Misskey.entities.GetAvatarDecorationsResponse>('get-avatar-decorations')
			.then((res) => {
				if (cancelled) return;
				setCatalog(Array.isArray(res) ? res : []);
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
	}, [reloadSeq]);

	const userRoleIds = useMemo(
		() => new Set((account?.roles ?? []).map((role) => role.id)),
		[account?.roles],
	);

	const catalogById = useMemo(
		() => new Map(catalog.map((item) => [item.id, item])),
		[catalog],
	);

	const groupedDecorations = useMemo(
		() => groupDecorationsByCategory(catalog),
		[catalog],
	);

	const activeDecorations = account?.avatarDecorations ?? [];

	const livePreviewDecorations = useMemo<readonly PakkiAvatarDecorationItem[]>(() => {
		if (!editing) return activeDecorations;
		const draft: PakkiAvatarDecorationItem = {
			url: editing.decoration.url,
			angle: editing.angle,
			flipH: editing.flipH,
			offsetX: editing.offsetX,
			offsetY: editing.offsetY,
			blink: true,
		};
		const next: PakkiAvatarDecorationItem[] = activeDecorations.map((item) => ({ ...item }));
		if (editing.usingIndex != null) {
			next[editing.usingIndex] = draft;
		} else {
			next.push(draft);
		}
		return next;
	}, [activeDecorations, editing]);

	const openEditor = useCallback((decoration: AvatarDecorationCatalogItem, usingIndex: number | null) => {
		const existing = usingIndex != null ? activeDecorations[usingIndex] : undefined;
		setEditing({
			decoration,
			usingIndex,
			angle: existing?.angle ?? 0,
			flipH: existing?.flipH ?? false,
			offsetX: existing?.offsetX ?? 0,
			offsetY: existing?.offsetY ?? 0,
		});
	}, [activeDecorations]);

	const commitDecorations = useCallback(async (
		nextList: Misskey.entities.MeDetailed['avatarDecorations'],
	) => {
		if (mutating) return;
		setMutating(true);
		try {
			const res = await pakkiApiWithDialog<Misskey.entities.MeDetailed>('i/update', {
				avatarDecorations: nextList,
			});
			bridge.account.updateLocally({
				avatarDecorations: res?.avatarDecorations ?? nextList,
			});
			setEditing(null);
		} catch {
		} finally {
			setMutating(false);
		}
	}, [bridge, mutating]);

	const handleAttach = useCallback(() => {
		if (!editing || !account) return;
		const next = [
			...account.avatarDecorations,
			{
				id: editing.decoration.id,
				url: editing.decoration.url,
				angle: editing.angle,
				flipH: editing.flipH,
				offsetX: editing.offsetX,
				offsetY: editing.offsetY,
			},
		];
		void commitDecorations(next);
	}, [account, commitDecorations, editing]);

	const handleUpdate = useCallback(() => {
		if (!editing || editing.usingIndex == null || !account) return;
		const next = account.avatarDecorations.slice();
		next[editing.usingIndex] = {
			id: editing.decoration.id,
			url: editing.decoration.url,
			angle: editing.angle,
			flipH: editing.flipH,
			offsetX: editing.offsetX,
			offsetY: editing.offsetY,
		};
		void commitDecorations(next);
	}, [account, commitDecorations, editing]);

	const handleDetach = useCallback(() => {
		if (!editing || editing.usingIndex == null || !account) return;
		const next = account.avatarDecorations.slice();
		next.splice(editing.usingIndex, 1);
		void commitDecorations(next);
	}, [account, commitDecorations, editing]);

	const handleDetachAll = useCallback(async () => {
		const { canceled } = await pakkiConfirm({
			type: 'warning',
			text: pakkiI18n.ts.areYouSure,
		});
		if (canceled) return;
		await commitDecorations([]);
	}, [commitDecorations]);

	if (!account) {
		return h(PakkiResult, { type: 'empty', text: pakkiI18n.ts.signinRequired });
	}

	if (loading) {
		return h(PakkiLoading);
	}

	if (loadError) {
		return h(PakkiResult, { type: 'error' },
			h(PakkiButton, {
				primary: true,
				rounded: true,
				inline: true,
				onClick: () => setReloadSeq((n) => n + 1),
			}, pakkiI18n.ts.retry),
		);
	}

	const limit = account.policies?.avatarDecorationLimit ?? 0;
	const remaining = Math.max(0, limit - activeDecorations.length);
	const exceeded = limit - activeDecorations.length <= 0;
	const editingLocked = editing ? isDecorationLocked(editing.decoration, userRoleIds) : false;

	return h('div', { className: styles.pageRoot, 'data-pakki-settings-page': 'avatar-decoration' },
		h(PakkiInfo, null,
			h('span', { className: styles.tabularNums },
				`${pakkiI18n.tsx._profile.avatarDecorationMax({ max: limit })} (${pakkiI18n.tsx.remainingN({ n: remaining })})`,
			),
		),
		h('div', { className: styles.decoPreviewBox },
			h(PakkiAvatar, {
				className: styles.decoPreviewAvatar,
				user: account,
				decorations: livePreviewDecorations,
				forceShowDecoration: true,
			}),
		),
		activeDecorations.length > 0 && h('div', { className: styles.decoCurrentPanel },
			h('div', { className: styles.decoCurrentHeader },
				h('div', { className: styles.decoSectionTitle }, pakkiI18n.ts.inUse),
				h(PakkiButton, {
					danger: true,
					small: true,
					rounded: true,
					disabled: mutating,
					dataTestId: 'avatar-deco-detach-all',
					onClick: () => {
						void handleDetachAll();
					},
				}, pakkiI18n.ts.detachAll),
			),
			h('div', { className: styles.decoGrid },
				activeDecorations.map((item, idx) => {
					const matched = catalogById.get(item.id) ?? {
						id: item.id,
						url: item.url,
						name: '?',
						description: '',
						roleIdsThatCanBeUsedThisDecoration: [],
					};
					return h('button', {
						key: `${item.id}-${idx}`,
						type: 'button',
						className: cx('_button', styles.decoCard, styles.decoCardActive),
						'data-pakki-active-deco-index': String(idx),
						onClick: () => openEditor(matched, idx),
					},
					h('div', { className: styles.decoCardName },
						h(PakkiCondensedLine, { minScale: 0.5 }, matched.name),
					),
					h(PakkiAvatar, {
						className: styles.decoCardAvatar,
						user: account,
						decorations: [{
							url: matched.url,
							angle: item.angle,
							flipH: item.flipH,
							offsetX: item.offsetX,
							offsetY: item.offsetY,
						}],
						forceShowDecoration: true,
					}),
					);
				}),
			),
		),
		groupedDecorations.map(([category, items]) => h(PakkiFolder, {
			key: category || '__other__',
			defaultOpen: true,
			label: category || pakkiI18n.ts.other,
		},
		h('div', { className: styles.decoGrid },
			items.map((item) => {
				const locked = isDecorationLocked(item, userRoleIds);
				return h('button', {
					key: item.id,
					type: 'button',
					className: cx('_button', styles.decoCard),
					'data-pakki-deco-id': item.id,
					onClick: () => openEditor(item, null),
				},
				h('div', { className: styles.decoCardName },
					h(PakkiCondensedLine, { minScale: 0.5 }, item.name),
				),
				h(PakkiAvatar, {
					className: styles.decoCardAvatar,
					user: account,
					decorations: [{ url: item.url }],
					forceShowDecoration: true,
				}),
				locked && h('i', { className: cx('ti ti-lock', styles.decoCardLock), 'aria-hidden': true }),
				);
			}),
		),
		)),
		editing && h(PakkiModalWindow, {
			width: 400,
			height: 470,
			header: pakkiI18n.ts.avatarDecorations,
			onClose: () => setEditing(null),
			onEsc: () => setEditing(null),
			onClick: () => setEditing(null),
			footer: h('div', { className: styles.buttonRowCenter },
				editing.usingIndex != null
					? [
						h(PakkiButton, {
							key: 'update',
							primary: true,
							rounded: true,
							wait: mutating,
							dataTestId: 'avatar-deco-update',
							onClick: handleUpdate,
						}, h('i', { className: 'ti ti-check', 'aria-hidden': true }), ' ', pakkiI18n.ts.update),
						h(PakkiButton, {
							key: 'detach',
							rounded: true,
							wait: mutating,
							dataTestId: 'avatar-deco-detach',
							onClick: handleDetach,
						}, h('i', { className: 'ti ti-x', 'aria-hidden': true }), ' ', pakkiI18n.ts.detach),
					]
					: h(PakkiButton, {
						primary: true,
						rounded: true,
						wait: mutating,
						disabled: exceeded || editingLocked,
						dataTestId: 'avatar-deco-attach',
						onClick: handleAttach,
					}, h('i', { className: 'ti ti-check', 'aria-hidden': true }), ' ', pakkiI18n.ts.attach),
			),
		},
		h('div', { className: styles.decoModalBody },
			h('div', { className: styles.decoModalPreview },
				h('div', { className: styles.decoCardName }, editing.decoration.name),
				h(PakkiAvatar, {
					className: styles.decoModalAvatar,
					user: account,
					decorations: livePreviewDecorations,
					forceShowDecoration: true,
				}),
			),
			h(PakkiRange, {
				value: editing.angle,
				min: -0.5,
				max: 0.5,
				step: 0.025,
				continuousUpdate: true,
				label: pakkiI18n.ts.angle,
				textConverter: (v) => `${Math.floor(v * 360)}°`,
				onChange: (next) => setEditing((prev) => (prev ? { ...prev, angle: next } : null)),
			}),
			h(PakkiRange, {
				value: editing.offsetX,
				min: -0.25,
				max: 0.25,
				step: 0.025,
				continuousUpdate: true,
				label: pakkiI18n.tsx._pakki.axisPosition({ axis: 'X' }),
				textConverter: (v) => `${Math.floor(v * 100)}%`,
				onChange: (next) => setEditing((prev) => (prev ? { ...prev, offsetX: next } : null)),
			}),
			h(PakkiRange, {
				value: editing.offsetY,
				min: -0.25,
				max: 0.25,
				step: 0.025,
				continuousUpdate: true,
				label: pakkiI18n.tsx._pakki.axisPosition({ axis: 'Y' }),
				textConverter: (v) => `${Math.floor(v * 100)}%`,
				onChange: (next) => setEditing((prev) => (prev ? { ...prev, offsetY: next } : null)),
			}),
			h(PakkiSwitch, {
				checked: editing.flipH,
				label: pakkiI18n.ts.flip,
				onChange: (next) => setEditing((prev) => (prev ? { ...prev, flipH: next } : null)),
			}),
		),
		),
	);
}
