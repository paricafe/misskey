/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Suspense, lazy, useEffect, useMemo, useState } from 'react';
import { createStandalonePakkiBridge } from '@/core/bridge.js';
import { useOverlaySnapshot } from '@/core/overlay.js';
import { goBack, isTimelineRouteMatch, useRouteMatch, useRouteTransitionState } from '@/core/router.js';
import { useSession } from '@/core/session.js';
import { applyPakkiDocumentState } from '@/core/theme.js';
import { OverlayPortals } from '@/modals/OverlayPortals.js';
import { useEdgeSwipe } from '@/motion/gestures.js';
import { RouteTransitionStage } from '@/motion/route-transition.js';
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
	const [isNarrow, setIsNarrow] = useState(() => (typeof window !== 'undefined' ? window.innerWidth < 720 : false));

	useEffect(() => () => bridge.dispose(), [bridge]);

	useEffect(() => {
		const onResize = () => setIsNarrow(window.innerWidth < 720);
		window.addEventListener('resize', onResize);
		return () => window.removeEventListener('resize', onResize);
	}, []);

	useEffect(() => {
		applyPakkiDocumentState({ isTimelineRoute: isTimelineRouteMatch(route) });
	}, [route]);

	useEdgeSwipe({
		enabled: isNarrow && !isPakkiPeerRoute(route.fullPath, Boolean(account), false),
		edgeWidth: 24,
		triggerPx: 76,
		velocityPx: 380,
		onMove: () => {},
		onCommit: () => goBack(),
		onCancel: () => {},
	});

	const isDirectTimeline = route.name === 'timeline' && account != null;

	return (
		<>
			<PakkiApp bridge={bridge} banners={<PakkiBanners />}>
				{isDirectTimeline ? (
					<TimelineView />
				) : (
					<RouteTransitionStage
						routeKey={route.fullPath}
						direction={transition.direction}
						navSeq={transition.navSeq}
					>
						<RouteContent route={route} />
					</RouteTransitionStage>
				)}
			</PakkiApp>
			<OverlayPortals />
			{(modals.lightbox || modals.reactionPicker || modals.postForm || modals.drivePicker || modals.userPicker) && (
				<Suspense fallback={null}>
					{modals.lightbox && <MediaLightbox />}
					{modals.reactionPicker && <ReactionPickerPopover />}
					{modals.postForm && <PostFormModal />}
					{modals.drivePicker && <DrivePickerModal />}
					{modals.userPicker && <UserPickerModal />}
				</Suspense>
			)}
		</>
	);
}
