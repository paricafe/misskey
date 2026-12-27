/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { defineAsyncComponent } from 'vue';
import type { App, Component } from 'vue';

export const federationWidgets = [
	'federation',
	'instanceCloud',
] as const;

export const moderatorWidgets = [
	'serverMetric',
	'jobQueue',
] as const satisfies readonly WidgetName[];

export const widgets = [
	'profile',
	'instanceInfo',
	'memo',
	'notifications',
	'timeline',
	'calendar',
	'rss',
	'rssTicker',
	'trends',
	'clock',
	'activity',
	'photos',
	'digitalClock',
	'unixClock',
	'postForm',
	'slideshow',
	'serverMetric',
	'onlineUsers',
	'jobQueue',
	'button',
	'aiscript',
	'aiscriptApp',
	'aichan',
	'userList',
	'clicker',
	'birthdayFollowings',
	'chat',

	...federationWidgets,
] as const;

export type WidgetName = typeof widgets[number];

type WidgetRegistryEntry = {
	componentName: string;
	load: () => Promise<{ default: Component }>;
};

const WIDGET_REGISTRY: Record<WidgetName, WidgetRegistryEntry> = {
	profile: { componentName: 'WidgetProfile', load: () => import('./WidgetProfile.vue') },
	instanceInfo: { componentName: 'WidgetInstanceInfo', load: () => import('./WidgetInstanceInfo.vue') },
	memo: { componentName: 'WidgetMemo', load: () => import('./WidgetMemo.vue') },
	notifications: { componentName: 'WidgetNotifications', load: () => import('./WidgetNotifications.vue') },
	timeline: { componentName: 'WidgetTimeline', load: () => import('./WidgetTimeline.vue') },
	calendar: { componentName: 'WidgetCalendar', load: () => import('./WidgetCalendar.vue') },
	rss: { componentName: 'WidgetRss', load: () => import('./WidgetRss.vue') },
	rssTicker: { componentName: 'WidgetRssTicker', load: () => import('./WidgetRssTicker.vue') },
	trends: { componentName: 'WidgetTrends', load: () => import('./WidgetTrends.vue') },
	clock: { componentName: 'WidgetClock', load: () => import('./WidgetClock.vue') },
	activity: { componentName: 'WidgetActivity', load: () => import('./WidgetActivity.vue') },
	photos: { componentName: 'WidgetPhotos', load: () => import('./WidgetPhotos.vue') },
	digitalClock: { componentName: 'WidgetDigitalClock', load: () => import('./WidgetDigitalClock.vue') },
	unixClock: { componentName: 'WidgetUnixClock', load: () => import('./WidgetUnixClock.vue') },
	federation: { componentName: 'WidgetFederation', load: () => import('./WidgetFederation.vue') },
	postForm: { componentName: 'WidgetPostForm', load: () => import('./WidgetPostForm.vue') },
	slideshow: { componentName: 'WidgetSlideshow', load: () => import('./WidgetSlideshow.vue') },
	serverMetric: { componentName: 'WidgetServerMetric', load: () => import('./server-metric/index.vue') },
	onlineUsers: { componentName: 'WidgetOnlineUsers', load: () => import('./WidgetOnlineUsers.vue') },
	jobQueue: { componentName: 'WidgetJobQueue', load: () => import('./WidgetJobQueue.vue') },
	instanceCloud: { componentName: 'WidgetInstanceCloud', load: () => import('./WidgetInstanceCloud.vue') },
	button: { componentName: 'WidgetButton', load: () => import('./WidgetButton.vue') },
	aiscript: { componentName: 'WidgetAiscript', load: () => import('./WidgetAiscript.vue') },
	aiscriptApp: { componentName: 'WidgetAiscriptApp', load: () => import('./WidgetAiscriptApp.vue') },
	aichan: { componentName: 'WidgetAichan', load: () => import('./WidgetAichan.vue') },
	userList: { componentName: 'WidgetUserList', load: () => import('./WidgetUserList.vue') },
	clicker: { componentName: 'WidgetClicker', load: () => import('./WidgetClicker.vue') },
	birthdayFollowings: { componentName: 'WidgetBirthdayFollowings', load: () => import('./WidgetBirthdayFollowings.vue') },
	chat: { componentName: 'WidgetChat', load: () => import('./WidgetChat.vue') },
};

export function preloadWidgetComponents(names: readonly string[]): void {
	const seen = new Set<string>();
	for (const name of names) {
		if (seen.has(name) || !Object.hasOwn(WIDGET_REGISTRY, name)) continue;
		seen.add(name);
		void WIDGET_REGISTRY[name as WidgetName].load().catch(() => null);
	}
}

export default function(app: App) {
	for (const entry of Object.values(WIDGET_REGISTRY)) {
		app.component(entry.componentName, defineAsyncComponent(entry.load));
	}
}
