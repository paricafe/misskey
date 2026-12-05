/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import type { MouseEvent as ReactMouseEvent, ReactNode } from 'react';
import { pakkiI18n } from '../core/runtime.js';
import { cx, h } from '../shell/h.js';
import { PakkiButton } from '../ui/PakkiButton.js';
import { PakkiModal } from './PakkiModal.js';
import type { PakkiModalHandle } from './PakkiModal.js';
import styles from './pakki-popups-banners.module.scss';

export type PakkiAnnouncementItem = {
	id: string;
	title: string;
	text: string;
	icon?: 'info' | 'warning' | 'error' | 'success' | string;
	display?: 'banner' | 'dialog' | 'normal' | string;
	needConfirmationToRead?: boolean;
};

export function PakkiReloadSuggestionBanner({
	showing,
	onReload,
	onSkip,
}: {
	showing: boolean;
	onReload: () => void;
	onSkip: () => void;
}) {
	if (!showing) return null;
	return h('div', { className: styles.bannerBarAccent },
		h('span', { className: cx(styles.bannerIcon, styles.bannerIconBlink) }, h('i', { className: 'ti ti-info-circle' })),
		h('span', { className: styles.bannerTitleBlink }, pakkiI18n.ts.reloadRequiredToApplySettings),
		h('span', { className: styles.bannerBody },
			h('button', { type: 'button', className: '_textButton', style: { color: 'var(--MI_THEME-fgOnAccent)' }, onClick: onReload }, pakkiI18n.ts.reload),
			' | ',
			h('button', { type: 'button', className: '_textButton', style: { color: 'var(--MI_THEME-fgOnAccent)' }, onClick: onSkip }, pakkiI18n.ts.skip),
		),
	);
}

export function PakkiPreferenceRestoreBanner({
	showing,
	onRestore,
	onSkip,
}: {
	showing: boolean;
	onRestore: () => void;
	onSkip: () => void;
}) {
	if (!showing) return null;
	return h('div', { className: styles.bannerSurfaceBar },
		h('span', { className: styles.bannerIcon }, h('i', { className: 'ti ti-info-circle' })),
		h('span', { className: styles.bannerTitle }, pakkiI18n.ts._preferencesBackup.backupFound),
		h('span', { className: styles.bannerBody },
			h('button', { type: 'button', className: '_textButton', onClick: onRestore }, pakkiI18n.ts.restore),
			' | ',
			h('button', { type: 'button', className: '_textButton', onClick: onSkip }, pakkiI18n.ts.skip),
		),
	);
}

export function PakkiThemePreviewBanner({
	showing,
	onRestore,
	onOpenSettings,
}: {
	showing: boolean;
	onRestore: () => void;
	onOpenSettings: () => void;
}) {
	if (!showing) return null;
	return h('div', { className: styles.bannerBarAccent },
		h('span', { className: cx(styles.bannerIcon, styles.bannerIconBlink) }, h('i', { className: 'ti ti-info-circle' })),
		h('span', { className: styles.bannerTitleStatic }, pakkiI18n.ts.previewingTheme),
		h('span', { className: styles.bannerBody },
			h('button', { type: 'button', className: '_textButton', style: { color: 'var(--MI_THEME-fgOnAccent)' }, onClick: onRestore }, pakkiI18n.ts.previewingThemeRestore),
			' | ',
			h('a', {
				href: '/settings/theme',
				className: '_textButton',
				style: { color: 'var(--MI_THEME-fgOnAccent)' },
				onClick: (ev: ReactMouseEvent<HTMLAnchorElement>) => {
					ev.preventDefault();
					onOpenSettings();
				},
			}, pakkiI18n.ts.settings),
		),
	);
}

export function PakkiAnnouncementBanner({
	announcements,
	onNavigateAnnouncement,
}: {
	announcements: readonly PakkiAnnouncementItem[];
	onNavigateAnnouncement?: (id: string) => void;
}) {
	const banners = announcements.filter((x) => !x.display || x.display === 'banner');
	if (banners.length === 0) return null;

	return h('div', { className: styles.announcementsList },
		banners.map((item) => h('a', {
			key: item.id,
			href: `/announcements/${item.id}`,
			className: styles.announcementItem,
			onClick: (ev: ReactMouseEvent<HTMLAnchorElement>) => {
				if (!onNavigateAnnouncement) return;
				ev.preventDefault();
				onNavigateAnnouncement(item.id);
			},
		},
		h('span', { className: styles.bannerIcon },
			item.icon === 'warning'
				? h('i', { className: 'ti ti-alert-triangle', style: { color: 'var(--MI_THEME-warn)' } })
				: item.icon === 'error'
					? h('i', { className: 'ti ti-circle-x', style: { color: 'var(--MI_THEME-error)' } })
					: item.icon === 'success'
						? h('i', { className: 'ti ti-check', style: { color: 'var(--MI_THEME-success)' } })
						: h('i', { className: 'ti ti-info-circle' }),
		),
		h('span', { className: styles.announcementTitle }, item.title),
		h('span', { className: styles.bannerBody }, item.text),
		)),
	);
}

