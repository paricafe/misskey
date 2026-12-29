/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { instanceName as configInstanceName } from '@@/js/config.js';
import { pakkiApi, pakkiApiGet } from '../../core/api-client.js';
import { useOptionalPakkiBridge, useOptionalPakkiSnapshot } from '../../core/host-context.js';
import { formatPakkiNumber } from '../../core/locale-format.js';
import { pakkiI18n } from '../../core/runtime.js';
import { PakkiMfm } from '../../mfm/PakkiMfm.js';
import { PakkiModalWindow } from '../../overlays/PakkiModalWindow.js';
import { cx, h } from '../../shell/h.js';
import { PakkiButton } from '../../ui/PakkiButton.js';
import { PakkiInfo } from '../../ui/PakkiInfo.js';
import { PakkiInstanceIcon } from '../../ui/PakkiInstanceIcon.js';
import { PakkiLineChart } from '../shared/PakkiCharts.js';
import { PakkiStreamingNotesTimeline } from '../shared/PakkiStreamingNotesTimeline.js';
import { usePakkiPageMetadata } from '../shared/route-url.js';
import { usePakkiInstanceMeta } from '../shared/use-pakki-instance-meta.js';
import { renderSafeInlineHtml } from './auth-helpers.js';
import { PakkiSigninForm } from './PakkiSigninForm.js';
import { PakkiSignupFlow } from './PakkiSignupFlow.js';
import { PakkiWelcomeSetup } from './PakkiWelcomeSetup.js';
import styles from './pakki-auth.module.scss';
import type { PakkiLineChartSeries } from '../shared/PakkiCharts.js';
import type { PakkiModalWindowHandle } from '../../overlays/PakkiModalWindow.js';
import type * as Misskey from 'misskey-js';
import type { MouseEvent as ReactMouseEvent } from 'react';

type VisitorShowcaseMode = 'timeline' | 'featured';

function formatDayAgoLabel(daysAgo: number): string {
	const d = new Date();
	d.setDate(d.getDate() - daysAgo);
	return `${d.getMonth() + 1}/${d.getDate()}`;
}

