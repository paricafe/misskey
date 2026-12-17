/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useCallback, useMemo, useState } from 'react';
import { pakkiApi } from '../../../core/api-client.js';
import { useOptionalPakkiSnapshot } from '../../../core/host-context.js';
import { pakkiI18n } from '../../../core/runtime.js';
import { usePakkiAccountDetails } from '../../../core/settings-context.js';
import { selectFile } from '../../../drive/drive-launchers.js';
import { usePakkiMfmContext } from '../../../mfm/mfm-context.js';
import {
	pakkiAlert,
	pakkiApiWithDialog,
	pakkiConfirm,
	pakkiInputText,
	pakkiPopupMenu,
} from '../../../overlays/PakkiOverlayHost.js';
import { cx, h } from '../../../shell/h.js';
import { PakkiButton } from '../../../ui/PakkiButton.js';
import { PakkiFormSplit } from '../../../ui/PakkiFormPrimitives.js';
import { PakkiInput } from '../../../ui/PakkiInput.js';
import { PakkiLoading } from '../../../ui/PakkiLoading.js';
import { PakkiPageWithHeader } from '../../../ui/PakkiPageWithHeader.js';
import { PakkiSwitch } from '../../../ui/PakkiSwitch.js';
import { PakkiResult } from '../../shared/PakkiResult.js';
import { usePakkiPageMetadata } from '../../shared/route-url.js';
import { usePakkiInstanceMeta } from '../../shared/use-pakki-instance-meta.js';
import { usePakkiPaginator } from '../../shared/use-pakki-paginator.js';
import { showPakkiEmojiEditDialog, showPakkiRemoteEmojiEditDialog } from './PakkiEmojiEditDialog.js';
import { resolveProxiedEmojiUrl } from './emojis-v2-helpers.js';
import styles from './pakki-admin-content.module.scss';
import type { PakkiTab } from '../../../ui/PakkiTabs.js';
import type { PakkiPageHeaderAction } from '../../../ui/PakkiPageHeader.js';
import type { PakkiMenuItemInput } from '../../../overlays/PakkiMenu.js';
import type * as Misskey from 'misskey-js';
import type { MouseEvent as ReactMouseEvent } from 'react';

type LocalEmojiItem = Misskey.entities.EmojiDetailed & { createdAt?: string };
type RemoteEmojiItem = Misskey.entities.AdminEmojiListRemoteResponse[number] & { host: string };

export type PakkiAdminEmojisTab = 'local' | 'remote';

export type PakkiAdminEmojisPageProps = {
	initialTab?: PakkiAdminEmojisTab;
};

