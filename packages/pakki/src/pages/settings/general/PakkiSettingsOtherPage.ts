/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useCallback, useEffect, useMemo, useState } from 'react';
import { h } from '../../../shell/h.js';
import { pakkiI18n } from '../../../core/runtime.js';
import {
	useOptionalPakkiSettingsBridge,
	usePakkiAccountDetails,
	usePakkiPref,
	usePakkiStoreValue,
} from '../../../core/settings-context.js';
import {
	pakkiAlert,
	pakkiApiWithDialog,
	pakkiConfirm,
	pakkiInputText,
	pakkiPromiseDialog,
	pakkiSuccess,
	pakkiToast,
} from '../../../overlays/PakkiOverlayHost.js';
import {
	PakkiButton,
	PakkiFolder,
	PakkiFormSection,
	PakkiFormSlot,
	PakkiInfo,
	PakkiInput,
	PakkiKeyValue,
	PakkiRolePreview,
	PakkiSelect,
	PakkiSwitch,
} from '../../../ui/index.js';
import type { PakkiSelectItem } from '../../../ui/index.js';
import { PakkiSearchMarker } from '../shell/PakkiSearchMarker.js';
import styles from './pakki-settings-general.module.scss';

export type PakkiSettingsMigrationSectionProps = {
	title?: string;
};

type EmojiIndexLang = 'en-US' | 'ja-JP' | 'ja-JP_hira';

const EMOJI_INDEX_LANGS: readonly { lang: EmojiIndexLang; label: string }[] = [
	{ lang: 'ja-JP', label: '日本語' },
	{ lang: 'ja-JP_hira', label: '日本語 (ひらがな)' },
	{ lang: 'en-US', label: 'English' },
];

