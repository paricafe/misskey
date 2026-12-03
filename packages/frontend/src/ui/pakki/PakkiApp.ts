/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { memo, useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { cx, h } from './h.js';
import { shouldUseWideLayout } from './layout-rules.js';
import { PakkiNavRail } from './PakkiNavRail.js';
import { PakkiTopBar } from './PakkiTopBar.js';
import { PakkiQuickComposer } from './PakkiQuickComposer.js';
import { PakkiRightRail } from './PakkiRightRail.js';
import { PakkiCommandPalette } from './PakkiCommandPalette.js';
import { PakkiMobileNav } from './PakkiMobileNav.js';
import shellStyles from './pakki-shell.module.scss';
import type { PakkiBridge, PakkiOverlayState, PakkiSlotTargets } from './types.js';

type PakkiAppProps = {
	bridge: PakkiBridge;
	onSlotsReady: (slots: PakkiSlotTargets) => void;
};

function isEditableElement(target: EventTarget | null): boolean {
	if (!(target instanceof HTMLElement)) return false;
	const tag = target.tagName;
	return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target.isContentEditable;
}

export const PakkiApp = memo<PakkiAppProps>(({ bridge, onSlotsReady }) => {
	const snapshot = useSyncExternalStore(bridge.subscribe, bridge.getSnapshot, bridge.getSnapshot);
	const [overlay, setOverlay] = useState<PakkiOverlayState>({ kind: 'none' });
	const [wideOverride, setWideOverride] = useState(false);

	const shellElRef = useRef<HTMLDivElement | null>(null);
	const searchInputElRef = useRef<HTMLInputElement | null>(null);
	const slotsRef = useRef<PakkiSlotTargets>({
		page: null,
		banners: null,
		widgets: null,
	});
	const lastEmittedRef = useRef<PakkiSlotTargets>({
		page: null,
		banners: null,
		widgets: null,
	});

	const notifySlotsIfChanged = useCallback(() => {
		const next = slotsRef.current;
		const prev = lastEmittedRef.current;
		if (next.page === prev.page && next.banners === prev.banners && next.widgets === prev.widgets) {
			return;
		}
		lastEmittedRef.current = { ...next };
		onSlotsReady(lastEmittedRef.current);
	}, [onSlotsReady]);

	const setBannersSlotRef = useCallback((node: HTMLDivElement | null) => {
		slotsRef.current.banners = node;
		notifySlotsIfChanged();
	}, [notifySlotsIfChanged]);

	const setPageSlotRef = useCallback((node: HTMLDivElement | null) => {
		slotsRef.current.page = node;
		notifySlotsIfChanged();
	}, [notifySlotsIfChanged]);

	const setWidgetsSlotRef = useCallback((node: HTMLDivElement | null) => {
		slotsRef.current.widgets = node;
		notifySlotsIfChanged();
	}, [notifySlotsIfChanged]);

	const setSearchInputRef = useCallback((node: HTMLInputElement | null) => {
		searchInputElRef.current = node;
	}, []);

	const scrollToTop = useCallback(() => {
		shellElRef.current?.scrollTo({ top: 0, behavior: snapshot.animation ? 'smooth' : 'instant' });
	}, [snapshot.animation]);

	const toggleWide = useCallback(() => {
		setWideOverride((prev) => !prev);
	}, []);

	const dismissOverlay = useCallback(() => {
		setOverlay({ kind: 'none' });
	}, []);

	const wideLayout = shouldUseWideLayout(snapshot.fullPath, snapshot.pageNeedWideArea, wideOverride);
	const isMobile = snapshot.viewport === 'mobile';
	const hideRightRail = isMobile || snapshot.viewport !== 'desktop' || wideLayout;

	useEffect(() => {
		const handleKeydown = (ev: globalThis.KeyboardEvent) => {
			if ((ev.metaKey || ev.ctrlKey) && ev.key.toLowerCase() === 'k') {
				ev.preventDefault();
				setOverlay((prev) => prev.kind === 'commandPalette' ? { kind: 'none' } : { kind: 'commandPalette' });
				return;
			}
			if (ev.key === 'Escape') {
				setOverlay((prev) => prev.kind === 'none' ? prev : { kind: 'none' });
				return;
			}
			if (ev.key === '/' && !ev.metaKey && !ev.ctrlKey && !ev.altKey && !isEditableElement(ev.target)) {
				ev.preventDefault();
				if (!hideRightRail && searchInputElRef.current) {
					searchInputElRef.current.focus();
				} else {
					setOverlay({ kind: 'commandPalette' });
				}
				return;
			}
			if (ev.key.toLowerCase() === 'n' && !ev.metaKey && !ev.ctrlKey && !ev.altKey && !isEditableElement(ev.target) && snapshot.user) {
				ev.preventDefault();
				ev.stopPropagation();
				const quickInput = window.document.querySelector<HTMLTextAreaElement>('[data-pakki-quick-composer-input="true"]');
				if (quickInput) {
					quickInput.focus();
				} else {
					void bridge.actions.openCompose();
				}
			}
		};

		window.addEventListener('keydown', handleKeydown, true);
		return () => window.removeEventListener('keydown', handleKeydown, true);
	}, [bridge.actions, hideRightRail, snapshot.user]);

	useEffect(() => {
		window.document.body.dataset.pakkiDrawerOpen = overlay.kind === 'mobileDrawer' ? 'true' : 'false';
		return () => {
			delete window.document.body.dataset.pakkiDrawerOpen;
		};
	}, [overlay.kind]);

	useEffect(() => {
		setOverlay((prev) => prev.kind === 'none' ? prev : { kind: 'none' });
	}, [snapshot.fullPath]);

	return h('div', {
		ref: shellElRef,
		className: shellStyles.shell,
		'data-pakki-viewport': snapshot.viewport,
		onClick: (ev) => {
			if (overlay.kind === 'moreMenu' || overlay.kind === 'timelineFilter') {
				const target = ev.target;
				if (target instanceof Element && !target.closest('[aria-haspopup="menu"], [aria-haspopup="dialog"], [role="dialog"], [role="menu"]')) {
					setOverlay({ kind: 'none' });
				}
			}
		},
	},
	h('div', {
		className: cx(shellStyles.layout, wideLayout && shellStyles.layoutWide),
	},
	!isMobile && h(PakkiNavRail, {
		snapshot,
		actions: bridge.actions,
		overlay,
		wideOverride,
		onSetOverlay: setOverlay,
		onToggleWide: toggleWide,
		onScrollToTop: scrollToTop,
	}),

	h('main', {
		className: cx(
			shellStyles.centerColumn,
			wideLayout && !isMobile && shellStyles.centerColumnWide,
			isMobile && shellStyles.centerColumnMobile,
		),
	},
	h(PakkiTopBar, {
		snapshot,
		actions: bridge.actions,
		overlay,
		onSetOverlay: setOverlay,
		onScrollToTop: scrollToTop,
	}),

	h('div', {
		id: 'pakki-banners-slot',
		ref: setBannersSlotRef,
		className: shellStyles.bannersSlot,
	}),

	h(PakkiQuickComposer, {
		snapshot,
		actions: bridge.actions,
	}),

	h('div', {
		id: 'pakki-page-slot',
		ref: setPageSlotRef,
		className: shellStyles.pageSlot,
	}),
	),

	h(PakkiRightRail, {
		snapshot,
		actions: bridge.actions,
		hidden: hideRightRail,
		widgetsSlotRef: setWidgetsSlotRef,
		searchInputRef: setSearchInputRef,
		onSetOverlay: setOverlay,
	}),
	),

	isMobile && h(PakkiMobileNav, {
		snapshot,
		actions: bridge.actions,
		overlay,
		onSetOverlay: setOverlay,
		onScrollToTop: scrollToTop,
	}),

	h(PakkiCommandPalette, {
		isOpen: overlay.kind === 'commandPalette',
		snapshot,
		actions: bridge.actions,
		wideOverride,
		onToggleWide: toggleWide,
		onDismiss: dismissOverlay,
	}),
	);
});
