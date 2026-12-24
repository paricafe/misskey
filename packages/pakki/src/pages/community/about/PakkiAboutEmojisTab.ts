/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { getPakkiApiRuntime, pakkiApiGet } from '../../../core/api-client.js';
import { getCustomEmojis } from '../../../runtime/session.js';
import { useOptionalPakkiSnapshot } from '../../../core/host-context.js';
import { copyPakkiClipboardText, pakkiI18n } from '../../../core/runtime.js';
import { usePakkiAccountDetails } from '../../../core/settings-context.js';
import { PakkiMfm } from '../../../mfm/PakkiMfm.js';
import { PakkiLink } from '../../../mfm/PakkiMfmLeafNodes.js';
import { usePakkiMfmContext } from '../../../mfm/mfm-context.js';
import { PakkiModalWindow } from '../../../overlays/PakkiModalWindow.js';
import { mountPakkiOverlay, pakkiPopupMenu, pakkiToast } from '../../../overlays/PakkiOverlayHost.js';
import { cx, h } from '../../../shell/h.js';
import { PakkiButton } from '../../../ui/PakkiButton.js';
import { PakkiFolder } from '../../../ui/PakkiFolder.js';
import { PakkiKeyValue } from '../../../ui/PakkiFormPrimitives.js';
import { PakkiInput } from '../../../ui/PakkiInput.js';
import { PakkiLoading } from '../../../ui/PakkiLoading.js';
import { PakkiResult } from '../../shared/PakkiResult.js';
import styles from '../pakki-community.module.scss';
import type { PakkiModalWindowHandle } from '../../../overlays/PakkiModalWindow.js';
import type { PakkiMenuItemInput } from '../../../overlays/PakkiMenu.js';
import type * as Misskey from 'misskey-js';
import type { MouseEvent as ReactMouseEvent } from 'react';

function normalizeEmojiCategory(raw: string | null | undefined): string | null {
	if (!raw || raw === 'null') return null;
	return raw;
}

function EmojiDetailModal({
	emoji,
	onClosed,
}: {
	emoji: Misskey.entities.EmojiDetailed;
	onClosed: () => void;
}) {
	const modalRef = useRef<PakkiModalWindowHandle | null>(null);

	return h(PakkiModalWindow, {
		ref: modalRef,
		header: `:${emoji.name}:`,
		onClose: () => modalRef.current?.close(),
		onClosed,
	},
	h('div', { className: '_spacer' },
		h('div', { className: styles.emojiModalWrap, 'data-pakki-emoji-detail': emoji.name },
			h('div', { className: styles.emojiModalImgBox },
				h('img', {
					src: emoji.url,
					alt: `:${emoji.name}:`,
					className: styles.emojiModalImg,
				}),
			),
			h(PakkiKeyValue, {
				keyLabel: pakkiI18n.ts.name,
				copy: `:${emoji.name}:`,
				value: emoji.name,
			}),
			h(PakkiKeyValue, {
				keyLabel: pakkiI18n.ts.tags,
				value: emoji.aliases.length === 0
					? pakkiI18n.ts.none
					: h('div', { className: styles.emojiAliases },
						emoji.aliases.map((alias) => h('span', { key: alias, className: styles.emojiAlias }, alias)),
					),
			}),
			h(PakkiKeyValue, {
				keyLabel: pakkiI18n.ts.category,
				value: emoji.category ?? pakkiI18n.ts.none,
			}),
			h(PakkiKeyValue, {
				keyLabel: pakkiI18n.ts.sensitive,
				value: emoji.isSensitive ? pakkiI18n.ts.yes : pakkiI18n.ts.no,
			}),
			h(PakkiKeyValue, {
				keyLabel: pakkiI18n.ts.localOnly,
				value: emoji.localOnly ? pakkiI18n.ts.yes : pakkiI18n.ts.no,
			}),
			h(PakkiKeyValue, {
				keyLabel: pakkiI18n.ts.license,
				value: h(PakkiMfm, { text: emoji.license ?? pakkiI18n.ts.none }),
			}),
			h(PakkiKeyValue, {
				keyLabel: pakkiI18n.ts.emojiUrl,
				copy: emoji.url,
				value: h(PakkiLink, { url: emoji.url }, emoji.url),
			}),
		),
	),
	);
}

