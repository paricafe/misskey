/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import {
	createContext,
	createElement,
	useCallback,
	useContext,
	useEffect,
	useMemo,
	useRef,
	useState,
} from 'react';
import { pakkiI18n } from '../../../core/runtime.js';
import { cx, h } from '../../../shell/h.js';
import styles from './pakki-settings-shell.module.scss';
import type { PakkiSettingsSearchIndexItem } from '../../../core/settings-context.js';
import type { CSSProperties, ReactNode } from 'react';

const EXTRA_REMOVED_SETTINGS_PATHS = new Set([
	'/settings/sounds',
	'/settings/statusbar',
	'/settings/deck',
	'/settings/plugin',
	'/settings/plugin/install',
	'/settings/theme/install',
	'/settings/theme/manage',
]);

const SUBROUTE_ACTIVE_PARENT: Record<string, string> = {
	'/settings/accounts': '/settings/profile',
	'/settings/avatar-decoration': '/settings/profile',
	'/settings/navbar': '/settings/preferences',
	'/settings/custom-css': '/settings/preferences',
	'/settings/apps': '/settings/connect',
	'/settings/webhook/new': '/settings/connect',
	'/settings/drive/cleaner': '/settings/drive',
};

export function parseActivePath(rawPath: string): { pathname: string; hashId: string | null } {
	const hashIdx = rawPath.indexOf('#');
	const hashPart = hashIdx >= 0 ? rawPath.slice(hashIdx + 1) : '';
	const withoutHash = hashIdx >= 0 ? rawPath.slice(0, hashIdx) : rawPath;
	const queryIdx = withoutHash.indexOf('?');
	const rawPathname = queryIdx >= 0 ? withoutHash.slice(0, queryIdx) : withoutHash;
	const trimmed = rawPathname.length > 1 ? rawPathname.replace(/\/+$/, '') : rawPathname;
	return {
		pathname: trimmed || '/settings',
		hashId: hashPart !== '' ? hashPart : null,
	};
}

export function isRemovedSettingsPath(path: string | undefined): boolean {
	if (!path) return false;
	const { pathname } = parseActivePath(path);
	return EXTRA_REMOVED_SETTINGS_PATHS.has(pathname);
}

export function isNavItemActive(itemTo: string, activePathname: string): boolean {
	if (activePathname === itemTo) return true;
	if (SUBROUTE_ACTIVE_PARENT[activePathname] === itemTo) return true;
	if (activePathname.startsWith('/settings/webhook/edit/') && itemTo === '/settings/connect') {
		return true;
	}
	return false;
}

function katakanaToHiragana(text: string): string {
	let out = '';
	for (const ch of text) {
		const code = ch.charCodeAt(0);
		out += code >= 0x30a1 && code <= 0x30f6
			? String.fromCharCode(code - 0x60)
			: ch;
	}
	return out;
}

export function normalizeSearchQuery(raw: string): string {
	return katakanaToHiragana(raw.normalize('NFKC').toLowerCase().trim())
		.replace(/[\u2010-\u2015\u2212\u30fc\uff0d\uff70]/g, '-');
}

export function matchesSearchText(base: string, query: string): boolean {
	if (!query) return false;
	if (base.includes(query)) return true;
	const normQuery = normalizeSearchQuery(query);
	if (!normQuery) return false;
	return normalizeSearchQuery(base).includes(normQuery);
}

