/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useOptionalPakkiBridge, useOptionalPakkiSnapshot } from '../core/host-context.js';
import { registerPakkiReactRoute } from '../core/route-registry.js';
import { h } from '../shell/h.js';
import { lazyNamedExport } from './shared/lazy-route.js';
import { decodePathSegment } from './shared/route-url.js';
import { PakkiNotFoundPage } from './tools/PakkiNotFoundPage.js';
import type { PakkiAdminEmojisTab, PakkiEmojisV2Tab } from './admin/content/index.js';
import type { ApQueueDomain, JobQueueTabKey } from './admin/overview/index.js';
import type { PakkiReactRouteRenderContext } from '../core/route-registry.js';
import type { ReactNode } from 'react';

const loadAdminShared = () => import('./admin/shared/index.js');
const loadAdminOverview = () => import('./admin/overview/index.js');
const loadAdminModeration = () => import('./admin/moderation/index.js');
const loadAdminContent = () => import('./admin/content/index.js');
const loadAdminConfig = () => import('./admin/config/index.js');

const PakkiAdminShell = lazyNamedExport(loadAdminShared, 'PakkiAdminShell');
const PakkiAdminDatabasePage = lazyNamedExport(loadAdminOverview, 'PakkiAdminDatabasePage');
const PakkiAdminFederationJobQueuePage = lazyNamedExport(loadAdminOverview, 'PakkiAdminFederationJobQueuePage');
const PakkiAdminFederationPage = lazyNamedExport(loadAdminOverview, 'PakkiAdminFederationPage');
const PakkiAdminJobQueuePage = lazyNamedExport(loadAdminOverview, 'PakkiAdminJobQueuePage');
const PakkiAdminOverviewPage = lazyNamedExport(loadAdminOverview, 'PakkiAdminOverviewPage');

const PakkiAbuseNotificationRecipientPage = lazyNamedExport(loadAdminModeration, 'PakkiAbuseNotificationRecipientPage');
const PakkiAdminAbusesPage = lazyNamedExport(loadAdminModeration, 'PakkiAdminAbusesPage');
const PakkiAdminApprovalsPage = lazyNamedExport(loadAdminModeration, 'PakkiAdminApprovalsPage');
const PakkiAdminFilePage = lazyNamedExport(loadAdminModeration, 'PakkiAdminFilePage');
const PakkiAdminFilesPage = lazyNamedExport(loadAdminModeration, 'PakkiAdminFilesPage');
const PakkiAdminInvitesPage = lazyNamedExport(loadAdminModeration, 'PakkiAdminInvitesPage');
const PakkiAdminModLogPage = lazyNamedExport(loadAdminModeration, 'PakkiAdminModLogPage');
const PakkiAdminUserPage = lazyNamedExport(loadAdminModeration, 'PakkiAdminUserPage');
const PakkiAdminUsersPage = lazyNamedExport(loadAdminModeration, 'PakkiAdminUsersPage');

const PakkiAdminAdsPage = lazyNamedExport(loadAdminContent, 'PakkiAdminAdsPage');
const PakkiAdminAnnouncementsPage = lazyNamedExport(loadAdminContent, 'PakkiAdminAnnouncementsPage');
const PakkiAdminAvatarDecorationsPage = lazyNamedExport(loadAdminContent, 'PakkiAdminAvatarDecorationsPage');
const PakkiAdminEmojisPage = lazyNamedExport(loadAdminContent, 'PakkiAdminEmojisPage');
const PakkiAdminEmojisV2Page = lazyNamedExport(loadAdminContent, 'PakkiAdminEmojisV2Page');
const PakkiAdminRoleDetailPage = lazyNamedExport(loadAdminContent, 'PakkiAdminRoleDetailPage');
const PakkiAdminRoleEditPage = lazyNamedExport(loadAdminContent, 'PakkiAdminRoleEditPage');
const PakkiAdminRolesPage = lazyNamedExport(loadAdminContent, 'PakkiAdminRolesPage');