export function PakkiAboutEmojisTab() {
	const account = usePakkiAccountDetails();
	const snapshot = useOptionalPakkiSnapshot();
	const mfmCtx = usePakkiMfmContext();

	const [emojis, setEmojis] = useState<Misskey.entities.EmojiSimple[]>([]);
	const [loading, setLoading] = useState(true);
	const [error, setError] = useState(false);
	const [query, setQuery] = useState('');

	const loadEmojis = useCallback(async () => {
		const fetchCatalog = getPakkiApiRuntime().fetchCustomEmojis;
		if (fetchCatalog) {
			const cached = getCustomEmojis();
			if (cached.length > 0) {
				setEmojis(cached);
				setLoading(false);
				setError(false);
				void fetchCatalog().then((latest) => {
					if (latest.length > 0) setEmojis(latest);
				});
				return;
			}
		}
		setLoading(true);
		setError(false);
		try {
			if (fetchCatalog) {
				const list = await fetchCatalog();
				if (list.length > 0) {
					setEmojis(list);
					return;
				}
			}
			const res = await pakkiApiGet<{ emojis: Misskey.entities.EmojiSimple[] }>('emojis', {});
			setEmojis(Array.isArray(res?.emojis) ? res.emojis : []);
		} catch {
			setError(true);
		} finally {
			setLoading(false);
		}
	}, []);

	useEffect(() => {
		void loadEmojis();
	}, [loadEmojis]);

	const isAdmin = Boolean(account?.isAdmin || snapshot?.user?.isAdmin);
	const isModerator = isAdmin || Boolean(account?.isModerator || snapshot?.user?.isModerator);
	const canManageCustomEmojis = Boolean(account && (isModerator || account.policies.canManageCustomEmojis));

	const searchResults = useMemo<Misskey.entities.EmojiSimple[] | null>(() => {
		if (!query) return null;
		const colonTokens = query.match(/:([a-z0-9_]*):/g);
		if (colonTokens) {
			return emojis.filter((emoji) => colonTokens.includes(`:${emoji.name}:`));
		}
		return emojis.filter((emoji) => emoji.name.includes(query) || emoji.aliases.includes(query));
	}, [emojis, query]);

	const categories = useMemo<Array<string | null>>(() => {
		const cats = new Set<string>();
		for (const emoji of emojis) {
			const cat = normalizeEmojiCategory(emoji.category);
			if (cat != null) cats.add(cat);
		}
		return [...Array.from(cats), null];
	}, [emojis]);

	const openEmojiMenu = useCallback((emoji: Misskey.entities.EmojiSimple, ev: ReactMouseEvent<HTMLButtonElement>) => {
		const items: PakkiMenuItemInput[] = [
			{ type: 'label', text: `:${emoji.name}:` },
			{
				text: pakkiI18n.ts.copy,
				icon: 'ti ti-copy',
				action: () => {
					copyPakkiClipboardText(`:${emoji.name}:`);
					pakkiToast(pakkiI18n.ts.copiedToClipboard);
				},
			},
			{
				text: pakkiI18n.ts.info,
				icon: 'ti ti-info-circle',
				action: async () => {
					const detailed = await pakkiApiGet<Misskey.entities.EmojiDetailed>('emoji', { name: emoji.name });
					mountPakkiOverlay((dispose) => h(EmojiDetailModal, {
						emoji: detailed,
						onClosed: dispose,
					}));
				},
			},
		];

		if (isModerator) {
			items.push({
				text: pakkiI18n.ts.edit,
				icon: 'ti ti-pencil',
				action: () => mfmCtx?.onEditEmoji?.(emoji.name),
			});
		}

		void pakkiPopupMenu(items, ev.currentTarget);
	}, [isModerator, mfmCtx]);

	const renderEmojiCard = (emoji: Misskey.entities.EmojiSimple) => h('button', {
		key: emoji.name,
		type: 'button',
		className: cx('_button', styles.emojiCard),
		'data-pakki-emoji-item': emoji.name,
		onClick: (ev: ReactMouseEvent<HTMLButtonElement>) => openEmojiMenu(emoji, ev),
	},
	h('img', {
		src: emoji.url,
		alt: `:${emoji.name}:`,
		className: styles.emojiCardImg,
		loading: 'lazy',
	}),
	h('div', { className: styles.emojiCardBody },
		h('div', { className: cx('_monospace', styles.emojiCardName) }, emoji.name),
		h('div', { className: styles.emojiCardInfo }, emoji.aliases.join(' ')),
	),
	);

	return h('div', { className: '_gaps', 'data-pakki-about-tab': 'emojis' },
		canManageCustomEmojis && h(PakkiButton, {
			primary: true,
			type: 'routerLink',
			to: '/custom-emojis-manager',
		}, pakkiI18n.ts.manageCustomEmojis),
		h(PakkiInput, {
			value: query,
			placeholder: pakkiI18n.ts.search,
			autocapitalize: 'off',
			prefix: h('i', { className: 'ti ti-search', 'aria-hidden': true }),
			onChange: (val) => setQuery(String(val)),
		}),
		loading
			? h(PakkiLoading)
			: error
				? h(PakkiResult, { type: 'error' },
					h(PakkiButton, {
						primary: true,
						rounded: true,
						inline: true,
						onClick: () => {
							void loadEmojis();
						},
					}, pakkiI18n.ts.retry),
				)
				: [
					searchResults && h(PakkiFolder, {
						key: '__search__',
						defaultOpen: true,
						label: pakkiI18n.ts.searchResult,
					},
					h('div', { className: styles.emojisGrid }, searchResults.map(renderEmojiCard)),
					),
					...categories.map((cat) => {
						const groupEmojis = emojis.filter((e) => normalizeEmojiCategory(e.category) === cat);
						return h(PakkiFolder, {
							key: cat ?? '___root___',
							defaultOpen: false,
							label: cat || pakkiI18n.ts.other,
						},
						h('div', { className: styles.emojisGrid }, groupEmojis.map(renderEmojiCard)),
						);
					}),
				],
	);
}
