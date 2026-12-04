/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { memo, useEffect, useState, type CSSProperties, type ReactNode } from 'react';
import type * as Misskey from 'misskey-js';
import { i18n, tr } from '@/core/i18n.js';
import { goBack, scrollShellToTop, updateDocumentTitle } from '@/core/router.js';
import { canAccessDirectMessages } from '@/core/direct-message.js';
import { getAccount, getInstance, useSession } from '@/core/session.js';
import { resolveViewportMode } from '@/core/theme.js';
import { Avatar } from '@/note/Primitives.js';
import { cx } from '@/shell/h.js';
import { isPakkiPeerRoute } from '@/shell/layout-rules.js';
import { Icon } from '@/ui/Icon.js';
import styles from '@/views/page-header.module.scss';

export type PakkiPageHeaderTab = {
	key: string;
	title?: string;
	icon?: string;
	iconOnly?: boolean;
	onClick?: () => void;
};

export type PakkiPageHeaderAction = {
	icon: string;
	text: string;
	highlighted?: boolean;
	handler: (ev: React.MouseEvent<HTMLButtonElement>) => void;
};

export const PageWithHeader = memo(({
	title,
	subtitle,
	icon,
	avatar,
	tabs = [],
	activeTab,
	onChangeTab,
	actions = [],
	reversed = false,
	hideTitle = false,
	hideTitleOnDesktop = false,
	slim = false,
	footer,
	children,
}: {
	title?: string;
	subtitle?: string;
	icon?: string | null;
	avatar?: Misskey.entities.UserLite | null;
	tabs?: readonly PakkiPageHeaderTab[];
	activeTab?: string;
	onChangeTab?: (key: string) => void;
	actions?: readonly PakkiPageHeaderAction[];
	reversed?: boolean;
	hideTitle?: boolean;
	hideTitleOnDesktop?: boolean;
	slim?: boolean;
	footer?: ReactNode;
	children: ReactNode;
}) => {
	const { account } = useSession();
	const me = account ?? getAccount();
	const [isMobileViewport, setIsMobileViewport] = useState(() => (
		typeof window !== 'undefined' ? resolveViewportMode() === 'mobile' : false
	));

	useEffect(() => {
		const onResize = () => setIsMobileViewport(resolveViewportMode() === 'mobile');
		window.addEventListener('resize', onResize);
		return () => window.removeEventListener('resize', onResize);
	}, []);

	const pathname = typeof window !== 'undefined' ? window.location.pathname : '/';
	const cleanPath = pathname.replace(/\/+$/, '') || '/';
	const isTimelinePath = cleanPath === '/' || cleanPath === '/timeline';
	const chatAvailable = canAccessDirectMessages(me, getInstance().federation);
	const peerRoute = isPakkiPeerRoute(pathname, Boolean(me), chatAvailable);
	const showDrawerBtn = !slim && isMobileViewport && !isTimelinePath && peerRoute;
	const showBackBtn = !slim && cleanPath !== '/' && !showDrawerBtn && !peerRoute;
	const effectiveHideTitle = hideTitle || (!isMobileViewport && hideTitleOnDesktop);
	const hasNarrowTabs = isMobileViewport && !effectiveHideTitle && tabs.length > 0;
	const hasUpperTabs = tabs.length > 0 && (!hasNarrowTabs || effectiveHideTitle);
	const showHeader = !effectiveHideTitle || tabs.length > 0 || actions.length > 0;

	useEffect(() => {
		if (title) {
			updateDocumentTitle(title);
		}
	}, [title]);

	const renderTabs = () => (
		<div className={styles.tabs} data-pakki-header-tabs="true">
			{tabs.length > 0 && (
				<div className={styles.tabsInner}>
					{tabs.map((tab) => {
						const active = tab.key === activeTab;
						return (
							<button
								key={tab.key}
								type="button"
								className={cx('_button', styles.tab, active && styles.tabActive)}
								onClick={() => {
									onChangeTab?.(tab.key);
									tab.onClick?.();
									scrollShellToTop('smooth');
								}}
							>
								{tab.icon && <Icon name={tab.icon} size={16} className={cx(tab.title && !tab.iconOnly && styles.tabIcon)} />}
								{(!tab.iconOnly || !tab.icon) && tab.title && <span>{tab.title}</span>}
							</button>
						);
					})}
				</div>
			)}
		</div>
	);

	const stickyVars = {
		'--MI-stickyTop': !showHeader ? '0px' : (slim ? '48px' : (hasNarrowTabs ? '98px' : '54px')),
		'--MI-stickyBottom': footer ? '138px' : '0px',
	} as CSSProperties;

	const inner = (
		<div className={reversed ? '_pageScrollableReversed' : '_pageScrollable'}>
			<div>
				{showHeader && (
					<div className={styles.stickyHeader} data-sticky-container-header="true" data-pakki-sticky-header="true">
						<header className={styles.headerRoot}>
							<div className={cx(styles.upper, slim && styles.slim)}>
								{showDrawerBtn && (
									<button
										type="button"
										aria-label={tr(i18n.ts.menu, 'Menu')}
										className={cx('_button', styles.pakkiMobileAvatarBtn)}
										data-pakki-drawer-trigger="true"
										onClick={() => window.dispatchEvent(new CustomEvent('pakki:toggle-drawer'))}
									>
										{me?.avatarUrl
											? <img src={me.avatarUrl} alt="" className={styles.pakkiMobileAvatarImg} />
											: <Icon name="menu-2" size={18} />}
									</button>
								)}

								{showBackBtn && (
									<button
										type="button"
										aria-label={tr(i18n.ts.goBack, 'Back')}
										className={cx('_button', styles.pakkiBackButton)}
										onClick={() => goBack()}
									>
										<Icon name="arrow-left" size={18} />
									</button>
								)}

								{!effectiveHideTitle && (
									<div
										className={cx(
											styles.titleContainer,
											hasUpperTabs && styles.titleContainerWithTabs,
										)}
										data-pakki-header-title="true"
										onClick={() => scrollShellToTop('smooth')}
									>
										{avatar ? (
											<div className={styles.titleAvatarContainer} data-pakki-header-avatar="true">
												<Avatar user={avatar} indicator className={styles.titleAvatar} />
											</div>
										) : icon ? (
											<Icon name={icon} size={17} className={styles.titleIcon} />
										) : null}
										<div className={cx('_nowrap', styles.title)}>
											{title && <div className="_nowrap">{title}</div>}
											{subtitle && <div className={styles.subtitle}>{subtitle}</div>}
										</div>
									</div>
								)}

								{hasUpperTabs && renderTabs()}

								{actions.length > 0 && (
									<div className={styles.buttons}>
										{actions.map((act, idx) => (
											<button
												key={idx}
												type="button"
												className={cx('_button', styles.actionButton, act.highlighted && styles.actionHighlighted)}
												aria-label={act.text}
												title={act.text}
												onClick={act.handler}
											>
												<Icon name={act.icon} size={18} />
											</button>
										))}
									</div>
								)}
							</div>

							{hasNarrowTabs && (
								<div className={cx(styles.lower, slim && styles.slim)}>
									{renderTabs()}
								</div>
							)}
						</header>
					</div>
				)}

				<div className={cx(styles.stickyBody, reversed && styles.stickyBodyReversed)} style={stickyVars}>
					{children}
				</div>

				{footer && (
					<div className={styles.stickyFooter} data-sticky-container-footer="true" data-pakki-sticky-footer="true">
						{footer}
					</div>
				)}
			</div>
		</div>
	);

	return reversed ? (
		<div className="_pageContainer">
			{inner}
		</div>
	) : inner;
});

export const PillTabs = memo(({
	items,
	activeKey,
	onChange,
}: {
	items: ReadonlyArray<{ key: string; title: string; icon?: string }>;
	activeKey: string;
	onChange: (key: string) => void;
}) => (
	<div className={styles.mkTabsRoot}>
		{items.map((item) => {
			const active = item.key === activeKey;
			return (
				<button
					key={item.key}
					type="button"
					className={cx('_button', styles.mkTabBtn, active && styles.mkTabBtnActive)}
					onClick={() => onChange(item.key)}
				>
					{item.icon && <Icon name={item.icon} size={15} style={{ marginRight: '6px' }} />}
					{item.title}
				</button>
			);
		})}
	</div>
));
