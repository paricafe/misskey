/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import {
	useCallback,
	useEffect,
	useMemo,
	useRef,
	useState,
} from 'react';
import { createPortal } from 'react-dom';
import { pakkiApi } from '../../../core/api-client.js';
import { useOptionalPakkiBridge, useOptionalPakkiSnapshot } from '../../../core/host-context.js';
import { pakkiI18n } from '../../../core/runtime.js';
import { useOptionalPakkiSettingsBridge } from '../../../core/settings-context.js';
import { pakkiAlert, pakkiPopupMenu } from '../../../overlays/PakkiOverlayHost.js';
import { cx, h } from '../../../shell/h.js';
import { PakkiInfo } from '../../../ui/PakkiInfo.js';
import { PakkiInput } from '../../../ui/PakkiInput.js';
import { usePakkiInstanceMeta } from '../../shared/use-pakki-instance-meta.js';
import {
	matchesSearchText,
	normalizeSearchQuery,
	PakkiSearchMarkerProvider,
} from '../../settings/shell/PakkiSearchMarker.js';
import { useAdaptiveSplitNav } from '../../settings/shell/use-adaptive-split-nav.js';
import shellStyles from '../../settings/shell/pakki-settings-shell.module.scss';
import {
	pakkiLookupApObject,
	pakkiLookupFile,
	pakkiLookupUser,
	pakkiLookupUserByEmail,
} from './PakkiAdminLookup.js';
import type {
	PakkiSettingsShellNavGroup,
	PakkiSettingsShellNavItem,
} from '../../settings/shell/use-adaptive-split-nav.js';
import type { PakkiSettingsSearchIndexItem } from '../../../core/settings-context.js';
import type * as Misskey from 'misskey-js';
import type { KeyboardEvent, MouseEvent as ReactMouseEvent, ReactNode } from 'react';

type SearchResultEntry = {
	id: string;
	path: string;
	label: string;
	icon?: string;
	isRoot: boolean;
	parentLabels: string[];
};

const MAX_SEARCH_RESULTS = 20;

export type PakkiAdminShellProps = {
	activePath: string;
	onNavigate: (path: string) => void;
	needWideArea?: boolean;
	children?: ReactNode;
};

function parseAdminPath(rawPath: string): { pathname: string; hashId: string | null } {
	const hashIdx = rawPath.indexOf('#');
	const hashPart = hashIdx >= 0 ? rawPath.slice(hashIdx + 1) : '';
	const withoutHash = hashIdx >= 0 ? rawPath.slice(0, hashIdx) : rawPath;
	const queryIdx = withoutHash.indexOf('?');
	const rawPathname = queryIdx >= 0 ? withoutHash.slice(0, queryIdx) : withoutHash;
	const trimmed = rawPathname.length > 1 ? rawPathname.replace(/\/+$/, '') : rawPathname;
	return {
		pathname: trimmed || '/admin',
		hashId: hashPart !== '' ? hashPart : null,
	};
}

function isAdminNavActive(itemTo: string, pathname: string): boolean {
	if (pathname === itemTo) return true;
	if (itemTo === '/admin/roles' && pathname.startsWith('/admin/roles')) return true;
	if (itemTo === '/admin/abuses' && pathname === '/admin/abuse-report-notification-recipient') return true;
	return false;
}