export function resolveRouteFallbackTitle(pathname: string): { title: string; icon: string } {
	switch (pathname) {
		case '/settings/profile':
		case '/settings/accounts':
			return { title: pakkiI18n.ts.profile, icon: 'ti ti-user' };
		case '/settings/privacy':
			return { title: pakkiI18n.ts.privacy, icon: 'ti ti-lock-open' };
		case '/settings/notifications':
			return { title: pakkiI18n.ts.notifications, icon: 'ti ti-bell' };
		case '/settings/email':
			return { title: pakkiI18n.ts.email, icon: 'ti ti-mail' };
		case '/settings/security':
			return { title: pakkiI18n.ts.security, icon: 'ti ti-lock' };
		case '/settings/preferences':
			return { title: pakkiI18n.ts.preferences, icon: 'ti ti-adjustments' };
		case '/settings/theme':
			return { title: pakkiI18n.ts.theme, icon: 'ti ti-palette' };
		case '/settings/pari':
			return { title: 'Pari Plus!', icon: 'ti ti-plus' };
		case '/settings/emoji-palette':
			return { title: pakkiI18n.ts.emojiPalette, icon: 'ti ti-mood-happy' };
		case '/settings/navbar':
			return { title: pakkiI18n.ts.navbar, icon: 'ti ti-list' };
		case '/settings/custom-css':
			return { title: pakkiI18n.ts.customCss, icon: 'ti ti-code' };
		case '/settings/drive':
		case '/settings/drive/cleaner':
			return { title: pakkiI18n.ts.drive, icon: 'ti ti-cloud' };
		case '/settings/mute-block':
			return { title: pakkiI18n.ts.muteAndBlock, icon: 'ti ti-ban' };
		case '/settings/connect':
		case '/settings/apps':
			return { title: pakkiI18n.ts._settings.serviceConnection, icon: 'ti ti-link' };
		case '/settings/account-data':
			return { title: pakkiI18n.ts._settings.accountData, icon: 'ti ti-package' };
		case '/settings/profiles':
			return { title: pakkiI18n.ts._preferencesProfile.manageProfiles, icon: 'ti ti-settings-cog' };
		case '/settings/other':
			return { title: pakkiI18n.ts.other, icon: 'ti ti-dots' };
		default:
			return { title: pakkiI18n.ts.settings, icon: 'ti ti-settings' };
	}
}

export type PakkiSearchMarkerContextValue = {
	targetId: string | null;
	targetItem: PakkiSettingsSearchIndexItem | null;
	indexById: ReadonlyMap<string, PakkiSettingsSearchIndexItem>;
};

const PakkiSearchMarkerContext = createContext<PakkiSearchMarkerContextValue | null>(null);

export function PakkiSearchMarkerProvider({
	targetId,
	searchIndex,
	children,
}: {
	targetId: string | null;
	searchIndex?: readonly PakkiSettingsSearchIndexItem[];
	children?: ReactNode;
}) {
	const value = useMemo<PakkiSearchMarkerContextValue>(() => {
		const indexById = new Map<string, PakkiSettingsSearchIndexItem>();
		if (searchIndex) {
			for (const item of searchIndex) {
				indexById.set(item.id, item);
			}
		}
		const targetItem = targetId ? (indexById.get(targetId) ?? null) : null;
		return {
			targetId,
			targetItem,
			indexById,
		};
	}, [searchIndex, targetId]);

	return createElement(PakkiSearchMarkerContext.Provider, { value }, children);
}

export function usePakkiSearchMarkerContext(): PakkiSearchMarkerContextValue | null {
	return useContext(PakkiSearchMarkerContext);
}

export type PakkiSearchMarkerProps = {
	markerId?: string;
	path?: string;
	label?: string;
	icon?: string;
	keywords?: readonly string[];
	childIds?: readonly string[];
	targetChildren?: readonly string[];
	inlining?: readonly string[];
	children?: ReactNode | ((ctx: { isParentOfTarget: boolean }) => ReactNode);
	className?: string;
	style?: CSSProperties;
};

function readLocationHashId(): string | null {
	if (typeof window === 'undefined' || !window.location?.hash) return null;
	const hash = window.location.hash.slice(1);
	return hash === '' ? null : hash;
}