export function PakkiTopBanners({
	reloadSuggestion,
	preferenceRestore,
	themePreview,
	announcements,
}: {
	reloadSuggestion?: { showing: boolean; onReload: () => void; onSkip: () => void };
	preferenceRestore?: { showing: boolean; onRestore: () => void; onSkip: () => void };
	themePreview?: { showing: boolean; onRestore: () => void; onOpenSettings: () => void };
	announcements?: { items: readonly PakkiAnnouncementItem[]; onNavigateAnnouncement?: (id: string) => void };
}) {
	const hasAny = Boolean(
		reloadSuggestion?.showing
		|| preferenceRestore?.showing
		|| themePreview?.showing
		|| (announcements && announcements.items.some((x) => !x.display || x.display === 'banner')),
	);
	if (!hasAny) return null;

	return h('div', { className: styles.bannersWrap },
		reloadSuggestion && h(PakkiReloadSuggestionBanner, reloadSuggestion),
		preferenceRestore && h(PakkiPreferenceRestoreBanner, preferenceRestore),
		themePreview && h(PakkiThemePreviewBanner, themePreview),
		announcements && h(PakkiAnnouncementBanner, {
			announcements: announcements.items,
			onNavigateAnnouncement: announcements.onNavigateAnnouncement,
		}),
	);
}

export function PakkiAnnouncementDialog({
	announcement,
	renderText,
	onConfirmRead,
	onClosed,
}: {
	announcement: PakkiAnnouncementItem;
	renderText?: (text: string) => ReactNode;
	onConfirmRead: (announcement: PakkiAnnouncementItem) => Promise<boolean> | boolean;
	onClosed?: () => void;
}) {
	const modalRef = useRef<PakkiModalHandle | null>(null);
	const rootElRef = useRef<HTMLDivElement | null>(null);
	const bottomElRef = useRef<HTMLDivElement | null>(null);
	const [hasReachedBottom, setHasReachedBottom] = useState(false);

	useEffect(() => {
		const rootEl = rootElRef.current;
		const bottomEl = bottomElRef.current;
		if (!rootEl || !bottomEl) {
			setHasReachedBottom(true);
			return undefined;
		}
		const bottomRect = bottomEl.getBoundingClientRect();
		const rootRect = rootEl.getBoundingClientRect();
		if (
			(rootRect.width === 0 && rootRect.height === 0)
			|| (bottomRect.top >= rootRect.top && bottomRect.top <= rootRect.bottom - 66)
		) {
			setHasReachedBottom(true);
			return undefined;
		}
		if (typeof window.IntersectionObserver !== 'function') {
			setHasReachedBottom(true);
			return undefined;
		}
		const observer = new window.IntersectionObserver((entries) => {
			if (entries.some((entry) => entry.isIntersecting)) {
				setHasReachedBottom(true);
				observer.disconnect();
			}
		}, {
			root: rootEl,
			rootMargin: '0px 0px -75px 0px',
		});
		observer.observe(bottomEl);
		return () => observer.disconnect();
	}, []);

	const handleBgClick = useCallback(() => {
		rootElRef.current?.animate?.([
			{ offset: 0, transform: 'scale(1)' },
			{ offset: 0.5, transform: 'scale(1.1)' },
			{ offset: 1, transform: 'scale(1)' },
		], { duration: 100 });
	}, []);

	const handleOk = useCallback(async () => {
		const accepted = await onConfirmRead(announcement);
		if (!accepted) return;
		modalRef.current?.close();
	}, [announcement, onConfirmRead]);

	return h(PakkiModal, {
		ref: modalRef,
		zPriority: 'middle',
		preferType: 'dialog',
		onClick: handleBgClick,
		onClosed,
	},
	h('div', { ref: rootElRef, className: styles.announcementDialog, role: 'dialog', 'aria-modal': true },
		h('div', { className: styles.announcementDialogHeader },
			h('span', { className: styles.announcementDialogIcon },
				announcement.icon === 'warning'
					? h('i', { className: 'ti ti-alert-triangle', style: { color: 'var(--MI_THEME-warn)' } })
					: announcement.icon === 'error'
						? h('i', { className: 'ti ti-circle-x', style: { color: 'var(--MI_THEME-error)' } })
						: announcement.icon === 'success'
							? h('i', { className: 'ti ti-check', style: { color: 'var(--MI_THEME-success)' } })
							: h('i', { className: 'ti ti-info-circle' }),
			),
			h('span', { className: styles.announcementDialogTitle }, announcement.title),
		),
		h('div', { className: styles.announcementDialogText }, renderText ? renderText(announcement.text) : announcement.text),
		h('div', { ref: bottomElRef }),
		h('div', { className: styles.announcementDialogFooter },
			h(PakkiButton, {
				primary: true,
				full: true,
				disabled: !hasReachedBottom,
				onClick: () => void handleOk(),
			}, hasReachedBottom ? pakkiI18n.ts.close : pakkiI18n.ts.scrollToClose),
		),
	),
	);
}