export function PakkiWelcomePage() {
	const bridge = useOptionalPakkiBridge();
	const snapshot = useOptionalPakkiSnapshot();
	const { meta } = usePakkiInstanceMeta();
	const [freshMeta, setFreshMeta] = useState<Misskey.entities.MetaDetailed | null>(null);

	const [stats, setStats] = useState<Misskey.entities.StatsResponse | null>(null);
	const [activeUsersChart, setActiveUsersChart] = useState<Misskey.entities.ChartsActiveUsersResponse | null>(null);
	const [featuredNotes, setFeaturedNotes] = useState<Misskey.entities.Note[]>([]);
	const [showcaseMode, setShowcaseMode] = useState<VisitorShowcaseMode>('timeline');
	const [showVisitorShowcase, setShowVisitorShowcase] = useState(true);
	const [authModal, setAuthModal] = useState<'signin' | 'signup' | null>(null);
	const authModalRef = useRef<PakkiModalWindowHandle | null>(null);

	useEffect(() => {
		let cancelled = false;
		if (bridge?.actions.refreshInstanceMeta) {
			void bridge.actions.refreshInstanceMeta(true).then((res) => {
				if (!cancelled) setFreshMeta(res);
			}).catch(() => {});
		}
		return () => {
			cancelled = true;
		};
	}, [bridge]);

	const metaDetailed = (freshMeta ?? meta) as Partial<Misskey.entities.MetaDetailed> | null;
	const instanceName = metaDetailed?.name ?? snapshot?.instanceName ?? configInstanceName;
	const requireSetup = metaDetailed?.requireSetup ?? snapshot?.requireSetup ?? false;
	const entranceStyle: 'classic' | 'simple' = (
		metaDetailed?.clientOptions?.entrancePageStyle ?? snapshot?.entrancePageStyle ?? 'classic'
	) === 'simple' ? 'simple' : 'classic';
	const showActivities = metaDetailed?.clientOptions?.showActivitiesForVisitor ?? snapshot?.showActivitiesForVisitor ?? true;
	const showTimeline = metaDetailed?.clientOptions?.showTimelineForVisitor ?? snapshot?.showTimelineForVisitor ?? true;
	const ltlAvailable = metaDetailed?.policies?.ltlAvailable ?? snapshot?.ltlAvailable ?? false;
	const allowSignup = metaDetailed?.disableRegistration != null
		? !metaDetailed.disableRegistration
		: (snapshot?.allowSignup ?? true);
	const approvalRequired = metaDetailed?.approvalRequiredForSignup ?? snapshot?.approvalRequiredForSignup ?? false;
	const federation = metaDetailed?.federation ?? snapshot?.federation ?? 'all';
	const description = metaDetailed?.description ?? snapshot?.instanceDescription ?? null;
	const iconUrl = metaDetailed?.iconUrl ?? snapshot?.instanceIconUrl ?? '/favicon.ico';
	const backgroundImageUrl = metaDetailed?.backgroundImageUrl ?? snapshot?.instanceBackgroundImageUrl ?? null;

	usePakkiPageMetadata({
		title: instanceName,
		icon: null,
	}, [instanceName]);

	useEffect(() => {
		if (requireSetup || !showActivities) return undefined;
		let cancelled = false;
		void pakkiApiGet<Misskey.entities.StatsResponse>('stats').then((res) => {
			if (!cancelled) setStats(res);
		}).catch(() => {});
		void pakkiApiGet<Misskey.entities.ChartsActiveUsersResponse>('charts/active-users', {
			limit: 30,
			span: 'day',
		}).then((res) => {
			if (!cancelled) setActiveUsersChart(res);
		}).catch(() => {});
		return () => {
			cancelled = true;
		};
	}, [requireSetup, showActivities]);

	useEffect(() => {
		if (requireSetup || (entranceStyle !== 'classic' && !showTimeline)) return undefined;
		let cancelled = false;
		void pakkiApiGet<Misskey.entities.Note[]>('notes/featured').then((notes) => {
			if (!cancelled && Array.isArray(notes)) setFeaturedNotes(notes);
		}).catch(() => {});
		return () => {
			cancelled = true;
		};
	}, [entranceStyle, requireSetup, showTimeline]);

	const chartSeries = useMemo<PakkiLineChartSeries[]>(() => {
		const read = activeUsersChart?.read;
		if (!read || read.length === 0) return [];
		const reversed = [...read].reverse();
		return [{
			key: 'read',
			label: pakkiI18n.ts.users,
			area: true,
			points: reversed.map((val, idx) => ({
				label: formatDayAgoLabel(reversed.length - 1 - idx),
				value: val,
			})),
		}];
	}, [activeUsersChart]);

	const handleFooterLinkClick = useCallback((ev: ReactMouseEvent<HTMLAnchorElement>, path: string) => {
		if (ev.metaKey || ev.ctrlKey || ev.shiftKey || ev.altKey || ev.button !== 0) return;
		if (bridge) {
			ev.preventDefault();
			bridge.actions.navigate(path);
		}
	}, [bridge]);

	if (requireSetup) {
		return h(PakkiWelcomeSetup);
	}

	const activeShowcaseMode: VisitorShowcaseMode = (showTimeline && ltlAvailable)
		? showcaseMode
		: 'featured';

	const hasShowcaseContent = (showTimeline && ltlAvailable) || featuredNotes.length > 0 || Boolean(backgroundImageUrl);

	const visitorCard = h('section', { className: styles.welcomeCard, 'data-testid': 'welcome-visitor-card' },
		h('div', { className: styles.welcomeBrandHeader },
			h('div', { className: styles.welcomeBrandIdentity },
				h(PakkiInstanceIcon, {
					src: iconUrl,
					className: styles.welcomeIcon,
				}),
				h('h1', { className: styles.welcomeTitle }, instanceName),
			),
			bridge?.actions.openInstanceMenu && h(PakkiButton, {
				iconOnly: true,
				rounded: true,
				ariaLabel: pakkiI18n.ts.menu,
				onClick: (ev) => bridge.actions.openInstanceMenu(ev.currentTarget),
			}, h('i', { className: 'ti ti-dots', 'aria-hidden': true })),
		),
		h('div', { className: styles.welcomeDescription },
			description ? renderSafeInlineHtml(description) : pakkiI18n.ts.headlineMisskey,
		),
		(!allowSignup || federation !== 'all' || approvalRequired) && h('div', {
			className: styles.formStack,
			style: { marginTop: '14px' },
		},
		!allowSignup && h(PakkiInfo, { warn: true }, pakkiI18n.ts.invitationRequiredToRegister),
		federation === 'specified' && h(PakkiInfo, { warn: true }, pakkiI18n.ts.federationSpecified),
		federation === 'none' && h(PakkiInfo, { warn: true }, pakkiI18n.ts.federationDisabled),
		approvalRequired && h(PakkiInfo, { warn: true }, pakkiI18n.ts.approvalRequiredToRegister),
		),
		h('div', { className: styles.formStack, style: { marginTop: '18px' } },
			h(PakkiButton, {
				full: true,
				rounded: true,
				gradate: true,
				large: true,
				dataTestId: 'welcome-signup-cta',
				onClick: () => setAuthModal('signup'),
			}, pakkiI18n.ts.joinThisServer),
			h(PakkiButton, {
				full: true,
				rounded: true,
				large: true,
				dataTestId: 'welcome-signin-cta',
				onClick: () => setAuthModal('signin'),
			}, pakkiI18n.ts.login),
		),
	);

	const statsCard = showActivities && stats && h('div', { className: styles.welcomeStatsGrid, 'data-testid': 'welcome-stats' },
		h('div', { className: styles.welcomeStatCard },
			h('div', { className: styles.welcomeStatLabel }, pakkiI18n.ts.users),
			h('div', { className: styles.welcomeStatValue }, formatPakkiNumber(stats.originalUsersCount ?? 0)),
		),
		h('div', { className: styles.welcomeStatCard },
			h('div', { className: styles.welcomeStatLabel }, pakkiI18n.ts.notes),
			h('div', { className: styles.welcomeStatValue }, formatPakkiNumber(stats.originalNotesCount ?? 0)),
		),
	);

	const chartCard = showActivities && chartSeries.length > 0 && h('section', { className: styles.welcomeCard, 'data-testid': 'welcome-active-users-chart' },
		h(PakkiLineChart, {
			series: chartSeries,
			height: 180,
		}),
	);

	const showcaseCard = hasShowcaseContent && h('section', { className: styles.welcomeCard, 'data-testid': 'welcome-showcase' },
		h('div', { className: styles.showcaseHeader },
			h('span', { className: styles.showcaseTitle },
				activeShowcaseMode === 'timeline' ? pakkiI18n.ts.letsLookAtTimeline : pakkiI18n.ts.featured,
			),
			h('div', { className: styles.showcaseTabs },
				showTimeline && ltlAvailable && h(PakkiButton, {
					small: true,
					inline: true,
					rounded: true,
					active: showVisitorShowcase && activeShowcaseMode === 'timeline',
					dataTestId: 'welcome-toggle-timeline',
					onClick: () => {
						setShowcaseMode('timeline');
						setShowVisitorShowcase((prev) => (activeShowcaseMode === 'timeline' ? !prev : true));
					},
				}, pakkiI18n.ts.timeline),
				(featuredNotes.length > 0 || backgroundImageUrl) && h(PakkiButton, {
					small: true,
					inline: true,
					rounded: true,
					active: showVisitorShowcase && activeShowcaseMode === 'featured',
					dataTestId: 'welcome-toggle-featured',
					onClick: () => {
						setShowcaseMode('featured');
						setShowVisitorShowcase((prev) => (activeShowcaseMode === 'featured' ? !prev : true));
					},
				}, pakkiI18n.ts.featured),
			),
		),
		showVisitorShowcase && h('div', { className: styles.showcaseBody },
			activeShowcaseMode === 'timeline' && showTimeline && ltlAvailable
				? h(PakkiStreamingNotesTimeline, {
					src: 'local',
					withControl: false,
					pullToRefresh: false,
					limit: 10,
				})
				: [
					backgroundImageUrl && h('img', {
						key: 'photo',
						src: backgroundImageUrl,
						alt: instanceName,
						className: styles.featuredPhotoBanner,
					}),
					...featuredNotes.slice(0, 6).map((note) => h('article', {
						key: note.id,
						className: styles.featuredNoteCard,
					},
					h('div', { className: styles.mutedText }, note.user.name ?? `@${note.user.username}`),
					note.text && h(PakkiMfm, {
						text: note.text,
						author: note.user,
						emojiUrls: note.emojis,
					}),
					)),
				],
		),
	);

	return h('div', {
		className: styles.welcomeShell,
		'data-pakki-auth-page': 'welcome',
		'data-pakki-entrance-style': entranceStyle,
	},
	backgroundImageUrl && h('div', {
		className: styles.welcomeBackdrop,
		style: { backgroundImage: `url(${backgroundImageUrl})` },
		'aria-hidden': true,
	}),
	entranceStyle === 'classic'
		? h('div', { className: styles.welcomeClassicGrid },
			h('div', { className: styles.welcomeColumn },
				visitorCard,
				statsCard,
				chartCard,
			),
			h('div', { className: styles.welcomeColumn },
				showcaseCard,
			),
		)
		: h('div', { className: styles.welcomeSimpleWrap },
			visitorCard,
			statsCard,
			showTimeline && ltlAvailable && showcaseCard,
			chartCard,
		),
	h('footer', { className: styles.welcomeFooter },
		h('a', {
			href: '/about',
			className: '_link',
			onClick: (ev: ReactMouseEvent<HTMLAnchorElement>) => handleFooterLinkClick(ev, '/about'),
		}, pakkiI18n.ts.about),
		h('a', {
			href: '/about-misskey',
			className: '_link',
			onClick: (ev: ReactMouseEvent<HTMLAnchorElement>) => handleFooterLinkClick(ev, '/about-misskey'),
		}, pakkiI18n.ts.aboutMisskey),
		h('a', {
			href: '/signup',
			className: '_link',
			onClick: (ev: ReactMouseEvent<HTMLAnchorElement>) => handleFooterLinkClick(ev, '/signup'),
		}, pakkiI18n.ts.signup),
	),
	authModal != null && h(PakkiModalWindow, {
		ref: authModalRef,
		width: authModal === 'signup' ? 500 : 440,
		height: authModal === 'signup' ? 620 : 500,
		header: authModal === 'signup' ? pakkiI18n.ts.signup : pakkiI18n.ts.login,
		onClose: () => authModalRef.current?.close(),
		onClosed: () => setAuthModal(null),
	},
	authModal === 'signin'
		? h('div', { className: styles.cardBody },
			h(PakkiSigninForm, {
				autoSet: true,
				showSignupLink: true,
				onSignupClick: () => setAuthModal('signup'),
				onLogin: () => authModalRef.current?.close(),
			}),
		)
		: h(PakkiSignupFlow, {
			autoSet: true,
			redirectAfterLogin: '/',
			onCancelRules: () => authModalRef.current?.close(),
			onEmailPending: () => authModalRef.current?.close(),
			onApprovalPending: () => authModalRef.current?.close(),
			onSignup: () => authModalRef.current?.close(),
		}),
	),
	);
}