function escapeAttrSelectorValue(value: string): string {
	if (typeof globalThis.CSS?.escape === 'function') {
		return globalThis.CSS.escape(value);
	}
	return value.replace(/["\\]/g, '\\$&');
}

export function PakkiSearchMarker({
	markerId,
	path,
	keywords,
	childIds,
	targetChildren,
	children,
	className,
	style,
}: PakkiSearchMarkerProps) {
	const ctx = usePakkiSearchMarkerContext();
	const rootRef = useRef<HTMLDivElement | null>(null);
	const [hashId, setHashId] = useState<string | null>(() => readLocationHashId());

	useEffect(() => {
		if (typeof window === 'undefined') return undefined;
		const onHashChange = () => setHashId(readLocationHashId());
		window.addEventListener('hashchange', onHashChange);
		return () => window.removeEventListener('hashchange', onHashChange);
	}, []);

	const searchMarkerId = ctx?.targetId ?? hashId;
	const resolvedChildIds = childIds ?? targetChildren;

	const keywordSignature = useMemo(
		() => (keywords && keywords.length > 0 ? keywords.join(',') : null),
		[keywords],
	);

	const matchesTargetItem = useMemo(() => {
		const targetItem = ctx?.targetItem;
		if (!targetItem) return false;
		if (path != null && targetItem.path != null && targetItem.path !== path) {
			return false;
		}
		if (keywordSignature != null && targetItem.keywords.join(',') === keywordSignature) {
			return true;
		}
		return false;
	}, [ctx?.targetItem, keywordSignature, path]);

	const isDirectMatch = Boolean(
		searchMarkerId
		&& ((markerId != null && markerId === searchMarkerId) || matchesTargetItem),
	);

	const isParentOfTarget = useMemo(() => {
		if (!searchMarkerId) return false;
		if (resolvedChildIds?.includes(searchMarkerId)) return true;
		const targetItem = ctx?.targetItem;
		if (!targetItem || keywordSignature == null) return false;
		for (
			let current = targetItem.parentId ? ctx?.indexById.get(targetItem.parentId) : undefined;
			current != null;
			current = current.parentId ? ctx?.indexById.get(current.parentId) : undefined
		) {
			if (current.keywords.join(',') === keywordSignature) {
				return true;
			}
		}
		return false;
	}, [ctx?.indexById, ctx?.targetItem, keywordSignature, resolvedChildIds, searchMarkerId]);

	const [highlighted, setHighlighted] = useState<boolean>(isDirectMatch);

	const checkChildren = useCallback(() => {
		if (isDirectMatch) {
			setHighlighted(true);
			return;
		}
		if (isParentOfTarget && searchMarkerId && typeof window !== 'undefined') {
			const escaped = escapeAttrSelectorValue(searchMarkerId);
			const el = window.document.querySelector(`[data-in-app-search-marker-id="${escaped}"]`);
			setHighlighted(el == null);
			return;
		}
		setHighlighted(false);
	}, [isDirectMatch, isParentOfTarget, searchMarkerId]);

	useEffect(() => {
		checkChildren();
	}, [checkChildren]);

	useEffect(() => {
		if (highlighted && typeof rootRef.current?.scrollIntoView === 'function') {
			rootRef.current.scrollIntoView({
				behavior: 'smooth',
				block: 'center',
			});
		}
	}, [highlighted]);

	useEffect(() => {
		const el = rootRef.current;
		if (!el || !isParentOfTarget || typeof window === 'undefined' || typeof window.MutationObserver !== 'function') {
			return undefined;
		}
		const observer = new window.MutationObserver(() => {
			checkChildren();
		});
		observer.observe(el, {
			childList: true,
			subtree: true,
		});
		return () => observer.disconnect();
	}, [checkChildren, isParentOfTarget]);

	const resolvedChildren = typeof children === 'function'
		? children({ isParentOfTarget })
		: children;

	return h('div', {
		ref: rootRef,
		'data-in-app-search-marker-id': markerId,
		'data-pakki-search-highlighted': highlighted ? 'true' : undefined,
		className: cx(styles.searchMarkerRoot, highlighted && styles.searchMarkerHighlighted, className),
		style,
	}, resolvedChildren);
}
