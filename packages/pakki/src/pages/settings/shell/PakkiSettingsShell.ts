/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import {
	useCallback,
	useEffect,
	useLayoutEffect,
	useMemo,
	useRef,
	useState,
} from 'react';
import { createPortal } from 'react-dom';
import { useOptionalPakkiBridge, useOptionalPakkiSnapshot } from '../../../core/host-context.js';
import {
	cancelPakkiWaapi,
	createPakkiVisualGhost,
	recordPakkiInteractionOrigin,
	runPakkiWaapi,
	spawnPakkiTapRipple,
	triggerPakkiItemActivation,
	usePakkiAnimated,
} from '../../../core/pakki-choreography.js';
import { filterSettingsSearchIndexForPakki } from '../../../core/pakki-locks.js';
import { pakkiI18n } from '../../../core/runtime.js';
import { subscribeBeforeRouteChange } from '../../../runtime/router.js';
import { usePakkiSlidingIndicator } from '../../../core/use-pakki-sliding-indicator.js';
import {
	useOptionalPakkiSettingsBridge,
	usePakkiAccountDetails,
	usePakkiPref,
	usePakkiStoreValue,
} from '../../../core/settings-context.js';
import { pakkiConfirm } from '../../../overlays/PakkiOverlayHost.js';
import { cx, h } from '../../../shell/h.js';
import { PakkiInfo } from '../../../ui/PakkiInfo.js';
import { PakkiInput } from '../../../ui/PakkiInput.js';
import {
	isNavItemActive,
	isRemovedSettingsPath,
	matchesSearchText,
	normalizeSearchQuery,
	PakkiSearchMarkerProvider,
	parseActivePath,
	resolveRouteFallbackTitle,
} from './PakkiSearchMarker.js';
import { useAdaptiveSplitNav } from './use-adaptive-split-nav.js';
import styles from './pakki-settings-shell.module.scss';
import type {
	PakkiSettingsShellNavGroup,
	PakkiSettingsShellNavItem,
} from './use-adaptive-split-nav.js';
import type { PakkiSettingsSearchIndexItem } from '../../../core/settings-context.js';
import type { KeyboardEvent, MouseEvent as ReactMouseEvent, ReactNode } from 'react';

export type PakkiSettingsShellProps = {
	activePath: string;
	title?: string;
	icon?: string;
	onNavigate: (path: string) => void;
	children?: ReactNode;
	groups?: readonly PakkiSettingsShellNavGroup[];
	narrowThreshold?: number;
};

type SearchResultEntry = {
	id: string;
	path: string;
	label: string;
	icon?: string;
	isRoot: boolean;
	parentLabels: string[];
};

const MAX_SEARCH_RESULTS = 20;