export function PakkiSettingsMigrationSection({
	title,
}: PakkiSettingsMigrationSectionProps) {
	const account = usePakkiAccountDetails();
	const [moveTarget, setMoveTarget] = useState('');
	const [aliasDraft, setAliasDraft] = useState('');
	const [aliases, setAliases] = useState<string[]>(() =>
		Array.isArray(account?.alsoKnownAs) ? [...account.alsoKnownAs] : [],
	);

	useEffect(() => {
		if (Array.isArray(account?.alsoKnownAs)) {
			setAliases([...account.alsoKnownAs]);
		}
	}, [account?.alsoKnownAs]);

	const handleSaveAliases = useCallback(async (nextAliases: string[]) => {
		const confirmed = await pakkiConfirm({
			type: 'question',
			text: pakkiI18n.ts.saveConfirm,
		});
		if (confirmed.canceled) return false;
		await pakkiApiWithDialog('i/update', {
			alsoKnownAs: nextAliases,
		});
		setAliases(nextAliases);
		pakkiSuccess();
		return true;
	}, []);

	const handleAddAlias = useCallback(async () => {
		const trimmed = aliasDraft.trim();
		if (!trimmed || aliases.includes(trimmed)) return;
		const nextAliases = [...aliases, trimmed];
		const ok = await handleSaveAliases(nextAliases);
		if (ok) setAliasDraft('');
	}, [aliasDraft, aliases, handleSaveAliases]);

	const handlePromptAlias = useCallback(async () => {
		const res = await pakkiInputText({
			title: pakkiI18n.ts._accountMigration.moveFromSub,
			text: '@user@example.com',
			default: '',
		});
		if (res.canceled) return;
		const trimmed = (res.result ?? '').trim();
		if (!trimmed || aliases.includes(trimmed)) return;
		await handleSaveAliases([...aliases, trimmed]);
	}, [aliases, handleSaveAliases]);

	const handleRemoveAlias = useCallback(
		async (target: string) => {
			const confirmed = await pakkiConfirm({
				type: 'warning',
				text: pakkiI18n.tsx.deleteAreYouSure({ x: target }),
			});
			if (confirmed.canceled) return;
			const nextAliases = aliases.filter((item) => item !== target);
			await pakkiApiWithDialog('i/update', {
				alsoKnownAs: nextAliases,
			});
			setAliases(nextAliases);
			pakkiSuccess();
		},
		[aliases],
	);

	const handleMoveAccount = useCallback(async () => {
		const target = moveTarget.trim();
		if (!target) {
			await pakkiAlert({
				type: 'warning',
				text: pakkiI18n.ts._accountMigration.moveAccountDescription,
			});
			return;
		}
		const confirmed = await pakkiConfirm({
			type: 'warning',
			title: pakkiI18n.ts._accountMigration.moveTo,
			text: pakkiI18n.tsx._accountMigration.migrationConfirm({ account: target }),
		});
		if (confirmed.canceled) return;
		await pakkiApiWithDialog('i/move', {
			moveToAccount: target,
		});
		setMoveTarget('');
		pakkiSuccess();
	}, [moveTarget]);

	return h(
		'div',
		{ className: styles.sectionContent, 'data-pakki-section': 'migration' },
		h(
			PakkiSearchMarker,
			{ keywords: ['migration', 'alsoKnownAs', 'aliases', 'move'] },
			h(
				PakkiFormSection,
				{ label: title ?? pakkiI18n.ts.accountMigration },
				h(
					'div',
					{ className: styles.sectionContent },
					h(PakkiInfo, null, pakkiI18n.ts._accountMigration.moveFromDescription),
					h(
						PakkiFormSlot,
						{ label: pakkiI18n.ts._accountMigration.moveFromSub },
						h(
							'div',
							{ className: styles.sectionContent },
							aliases.length === 0
								? h('p', { className: styles.mutedText }, pakkiI18n.ts.none)
								: h(
										'div',
										{ className: styles.aliasList },
										aliases.map((alias) =>
											h(
												'div',
												{
													key: alias,
													className: styles.aliasItem,
													'data-pakki-alias': alias,
												},
												h('span', null, alias),
												h(
													PakkiButton,
													{
														danger: true,
														ariaLabel: `${pakkiI18n.ts.remove} ${alias}`,
														onClick: () => {
															void handleRemoveAlias(alias);
														},
													},
													h('i', { className: 'ti ti-trash', 'aria-hidden': 'true' }),
													' ',
													pakkiI18n.ts.remove,
												),
											),
										),
									),
							h(PakkiInput, {
								value: aliasDraft,
								placeholder: '@user@example.com',
								onChange: (next) => setAliasDraft(String(next ?? '')),
							}),
							h(
								'div',
								{ className: styles.rowActions },
								h(
									PakkiButton,
									{
										primary: true,
										disabled: !aliasDraft.trim(),
										onClick: () => {
											void handleAddAlias();
										},
									},
									h('i', { className: 'ti ti-plus', 'aria-hidden': 'true' }),
									' ',
									pakkiI18n.ts.add,
								),
								h(
									PakkiButton,
									{
										onClick: () => {
											void handlePromptAlias();
										},
									},
									h('i', { className: 'ti ti-edit', 'aria-hidden': 'true' }),
									' ',
									pakkiI18n.ts._accountMigration.moveFrom,
								),
							),
						),
					),
					h('div', { role: 'separator', className: styles.divider }),
					h(
						PakkiInfo,
						{ warn: true },
						pakkiI18n.ts._accountMigration.moveCannotBeUndone,
					),
					account?.movedTo
						? h(PakkiKeyValue, {
								keyLabel: pakkiI18n.ts._accountMigration.movedTo,
								value: account.movedTo,
							})
						: null,
					h(PakkiInput, {
						value: moveTarget,
						label: pakkiI18n.ts._accountMigration.moveToLabel,
						placeholder: '@new_account@example.com',
						onChange: (next) => setMoveTarget(String(next ?? '')),
					}),
					h(
						'div',
						{ className: styles.rowActions },
						h(
							PakkiButton,
							{
								danger: true,
								onClick: () => {
									void handleMoveAccount();
								},
							},
							h('i', { className: 'ti ti-transfer', 'aria-hidden': 'true' }),
							' ',
							pakkiI18n.ts._accountMigration.startMigration,
						),
					),
				),
			),
		),
	);
}

