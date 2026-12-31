/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

export * from './shared/index.js';
export * from './timeline/index.js';
export * from './note/index.js';
export * from './notifications/index.js';
export * from './chat/index.js';
export * from './discovery/index.js';
export * from './user/index.js';
export * from './settings/shell/index.js';
export * from './settings/general/index.js';
export * from './settings/account/index.js';
export * from './settings/integrations/index.js';
export * from './settings/index.js';
export * from './my/index.js';
export * from './community/index.js';
export * from './auth/index.js';
export * from './tools/index.js';
export * from './admin/shared/index.js';
export * from './admin/overview/index.js';
export * from './admin/moderation/index.js';
export * from './admin/content/index.js';
export * from './admin/config/index.js';
export * from './gallery/index.js';
export * from './achievements/index.js';
export * from './pages/index.js';
export * from './play/index.js';
export * from './creative/index.js';
export * from './games/index.js';
export {
	registerPakkiBatch3Routes,
	registerPakkiBatch4Routes,
} from './core-routes.js';
export type {
	PakkiBatch3RouteOptions,
	PakkiBatch4RouteOptions,
} from './core-routes.js';
export { registerPakkiBatch5Routes } from './batch5-routes.js';
export type { PakkiBatch5RouteOptions } from './batch5-routes.js';
export { registerPakkiBatch5BRoutes } from './batch5b-routes.js';
export type { PakkiBatch5BRouteOptions } from './batch5b-routes.js';
export { registerPakkiBatch6Routes } from './batch6-routes.js';
export type { PakkiBatch6RouteOptions } from './batch6-routes.js';