const PakkiAdminBrandingPage = lazyNamedExport(loadAdminConfig, 'PakkiAdminBrandingPage');
const PakkiAdminEmailSettingsPage = lazyNamedExport(loadAdminConfig, 'PakkiAdminEmailSettingsPage');
const PakkiAdminExternalServicesPage = lazyNamedExport(loadAdminConfig, 'PakkiAdminExternalServicesPage');
const PakkiAdminModerationPage = lazyNamedExport(loadAdminConfig, 'PakkiAdminModerationPage');
const PakkiAdminObjectStoragePage = lazyNamedExport(loadAdminConfig, 'PakkiAdminObjectStoragePage');
const PakkiAdminPerformancePage = lazyNamedExport(loadAdminConfig, 'PakkiAdminPerformancePage');
const PakkiAdminRelaysPage = lazyNamedExport(loadAdminConfig, 'PakkiAdminRelaysPage');
const PakkiAdminSecurityPage = lazyNamedExport(loadAdminConfig, 'PakkiAdminSecurityPage');
const PakkiAdminSettingsPage = lazyNamedExport(loadAdminConfig, 'PakkiAdminSettingsPage');
const PakkiAdminSystemWebhookPage = lazyNamedExport(loadAdminConfig, 'PakkiAdminSystemWebhookPage');

export type PakkiBatch5BRouteOptions = {
	isSignedIn?: () => boolean;
	isModerator?: () => boolean;
	isAdmin?: () => boolean;
	canManageCustomEmojis?: () => boolean;
	canManageAvatarDecorations?: () => boolean;
	onNavigate?: (path: string) => void;
};

type AdminChildSpec = {
	id: string;
	path: string;
	needWideArea?: boolean;
	render: (context: PakkiReactRouteRenderContext, onNavigate: (path: string) => void) => ReactNode;
};

function matchesExactOrSlash(normalizedPath: string, target: string): boolean {
	return normalizedPath === target || normalizedPath === `${target}/`;
}

function AdminRouteHost({
	fullPath,
	needWideArea = false,
	onNavigateProp,
	children,
}: {
	fullPath: string;
	needWideArea?: boolean;
	onNavigateProp?: (path: string) => void;
	children?: ReactNode;
}) {
	const bridge = useOptionalPakkiBridge();
	const snapshot = useOptionalPakkiSnapshot();
	const activePath = snapshot?.fullPath ?? fullPath;
	const handleNavigate = (path: string) => {
		if (onNavigateProp) {
			onNavigateProp(path);
		} else {
			bridge?.actions.navigate(path);
		}
	};
	return h(PakkiAdminShell, {
		activePath,
		needWideArea,
		onNavigate: handleNavigate,
	}, children);
}