export function PakkiSettingsOtherPage() {
	const bridge = useOptionalPakkiSettingsBridge();
	const account = usePakkiAccountDetails();

	const [lang, setLang] = usePakkiStoreValue<string>('lang', 'ja-JP');
	const [devMode, setDevMode] = usePakkiPref<boolean>('devMode', false);
	const [safeMode, setSafeMode] = usePakkiStoreValue<boolean>('safeMode', false);
	const [additionalIndexes] = usePakkiStoreValue<Record<string, unknown>>(
		'additionalUnicodeEmojiIndexes',
		{},
	);

	const [stackingRouterView, setStackingRouterView] = usePakkiPref<boolean>(
		'experimental.stackingRouterView',
		false,
	);
	const [enableFolderPageView, setEnableFolderPageView] = usePakkiPref<boolean>(
		'experimental.enableFolderPageView',
		false,
	);
	const [enableHapticFeedback, setEnableHapticFeedback] = usePakkiPref<boolean>(
		'experimental.enableHapticFeedback',
		false,
	);
	const [enableWebTranslatorApi, setEnableWebTranslatorApi] = usePakkiPref<boolean>(
		'experimental.enableWebTranslatorApi',
		false,
	);

	const [persisted, setPersisted] = useState<boolean | null>(null);

	useEffect(() => {
		let cancelled = false;
		const getPersisted = bridge?.storagePersistence.getPersisted;
		if (!getPersisted) return undefined;
		void getPersisted().then((res) => {
			if (!cancelled) setPersisted(Boolean(res));
		});
		return () => {
			cancelled = true;
		};
	}, [bridge]);

	const langItems: PakkiSelectItem<string>[] = useMemo(() => {
		const list = bridge?.langs ?? [];
		if (list.length === 0) {
			return [
				{ label: '日本語', value: 'ja-JP' },
				{ label: 'English', value: 'en-US' },
			];
		}
		return list.map(([code, name]) => ({
			label: name,
			value: code,
		}));
	}, [bridge?.langs]);

	const handleChangeLang = useCallback(
		async (nextLang: string) => {
			await setLang(nextLang);
			const confirmed = await pakkiConfirm({
				type: 'info',
				text: pakkiI18n.ts.reloadToApplySetting,
			});
			if (!confirmed.canceled && bridge?.unisonReload) {
				bridge.unisonReload();
			}
		},
		[bridge, setLang],
	);

	const handleRequestPersistence = useCallback(async () => {
		const enable = bridge?.storagePersistence.enable;
		if (!enable) return;
		const granted = await enable();
		setPersisted(Boolean(granted));
		if (granted) {
			pakkiSuccess();
		} else {
			await pakkiAlert({
				type: 'warning',
				text: pakkiI18n.ts.somethingHappened,
			});
		}
	}, [bridge]);

	const handleDownloadEmojiIndex = useCallback(
		async (indexLang: EmojiIndexLang) => {
			if (!bridge?.downloadEmojiIndex) return;
			await pakkiPromiseDialog(bridge.downloadEmojiIndex(indexLang));
			pakkiSuccess();
		},
		[bridge],
	);

	const handleRemoveEmojiIndex = useCallback(
		async (indexLang: EmojiIndexLang) => {
			if (!bridge?.removeEmojiIndex) return;
			await bridge.removeEmojiIndex(indexLang);
			pakkiToast(pakkiI18n.ts.done);
		},
		[bridge],
	);

	const handleResetTips = useCallback(async () => {
		if (!bridge) return;
		const confirmed = await pakkiConfirm({
			type: 'question',
			text: pakkiI18n.ts.resetAreYouSure,
		});
		if (confirmed.canceled) return;
		bridge.resetAllTips();
		pakkiSuccess();
	}, [bridge]);

	const handleHideTips = useCallback(async () => {
		if (!bridge) return;
		const confirmed = await pakkiConfirm({
			type: 'question',
			text: pakkiI18n.ts.areYouSure,
		});
		if (confirmed.canceled) return;
		bridge.hideAllTips();
		pakkiSuccess();
	}, [bridge]);

	const handleReload = useCallback(() => {
		if (bridge?.unisonReload) {
			bridge.unisonReload();
		} else {
			window.location.reload();
		}
	}, [bridge]);

	const handleSignout = useCallback(async () => {
		const confirmed = await pakkiConfirm({
			type: 'warning',
			text: pakkiI18n.ts.logoutConfirm,
		});
		if (confirmed.canceled) return;
		if (bridge?.signout) {
			await bridge.signout();
		}
	}, [bridge]);

	const accountId = account?.id ?? '';
	const username = account?.username ?? '';
	const roles = account?.roles ?? [];

	return h(
		'div',
		{ className: styles.pageStack, 'data-pakki-page': 'other' },
		h(
			PakkiSearchMarker,
			{ keywords: ['lang', 'language', 'emojiDictionary'] },
			h(
				PakkiFormSection,
				{ label: pakkiI18n.ts.language },
				h(
					'div',
					{ className: styles.sectionContent },
					h(PakkiSelect<string>, {
						label: pakkiI18n.ts.uiLanguage,
						value: lang || 'ja-JP',
						items: langItems,
						onChange: (next) => {
							void handleChangeLang(next);
						},
					}),
					bridge
						? h(
								PakkiFormSlot,
								{ label: pakkiI18n.ts.additionalEmojiDictionary },
								h(
									'div',
									{ className: styles.rowActions },
									EMOJI_INDEX_LANGS.map(({ lang: indexLang, label }) => {
										const installed = Boolean(additionalIndexes?.[indexLang]);
										return installed
											? h(
													PakkiButton,
													{
														key: indexLang,
														danger: true,
														onClick: () => {
															void handleRemoveEmojiIndex(indexLang);
														},
													},
													h('i', { className: 'ti ti-trash', 'aria-hidden': 'true' }),
													' ',
													`${pakkiI18n.ts.remove} (${label})`,
												)
											: h(
													PakkiButton,
													{
														key: indexLang,
														onClick: () => {
															void handleDownloadEmojiIndex(indexLang);
														},
													},
													h('i', { className: 'ti ti-download', 'aria-hidden': 'true' }),
													' ',
													label,
												);
									}),
								),
							)
						: null,
				),
			),
		),
		accountId || username
			? h(
					PakkiFormSection,
					{ label: pakkiI18n.ts.accountInfo },
					h(
						'div',
						{ className: styles.sectionContent },
						username
							? h(PakkiKeyValue, {
									keyLabel: pakkiI18n.ts.username,
									value: `@${username}`,
								})
							: null,
						accountId
							? h(PakkiKeyValue, {
									keyLabel: 'ID',
									value: accountId,
									copy: accountId,
								})
							: null,
						roles.length > 0
							? h(
									PakkiFormSlot,
									{ label: pakkiI18n.ts.rolesAssignedToMe },
									h(
										'div',
										{ className: styles.rolesGrid },
										roles.map((role) =>
											h(PakkiRolePreview, {
												key: role.id,
												role,
											}),
										),
									),
								)
							: null,
					),
				)
			: null,
		h(PakkiSettingsMigrationSection),
		h(
			PakkiSearchMarker,
			{ keywords: ['devMode', 'safeMode', 'storage', 'tips', 'reload', 'signout'] },
			h(
				PakkiFormSection,
				{ label: pakkiI18n.ts.other },
				h(
					'div',
					{ className: styles.sectionContent },
					h(
						PakkiSwitch,
						{
							checked: Boolean(devMode),
							onChange: setDevMode,
						},
						pakkiI18n.ts.devMode,
					),
					h(
						PakkiSwitch,
						{
							checked: Boolean(safeMode || bridge?.isSafeMode),
							onChange: (next) => {
								void setSafeMode(next);
							},
						},
						'Safe Mode',
					),
					bridge?.storagePersistence.supported
						? h(
								PakkiFormSlot,
								{ label: pakkiI18n.ts._settings.settingsPersistence_title },
								h(
									'div',
									{ className: styles.rowActions },
									h(
										PakkiInfo,
										null,
										persisted ? pakkiI18n.ts.enabled : pakkiI18n.ts.disabled,
									),
									!persisted
										? h(
												PakkiButton,
												{
													primary: true,
													onClick: () => {
														void handleRequestPersistence();
													},
												},
												pakkiI18n.ts.enable,
											)
										: null,
								),
							)
						: null,
					bridge
						? h(
								PakkiFormSlot,
								null,
								h(
									'div',
									{ className: styles.rowActions },
									h(
										PakkiButton,
										{
											onClick: () => {
												void handleResetTips();
											},
										},
										h('i', { className: 'ti ti-bulb', 'aria-hidden': 'true' }),
										' ',
										pakkiI18n.ts.redisplayAllTips,
									),
									h(
										PakkiButton,
										{
											onClick: () => {
												void handleHideTips();
											},
										},
										h('i', { className: 'ti ti-bulb-off', 'aria-hidden': 'true' }),
										' ',
										pakkiI18n.ts.hideAllTips,
									),
								),
							)
						: null,
					h(
						PakkiFolder,
						{ label: pakkiI18n.ts.experimentalFeatures, defaultOpen: false },
						h(
							'div',
							{ className: styles.sectionContent },
							h(
								PakkiSwitch,
								{
									checked: Boolean(stackingRouterView),
									onChange: setStackingRouterView,
								},
								'Enable stacking router view',
							),
							h(
								PakkiSwitch,
								{
									checked: Boolean(enableFolderPageView),
									onChange: setEnableFolderPageView,
								},
								'Enable folder page view',
							),
							h(
								PakkiSwitch,
								{
									checked: Boolean(enableHapticFeedback),
									onChange: setEnableHapticFeedback,
								},
								'Enable haptic feedback',
							),
							h(
								PakkiSwitch,
								{
									checked: Boolean(enableWebTranslatorApi),
									onChange: setEnableWebTranslatorApi,
								},
								'Enable in-browser translator API',
							),
						),
					),
					h('div', { role: 'separator', className: styles.divider }),
					h(
						'div',
						{ className: styles.rowActions },
						h(
							PakkiButton,
							{
								onClick: handleReload,
							},
							h('i', { className: 'ti ti-refresh', 'aria-hidden': 'true' }),
							' ',
							pakkiI18n.ts.reload,
						),
						h(
							PakkiButton,
							{
								danger: true,
								onClick: () => {
									void handleSignout();
								},
							},
							h('i', { className: 'ti ti-logout', 'aria-hidden': 'true' }),
							' ',
							pakkiI18n.ts.logout,
						),
					),
				),
			),
		),
	);
}