export function PakkiAdminShell({
	activePath,
	onNavigate,
	needWideArea = false,
	children,
}: PakkiAdminShellProps) {
	const hostBridge = useOptionalPakkiBridge();
	const snapshot = useOptionalPakkiSnapshot();
	const settingsBridge = useOptionalPakkiSettingsBridge();
	const { meta } = usePakkiInstanceMeta();

	const [hasUnresolvedAbuse, setHasUnresolvedAbuse] = useState(false);
	const [hasPendingApprovals, setHasPendingApprovals] = useState(false);
	const [searchIndex, setSearchIndex] = useState<readonly PakkiSettingsSearchIndexItem[]>([]);
	const [searchQuery, setSearchQuery] = useState('');
	const [searchSelectedIndex, setSearchSelectedIndex] = useState<number | null>(null);
	const [iconSearchOpen, setIconSearchOpen] = useState(false);
	const [popoverPos, setPopoverPos] = useState({ left: 72, top: 16 });
	const [manualMarker, setManualMarker] = useState<{ pathname: string; id: string } | null>(null);

	const rootElRef = useRef<HTMLDivElement | null>(null);
	const iconSearchBtnRef = useRef<HTMLButtonElement | null>(null);
	const iconSearchPopoverRef = useRef<HTMLDivElement | null>(null);

	const { pathname, hashId } = useMemo(() => parseAdminPath(activePath), [activePath]);
	const isAdminRoot = pathname === '/admin' || pathname === '';
	const isPakkiUi = snapshot ? snapshot.uiMode === 'pakki' : true;

	useEffect(() => {
		let cancelled = false;
		void pakkiApi<unknown[]>('admin/abuse-user-reports', { state: 'unresolved', limit: 1 })
			.then((res) => {
				if (!cancelled && Array.isArray(res) && res.length > 0) setHasUnresolvedAbuse(true);
			})
			.catch(() => {});
		void pakkiApi<unknown[]>('admin/show-users', { state: 'approved', origin: 'local', limit: 1 })
			.then((res) => {
				if (!cancelled && Array.isArray(res) && res.length > 0) setHasPendingApprovals(true);
			})
			.catch(() => {});
		return () => {
			cancelled = true;
		};
	}, []);

	useEffect(() => {
		if (!settingsBridge?.loadAdminSearchIndex) return undefined;
		let cancelled = false;
		void settingsBridge.loadAdminSearchIndex()
			.then((raw) => {
				if (!cancelled) setSearchIndex(raw);
			})
			.catch(() => {
				if (!cancelled) setSearchIndex([]);
			});
		return () => {
			cancelled = true;
		};
	}, [settingsBridge]);

	useEffect(() => {
		if (!isAdminRoot) return;
		hostBridge?.actions.setPageMetadata?.({
			title: pakkiI18n.ts.controlPanel,
			icon: 'ti ti-settings',
			needWideArea,
		});
	}, [hostBridge, isAdminRoot, needWideArea]);

	const openAdminLookup = useCallback((anchorEl: HTMLElement | null) => {
		void pakkiPopupMenu([
			{
				type: 'button',
				text: pakkiI18n.ts.user,
				icon: 'ti ti-user',
				action: () => {
					void pakkiLookupUser(onNavigate);
				},
			},
			{
				type: 'button',
				text: `${pakkiI18n.ts.user} (${pakkiI18n.ts.email})`,
				icon: 'ti ti-user',
				action: () => {
					void pakkiLookupUserByEmail(onNavigate);
				},
			},
			{
				type: 'button',
				text: pakkiI18n.ts.file,
				icon: 'ti ti-cloud',
				action: () => {
					void pakkiLookupFile(onNavigate);
				},
			},
			{
				type: 'button',
				text: pakkiI18n.ts.lookup,
				icon: 'ti ti-world-search',
				action: () => {
					void pakkiLookupApObject(onNavigate);
				},
			},
		], anchorEl);
	}, [onNavigate]);

	const createInvite = useCallback(async () => {
		try {
			const res = await pakkiApi<Misskey.entities.InviteCode[]>('admin/invite/create', {});
			const code = Array.isArray(res) ? res[0]?.code ?? '' : '';
			await pakkiAlert({ type: 'info', text: code });
		} catch (err) {
			await pakkiAlert({
				type: 'error',
				text: err instanceof Error ? err.message : pakkiI18n.ts.somethingHappened,
			});
		}
	}, []);

	const disableReg = meta?.disableRegistration ?? !(snapshot?.allowSignup ?? true);

	const menuGroups = useMemo<PakkiSettingsShellNavGroup[]>(() => [
		{
			id: 'quickAction',
			title: pakkiI18n.ts.quickAction,
			items: [
				{
					id: 'lookup',
					type: 'button',
					icon: 'ti ti-search',
					text: pakkiI18n.ts.lookup,
					action: openAdminLookup,
				},
				...(disableReg
					? [{
						id: 'invite-quick',
						type: 'button' as const,
						icon: 'ti ti-user-plus',
						text: pakkiI18n.ts.createInviteCode,
						action: () => createInvite(),
					}]
					: []),
			],
		},
		{
			id: 'administration',
			title: pakkiI18n.ts.administration,
			items: [
				{ id: 'overview', icon: 'ti ti-dashboard', text: pakkiI18n.ts.dashboard, to: '/admin/overview', active: isAdminNavActive('/admin/overview', pathname) },
				{ id: 'users', icon: 'ti ti-users', text: pakkiI18n.ts.users, to: '/admin/users', active: isAdminNavActive('/admin/users', pathname) },
				{ id: 'invites', icon: 'ti ti-user-plus', text: pakkiI18n.ts.invite, to: '/admin/invites', active: isAdminNavActive('/admin/invites', pathname) },
				{ id: 'approvals', icon: 'ti ti-user-check', text: pakkiI18n.ts.approvals, to: '/admin/approvals', active: isAdminNavActive('/admin/approvals', pathname) },
				{ id: 'roles', icon: 'ti ti-badges', text: pakkiI18n.ts.roles, to: '/admin/roles', active: isAdminNavActive('/admin/roles', pathname) },
				{ id: 'emojis', icon: 'ti ti-icons', text: pakkiI18n.ts.customEmojis, to: '/admin/emojis', active: isAdminNavActive('/admin/emojis', pathname) },
				{ id: 'emojis2', icon: 'ti ti-icons', text: `${pakkiI18n.ts.customEmojis}(beta)`, to: '/admin/emojis2', active: isAdminNavActive('/admin/emojis2', pathname) },
				{ id: 'avatarDecorations', icon: 'ti ti-sparkles', text: pakkiI18n.ts.avatarDecorations, to: '/admin/avatar-decorations', active: isAdminNavActive('/admin/avatar-decorations', pathname) },
				{ id: 'federation', icon: 'ti ti-whirl', text: pakkiI18n.ts.federation, to: '/admin/federation', active: isAdminNavActive('/admin/federation', pathname) },
				{ id: 'federationJobQueue', icon: 'ti ti-clock-play', text: pakkiI18n.ts.federationJobs, to: '/admin/federation-job-queue', active: isAdminNavActive('/admin/federation-job-queue', pathname) },
				{ id: 'jobQueue', icon: 'ti ti-clock-play', text: pakkiI18n.ts.jobQueue, to: '/admin/job-queue', active: isAdminNavActive('/admin/job-queue', pathname) },
				{ id: 'files', icon: 'ti ti-cloud', text: pakkiI18n.ts.files, to: '/admin/files', active: isAdminNavActive('/admin/files', pathname) },
				{ id: 'announcements', icon: 'ti ti-speakerphone', text: pakkiI18n.ts.announcements, to: '/admin/announcements', active: isAdminNavActive('/admin/announcements', pathname) },
				...(isPakkiUi ? [] : [{ id: 'ads', icon: 'ti ti-ad', text: pakkiI18n.ts.ads, to: '/admin/ads', active: isAdminNavActive('/admin/ads', pathname) }]),
				{ id: 'abuses', icon: 'ti ti-exclamation-circle', text: pakkiI18n.ts.abuseReports, to: '/admin/abuses', active: isAdminNavActive('/admin/abuses', pathname) },
				{ id: 'modlog', icon: 'ti ti-list-search', text: pakkiI18n.ts.moderationLogs, to: '/admin/modlog', active: isAdminNavActive('/admin/modlog', pathname) },
			],
		},
		{
			id: 'settings',
			title: pakkiI18n.ts.settings,
			items: [
				{ id: 'settings', icon: 'ti ti-settings', text: pakkiI18n.ts.general, to: '/admin/settings', active: isAdminNavActive('/admin/settings', pathname) },
				{ id: 'branding', icon: 'ti ti-paint', text: pakkiI18n.ts.branding, to: '/admin/branding', active: isAdminNavActive('/admin/branding', pathname) },
				{ id: 'moderation', icon: 'ti ti-shield', text: pakkiI18n.ts.moderation, to: '/admin/moderation', active: isAdminNavActive('/admin/moderation', pathname) },
				{ id: 'email-settings', icon: 'ti ti-mail', text: pakkiI18n.ts.emailServer, to: '/admin/email-settings', active: isAdminNavActive('/admin/email-settings', pathname) },
				{ id: 'object-storage', icon: 'ti ti-cloud', text: pakkiI18n.ts.objectStorage, to: '/admin/object-storage', active: isAdminNavActive('/admin/object-storage', pathname) },
				{ id: 'security', icon: 'ti ti-lock', text: pakkiI18n.ts.security, to: '/admin/security', active: isAdminNavActive('/admin/security', pathname) },
				{ id: 'relays', icon: 'ti ti-planet', text: pakkiI18n.ts.relays, to: '/admin/relays', active: isAdminNavActive('/admin/relays', pathname) },
				{ id: 'external-services', icon: 'ti ti-link', text: pakkiI18n.ts.externalServices, to: '/admin/external-services', active: isAdminNavActive('/admin/external-services', pathname) },
				{ id: 'system-webhook', icon: 'ti ti-webhook', text: 'Webhook', to: '/admin/system-webhook', active: isAdminNavActive('/admin/system-webhook', pathname) },
				{ id: 'performance', icon: 'ti ti-bolt', text: pakkiI18n.ts.performance, to: '/admin/performance', active: isAdminNavActive('/admin/performance', pathname) },
			],
		},
		{
			id: 'info',
			title: pakkiI18n.ts.info,
			items: [
				{ id: 'database', icon: 'ti ti-database', text: pakkiI18n.ts.database, to: '/admin/database', active: isAdminNavActive('/admin/database', pathname) },
			],
		},
	], [createInvite, disableReg, isPakkiUi, openAdminLookup, pathname]);

	const {
		layout: splitLayout,
		narrow,
		iconOnly,
	} = useAdaptiveSplitNav(rootElRef, menuGroups, {
		gapWidth: 20,
		forceNarrow: snapshot?.viewport === 'mobile',
		animation: snapshot?.animation,
		font: snapshot?.pakkiFont,
	});

	useEffect(() => {
		if (!narrow && isAdminRoot) {
			onNavigate('/admin/overview');
		}
	}, [isAdminRoot, narrow, onNavigate]);

	const searchIndexById = useMemo(() => new Map(searchIndex.map((item) => [item.id, item])), [searchIndex]);

	const searchResults = useMemo<SearchResultEntry[]>(() => {
		const q = searchQuery.trim();
		if (q === '' || searchIndex.length === 0) return [];
		const out: SearchResultEntry[] = [];
		const matched = new Set<string>();
		for (const item of searchIndex) {
			const hit = matchesSearchText(item.label, q)
				|| item.keywords.some((kw) => matchesSearchText(kw, q))
				|| (item.texts?.some((t) => matchesSearchText(t, q)) ?? false);
			if (!hit || matched.has(item.id)) continue;
			let path = item.path;
			let icon = item.icon;
			const parentLabels: string[] = [];
			for (let cur = item.parentId ? searchIndexById.get(item.parentId) : undefined; cur; cur = cur.parentId ? searchIndexById.get(cur.parentId) : undefined) {
				path ??= cur.path;
				icon ??= cur.icon;
				parentLabels.unshift(cur.label);
			}
			if (!path) continue;
			matched.add(item.id);
			out.push({ id: item.id, path, label: item.label, icon, isRoot: item.parentId == null, parentLabels });
			if (out.length >= MAX_SEARCH_RESULTS) break;
		}
		return out;
	}, [searchIndex, searchIndexById, searchQuery]);

	useEffect(() => {
		if (!iconSearchOpen) return undefined;
		if (!iconOnly) {
			setIconSearchOpen(false);
			return undefined;
		}
		const onDocPointer = (ev: MouseEvent) => {
			const target = ev.target as Node | null;
			if (!target) return;
			if (iconSearchPopoverRef.current?.contains(target) || iconSearchBtnRef.current?.contains(target)) return;
			setIconSearchOpen(false);
		};
		window.document.addEventListener('pointerdown', onDocPointer);
		return () => window.document.removeEventListener('pointerdown', onDocPointer);
	}, [iconOnly, iconSearchOpen]);

	const selectSearchResult = useCallback((entry: SearchResultEntry) => {
		setSearchQuery('');
		setSearchSelectedIndex(null);
		setIconSearchOpen(false);
		const targetPath = entry.isRoot ? entry.path : `${entry.path}#${entry.id}`;
		setManualMarker(entry.isRoot ? null : { pathname: entry.path, id: entry.id });
		onNavigate(targetPath);
	}, [onNavigate]);

	const handleSearchKeyDown = useCallback((ev: KeyboardEvent<HTMLElement>) => {
		if (searchResults.length === 0) {
			if (ev.key === 'Escape') {
				setSearchQuery('');
				setIconSearchOpen(false);
			}
			return;
		}
		if (ev.key === 'ArrowDown' || ev.key === 'Tab') {
			ev.preventDefault();
			setSearchSelectedIndex((prev) => (prev == null ? 0 : (prev + 1) % searchResults.length));
		} else if (ev.key === 'ArrowUp') {
			ev.preventDefault();
			setSearchSelectedIndex((prev) => (prev == null ? searchResults.length - 1 : (prev - 1 + searchResults.length) % searchResults.length));
		} else if (ev.key === 'Enter') {
			ev.preventDefault();
			selectSearchResult(searchResults[searchSelectedIndex ?? 0]!);
		} else if (ev.key === 'Escape') {
			setSearchQuery('');
			setSearchSelectedIndex(null);
			setIconSearchOpen(false);
		}
	}, [searchResults, searchSelectedIndex, selectSearchResult]);

	const noMaintainer = !(meta?.maintainerName || snapshot) || !meta?.maintainerName || !meta?.maintainerEmail;
	const noInquiryUrl = !meta?.inquiryUrl;
	const noBotProtection = !(meta?.disableRegistration || meta?.enableHcaptcha || meta?.enableRecaptcha || meta?.enableTurnstile || meta?.enableMcaptcha);
	const noEmailServer = !(meta?.enableEmail ?? snapshot?.enableEmail);

	const warnings = [
		hasUnresolvedAbuse && { key: 'abuse', text: pakkiI18n.ts.thereIsUnresolvedAbuseReportWarning, to: '/admin/abuses', actionText: pakkiI18n.ts.check },
		noMaintainer && meta && { key: 'maint', text: pakkiI18n.ts.noMaintainerInformationWarning, to: '/admin/settings', actionText: pakkiI18n.ts.configure },
		noInquiryUrl && meta && { key: 'inquiry', text: pakkiI18n.ts.noInquiryUrlWarning, to: '/admin/settings', actionText: pakkiI18n.ts.configure },
		noBotProtection && meta && { key: 'bot', text: pakkiI18n.ts.noBotProtectionWarning, to: '/admin/security', actionText: pakkiI18n.ts.configure },
		noEmailServer && meta && { key: 'email', text: pakkiI18n.ts.noEmailServerWarning, to: '/admin/email-settings', actionText: pakkiI18n.ts.configure },
		hasPendingApprovals && { key: 'approval', text: pakkiI18n.ts.pendingUserApprovals, to: '/admin/approvals', actionText: pakkiI18n.ts.check },
	].filter((w): w is { key: string; text: string; to: string; actionText: string } => Boolean(w));

	const renderLinkWarn = (w: { key: string; text: string; to: string; actionText: string }) => h(PakkiInfo, { key: w.key, warn: true },
		h('div', { className: shellStyles.bannerText },
			h('span', null,
				w.text,
				' ',
				h('a', {
					href: w.to,
					className: '_link',
					onClick: (ev: ReactMouseEvent<HTMLAnchorElement>) => {
						if (ev.metaKey || ev.ctrlKey || ev.shiftKey || ev.altKey || ev.button !== 0) return;
						ev.preventDefault();
						onNavigate(w.to);
					},
				}, w.actionText),
			),
		),
	);

	const renderMenuItem = (item: PakkiSettingsShellNavItem, idx: number, isGrid: boolean) => {
		const key = item.id ?? `item-${idx}`;
		const iconNode = item.icon ? h('i', { className: cx(shellStyles.menuItemIcon, item.icon), 'aria-hidden': true }) : null;
		const cls = cx(
			shellStyles.menuItem,
			isGrid && shellStyles.menuItemGrid,
			iconOnly && !isGrid && shellStyles.menuItemIconOnly,
			splitLayout.mode === 'wide-full' && !isGrid && shellStyles.menuItemNowrap,
			item.active && shellStyles.menuItemActive,
			item.danger && shellStyles.menuItemDanger,
		);
		if (item.type === 'button') {
			return h('button', {
				key,
				type: 'button',
				className: cls,
				title: iconOnly ? item.text : undefined,
				onClick: (ev: ReactMouseEvent<HTMLButtonElement>) => {
					void item.action(ev.currentTarget);
				},
			}, iconNode, !iconOnly && h('span', { className: shellStyles.menuItemLabel }, item.text));
		}
		const href = item.type === 'a' ? item.href : item.to;
		return h('a', {
			key,
			href,
			className: cls,
			title: iconOnly ? item.text : undefined,
			onClick: (ev: ReactMouseEvent<HTMLAnchorElement>) => {
				if (item.type === 'a') return;
				if (ev.metaKey || ev.ctrlKey || ev.shiftKey || ev.altKey || ev.button !== 0) return;
				ev.preventDefault();
				onNavigate(item.to);
			},
		}, iconNode, !iconOnly && h('span', { className: shellStyles.menuItemLabel }, item.text));
	};

	const renderSearchResults = () => h('div', { className: shellStyles.searchResults },
		searchResults.map((entry, idx) => h('button', {
			key: entry.id,
			type: 'button',
			className: cx(shellStyles.searchResultItem, searchSelectedIndex === idx && shellStyles.searchResultItemSelected),
			onClick: () => selectSearchResult(entry),
		},
		entry.icon && h('i', { className: cx(shellStyles.searchResultIcon, entry.icon), 'aria-hidden': true }),
		h('span', { className: shellStyles.searchResultText },
			h('span', { className: shellStyles.searchResultLabel }, entry.label),
			entry.parentLabels.length > 0 && h('span', { className: shellStyles.searchResultPath }, entry.parentLabels.join(' > ')),
		),
		)),
	);

	const showSearchResults = !iconOnly && normalizeSearchQuery(searchQuery) !== '' && searchResults.length > 0;
	const activeMarkerId = hashId ?? (manualMarker?.pathname === pathname ? manualMarker.id : null);
	const navStyle = !narrow && splitLayout.navWidthPx != null
		? { width: `${splitLayout.navWidthPx}px`, flex: `0 0 ${splitLayout.navWidthPx}px` }
		: undefined;
	const showNav = !narrow || isAdminRoot;
	const showMain = !(narrow && isAdminRoot);
	const instanceIcon = meta?.iconUrl || snapshot?.instanceIconUrl || '/favicon.ico';

	return h(PakkiSearchMarkerProvider, {
		targetId: activeMarkerId,
		searchIndex,
	},
	h('div', {
		className: cx(shellStyles.shellSpacer, needWideArea && shellStyles.shellSpacerWide),
		style: needWideArea ? { maxWidth: '100%' } : undefined,
	},
	h('div', {
		ref: rootElRef,
		className: cx(shellStyles.shellRoot, !narrow && shellStyles.shellRootWide),
		'data-pakki-admin-shell': 'true',
		'data-pakki-split-layout': 'true',
		'data-pakki-split-mode': splitLayout.mode,
	},
	h('div', { className: shellStyles.shellBody },
		showNav && h('aside', {
			className: cx(shellStyles.navCol, !narrow && shellStyles.navColWide, iconOnly && shellStyles.navColIconOnly),
			style: navStyle,
		},
		h('div', { className: cx(shellStyles.profileCard, iconOnly && shellStyles.profileCardCompact) },
			h('img', {
				src: instanceIcon,
				alt: '',
				style: {
					width: iconOnly ? 32 : 42,
					height: iconOnly ? 32 : 42,
					borderRadius: 'var(--pakki-radius-icon)',
					cornerShape: 'var(--pakki-corner)',
					margin: 'auto',
					display: 'block',
				},
			}),
		),
		h('div', { className: shellStyles.navStack },
			!iconOnly && warnings.map(renderLinkWarn),
			searchIndex.length > 0 && (iconOnly
				? h('button', {
					ref: iconSearchBtnRef,
					type: 'button',
					className: cx('_button', shellStyles.iconSearchBtn),
					title: pakkiI18n.ts.search,
					'aria-label': pakkiI18n.ts.search,
					onClick: () => {
						if (!iconSearchOpen && iconSearchBtnRef.current) {
							const rect = iconSearchBtnRef.current.getBoundingClientRect();
							setPopoverPos({ left: Math.round(rect.right + 10), top: Math.round(rect.top) });
						}
						setIconSearchOpen((p) => !p);
					},
				}, h('i', { className: 'ti ti-search', 'aria-hidden': true }))
				: h('div', { className: shellStyles.menuSearchWrap },
					h(PakkiInput, {
						type: 'search',
						value: searchQuery,
						placeholder: pakkiI18n.ts.search,
						ariaLabel: pakkiI18n.ts.search,
						prefix: h('i', { className: 'ti ti-search', 'aria-hidden': true }),
						onChange: (next) => setSearchQuery(String(next ?? '')),
						onKeyDown: handleSearchKeyDown,
					}),
				)),
			showSearchResults
				? renderSearchResults()
				: h('nav', { 'aria-label': pakkiI18n.ts.controlPanel },
					menuGroups.map((group, gIdx) => h('div', {
						key: group.id ?? `g_${gIdx}`,
						className: cx(shellStyles.menuGroup, narrow && shellStyles.menuGroupGrid, iconOnly && !narrow && shellStyles.menuGroupIconOnly),
					},
					group.title && !iconOnly && h('div', { className: shellStyles.menuGroupTitle }, group.title),
					h('div', { className: cx(shellStyles.menuItems, narrow && shellStyles.menuItemsGrid) },
						group.items.map((item, idx) => renderMenuItem(item, idx, narrow)),
					),
					)),
				),
		),
		),
		showMain && h('main', { className: shellStyles.mainCol, 'data-pakki-split-content': 'true' },
			narrow && pathname === '/admin/overview' && h('div', { className: shellStyles.settingsHeader },
				h('a', {
					href: '/admin',
					className: shellStyles.settingsHeaderBack,
					'aria-label': pakkiI18n.ts.controlPanel,
					onClick: (ev: ReactMouseEvent<HTMLAnchorElement>) => {
						if (ev.metaKey || ev.ctrlKey || ev.shiftKey || ev.altKey || ev.button !== 0) return;
						ev.preventDefault();
						onNavigate('/admin');
					},
				}, h('i', { className: 'ti ti-arrow-left', 'aria-hidden': true })),
				h('div', { className: shellStyles.settingsTitleWrap },
					h('i', { className: cx(shellStyles.settingsTitleIcon, 'ti ti-dashboard'), 'aria-hidden': true }),
					h('h1', { className: shellStyles.settingsTitle }, pakkiI18n.ts.dashboard),
				),
			),
			h('div', { className: shellStyles.mainContent }, children),
		),
	),
	iconOnly && iconSearchOpen && searchIndex.length > 0 && typeof window !== 'undefined' && window.document?.body
		? createPortal(
			h('div', {
				ref: iconSearchPopoverRef,
				className: cx(shellStyles.iconSearchPopover, '_popup'),
				style: { left: `${popoverPos.left}px`, top: `${popoverPos.top}px` },
			},
			h(PakkiInput, {
				type: 'search',
				value: searchQuery,
				placeholder: pakkiI18n.ts.search,
				ariaLabel: pakkiI18n.ts.search,
				autofocus: true,
				prefix: h('i', { className: 'ti ti-search', 'aria-hidden': true }),
				onChange: (next) => setSearchQuery(String(next ?? '')),
				onKeyDown: handleSearchKeyDown,
			}),
			searchQuery.trim() !== '' && renderSearchResults(),
			),
			window.document.body,
		)
		: null,
	),
	),
	);
}