const ADMIN_STATIC_CHILD_ROUTES: readonly AdminChildSpec[] = [
	{
		id: 'pakki-batch5b-admin-overview',
		path: '/admin/overview',
		render: () => h(PakkiAdminOverviewPage),
	},
	{
		id: 'pakki-batch5b-admin-users',
		path: '/admin/users',
		render: () => h(PakkiAdminUsersPage),
	},
	{
		id: 'pakki-batch5b-admin-emojis',
		path: '/admin/emojis',
		render: (_ctx) => {
			const t = _ctx.query.get('tab') || _ctx.hash;
			const initialTab: PakkiAdminEmojisTab = t === 'remote' ? 'remote' : 'local';
			return h(PakkiAdminEmojisPage, { initialTab });
		},
	},
	{
		id: 'pakki-batch5b-admin-emojis2',
		path: '/admin/emojis2',
		needWideArea: true,
		render: (ctx) => {
			const t = ctx.query.get('tab') || ctx.hash;
			const initialTab: PakkiEmojisV2Tab = t === 'remote' ? 'remote' : t === 'register' ? 'register' : 'local';
			return h(PakkiAdminEmojisV2Page, { initialTab });
		},
	},
	{
		id: 'pakki-batch5b-admin-avatar-decorations',
		path: '/admin/avatar-decorations',
		render: () => h(PakkiAdminAvatarDecorationsPage),
	},
	{
		id: 'pakki-batch5b-admin-federation-job-queue',
		path: '/admin/federation-job-queue',
		render: (ctx) => {
			const t = ctx.query.get('tab') || ctx.hash;
			const initialTab: ApQueueDomain = t === 'inbox' ? 'inbox' : 'deliver';
			return h(PakkiAdminFederationJobQueuePage, { initialTab });
		},
	},
	{
		id: 'pakki-batch5b-admin-job-queue',
		path: '/admin/job-queue',
		needWideArea: true,
		render: (ctx) => {
			const t = ctx.query.get('tab') || ctx.hash;
			return h(PakkiAdminJobQueuePage, {
				...(t ? { initialTab: t as JobQueueTabKey } : {}),
			});
		},
	},
	{
		id: 'pakki-batch5b-admin-files',
		path: '/admin/files',
		render: () => h(PakkiAdminFilesPage),
	},
	{
		id: 'pakki-batch5b-admin-federation',
		path: '/admin/federation',
		render: () => h(PakkiAdminFederationPage),
	},
	{
		id: 'pakki-batch5b-admin-announcements',
		path: '/admin/announcements',
		render: () => h(PakkiAdminAnnouncementsPage),
	},
	{
		id: 'pakki-batch5b-admin-ads',
		path: '/admin/ads',
		render: () => h(PakkiAdminAdsPage),
	},
	{
		id: 'pakki-batch5b-admin-database',
		path: '/admin/database',
		render: () => h(PakkiAdminDatabasePage),
	},
	{
		id: 'pakki-batch5b-admin-abuses',
		path: '/admin/abuses',
		render: () => h(PakkiAdminAbusesPage),
	},
	{
		id: 'pakki-batch5b-admin-abuse-notification-recipient',
		path: '/admin/abuse-report-notification-recipient',
		render: () => h(PakkiAbuseNotificationRecipientPage),
	},
	{
		id: 'pakki-batch5b-admin-modlog',
		path: '/admin/modlog',
		render: () => h(PakkiAdminModLogPage),
	},
	{
		id: 'pakki-batch5b-admin-settings',
		path: '/admin/settings',
		render: () => h(PakkiAdminSettingsPage),
	},
	{
		id: 'pakki-batch5b-admin-branding',
		path: '/admin/branding',
		render: () => h(PakkiAdminBrandingPage),
	},
	{
		id: 'pakki-batch5b-admin-moderation',
		path: '/admin/moderation',
		render: () => h(PakkiAdminModerationPage),
	},
	{
		id: 'pakki-batch5b-admin-email-settings',
		path: '/admin/email-settings',
		render: () => h(PakkiAdminEmailSettingsPage),
	},
	{
		id: 'pakki-batch5b-admin-object-storage',
		path: '/admin/object-storage',
		render: () => h(PakkiAdminObjectStoragePage),
	},
	{
		id: 'pakki-batch5b-admin-security',
		path: '/admin/security',
		render: () => h(PakkiAdminSecurityPage),
	},
	{
		id: 'pakki-batch5b-admin-relays',
		path: '/admin/relays',
		render: () => h(PakkiAdminRelaysPage),
	},
	{
		id: 'pakki-batch5b-admin-external-services',
		path: '/admin/external-services',
		render: () => h(PakkiAdminExternalServicesPage),
	},
	{
		id: 'pakki-batch5b-admin-performance',
		path: '/admin/performance',
		render: () => h(PakkiAdminPerformancePage),
	},
	{
		id: 'pakki-batch5b-admin-invites',
		path: '/admin/invites',
		render: () => h(PakkiAdminInvitesPage),
	},
	{
		id: 'pakki-batch5b-admin-approvals',
		path: '/admin/approvals',
		render: () => h(PakkiAdminApprovalsPage),
	},
	{
		id: 'pakki-batch5b-admin-system-webhook',
		path: '/admin/system-webhook',
		render: () => h(PakkiAdminSystemWebhookPage),
	},
];