export function PakkiAdminEmojisPage({
	initialTab = 'local',
}: PakkiAdminEmojisPageProps) {
	const snapshot = useOptionalPakkiSnapshot();
	const account = usePakkiAccountDetails();
	const mfmCtx = usePakkiMfmContext();
	const { meta } = usePakkiInstanceMeta();

	const [tab, setTab] = useState<PakkiAdminEmojisTab>(initialTab);
	const [query, setQuery] = useState('');
	const [queryRemote, setQueryRemote] = useState('');
	const [host, setHost] = useState('');
	const [selectMode, setSelectMode] = useState(false);
	const [selectedEmojis, setSelectedEmojis] = useState<string[]>([]);

	const isAdmin = Boolean(account?.isAdmin || snapshot?.user?.isAdmin);

	const metadata = useMemo(() => ({
		title: pakkiI18n.ts.customEmojis,
		icon: 'ti ti-icons',
	}), []);
	usePakkiPageMetadata(metadata, [metadata.title]);

	const paginator = usePakkiPaginator<LocalEmojiItem>({
		endpoint: 'admin/emoji/list',
		initialLimit: 30,
		subsequentLimit: 30,
		reloadKey: query,
		params: () => ({
			query: query !== '' ? query : null,
		}),
	});

	const remotePaginator = usePakkiPaginator<RemoteEmojiItem>({
		endpoint: 'admin/emoji/list-remote',
		initialLimit: 30,
		subsequentLimit: 30,
		enabled: tab === 'remote',
		reloadKey: `${queryRemote}\0${host}`,
		params: () => ({
			query: queryRemote !== '' ? queryRemote : null,
			host: host !== '' ? host : null,
		}),
	});

	const selectAll = () => {
		if (selectedEmojis.length > 0) {
			setSelectedEmojis([]);
		} else {
			setSelectedEmojis(paginator.items.map((item) => item.id));
		}
	};

	const toggleSelect = (emoji: LocalEmojiItem) => {
		setSelectedEmojis((prev) => (
			prev.includes(emoji.id)
				? prev.filter((x) => x !== emoji.id)
				: [...prev, emoji.id]
		));
	};

	const handleAdd = useCallback(async () => {
		const res = await showPakkiEmojiEditDialog();
		if (res.created) {
			paginator.prepend({
				...res.created,
				createdAt: new Date().toISOString(),
			});
		}
	}, [paginator]);

	const handleEdit = useCallback(async (emoji: LocalEmojiItem) => {
		const res = await showPakkiEmojiEditDialog(emoji);
		if (res.updated) {
			paginator.updateItem(res.updated.id, (oldEmoji) => ({
				...oldEmoji,
				...res.updated,
			}));
		} else if (res.deleted) {
			paginator.removeItem(emoji.id);
		}
	}, [paginator]);

	const handleRemoteMenu = useCallback((emoji: RemoteEmojiItem, ev: ReactMouseEvent<HTMLElement>) => {
		const normalized = {
			id: emoji.id,
			name: emoji.name,
			host: emoji.host ?? '',
			license: emoji.license ?? null,
			url: emoji.url,
		};
		void pakkiPopupMenu([
			{ type: 'label', text: `:${emoji.name}:` },
			{
				text: pakkiI18n.ts.details,
				icon: 'ti ti-info-circle',
				action: () => {
					void showPakkiRemoteEmojiEditDialog(normalized);
				},
			},
			{
				text: pakkiI18n.ts.import,
				icon: 'ti ti-plus',
				action: () => {
					void pakkiApiWithDialog('admin/emoji/copy', { emojiId: emoji.id });
				},
			},
		], ev.currentTarget);
	}, []);

	const handleMoreMenu = useCallback((ev: ReactMouseEvent<HTMLButtonElement>) => {
		const anchor = ev.currentTarget;
		const items: PakkiMenuItemInput[] = [{
			icon: 'ti ti-download',
			text: pakkiI18n.ts.export,
			action: async () => {
				try {
					await pakkiApi('export-custom-emojis', {});
					await pakkiAlert({ type: 'info', text: pakkiI18n.ts.exportRequested });
				} catch (err) {
					await pakkiAlert({
						type: 'error',
						text: err instanceof Error ? err.message : pakkiI18n.ts.somethingHappened,
					});
				}
			},
		}];
		if (isAdmin) {
			items.push({
				icon: 'ti ti-upload',
				text: pakkiI18n.ts.import,
				action: async () => {
					const file = await selectFile({ anchorElement: anchor, multiple: false });
					if (!file) return;
					try {
						await pakkiApi('admin/emoji/import-zip', { fileId: file.id });
						await pakkiAlert({ type: 'info', text: pakkiI18n.ts.importRequested });
					} catch (err) {
						await pakkiAlert({
							type: 'error',
							text: err instanceof Error ? err.message : pakkiI18n.ts.somethingHappened,
						});
					}
				},
			});
		}
		void pakkiPopupMenu(items, anchor);
	}, [isAdmin]);

	const runBulkInput = async (
		title: string,
		endpoint: string,
		buildPayload: (result: string) => Record<string, unknown>,
		requireNonNull = false,
	) => {
		const { canceled, result } = await pakkiInputText({ title });
		if (canceled || (requireNonNull && result == null)) return;
		try {
			await pakkiApiWithDialog(endpoint, buildPayload(result ?? ''));
			await paginator.reload();
		} catch {
		}
	};

	const delBulk = async () => {
		const { canceled } = await pakkiConfirm({
			type: 'warning',
			text: pakkiI18n.ts.deleteConfirm,
		});
		if (canceled) return;
		try {
			await pakkiApiWithDialog('admin/emoji/delete-bulk', { ids: selectedEmojis });
			setSelectedEmojis([]);
			await paginator.reload();
		} catch {
		}
	};

	const headerActions = useMemo<readonly PakkiPageHeaderAction[]>(() => [
		{
			icon: 'ti ti-plus',
			text: pakkiI18n.ts.addEmoji,
			handler: () => {
				void handleAdd();
			},
		},
		{
			icon: 'ti ti-dots',
			text: pakkiI18n.ts.more,
			handler: handleMoreMenu,
		},
	], [handleAdd, handleMoreMenu]);

	const headerTabs = useMemo<readonly PakkiTab<PakkiAdminEmojisTab>[]>(() => [
		{ key: 'local', title: pakkiI18n.ts.local },
		{ key: 'remote', title: pakkiI18n.ts.remote },
	], []);

	const renderLocalTab = () => h('div', { className: '_gaps_s', 'data-pakki-emojis-tab': 'local' },
		h(PakkiInput, {
			value: query,
			type: 'search',
			debounce: true,
			autocapitalize: 'off',
			prefix: h('i', { className: 'ti ti-search', 'aria-hidden': true }),
			label: pakkiI18n.ts.search,
			onChange: (v) => setQuery(String(v ?? '')),
		}),
		h(PakkiSwitch, {
			checked: selectMode,
			label: pakkiI18n.ts._pakki.adminSelectMode,
			onChange: setSelectMode,
		}),
		selectMode && h('div', { className: styles.buttonRow },
			h(PakkiButton, { inline: true, onClick: selectAll }, pakkiI18n.ts._pakki.adminSelectAll),
			h(PakkiButton, {
				inline: true,
				onClick: () => {
					void runBulkInput(pakkiI18n.ts.category, 'admin/emoji/set-category-bulk', (category) => ({
						ids: selectedEmojis,
						category,
					}));
				},
			}, pakkiI18n.ts._pakki.adminSetCategory),
			h(PakkiButton, {
				inline: true,
				onClick: () => {
					void runBulkInput(pakkiI18n.ts.tags, 'admin/emoji/set-aliases-bulk', (res) => ({
						ids: selectedEmojis,
						aliases: res.split(' '),
					}), true);
				},
			}, pakkiI18n.ts._pakki.adminSetTag),
			h(PakkiButton, {
				inline: true,
				onClick: () => {
					void runBulkInput(pakkiI18n.ts.tags, 'admin/emoji/add-aliases-bulk', (res) => ({
						ids: selectedEmojis,
						aliases: res.split(' '),
					}), true);
				},
			}, pakkiI18n.ts._pakki.adminAddTag),
			h(PakkiButton, {
				inline: true,
				onClick: () => {
					void runBulkInput(pakkiI18n.ts.tags, 'admin/emoji/remove-aliases-bulk', (res) => ({
						ids: selectedEmojis,
						aliases: res.split(' '),
					}), true);
				},
			}, pakkiI18n.ts._pakki.adminRemoveTag),
			h(PakkiButton, {
				inline: true,
				onClick: () => {
					void runBulkInput(pakkiI18n.ts.license, 'admin/emoji/set-license-bulk', (license) => ({
						ids: selectedEmojis,
						license,
					}));
				},
			}, pakkiI18n.ts._pakki.adminSetLicense),
			h(PakkiButton, {
				inline: true,
				danger: true,
				onClick: () => {
					void delBulk();
				},
			}, pakkiI18n.ts.delete),
		),
		paginator.fetching
			? h(PakkiLoading)
			: paginator.error
				? h(PakkiResult, { type: 'error' },
					h(PakkiButton, {
						primary: true,
						rounded: true,
						inline: true,
						onClick: () => {
							void paginator.init();
						},
					}, pakkiI18n.ts.retry),
				)
				: paginator.items.length === 0
					? h(PakkiResult, { type: 'empty', text: pakkiI18n.ts.noCustomEmojis })
					: h('div', { className: '_gaps_s' },
						h('div', { className: styles.emojiGridV1 },
							paginator.items.map((emoji) => {
								const isSelected = selectedEmojis.includes(emoji.id);
								return h('button', {
									key: emoji.id,
									type: 'button',
									className: cx('_panel _button', styles.emojiCardV1, isSelected && styles.emojiCardV1Selected),
									'data-pakki-emoji-id': emoji.id,
									onClick: () => {
										if (selectMode) {
											toggleSelect(emoji);
										} else {
											void handleEdit(emoji);
										}
									},
								},
								h('img', { src: emoji.url, alt: emoji.name, className: styles.emojiImgV1 }),
								h('div', { className: styles.emojiBodyV1 },
									h('div', { className: cx('_monospace', styles.emojiNameV1) }, emoji.name),
									h('div', { className: styles.emojiSubV1 }, emoji.category ?? ''),
								),
								);
							}),
						),
						paginator.canFetchOlder && h(PakkiButton, {
							rounded: true,
							wait: paginator.moreFetching,
							onClick: () => {
								void paginator.fetchOlder();
							},
						}, pakkiI18n.ts.loadMore),
					),
	);

	const renderRemoteTab = () => h('div', { className: '_gaps_s', 'data-pakki-emojis-tab': 'remote' },
		h(PakkiFormSplit, null,
			h(PakkiInput, {
				value: queryRemote,
				type: 'search',
				debounce: true,
				autocapitalize: 'off',
				prefix: h('i', { className: 'ti ti-search', 'aria-hidden': true }),
				label: pakkiI18n.ts.search,
				onChange: (v) => setQueryRemote(String(v ?? '')),
			}),
			h(PakkiInput, {
				value: host,
				debounce: true,
				label: pakkiI18n.ts.host,
				onChange: (v) => setHost(String(v ?? '')),
			}),
		),
		remotePaginator.fetching
			? h(PakkiLoading)
			: remotePaginator.error
				? h(PakkiResult, { type: 'error' },
					h(PakkiButton, {
						primary: true,
						rounded: true,
						inline: true,
						onClick: () => {
							void remotePaginator.init();
						},
					}, pakkiI18n.ts.retry),
				)
				: remotePaginator.items.length === 0
					? h(PakkiResult, { type: 'empty', text: pakkiI18n.ts.noCustomEmojis })
					: h('div', { className: '_gaps_s' },
						h('div', { className: styles.emojiGridV1 },
							remotePaginator.items.map((emoji) => h('button', {
								key: emoji.id,
								type: 'button',
								className: cx('_panel _button', styles.emojiCardV1),
								'data-pakki-remote-emoji-id': emoji.id,
								onClick: (ev: ReactMouseEvent<HTMLButtonElement>) => handleRemoteMenu(emoji, ev),
							},
							h('img', {
								src: resolveProxiedEmojiUrl(mfmCtx, meta, emoji.url),
								alt: emoji.name,
								className: styles.emojiImgRemoteV1,
							}),
							h('div', { className: styles.emojiBodyV1 },
								h('div', { className: cx('_monospace', styles.emojiNameV1) }, emoji.name),
								h('div', { className: styles.emojiSubV1 }, emoji.host),
							),
							)),
						),
						remotePaginator.canFetchOlder && h(PakkiButton, {
							rounded: true,
							wait: remotePaginator.moreFetching,
							onClick: () => {
								void remotePaginator.fetchOlder();
							},
						}, pakkiI18n.ts.loadMore),
					),
	);

	return h(PakkiPageWithHeader, {
		metadata,
		tabs: headerTabs,
		tab,
		actions: headerActions,
		swipable: false,
		onTabChange: (next) => setTab(next === 'remote' ? 'remote' : 'local'),
	},
	h('div', {
		className: '_spacer',
		style: { ['--MI_SPACER-w' as string]: '900px' },
		'data-pakki-admin-emojis': 'v1',
	},
	tab === 'local' ? renderLocalTab() : renderRemoteTab(),
	),
	);
}
