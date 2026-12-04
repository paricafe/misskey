/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createStandalonePakkiBridge } from '@/core/bridge.js';
import { canAccessDirectMessages } from '@/core/direct-message.js';
import { useOverlaySnapshot } from '@/core/overlay.js';
import { goBack, isTimelineRouteMatch, useRouteMatch, useRouteTransitionState } from '@/core/router.js';
import { getInstance, useSession } from '@/core/session.js';
import { applyPakkiDocumentState, resolveViewportMode } from '@/core/theme.js';
import { OverlayPortals } from '@/modals/OverlayPortals.js';
import { useEdgeSwipe } from '@/motion/gestures.js';
import { RouteTransitionStage } from '@/motion/route-transition.js';
import { Spring1D, SPRING_PRESETS, hapticTick, motionEnabled } from '@/motion/spring.js';
import { RouteContent } from '@/route-views.js';
import { PakkiApp } from '@/shell/PakkiApp.js';
import { PakkiBanners } from '@/shell/PakkiBanners.js';
import { isPakkiPeerRoute } from '@/shell/layout-rules.js';
import { TimelineView } from '@/timeline/TimelineView.js';

const MediaLightbox = lazy(() => import('@/modals/MediaLightbox.js').then((m) => ({ default: m.MediaLightbox })));
const ReactionPickerPopover = lazy(() => import('@/modals/ReactionPickerPopover.js').then((m) => ({ default: m.ReactionPickerPopover })));
const PostFormModal = lazy(() => import('@/modals/PostFormModal.js').then((m) => ({ default: m.PostFormModal })));
const DrivePickerModal = lazy(() => import('@/modals/DrivePickerModal.js').then((m) => ({ default: m.DrivePickerModal })));
const UserPickerModal = lazy(() => import('@/modals/UserPickerModal.js').then((m) => ({ default: m.UserPickerModal })));

export function App() {
	const route = useRouteMatch();
	const transition = useRouteTransitionState();
	const { account } = useSession();
	const { modals } = useOverlaySnapshot();
	const bridge = useMemo(() => createStandalonePakkiBridge(), []);
	const [isMobile, setIsMobile] = useState(() => (typeof window !== 'undefined' ? resolveViewportMode() === 'mobile' : false));
	const loadedModalsRef = useRef({
		lightbox: false,
		reactionPicker: false,
		postForm: false,
		drivePicker: false,
		userPicker: false,
	});
	const backSwipeSpringRef = useRef<Spring1D | null>(null);
	const backSwipeDxRef = useRef(0);

	if (modals.lightbox) loadedModalsRef.current.lightbox = true;
	if (modals.reactionPicker) loadedModalsRef.current.reactionPicker = true;
	if (modals.postForm) loadedModalsRef.current.postForm = true;
	if (modals.drivePicker) loadedModalsRef.current.drivePicker = true;
	if (modals.userPicker) loadedModalsRef.current.userPicker = true;

	useEffect(() => () => {
		backSwipeSpringRef.current?.stop();
		bridge.dispose();
	}, [bridge]);

	useEffect(() => {
		const onResize = () => setIsMobile(resolveViewportMode() === 'mobile');
		window.addEventListener('resize', onResize);
		return () => window.removeEventListener('resize', onResize);
	}, []);

	useEffect(() => {
		applyPakkiDocumentState({ isTimelineRoute: isTimelineRouteMatch(route) });
	}, [route]);

	const applyBackSwipeOffset = useCallback((dx: number) => {
		const slot = window.document.getElementById('pakki-page-slot');
		if (!slot) return;
		if (dx <= 0.5) {
			slot.style.transform = '';
			slot.style.opacity = '';
			return;
		}
		const clamped = Math.min(dx, Math.max(180, window.innerWidth * 0.55));
		slot.style.transform = `translate3d(${clamped.toFixed(1)}px, 0, 0)`;
		slot.style.opacity = Math.max(0.76, 1 - clamped / (window.innerWidth * 2.2)).toFixed(3);
	}, []);

	const chatAvailable = canAccessDirectMessages(account, getInstance().federation);
	const isIosSafari = typeof window !== 'undefined'
		&& (/iP(?:hone|ad|od)/.test(window.navigator.userAgent) || (window.navigator.platform === 'MacIntel' && window.navigator.maxTouchPoints > 1));
	const canEdgeBack = isMobile && !isIosSafari && !isPakkiPeerRoute(route.fullPath, Boolean(account), chatAvailable);

	useEffect(() => {
		if (!canEdgeBack) {
			backSwipeSpringRef.current?.stop();
			backSwipeDxRef.current = 0;
			applyBackSwipeOffset(0);
		}
		return () => {
			backSwipeSpringRef.current?.stop();
			backSwipeDxRef.current = 0;
			applyBackSwipeOffset(0);
		};
	}, [applyBackSwipeOffset, canEdgeBack, route.fullPath]);

	useEdgeSwipe({
		enabled: canEdgeBack,
		edgeWidth: 24,
		triggerPx: 76,
		velocityPx: 380,
		onMove: (dx) => {
			backSwipeSpringRef.current?.stop();
			backSwipeDxRef.current = dx;
			applyBackSwipeOffset(dx);
		},
		onCommit: () => {
			backSwipeSpringRef.current?.stop();
			backSwipeDxRef.current = 0;
			applyBackSwipeOffset(0);
			hapticTick('tap');
			goBack();
		},
		onCancel: (vx) => {
			const from = backSwipeDxRef.current;
			backSwipeDxRef.current = 0;
			if (!motionEnabled() || from <= 2) {
				applyBackSwipeOffset(0);
				return;
			}
			if (!backSwipeSpringRef.current) backSwipeSpringRef.current = new Spring1D(from);
			const sp = backSwipeSpringRef.current;
			sp.stop();
			sp.setImmediate(from);
			sp.animateTo({
				to: 0,
				velocity: vx,
				config: SPRING_PRESETS.sheet,
				onWrite: (v) => applyBackSwipeOffset(Math.max(0, v)),
				onComplete: () => applyBackSwipeOffset(0),
			});
		},
	});

	const isDirectTimeline = route.name === 'timeline' && account != null;
	const loaded = loadedModalsRef.current;

	return (
		<>
			<PakkiApp bridge={bridge} banners={<PakkiBanners />}>
				<RouteTransitionStage
					key={isDirectTimeline ? 'timeline' : 'page'}
					routeKey={route.fullPath}
					direction={transition.direction}
					navSeq={transition.navSeq}
				>
					{isDirectTimeline ? <TimelineView /> : <RouteContent route={route} />}
				</RouteTransitionStage>
			</PakkiApp>
			<OverlayPortals />
			{(loaded.lightbox || loaded.reactionPicker || loaded.postForm || loaded.drivePicker || loaded.userPicker) && (
				<Suspense fallback={null}>
					{loaded.lightbox && <MediaLightbox />}
					{loaded.reactionPicker && <ReactionPickerPopover />}
					{loaded.postForm && <PostFormModal />}
					{loaded.drivePicker && <DrivePickerModal />}
					{loaded.userPicker && <UserPickerModal />}
				</Suspense>
			)}
		</>
	);
}