export function registerPakkiBatch5BRoutes(options: PakkiBatch5BRouteOptions = {}): () => void {
	const isSignedIn = options.isSignedIn ?? (() => true);
	const isAdmin = options.isAdmin ?? (() => false);
	const isModerator = options.isModerator ?? (() => isAdmin());
	const canManageCustomEmojis = options.canManageCustomEmojis ?? (() => isAdmin());
	const canManageAvatarDecorations = options.canManageAvatarDecorations ?? (() => isAdmin());
	const { onNavigate } = options;

	const checkMod = () => isSignedIn() && (isAdmin() || isModerator());
	const renderWithModGate = (renderFn: () => ReactNode): ReactNode => (
		checkMod() ? renderFn() : h(PakkiNotFoundPage)
	);
	const wrapAdminShell = (
		context: PakkiReactRouteRenderContext,
		needWideArea: boolean,
		content: ReactNode,
	): ReactNode => renderWithModGate(() => h(AdminRouteHost, {
		fullPath: context.fullPath,
		needWideArea,
		onNavigateProp: onNavigate,
	}, content));

	const disposers = [
		// Standalone moderator inspectors
		registerPakkiReactRoute({
			id: 'pakki-batch5b-admin-user-detail',
			match: (normalizedPath) => {
				const m = normalizedPath.match(/^\/admin\/user\/([^/]+)\/?$/);
				return m?.[1] ? { userId: decodePathSegment(m[1]) } : null;
			},
			render: (params, ctx) => renderWithModGate(() => h(PakkiAdminUserPage, {
				key: params.userId,
				userId: params.userId,
				initialTab: ctx.query.get('tab') || ctx.hash || 'overview',
				onNavigate,
			})),
		}),
		registerPakkiReactRoute({
			id: 'pakki-batch5b-admin-file-detail',
			match: (normalizedPath) => {
				const m = normalizedPath.match(/^\/admin\/file\/([^/]+)\/?$/);
				return m?.[1] ? { fileId: decodePathSegment(m[1]) } : null;
			},
			render: (params, ctx) => renderWithModGate(() => h(PakkiAdminFilePage, {
				key: params.fileId,
				fileId: params.fileId,
				initialTab: ctx.query.get('tab') || ctx.hash || 'overview',
				onNavigate,
			})),
		}),

		// Standalone policy-gated routes
		registerPakkiReactRoute({
			id: 'pakki-batch5b-standalone-custom-emojis',
			match: (normalizedPath) => (matchesExactOrSlash(normalizedPath, '/custom-emojis-manager') ? {} : null),
			render: (_params, ctx) => {
				if (!isSignedIn() || !(isAdmin() || canManageCustomEmojis())) {
					return h(PakkiNotFoundPage);
				}
				const t = ctx.query.get('tab') || ctx.hash;
				return h(PakkiAdminEmojisPage, { initialTab: t === 'remote' ? 'remote' : 'local' });
			},
		}),
		registerPakkiReactRoute({
			id: 'pakki-batch5b-standalone-avatar-decorations',
			match: (normalizedPath) => (matchesExactOrSlash(normalizedPath, '/avatar-decorations') ? {} : null),
			render: () => {
				if (!isSignedIn() || !(isAdmin() || canManageAvatarDecorations())) {
					return h(PakkiNotFoundPage);
				}
				return h(PakkiAdminAvatarDecorationsPage);
			},
		}),

		// Admin roles routes (specific before parameterized)
		registerPakkiReactRoute({
			id: 'pakki-batch5b-admin-roles-new',
			match: (normalizedPath) => (matchesExactOrSlash(normalizedPath, '/admin/roles/new') ? {} : null),
			render: (_params, ctx) => wrapAdminShell(ctx, false, h(PakkiAdminRoleEditPage, { onNavigate })),
		}),
		registerPakkiReactRoute({
			id: 'pakki-batch5b-admin-roles-edit',
			match: (normalizedPath) => {
				const m = normalizedPath.match(/^\/admin\/roles\/([^/]+)\/edit\/?$/);
				return m?.[1] ? { id: decodePathSegment(m[1]) } : null;
			},
			render: (params, ctx) => wrapAdminShell(
				ctx,
				false,
				h(PakkiAdminRoleEditPage, { key: params.id, id: params.id, onNavigate }),
			),
		}),
		registerPakkiReactRoute({
			id: 'pakki-batch5b-admin-roles-detail',
			match: (normalizedPath) => {
				const m = normalizedPath.match(/^\/admin\/roles\/([^/]+)\/?$/);
				if (!m?.[1] || m[1] === 'new') return null;
				return { id: decodePathSegment(m[1]) };
			},
			render: (params, ctx) => wrapAdminShell(
				ctx,
				false,
				h(PakkiAdminRoleDetailPage, { key: params.id, id: params.id, onNavigate }),
			),
		}),
		registerPakkiReactRoute({
			id: 'pakki-batch5b-admin-roles',
			match: (normalizedPath) => (matchesExactOrSlash(normalizedPath, '/admin/roles') ? {} : null),
			render: (_params, ctx) => wrapAdminShell(ctx, false, h(PakkiAdminRolesPage, { onNavigate })),
		}),

		// Static admin child routes
		...ADMIN_STATIC_CHILD_ROUTES.map((spec) => registerPakkiReactRoute({
			id: spec.id,
			wide: Boolean(spec.needWideArea),
			match: (normalizedPath) => (matchesExactOrSlash(normalizedPath, spec.path) ? {} : null),
			render: (_params, ctx) => wrapAdminShell(
				ctx,
				Boolean(spec.needWideArea),
				spec.render(ctx, (nextPath) => onNavigate?.(nextPath)),
			),
		})),

		// Admin shell root (/admin)
		registerPakkiReactRoute({
			id: 'pakki-batch5b-admin-root',
			match: (normalizedPath) => (matchesExactOrSlash(normalizedPath, '/admin') ? {} : null),
			render: (_params, ctx) => wrapAdminShell(ctx, false, null),
		}),
	];

	return () => {
		for (const dispose of disposers) {
			dispose();
		}
	};
}