export function PakkiSettingsShell({
	activePath,
	title,
	icon,
	onNavigate,
	children,
	groups,
	narrowThreshold,
}: PakkiSettingsShellProps) {
	const hostBridge = useOptionalPakkiBridge();
	const snapshot = useOptionalPakkiSnapshot();
	const settingsBridge = useOptionalPakkiSettingsBridge();
	const account = usePakkiAccountDetails();

	const [darkMode, setDarkMode] = usePakkiStoreValue<boolean>('darkMode', snapshot?.darkMode ?? false);
	const [storeSyncDeviceDarkMode] = usePakkiStoreValue<boolean | undefined>('syncDeviceDarkMode', undefined);
	const [prefSyncDeviceDarkMode] = usePakkiPref<boolean | undefined>('syncDeviceDarkMode', undefined);
	const [showStoragePersistenceSuggestion] = usePakkiStoreValue<boolean>('showStoragePersistenceSuggestion', true);
	const [enableAutoBackup] = usePakkiStoreValue<boolean>('enablePreferencesAutoCloudBackup', false);
	const [showAutoBackupSuggestion, setShowAutoBackupSuggestion] = usePakkiStoreValue<boolean>(
		'showPreferencesAutoCloudBackupSuggestion',
		true,
	);

	const [storagePersisted, setStoragePersisted] = useState(false);
	const [searchIndex, setSearchIndex] = useState<readonly PakkiSettingsSearchIndexItem[]>([]);
	const [searchQuery, setSearchQuery] = useState('');
	const [searchSelectedIndex, setSearchSelectedIndex] = useState<number | null>(null);
	const [iconSearchOpen, setIconSearchOpen] = useState(false);
	const [popoverPos, setPopoverPos] = useState({ left: 72, top: 16 });
	const [manualMarker, setManualMarker] = useState<{ pathname: string; id: string } | null>(null);

	const rootElRef = useRef<HTMLDivElement | null>(null);
	const iconSearchBtnRef = useRef<HTMLButtonElement | null>(null);
	const iconSearchPopoverRef = useRef<HTMLDivElement | null>(null);
	const navListRef = useRef<HTMLElement | null>(null);
	const navItemRefs = useRef<Map<string, HTMLElement>>(new Map());
	const mainStageRef = useRef<HTMLDivElement | null>(null);
	const mainGhostLayerRef = useRef<HTMLDivElement | null>(null);
	const mainContentRef = useRef<HTMLDivElement | null>(null);
	const themeIconRef = useRef<HTMLElement | null>(null);
	const prevDarkModeRef = useRef(darkMode);
	const prevActiveItemKeyRef = useRef<string | null>(null);
	const pendingMainGhostRef = useRef<{ fromPath: string; ghost: HTMLDivElement | null } | null>(null);
	const mainAnimStateRef = useRef<{ outgoing: Animation | null; incoming: Animation | null; timer: number | null }>({
		outgoing: null,
		incoming: null,
		timer: null,
	});
	const animated = usePakkiAnimated();

	const { pathname, hashId } = useMemo(() => parseActivePath(activePath), [activePath]);
	const isSettingsRoot = pathname === '/settings' || pathname === '';

	useEffect(() => {
		if (!settingsBridge) return undefined;
		let cancelled = false;
		void settingsBridge.loadSettingsSearchIndex()
			.then((raw) => {
				if (cancelled) return;
				const filtered = filterSettingsSearchIndexForPakki(raw);
				const byId = new Map(filtered.map((item) => [item.id, item]));
				const sanitized = filtered.filter((item) => {
					let resolved = item.path;
					for (
						let cur = item.parentId ? byId.get(item.parentId) : undefined;
						cur != null;
						cur = cur.parentId ? byId.get(cur.parentId) : undefined
					) {
						resolved ??= cur.path;
					}
					return !isRemovedSettingsPath(resolved);
				});
				setSearchIndex(sanitized);
			})
			.catch(() => {
				if (!cancelled) setSearchIndex([]);
			});
		return () => {
			cancelled = true;
		};
	}, [settingsBridge]);

	useEffect(() => {
		if (!settingsBridge?.storagePersistence.supported) return undefined;
		let cancelled = false;
		void settingsBridge.storagePersistence.getPersisted()
			.then((val) => {
				if (!cancelled) setStoragePersisted(Boolean(val));
			})
			.catch(() => {});
		return () => {
			cancelled = true;
		};
	}, [settingsBridge]);

	const defaultMenuGroups = useMemo<PakkiSettingsShellNavGroup[]>(() => [
		{
			id: 'personal',
			items: [
				{ id: 'profile', icon: 'ti ti-user', text: pakkiI18n.ts.profile, to: '/settings/profile', active: isNavItemActive('/settings/profile', pathname) },
				{ id: 'privacy', icon: 'ti ti-lock-open', text: pakkiI18n.ts.privacy, to: '/settings/privacy', active: isNavItemActive('/settings/privacy', pathname) },
				{ id: 'notifications', icon: 'ti ti-bell', text: pakkiI18n.ts.notifications, to: '/settings/notifications', active: isNavItemActive('/settings/notifications', pathname) },
				{ id: 'email', icon: 'ti ti-mail', text: pakkiI18n.ts.email, to: '/settings/email', active: isNavItemActive('/settings/email', pathname) },
				{ id: 'security', icon: 'ti ti-lock', text: pakkiI18n.ts.security, to: '/settings/security', active: isNavItemActive('/settings/security', pathname) },
			],
		},
		{
			id: 'client',
			items: [
				{ id: 'preferences', icon: 'ti ti-adjustments', text: pakkiI18n.ts.preferences, to: '/settings/preferences', active: isNavItemActive('/settings/preferences', pathname) },
				{ id: 'theme', icon: 'ti ti-palette', text: pakkiI18n.ts.theme, to: '/settings/theme', active: isNavItemActive('/settings/theme', pathname) },
				{ id: 'pari', icon: 'ti ti-plus', text: 'Pari Plus!', to: '/settings/pari', active: isNavItemActive('/settings/pari', pathname) },
				{ id: 'emoji-palette', icon: 'ti ti-mood-happy', text: pakkiI18n.ts.emojiPalette, to: '/settings/emoji-palette', active: isNavItemActive('/settings/emoji-palette', pathname) },
			],
		},
		{
			id: 'data',
			items: [
				{ id: 'drive', icon: 'ti ti-cloud', text: pakkiI18n.ts.drive, to: '/settings/drive', active: isNavItemActive('/settings/drive', pathname) },
				{ id: 'mute-block', icon: 'ti ti-ban', text: pakkiI18n.ts.muteAndBlock, to: '/settings/mute-block', active: isNavItemActive('/settings/mute-block', pathname) },
				{ id: 'connect', icon: 'ti ti-link', text: pakkiI18n.ts._settings.serviceConnection, to: '/settings/connect', active: isNavItemActive('/settings/connect', pathname) },
				{ id: 'account-data', icon: 'ti ti-package', text: pakkiI18n.ts._settings.accountData, to: '/settings/account-data', active: isNavItemActive('/settings/account-data', pathname) },
				{ id: 'other', icon: 'ti ti-dots', text: pakkiI18n.ts.other, to: '/settings/other', active: isNavItemActive('/settings/other', pathname) },
			],
		},
		{
			id: 'actions',
			items: [
				{
					id: 'preferences-profile',
					type: 'button',
					icon: 'ti ti-settings-2',
					text: pakkiI18n.ts.preferencesProfile,
					action: (anchorEl) => {
						settingsBridge?.prefs.openProfileMenu(anchorEl);
					},
				},
				{
					id: 'clear-cache',
					type: 'button',
					icon: 'ti ti-trash',
					text: pakkiI18n.ts.clearCache,
					action: async () => {
						await hostBridge?.actions.clearCache();
					},
				},
				{
					id: 'logout',
					type: 'button',
					icon: 'ti ti-power',
					text: pakkiI18n.ts.logout,
					danger: true,
					action: async () => {
						const { canceled } = await pakkiConfirm({
							type: 'warning',
							title: pakkiI18n.ts.logoutConfirm,
							text: pakkiI18n.ts.logoutWillClearClientData,
						});
						if (canceled) return;
						await settingsBridge?.signout();
					},
				},
			],
		},
	], [hostBridge, pathname, settingsBridge]);

	const menuGroups = useMemo<readonly PakkiSettingsShellNavGroup[]>(() => {
		const source = groups ?? defaultMenuGroups;
		return source
			.map((group) => ({
				...group,
				items: group.items.filter((item) => {
					if (item.type === 'a' || item.type === 'button') return true;
					return !isRemovedSettingsPath(item.to);
				}),
			}))
			.filter((group) => group.items.length > 0);
	}, [defaultMenuGroups, groups]);

	const {
		layout: splitLayout,
		narrow: rawNarrow,
		iconOnly,
	} = useAdaptiveSplitNav(rootElRef, menuGroups, {
		gapWidth: 20,
		extraChromePx: 0,
		iconNavWidth: 56,
		minMainWidth: 450,
		narrowThreshold,
		fallbackNarrowWidth: narrowThreshold ?? 768,
	});

	const narrow = rawNarrow || snapshot?.viewport === 'mobile';
	const showSearchResultsNav = !iconOnly && searchQuery.trim() !== '';

	const { orderedRoutePaths, activeNavKey } = useMemo(() => {
		const paths: string[] = [];
		let activeKey: string | null = null;
		for (const group of menuGroups) {
			for (let idx = 0; idx < group.items.length; idx += 1) {
				const item = group.items[idx]!;
				const key = item.id ?? (item.type === 'a' ? `a-${idx}` : item.type === 'button' ? `btn-${idx}` : item.to);
				if (item.type !== 'a' && item.type !== 'button') {
					paths.push(item.to);
				}
				const isActive = Boolean(
					item.active ?? (item.type !== 'a' && item.type !== 'button' && isNavItemActive(item.to, pathname)),
				);
				if (isActive && activeKey == null) {
					activeKey = key;
				}
			}
		}
		return { orderedRoutePaths: paths, activeNavKey: activeKey };
	}, [menuGroups, pathname]);

	const navIndicator = usePakkiSlidingIndicator({
		containerRef: navListRef,
		itemRefs: navItemRefs,
		activeKey: !narrow && !showSearchResultsNav ? activeNavKey : null,
		axis: 'xy',
		layoutKey: `${splitLayout.mode}:${iconOnly ? '1' : '0'}:${narrow ? '1' : '0'}:${menuGroups.length}`,
		impulseStrength: 0.16,
		animated,
	});

	const clearMainPaneAnimations = useCallback(() => {
		const st = mainAnimStateRef.current;
		if (st.timer != null) {
			window.clearTimeout(st.timer);
			st.timer = null;
		}
		cancelPakkiWaapi(st.outgoing);
		st.outgoing = null;
		cancelPakkiWaapi(st.incoming);
		st.incoming = null;
		mainGhostLayerRef.current?.replaceChildren();
		if (mainContentRef.current) {
			mainContentRef.current.style.transformOrigin = '';
		}
	}, []);

	const captureMainPaneGhost = useCallback((fromPath: string) => {
		if (!animated || !mainContentRef.current) return;
		const ghost = createPakkiVisualGhost(mainContentRef.current, { scrollTop: 0 });
		pendingMainGhostRef.current = { fromPath, ghost };
	}, [animated]);

	const navigateSettings = useCallback((nextPath: string) => {
		captureMainPaneGhost(pathname);
		onNavigate(nextPath);
	}, [captureMainPaneGhost, onNavigate, pathname]);

	const prevPanePathRef = useRef(pathname);

	useEffect(() => {
		return subscribeBeforeRouteChange((info) => {
			const fromParts = parseActivePath(info.fromPath);
			const toParts = parseActivePath(info.toPath);
			if (
				fromParts.pathname !== toParts.pathname
				&& fromParts.pathname.startsWith('/settings')
				&& toParts.pathname.startsWith('/settings')
				&& !pendingMainGhostRef.current
			) {
				captureMainPaneGhost(fromParts.pathname);
			}
		});
	}, [captureMainPaneGhost]);

	useLayoutEffect(() => {
		const prevKey = prevActiveItemKeyRef.current;
		if (prevKey === activeNavKey) return;
		prevActiveItemKeyRef.current = activeNavKey;
		if (!animated || narrow || showSearchResultsNav) return;
		const prevEl = prevKey ? navItemRefs.current.get(prevKey) ?? null : null;
		const currEl = activeNavKey ? navItemRefs.current.get(activeNavKey) ?? null : null;
		if (prevEl) prevEl.dataset.pakkiPrevActive = 'true';
		if (currEl) currEl.dataset.pakkiJustActivated = 'true';
		triggerPakkiItemActivation({ currentEl: currEl, previousEl: prevEl, animated });
		const timer = window.setTimeout(() => {
			if (prevEl) delete prevEl.dataset.pakkiPrevActive;
			if (currEl) delete currEl.dataset.pakkiJustActivated;
		}, 280);
		return () => window.clearTimeout(timer);
	}, [activeNavKey, animated, narrow, showSearchResultsNav]);

	useLayoutEffect(() => {
		const prevPath = prevPanePathRef.current;
		if (prevPath === pathname) return;
		prevPanePathRef.current = pathname;

		const pending = pendingMainGhostRef.current;
		pendingMainGhostRef.current = null;
		if (!animated) {
			clearMainPaneAnimations();
			return;
		}
		clearMainPaneAnimations();

		const prevIdx = orderedRoutePaths.findIndex((p) => isNavItemActive(p, prevPath));
		const nextIdx = orderedRoutePaths.findIndex((p) => isNavItemActive(p, pathname));
		const dir: 1 | -1 = prevIdx >= 0 && nextIdx >= 0 && prevIdx !== nextIdx
			? (nextIdx > prevIdx ? 1 : -1)
			: (pathname === '/settings' ? -1 : 1);

		const ghostLayer = mainGhostLayerRef.current;
		const contentEl = mainContentRef.current;
		if (pending?.ghost && ghostLayer) {
			const ghostEl = pending.ghost;
			ghostLayer.appendChild(ghostEl);
			const outShift = narrow
				? `translate3d(${dir > 0 ? '-28px' : '28px'}, 0, 0)`
				: `translate3d(0, ${dir > 0 ? '-16px' : '16px'}, 0)`;
			const anim = runPakkiWaapi(ghostEl, [
				{ opacity: 1, transform: 'translate3d(0, 0, 0) scale(1)' },
				{ opacity: 0, transform: `${outShift} scale(0.98)` },
			], {
				duration: 210,
				easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
			});
			if (anim) {
				mainAnimStateRef.current.outgoing = anim;
				anim.onfinish = () => {
					ghostEl.remove();
					if (mainAnimStateRef.current.outgoing === anim) {
						mainAnimStateRef.current.outgoing = null;
					}
				};
			}
			mainAnimStateRef.current.timer = window.setTimeout(() => {
				ghostEl.remove();
				mainAnimStateRef.current.timer = null;
			}, 250);
		}

		if (contentEl) {
			const inShift = narrow
				? `translate3d(${dir > 0 ? '32px' : '-32px'}, 0, 0)`
				: `translate3d(0, ${dir > 0 ? '20px' : '-20px'}, 0)`;
			const inAnim = runPakkiWaapi(contentEl, [
				{ opacity: 0.01, transform: `${inShift} scale(0.992)` },
				{ opacity: 1, transform: 'translate3d(0, 0, 0) scale(1)' },
			], {
				duration: 290,
				easing: 'cubic-bezier(0.16, 1, 0.3, 1)',
			});
			if (inAnim) {
				mainAnimStateRef.current.incoming = inAnim;
				inAnim.onfinish = () => {
					if (mainAnimStateRef.current.incoming === inAnim) {
						mainAnimStateRef.current.incoming = null;
					}
				};
			}
		}
	}, [animated, clearMainPaneAnimations, narrow, orderedRoutePaths, pathname]);

	useLayoutEffect(() => {
		const prev = prevDarkModeRef.current;
		prevDarkModeRef.current = darkMode;
		if (prev === darkMode || !animated) return;
		const iconEl = themeIconRef.current;
		runPakkiWaapi(iconEl, [
			{ transform: 'rotate(-110deg) scale(0.62)' },
			{ transform: 'rotate(16deg) scale(1.12)', offset: 0.65 },
			{ transform: 'rotate(0deg) scale(1)' },
		], {
			duration: 340,
			easing: 'cubic-bezier(0.22, 1.24, 0.36, 1)',
		});
	}, [animated, darkMode]);

	useEffect(() => () => {
		clearMainPaneAnimations();
	}, [clearMainPaneAnimations]);

	useEffect(() => {
		if (!narrow && isSettingsRoot) {
			onNavigate('/settings/profile');
		}
	}, [isSettingsRoot, narrow, onNavigate]);

	const searchIndexById = useMemo(
		() => new Map(searchIndex.map((item) => [item.id, item])),
		[searchIndex],
	);

	const searchResults = useMemo<SearchResultEntry[]>(() => {
		const q = searchQuery.trim();
		if (q === '' || searchIndex.length === 0) return [];
		const out: SearchResultEntry[] = [];
		const matchedIds = new Set<string>();

		const pushItem = (item: PakkiSettingsSearchIndexItem) => {
			let itemPath = item.path;
			let itemIcon = item.icon;
			const parentLabels: string[] = [];
			for (
				let cur = item.parentId ? searchIndexById.get(item.parentId) : undefined;
				cur != null;
				cur = cur.parentId ? searchIndexById.get(cur.parentId) : undefined
			) {
				itemPath ??= cur.path;
				itemIcon ??= cur.icon;
				parentLabels.push(cur.label);
			}
			const resolvedPath = itemPath ?? '/settings';
			if (isRemovedSettingsPath(resolvedPath)) return;
			matchedIds.add(item.id);
			out.push({
				id: item.id,
				path: resolvedPath,
				label: item.label,
				icon: itemIcon,
				isRoot: item.parentId == null,
				parentLabels: parentLabels.reverse(),
			});
		};

		for (const item of searchIndex) {
			if (out.length >= MAX_SEARCH_RESULTS) break;
			if (matchedIds.has(item.id)) continue;
			if (matchesSearchText(item.label, q)) pushItem(item);
		}
		for (const item of searchIndex) {
			if (out.length >= MAX_SEARCH_RESULTS) break;
			if (matchedIds.has(item.id)) continue;
			if (item.keywords.some((kw) => matchesSearchText(kw, q))) pushItem(item);
		}
		for (const item of searchIndex) {
			if (out.length >= MAX_SEARCH_RESULTS) break;
			if (matchedIds.has(item.id)) continue;
			if (item.texts?.some((txt) => matchesSearchText(txt, q))) pushItem(item);
		}

		return out;
	}, [searchIndex, searchIndexById, searchQuery]);

	const updateIconPopoverPosition = useCallback(() => {
		const btn = iconSearchBtnRef.current;
		if (!btn || typeof window === 'undefined') return;
		const rect = btn.getBoundingClientRect();
		setPopoverPos({
			left: Math.min(Math.round(rect.right + 10), Math.max(12, window.innerWidth - 312)),
			top: Math.max(12, Math.min(Math.round(rect.top), window.innerHeight - 360)),
		});
	}, []);

	const closeIconSearch = useCallback(() => {
		setIconSearchOpen(false);
		setSearchQuery('');
		setSearchSelectedIndex(null);
	}, []);

	const toggleIconSearch = useCallback(() => {
		if (iconSearchOpen) {
			closeIconSearch();
			return;
		}
		updateIconPopoverPosition();
		setIconSearchOpen(true);
		window.requestAnimationFrame(() => {
			const input = iconSearchPopoverRef.current?.querySelector<HTMLInputElement>('input');
			input?.focus();
		});
	}, [closeIconSearch, iconSearchOpen, updateIconPopoverPosition]);

	useEffect(() => {
		if (!iconOnly && iconSearchOpen) {
			closeIconSearch();
		}
	}, [closeIconSearch, iconOnly, iconSearchOpen]);

	useEffect(() => {
		if (!iconSearchOpen || typeof window === 'undefined') return undefined;
		const onPointerDown = (ev: PointerEvent) => {
			const target = ev.target;
			if (
				target instanceof Node
				&& (iconSearchPopoverRef.current?.contains(target) || iconSearchBtnRef.current?.contains(target))
			) {
				return;
			}
			closeIconSearch();
		};
		window.addEventListener('pointerdown', onPointerDown, true);
		window.addEventListener('resize', updateIconPopoverPosition, { passive: true });
		return () => {
			window.removeEventListener('pointerdown', onPointerDown, true);
			window.removeEventListener('resize', updateIconPopoverPosition);
		};
	}, [closeIconSearch, iconSearchOpen, updateIconPopoverPosition]);

	const navigateToSearchResult = useCallback((entry: SearchResultEntry) => {
		const { pathname: targetPathname } = parseActivePath(entry.path);
		setManualMarker({ pathname: targetPathname, id: entry.id });
		if (iconSearchOpen) {
			closeIconSearch();
		}
		navigateSettings(`${entry.path}#${entry.id}`);
	}, [closeIconSearch, iconSearchOpen, navigateSettings]);

	const handleSearchChange = useCallback((next: string) => {
		setSearchQuery(next);
		setSearchSelectedIndex(null);
	}, []);

	const handleSearchKeyDown = useCallback((ev: KeyboardEvent<HTMLInputElement>) => {
		if (ev.nativeEvent?.isComposing || ev.key === 'Process') return;

		if (ev.key === 'Escape') {
			ev.preventDefault();
			if (iconSearchOpen) {
				closeIconSearch();
			} else if (searchQuery !== '') {
				setSearchQuery('');
				setSearchSelectedIndex(null);
			}
			return;
		}

		if (ev.key === 'ArrowDown') {
			if (searchResults.length === 0) return;
			ev.preventDefault();
			setSearchSelectedIndex((prev) => (prev == null || prev + 1 >= searchResults.length ? 0 : prev + 1));
			return;
		}

		if (ev.key === 'ArrowUp') {
			if (searchResults.length === 0) return;
			ev.preventDefault();
			setSearchSelectedIndex((prev) => (prev == null || prev - 1 < 0 ? searchResults.length - 1 : prev - 1));
			return;
		}

		if (ev.key === 'Enter' && searchResults.length > 0) {
			ev.preventDefault();
			const idx = searchSelectedIndex != null && searchSelectedIndex < searchResults.length
				? searchSelectedIndex
				: 0;
			const chosen = searchResults[idx];
			if (chosen) {
				navigateToSearchResult(chosen);
			}
		}
	}, [closeIconSearch, iconSearchOpen, navigateToSearchResult, searchQuery, searchResults, searchSelectedIndex]);

	const isSyncDeviceDarkMode = storeSyncDeviceDarkMode !== undefined
		? Boolean(storeSyncDeviceDarkMode)
		: Boolean(prefSyncDeviceDarkMode);

	const handleToggleDarkMode = useCallback(async () => {
		if (!settingsBridge) {
			await hostBridge?.actions.toggleDarkMode();
			return;
		}
		if (isSyncDeviceDarkMode) {
			const { canceled } = await pakkiConfirm({
				type: 'question',
				text: pakkiI18n.tsx.switchDarkModeManuallyWhenSyncEnabledConfirm({ x: pakkiI18n.ts.syncDeviceDarkMode }),
			});
			if (canceled) return;
			if (storeSyncDeviceDarkMode !== undefined) {
				await settingsBridge.store.set('syncDeviceDarkMode', false);
			}
			if (prefSyncDeviceDarkMode !== undefined || storeSyncDeviceDarkMode === undefined) {
				settingsBridge.prefs.commit('syncDeviceDarkMode', false);
			}
		}
		await setDarkMode(!darkMode);
	}, [darkMode, hostBridge, isSyncDeviceDarkMode, prefSyncDeviceDarkMode, setDarkMode, settingsBridge, storeSyncDeviceDarkMode]);

	const activeTargetId = hashId ?? (manualMarker?.pathname === pathname ? manualMarker.id : null);

	const fallbackRouteInfo = useMemo(() => resolveRouteFallbackTitle(pathname), [pathname]);
	const resolvedTitle = title ?? fallbackRouteInfo.title;
	const resolvedIcon = icon ?? fallbackRouteInfo.icon;

	const emailNotConfigured = Boolean(
		account
		&& settingsBridge?.instanceInfo.enableEmail
		&& (account.email == null || !account.emailVerified),
	);

	const renderDarkModeToggleBtn = () => h('button', {
		type: 'button',
		className: cx('_button', styles.themeToggleBtn),
		'data-pakki-settings-theme-toggle': 'true',
		'data-testid': 'settings-darkmode-toggle',
		title: pakkiI18n.ts._pakki.toggleTheme,
		'aria-label': pakkiI18n.ts._pakki.toggleTheme,
		onClick: (ev: ReactMouseEvent<HTMLButtonElement>) => {
			spawnPakkiTapRipple(ev.currentTarget, ev, { animated });
			void handleToggleDarkMode();
		},
	},
	h('i', { ref: themeIconRef, className: darkMode ? 'ti ti-sun' : 'ti ti-moon', 'aria-hidden': true }),
	h('span', null, darkMode ? pakkiI18n.ts.light : pakkiI18n.ts.dark),
	);

	const renderSearchResults = (entries: readonly SearchResultEntry[]) => h('div', {
		className: styles.searchResultsList,
		role: 'listbox',
		'data-pakki-settings-search-results': 'true',
	}, entries.map((entry, idx) => h('a', {
		key: entry.id,
		href: `${entry.path}#${entry.id}`,
		role: 'option',
		'aria-selected': searchSelectedIndex === idx,
		className: cx(
			'_button',
			styles.searchResultItem,
			searchSelectedIndex === idx && styles.searchResultSelected,
		),
		onClick: (ev: ReactMouseEvent<HTMLAnchorElement>) => {
			if (ev.metaKey || ev.ctrlKey || ev.shiftKey || ev.altKey || ev.button !== 0) return;
			ev.preventDefault();
			navigateToSearchResult(entry);
		},
	},
	entry.icon && h('span', { className: styles.menuItemIcon }, h('i', { className: cx(entry.icon, 'ti-fw'), 'aria-hidden': true })),
	h('span', { className: styles.menuItemText },
		entry.isRoot
			? entry.label
			: [
				h('span', { key: 'parents', className: styles.searchResultParents }, entry.parentLabels.join(' > ')),
				h('span', { key: 'label', className: styles.searchResultLabel }, entry.label),
			],
	),
	)));

	const renderMenuItem = (item: PakkiSettingsShellNavItem, idx: number, isGrid: boolean) => {
		const itemKey = item.id ?? (item.type === 'a' ? `a-${idx}` : item.type === 'button' ? `btn-${idx}` : item.to);
		const isActive = Boolean(item.active ?? (item.type !== 'a' && item.type !== 'button' && isNavItemActive(item.to, pathname)));
		const commonClasses = cx(
			'_button',
			styles.menuItem,
			isGrid && styles.menuItemGrid,
			iconOnly && !isGrid && styles.menuItemIconOnly,
			splitLayout.mode === 'wide-full' && !isGrid && styles.menuItemNowrap,
			item.danger && styles.menuItemDanger,
			isActive && styles.menuItemActive,
			isActive && !navIndicator.visible && styles.menuItemActiveStatic,
		);
		const setItemRef = (el: HTMLElement | null) => {
			if (el) navItemRefs.current.set(itemKey, el);
			else navItemRefs.current.delete(itemKey);
		};
		const iconEl = item.icon && h('span', { className: styles.menuItemIcon }, h('i', { className: cx(item.icon, 'ti-fw'), 'aria-hidden': true }));
		const textEl = h('span', { className: styles.menuItemText }, item.text);

		if (item.type === 'a') {
			return h('a', {
				key: itemKey,
				ref: setItemRef,
				href: item.href,
				target: item.target,
				className: commonClasses,
				title: iconOnly ? item.text : undefined,
				'aria-label': item.text,
				onClick: (ev: ReactMouseEvent<HTMLAnchorElement>) => {
					spawnPakkiTapRipple(ev.currentTarget, ev, { animated });
				},
			}, iconEl, textEl);
		}
		if (item.type === 'button') {
			return h('button', {
				key: itemKey,
				ref: setItemRef,
				type: 'button',
				className: commonClasses,
				disabled: isActive,
				title: iconOnly ? item.text : undefined,
				'aria-label': item.text,
				onClick: (ev: ReactMouseEvent<HTMLButtonElement>) => {
					spawnPakkiTapRipple(ev.currentTarget, ev, { animated });
					triggerPakkiItemActivation({ currentEl: ev.currentTarget, animated });
					void item.action(ev.currentTarget);
				},
			}, iconEl, textEl);
		}
		return h('a', {
			key: itemKey,
			ref: setItemRef,
			href: item.to,
			className: commonClasses,
			title: iconOnly ? item.text : undefined,
			'aria-label': item.text,
			'aria-current': isActive ? 'page' : undefined,
			onClick: (ev: ReactMouseEvent<HTMLAnchorElement>) => {
				if (ev.metaKey || ev.ctrlKey || ev.shiftKey || ev.altKey || ev.button !== 0) return;
				ev.preventDefault();
				recordPakkiInteractionOrigin(ev);
				spawnPakkiTapRipple(ev.currentTarget, ev, { animated });
				if (isActive) {
					triggerPakkiItemActivation({ currentEl: ev.currentTarget, previousEl: ev.currentTarget, animated });
				}
				navigateSettings(item.to);
			},
		}, iconEl, textEl);
	};

	const renderNavColumn = (isGrid: boolean) => {
		const hasSearchIndex = searchIndex.length > 0;
		const showSearchResults = !iconOnly && searchQuery.trim() !== '';

		return h('div', {
			className: styles.navCol,
			style: !narrow && splitLayout.navWidthPx != null
				? { width: `${splitLayout.navWidthPx}px`, flex: `0 0 ${splitLayout.navWidthPx}px` }
				: undefined,
		},
		narrow && isSettingsRoot && h('header', {
			className: styles.settingsHeader,
			'data-pakki-settings-header': 'true',
		},
		h('button', {
			type: 'button',
			className: cx('_button', styles.settingsHeaderBack),
			'aria-label': pakkiI18n.ts.goBack,
			'data-pakki-settings-root-back': 'true',
			onClick: () => onNavigate('/'),
		}, h('i', { className: 'ti ti-arrow-left', 'aria-hidden': true })),
		h('div', { className: styles.settingsTitleWrap },
			h('h1', { className: styles.settingsTitle }, pakkiI18n.ts.settings),
		),
		renderDarkModeToggleBtn(),
		),
		h('div', { className: styles.navStack },
			!iconOnly && emailNotConfigured && h(PakkiInfo, { warn: true },
				h('div', { className: styles.bannerText },
					h('span', null,
						pakkiI18n.ts.emailNotConfiguredWarning,
						' ',
						h('a', {
							href: '/settings/email',
							className: '_link',
							onClick: (ev: ReactMouseEvent<HTMLAnchorElement>) => {
								if (ev.metaKey || ev.ctrlKey || ev.shiftKey || ev.altKey || ev.button !== 0) return;
								ev.preventDefault();
								recordPakkiInteractionOrigin(ev);
								navigateSettings('/settings/email');
							},
						}, pakkiI18n.ts.configure),
					),
				),
			),
			!iconOnly && settingsBridge?.storagePersistence.supported && !storagePersisted && showStoragePersistenceSuggestion && h(PakkiInfo, null,
				h('div', { className: styles.bannerText },
					h('div', null, pakkiI18n.ts._settings.settingsPersistence_description1),
					h('div', null, pakkiI18n.ts._settings.settingsPersistence_description2),
					h('div', { className: styles.bannerActions },
						h('button', {
							type: 'button',
							className: '_textButton',
							onClick: () => {
								void settingsBridge.storagePersistence.enable().then((ok) => {
									if (ok) setStoragePersisted(true);
								});
							},
						}, pakkiI18n.ts.enable),
						h('span', { 'aria-hidden': true }, '|'),
						h('button', {
							type: 'button',
							className: '_textButton',
							onClick: () => settingsBridge.storagePersistence.skip(),
						}, pakkiI18n.ts.skip),
					),
				),
			),
			!iconOnly && settingsBridge && !enableAutoBackup && showAutoBackupSuggestion && h(PakkiInfo, null,
				h('div', { className: styles.bannerText },
					h('div', null, pakkiI18n.ts._preferencesBackup.autoPreferencesBackupIsNotEnabledForThisDevice),
					h('div', { className: styles.bannerActions },
						h('button', {
							type: 'button',
							className: '_textButton',
							onClick: () => {
								void settingsBridge.prefs.enableAutoBackup();
							},
						}, pakkiI18n.ts.enable),
						h('span', { 'aria-hidden': true }, '|'),
						h('button', {
							type: 'button',
							className: '_textButton',
							onClick: () => {
								void setShowAutoBackupSuggestion(false);
							},
						}, pakkiI18n.ts.skip),
					),
				),
			),
			hasSearchIndex && (iconOnly
				? h('button', {
					ref: iconSearchBtnRef,
					type: 'button',
					className: cx('_button', styles.iconSearchBtn),
					'data-testid': 'super-menu-icon-search',
					title: pakkiI18n.ts.search,
					'aria-label': pakkiI18n.ts.search,
					'aria-expanded': iconSearchOpen,
					onClick: toggleIconSearch,
				}, h('i', { className: 'ti ti-search', 'aria-hidden': true }))
				: h('div', { className: styles.menuSearchWrap },
					h(PakkiInput, {
						type: 'search',
						value: searchQuery,
						placeholder: pakkiI18n.ts.search,
						ariaLabel: pakkiI18n.ts.search,
						prefix: h('i', { className: 'ti ti-search', 'aria-hidden': true }),
						onChange: (next) => handleSearchChange(String(next ?? '')),
						onKeyDown: handleSearchKeyDown,
					}),
				)),
			showSearchResults
				? renderSearchResults(searchResults)
				: h('nav', {
					ref: navListRef,
					className: styles.navListWrap,
					'aria-label': pakkiI18n.ts.settings,
					'data-pakki-settings-nav-grid': isGrid ? 'true' : undefined,
				},
				!isGrid && h('div', {
					ref: navIndicator.indicatorRef,
					className: styles.navIndicator,
					'data-pakki-settings-nav-indicator': navIndicator.visible ? 'true' : 'false',
					'aria-hidden': true,
					style: navIndicator.style,
				}, h('span', {
					ref: navIndicator.impulseRef,
					className: styles.navIndicatorFill,
				})),
				menuGroups.map((group, groupIdx) => h('div', {
					key: group.id ?? `group-${groupIdx}`,
					className: cx(
						styles.menuGroup,
						isGrid && styles.menuGroupGrid,
						iconOnly && !isGrid && styles.menuGroupIconOnly,
					),
				},
				group.title && !iconOnly && h('div', { className: styles.menuGroupTitle }, group.title),
				h('div', {
					className: cx(styles.menuItems, isGrid && styles.menuItemsGrid),
				}, group.items.map((item, idx) => renderMenuItem(item, idx, isGrid))),
				)),
				),
		),
		);
	};

	const renderIconPopover = () => {
		if (!iconOnly || !iconSearchOpen || searchIndex.length === 0) return null;
		if (typeof window === 'undefined' || !window.document?.body) return null;
		return createPortal(
			h('div', {
				ref: iconSearchPopoverRef,
				className: cx(styles.iconSearchPopover, '_popup'),
				'data-testid': 'super-menu-search-popover',
				style: { left: `${popoverPos.left}px`, top: `${popoverPos.top}px` },
			},
			h(PakkiInput, {
				type: 'search',
				value: searchQuery,
				placeholder: pakkiI18n.ts.search,
				ariaLabel: pakkiI18n.ts.search,
				autofocus: true,
				prefix: h('i', { className: 'ti ti-search', 'aria-hidden': true }),
				onChange: (next) => handleSearchChange(String(next ?? '')),
				onKeyDown: handleSearchKeyDown,
			}),
			searchQuery.trim() !== '' && renderSearchResults(searchResults),
			),
			window.document.body,
		);
	};

	const showNav = !narrow || isSettingsRoot;
	const showMain = !(narrow && isSettingsRoot);

	return h('div', { className: styles.shellSpacer },
		h('div', {
			ref: rootElRef,
			className: cx(styles.shellRoot, !narrow && styles.shellRootWide),
			'data-pakki-settings': 'true',
			'data-pakki-split-layout': 'true',
			'data-pakki-split-mode': narrow ? 'narrow' : splitLayout.mode,
		},
		h('div', { className: styles.shellBody },
			showNav && renderNavColumn(narrow),
			showMain && h('div', { className: styles.mainCol },
				h('header', {
					className: styles.settingsHeader,
					'data-pakki-settings-header': 'true',
				},
				narrow && h('a', {
					href: '/settings',
					className: cx('_button', styles.settingsHeaderBack),
					'aria-label': pakkiI18n.ts.goBack,
					'data-pakki-settings-back': 'true',
					onClick: (ev: ReactMouseEvent<HTMLAnchorElement>) => {
						if (ev.metaKey || ev.ctrlKey || ev.shiftKey || ev.altKey || ev.button !== 0) return;
						ev.preventDefault();
						recordPakkiInteractionOrigin(ev);
						spawnPakkiTapRipple(ev.currentTarget, ev, { animated });
						navigateSettings('/settings');
					},
				}, h('i', { className: 'ti ti-arrow-left', 'aria-hidden': true })),
				h('div', { className: styles.settingsTitleWrap },
					resolvedIcon && h('i', { className: cx(resolvedIcon, styles.settingsTitleIcon), 'aria-hidden': true }),
					h('h1', { className: styles.settingsTitle }, resolvedTitle),
				),
				renderDarkModeToggleBtn(),
				),
				h('div', { ref: mainStageRef, className: styles.mainStage },
					h('div', {
						ref: mainGhostLayerRef,
						className: styles.mainGhostLayer,
						'aria-hidden': true,
					}),
					h('div', { ref: mainContentRef, className: styles.mainContent },
						h(PakkiSearchMarkerProvider, {
							targetId: activeTargetId,
							searchIndex,
						}, children),
					),
				),
			),
		),
		renderIconPopover(),
		),
	);
}
