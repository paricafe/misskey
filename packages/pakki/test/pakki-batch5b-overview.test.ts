/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// @vitest-environment happy-dom

import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
	PakkiHostProvider,
	PakkiOverlayHost,
	PakkiSettingsProvider,
	clearPakkiOverlaysForTest,
	pakkiI18n,
	resetPakkiApiRuntime,
	setPakkiApiRuntime,
	setPakkiI18n,
} from '../src/index.js';
import {
	PakkiAdminDatabasePage,
	PakkiAdminFederationJobQueuePage,
	PakkiAdminFederationPage,
	PakkiAdminJobQueuePage,
	PakkiAdminOverviewPage,
} from '../src/pages/admin/overview/index.js';
import { resetPakkiInstanceMetaCache } from '../src/pages/shared/index.js';
import { createTestPakkiI18n } from './test-i18n.js';
import type { ReactElement } from 'react';
import type { Root } from 'react-dom/client';
import type * as Misskey from 'misskey-js';
import type { PakkiApiRuntime, PakkiChannelConnection } from '../src/core/api-client.js';
import type { PakkiSettingsHostBridge } from '../src/core/settings-context.js';
import type { PakkiBridge, PakkiBridgeActions, PakkiSnapshot } from '../src/core/types.js';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

type MockChannelHandle = {
	channel: string;
	send: ReturnType<typeof vi.fn>;
	dispose: ReturnType<typeof vi.fn>;
	emit: (event: string, payload: unknown) => void;
};

function createMockChannelFactory() {
	const channels: MockChannelHandle[] = [];
	const connectChannel = (channel: string): PakkiChannelConnection => {
		const listeners = new Map<string, Set<(payload: unknown) => void>>();
		const send = vi.fn();
		const dispose = vi.fn(() => {
			listeners.clear();
		});
		const handle: MockChannelHandle = {
			channel,
			send,
			dispose,
			emit(event: string, payload: unknown) {
				const set = listeners.get(event);
				if (!set) return;
				for (const fn of [...set]) fn(payload);
			},
		};
		channels.push(handle);
		return {
			on(event, cb) {
				let set = listeners.get(event);
				if (!set) {
					set = new Set();
					listeners.set(event, set);
				}
				set.add(cb);
			},
			off(event, cb) {
				listeners.get(event)?.delete(cb);
			},
			send,
			dispose,
		};
	};
	return { channels, connectChannel };
}

function createSnapshot(overrides: Partial<PakkiSnapshot> = {}): PakkiSnapshot {
	return {
		fullPath: '/admin/overview', isTimelineRoute: false, pageNeedWideArea: false, darkMode: false, animation: false,
		viewport: 'desktop', uiMode: 'pakki',
		user: {
			id: 'admin1', username: 'admin', name: 'Admin', avatarUrl: '/avatar.png', followingCount: 0, followersCount: 0,
			isAdmin: true, isModerator: true, chatAvailable: true, hasUnreadNotification: false, unreadNotificationsCount: 0, hasUnreadChatMessages: false,
		},
		instanceName: 'Misskey', instanceIconUrl: '/favicon.ico', localHost: 'example.com', federation: 'all',
		maxNoteTextLength: 3000, timelineSrc: 'home', timelineTabs: [], pinnedListIds: [], pinnedAntennaIds: [],
		timelineFilter: { withRenotes: true, withReplies: false, withSensitive: true, onlyFiles: false },
		canFilterReplies: false, defaultVisibility: 'public', defaultLocalOnly: false,
		navPrimary: [], navSecondary: [], navMobileDrawer: [], hasSecondaryUnread: false, themePreviewMode: false,
		allowSignup: true, pakkiFont: 'sans', pakkiContrast: 'medium', customEmojisCount: 17,
		...overrides,
	};
}

function createBridge(snapshot: PakkiSnapshot, actions: Partial<PakkiBridgeActions> = {}): PakkiBridge {
	const noopAsync = async () => {};
	return {
		subscribe: () => () => {},
		getSnapshot: () => snapshot,
		actions: ({
			navigate: vi.fn(), goBack: vi.fn(), openCompose: vi.fn(noopAsync), publishQuickNote: vi.fn(async () => true),
			uploadFiles: vi.fn(async () => []), pickDriveFiles: vi.fn(async () => []), toggleFileSensitive: vi.fn(async () => true),
			editFileCaption: vi.fn(async () => null), pickEmoji: vi.fn(), pickUser: vi.fn(async () => null), switchUi: vi.fn(),
			toggleDarkMode: vi.fn(noopAsync), setPakkiContrast: vi.fn(), toggleTimelineFilter: vi.fn(), setTimelineSrc: vi.fn(),
			reloadTimeline: vi.fn(), loadTimelineSources: vi.fn(async () => ({ lists: [], antennas: [] })),
			togglePinnedList: vi.fn(noopAsync), togglePinnedAntenna: vi.fn(noopAsync), openListsMenu: vi.fn(noopAsync),
			openAntennasMenu: vi.fn(noopAsync), loadStoredAccounts: vi.fn(async () => []), switchStoredAccount: vi.fn(noopAsync),
			addExistingAccount: vi.fn(noopAsync), createAdditionalAccount: vi.fn(noopAsync), openInstanceMenu: vi.fn(),
			clearCache: vi.fn(noopAsync), openSignin: vi.fn(noopAsync), openSignup: vi.fn(noopAsync),
			loadTrends: vi.fn(async () => []), reorderNavPrimary: vi.fn(), addNavPrimaryItem: vi.fn(),
			removeNavPrimaryItem: vi.fn(), reorderDrawerNav: vi.fn(), setPageMetadata: vi.fn(),
			...actions,
		}) as PakkiBridgeActions,
		dispose: vi.fn(),
	};
}

function createSettingsBridge(): PakkiSettingsHostBridge {
	const noopAsync = async () => {};
	return {
		prefs: {
			get: <T = unknown>() => undefined as T, commit: vi.fn(), reset: vi.fn(), getDefault: <T = unknown>() => undefined as T,
			subscribe: () => () => {}, isLocked: () => false, getMeta: () => ({ isAccountOverrided: false, isSyncEnabled: false }),
			setAccountOverride: vi.fn(), setSyncEnabled: vi.fn(async () => false), openPerPrefMenu: vi.fn(), openProfileMenu: vi.fn(),
			enableAutoBackup: vi.fn(noopAsync), forceCloudBackup: vi.fn(noopAsync), listCloudBackups: vi.fn(async () => []), deleteCloudBackup: vi.fn(noopAsync),
		},
		store: { get: <T = unknown>() => undefined as T, set: vi.fn(noopAsync), subscribe: () => () => {} },
		account: { get: () => null, subscribe: () => () => {}, updateLocally: vi.fn(), replaceLocally: vi.fn() },
		instanceInfo: { name: 'Misskey', hostname: 'example.com', port: '443', enableEmail: false, enableUrlPreview: true, federation: 'all', swPublickey: null },
		isPakkiUi: true, isSafeMode: false, langs: [['en-US', 'English']],
		loadSettingsSearchIndex: async () => [], loadAdminSearchIndex: async () => [], suggestReload: vi.fn(), unisonReload: vi.fn(),
		signout: vi.fn(noopAsync), authenticate: vi.fn(async () => ({ canceled: true as const })), cropImageFile: vi.fn(async (f) => f),
		renderQrCodeSvg: vi.fn(async () => '<svg />'), webauthn: { isSupported: () => false, startRegistration: vi.fn(async () => ({})) },
		triggerConfetti: vi.fn(), claimAchievement: vi.fn(),
		storagePersistence: { supported: false, getPersisted: vi.fn(async () => false), enable: vi.fn(async () => false), skip: vi.fn() },
		downloadEmojiIndex: vi.fn(noopAsync), removeEmojiIndex: vi.fn(noopAsync), triggerTestNotification: vi.fn(),
		accounts: { listStored: async () => [], switchAccount: noopAsync, removeAccount: noopAsync, addExisting: noopAsync, createNew: noopAsync },
		pushNotification: { getStatus: async () => ({ supported: false, permission: 'denied', registered: false, sendReadMessage: false, endpoint: null }), subscribe: async () => false, unsubscribe: async () => false, updateSendReadMessage: async () => true },
		drivePresets: { editWatermarkPreset: async () => null, editImageFramePreset: async () => null },
	};
}

function makeInstance(overrides: Partial<Misskey.entities.FederationInstance> = {}): Misskey.entities.FederationInstance {
	return {
		id: 'inst-1', firstRetrievedAt: '2025-01-01T00:00:00.000Z', host: 'remote.example', usersCount: 120, notesCount: 3400,
		followingCount: 15, followersCount: 22, isNotResponding: false, isSuspended: false, suspensionState: 'none',
		isBlocked: false, isSilenced: false, isMediaSilenced: false, softwareName: 'misskey', softwareVersion: '2026.1.0',
		openRegistrations: true, name: 'Remote Instance', description: null, maintainerName: null, maintainerEmail: null,
		iconUrl: null, faviconUrl: null, themeColor: '#3b82f6', infoUpdatedAt: null, latestRequestReceivedAt: null, moderationNote: null,
		...overrides,
	};
}

function makeUser(overrides: Partial<Misskey.entities.UserDetailed> = {}): Misskey.entities.UserDetailed {
	return {
		id: 'u1', username: 'alice', name: 'Alice', host: null, avatarUrl: '/avatar.png', avatarBlurhash: null,
		avatarDecorations: [], isCat: false, isBot: false, onlineStatus: 'online', badgeRoles: [],
		createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z', followersCount: 1,
		followingCount: 2, notesCount: 3, pinnedNoteIds: [], pinnedNotes: [], roles: [], fields: [], verifiedLinks: [],
		...overrides,
	} as unknown as Misskey.entities.UserDetailed;
}

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
	Object.defineProperty(window, 'innerWidth', { value: 1280, configurable: true });
	setPakkiI18n(createTestPakkiI18n());
	resetPakkiInstanceMetaCache();
	clearPakkiOverlaysForTest();
	container = window.document.createElement('div');
	window.document.body.appendChild(container);
	root = createRoot(container);
});

afterEach(async () => {
	vi.useRealTimers();
	await act(async () => {
		root.unmount();
	});
	clearPakkiOverlaysForTest();
	resetPakkiApiRuntime();
	container.remove();
});

async function flush(): Promise<void> {
	await act(async () => {
		await Promise.resolve();
		await new Promise((r) => window.setTimeout(r, 0));
	});
}

function renderPage(
	element: ReactElement,
	snapshotOverrides: Partial<PakkiSnapshot> = {},
	actionOverrides: Partial<PakkiBridgeActions> = {},
) {
	const bridge = createBridge(createSnapshot(snapshotOverrides), actionOverrides);
	const settings = createSettingsBridge();
	return {
		bridge,
		render: () => act(async () => {
			root.render(createElement(
				PakkiHostProvider,
				{ bridge },
				createElement(
					PakkiSettingsProvider,
					{ value: settings },
					createElement(PakkiOverlayHost),
					element,
				),
			));
		}),
	};
}

async function confirmOverlayOk(): Promise<void> {
	const okBtn = Array.from(window.document.body.querySelectorAll('button')).find((b) => b.textContent?.trim() === pakkiI18n.ts.ok);
	expect(okBtn).toBeDefined();
	await act(async () => {
		okBtn?.click();
	});
	await flush();
}

describe('Pakki Batch 5B.1 Admin Overview & Infra Pages', () => {
	it('renders PakkiAdminOverviewPage widgets, heatmap switching, and live queueStats stream without dead fetches', async () => {
		const { channels, connectChannel } = createMockChannelFactory();
		const navigate = vi.fn();
		const apiCalls: Array<{ endpoint: string; params: Record<string, unknown> }> = [];

		const request: PakkiApiRuntime['request'] = async <T = unknown>(endpoint: string, params: Record<string, unknown> = {}) => {
			apiCalls.push({ endpoint, params });
			if (endpoint === 'stats') {
				return { notesCount: 500, originalNotesCount: 250, usersCount: 100, originalUsersCount: 40, reactionsCount: 99, instances: 12, driveUsageLocal: 0, driveUsageRemote: 0 } as T;
			}
			if (endpoint === 'charts/active-users') {
				return { read: [10, 12, 14, 15, 16, 17, 18], write: [4, 5, 6, 7, 8, 9, 10], readWrite: [8, 9, 10, 11, 12, 13, 14] } as T;
			}
			if (endpoint === 'charts/notes') {
				return {
					local: { inc: [2, 3, 4, 5], dec: [0, 0, 0, 0], total: [250, 240], diffs: { normal: [1], reply: [1], renote: [0], withFile: [0] } },
					remote: { inc: [1, 1, 1, 1], dec: [0, 0, 0, 0], total: [250, 245], diffs: { normal: [1], reply: [0], renote: [0], withFile: [0] } },
				} as T;
			}
			if (endpoint === 'charts/ap-request') {
				return { inboxReceived: [15, 20, 25], deliverSucceeded: [30, 40, 50], deliverFailed: [2, 4, 6] } as T;
			}
			if (endpoint === 'retention') {
				return [{ createdAt: '2026-01-01T00:00:00.000Z', users: 10, data: { '2026-01-02T00:00:00.000Z': 6 } }] as T;
			}
			if (endpoint === 'admin/show-users') {
				return (params.state === 'adminOrModerator'
					? [makeUser({ id: 'mod1', username: 'mod', name: 'Mod' })]
					: [makeUser({ id: 'new1', username: 'newcomer', name: 'Newcomer' })]) as T;
			}
			if (endpoint === 'federation/instances') {
				return [makeInstance({ host: 'fed.example', name: 'Fed Example' })] as T;
			}
			return [] as T;
		};

		const requestGet: PakkiApiRuntime['requestGet'] = async <T = unknown>(endpoint: string) => {
			if (endpoint === 'stats') {
				return { notesCount: 500, originalNotesCount: 250, usersCount: 100, originalUsersCount: 40, reactionsCount: 99, instances: 12, driveUsageLocal: 0, driveUsageRemote: 0 } as T;
			}
			if (endpoint === 'charts/active-users') {
				return { read: [10, 12, 14, 15, 16, 17, 18], write: [4, 5, 6, 7, 8, 9, 10], readWrite: [8, 9, 10, 11, 12, 13, 14] } as T;
			}
			if (endpoint === 'get-online-users-count') return { count: 7 } as T;
			if (endpoint === 'charts/users') return { local: { total: [40, 35], inc: [5, 0], dec: [0, 0] }, remote: { total: [60, 55], inc: [5, 0], dec: [0, 0] } } as T;
			if (endpoint === 'charts/notes') return { local: { total: [250, 238], inc: [12, 0], dec: [0, 0] }, remote: { total: [250, 250], inc: [0, 0], dec: [0, 0] } } as T;
			if (endpoint === 'charts/federation') {
				return { pubActive: [22, 18], subActive: [31, 33], inboxInstances: [1, 2], deliveredInstances: [1, 2], stalled: [0, 0], pubsub: [5, 5], pub: [10, 10], sub: [15, 15] } as T;
			}
			if (endpoint === 'federation/stats') {
				return {
					topSubInstances: [makeInstance({ host: 'sub.example', followersCount: 15, themeColor: '#0088ff' })],
					otherFollowersCount: 5,
					topPubInstances: [makeInstance({ host: 'pub.example', followingCount: 12, themeColor: '#10b981' })],
					otherFollowingCount: 3,
				} as T;
			}
			if (endpoint === 'charts/instance') return { requests: { received: [1, 2, 3] } } as T;
			if (endpoint === 'charts/user/notes') return { inc: [1, 2, 3] } as T;
			return {} as T;
		};

		setPakkiApiRuntime({ request, requestGet, connectChannel, subscribeNote: () => () => {} });
		const { render } = renderPage(createElement(PakkiAdminOverviewPage), {}, { navigate });
		await render();
		await flush();
		await flush();

		expect(apiCalls.some((c) => c.endpoint === 'admin/server-info')).toBe(false);
		expect(container.querySelector('[data-pakki-admin-overview="true"]')).not.toBeNull();
		const statsSection = container.querySelector('[data-pakki-overview-stats="true"]');
		expect(statsSection?.textContent).toContain('40');
		expect(statsSection?.textContent).toContain('+5');
		expect(statsSection?.textContent).toContain('250');
		expect(statsSection?.textContent).toContain('+12');
		expect(statsSection?.textContent).toContain('17');
		expect(statsSection?.textContent).toContain('7');

		expect(container.querySelector('[data-pakki-overview-active-users="true"] [data-pakki-bar-chart="true"]')).not.toBeNull();
		expect(container.querySelector('[data-pakki-overview-retention="true"] [data-pakki-matrix-heatmap="true"]')).not.toBeNull();
		expect(container.querySelector('[data-pakki-overview-moderators="true"] a[href="/admin/user/mod1"]')).not.toBeNull();
		expect(container.querySelector('[data-pakki-overview-instances="true"] [data-pakki-instance-card="fed.example"]')).not.toBeNull();
		expect(container.querySelector('[data-pakki-overview-users="true"] [data-pakki-user-card-mini="new1"]')).not.toBeNull();

		const apSection = container.querySelector('[data-pakki-overview-ap-requests="true"]');
		expect(apSection?.querySelector('[data-pakki-bar-chart="true"]')).not.toBeNull();
		expect(apSection?.querySelector('[data-pakki-line-chart="true"]')).not.toBeNull();

		const fedSection = container.querySelector('[data-pakki-overview-federation="true"]');
		expect(fedSection?.textContent).toContain('31');
		expect(fedSection?.textContent).toContain('-2');
		expect(fedSection?.textContent).toContain('22');
		expect(fedSection?.textContent).toContain('+4');

		const subSliceBtn = Array.from(fedSection?.querySelectorAll('button') ?? []).find((b) => b.textContent?.includes('sub.example'));
		await act(async () => {
			subSliceBtn?.click();
		});
		expect(navigate).toHaveBeenCalledWith('/instance-info/sub.example', { mode: 'peer' });

		const heatmapCombo = container.querySelector('[data-pakki-overview-heatmap="true"] [role="combobox"]') as HTMLElement;
		await act(async () => {
			heatmapCombo.dispatchEvent(new window.MouseEvent('mousedown', { bubbles: true }));
		});
		await flush();
		const notesOpt = Array.from(window.document.body.querySelectorAll('[role="option"]')).find((o) => o.textContent?.trim() === 'Notes') as HTMLElement;
		await act(async () => {
			notesOpt.click();
		});
		await flush();
		expect(apiCalls.some((c) => c.endpoint === 'charts/notes' && c.params.limit === 175)).toBe(true);

		const queueChannels = channels.filter((c) => c.channel === 'queueStats');
		expect(queueChannels).toHaveLength(2);
		for (const ch of queueChannels) {
			expect(ch.send).toHaveBeenCalledWith('requestLog', expect.objectContaining({ length: 100 }));
			await act(async () => {
				ch.emit('statsLog', [{
					deliver: { activeSincePrevTick: 9, active: 2, waiting: 3, delayed: 1 },
					inbox: { activeSincePrevTick: 5, active: 1, waiting: 0, delayed: 2 },
				}]);
				ch.emit('stats', {
					deliver: { activeSincePrevTick: 14, active: 4, waiting: 6, delayed: 1 },
					inbox: { activeSincePrevTick: 11, active: 3, waiting: 2, delayed: 0 },
				});
			});
		}
		await flush();

		expect(container.querySelector('[data-pakki-queue-monitor="deliver"]')?.textContent).toContain('14');
		expect(container.querySelector('[data-pakki-queue-monitor="inbox"]')?.textContent).toContain('11');
		expect(container.querySelector('[data-pakki-queue-monitor="deliver"] [data-pakki-line-chart="true"] polyline')).not.toBeNull();
	});

	it('handles PakkiAdminFederationPage filters, sorting, host search, and suspension tooltip', async () => {
		const calls: Array<Record<string, unknown>> = [];
		const navigate = vi.fn();

		setPakkiApiRuntime({
			request: async <T = unknown>(endpoint: string, params: Record<string, unknown> = {}) => {
				if (endpoint === 'federation/instances') {
					calls.push(params);
					if (params.suspended) {
						return [makeInstance({ id: 'susp-1', host: 'gone.example', name: 'Gone Server', isSuspended: true, suspensionState: 'goneSuspended' })] as T;
					}
					return [makeInstance({ id: 'alive-1', host: 'ok.example', name: 'OK Server', suspensionState: 'none' })] as T;
				}
				return [] as T;
			},
			requestGet: async () => ({ requests: { received: [1, 2] } }) as never,
			connectChannel: () => ({ on: () => {}, off: () => {}, send: () => {}, dispose: () => {} }),
			subscribeNote: () => () => {},
		});

		const { render } = renderPage(createElement(PakkiAdminFederationPage), {}, { navigate });
		await render();
		await flush();

		expect(calls[0]).toMatchObject({ sort: '+pubSub', host: null, federating: true, suspended: false, blocked: false });
		expect(container.querySelector('[data-pakki-instance-card="ok.example"]')).not.toBeNull();

		const comboboxes = Array.from(container.querySelectorAll<HTMLElement>('[role="combobox"]'));
		await act(async () => {
			comboboxes[0]!.dispatchEvent(new window.MouseEvent('mousedown', { bubbles: true }));
		});
		await flush();
		const suspendedOpt = Array.from(window.document.body.querySelectorAll('[role="option"]')).find((o) => o.textContent?.includes(pakkiI18n.ts.suspended)) as HTMLElement;
		await act(async () => {
			suspendedOpt.click();
		});
		await flush();

		expect(calls.some((p) => p.suspended === true)).toBe(true);
		const suspendedLink = container.querySelector('a[href="/instance-info/gone.example"]') as HTMLAnchorElement;
		await act(async () => {
			suspendedLink.dispatchEvent(new window.MouseEvent('mouseover', { bubbles: true }));
		});
		await flush();
		expect(window.document.body.querySelector('[role="tooltip"]')?.textContent).toBe('Status: Automatically Suspended (Gone)');

		await act(async () => {
			suspendedLink.click();
		});
		expect(navigate).toHaveBeenCalledWith('/instance-info/gone.example', undefined);

		vi.useFakeTimers();
		const hostInput = container.querySelector('input') as HTMLInputElement;
		const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
		await act(async () => {
			setter.call(hostInput, 'gone.example');
			hostInput.dispatchEvent(new window.Event('input', { bubbles: true }));
		});
		await act(async () => {
			vi.advanceTimersByTime(1000);
		});
		await act(async () => {
			await Promise.resolve();
		});
		expect(calls.some((p) => p.host === 'gone.example' && p.suspended === true)).toBe(true);
	});

	it('handles PakkiAdminFederationJobQueuePage tabs, queueStats stream, errored instances, and actions', async () => {
		const { channels, connectChannel } = createMockChannelFactory();
		const apiCalls: Array<{ endpoint: string; params: Record<string, unknown> }> = [];

		setPakkiApiRuntime({
			request: async <T = unknown>(endpoint: string, params: Record<string, unknown> = {}) => {
				apiCalls.push({ endpoint, params });
				if (endpoint === 'admin/queue/deliver-delayed') return [['err1.example', 5], ['err2.example', 2]] as T;
				if (endpoint === 'admin/queue/inbox-delayed') return [] as T;
				return {} as T;
			},
			requestGet: async () => ({}) as never,
			connectChannel,
			subscribeNote: () => () => {},
		});

		const { render } = renderPage(createElement(PakkiAdminFederationJobQueuePage));
		await render();
		await flush();

		expect(apiCalls.some((c) => c.endpoint === 'admin/queue/deliver-delayed')).toBe(true);
		expect(container.textContent).toContain('err1.example');
		expect(container.textContent).toContain('(7 jobs)');
		expect(channels[0]!.send).toHaveBeenCalledWith('requestLog', expect.objectContaining({ length: 200 }));

		await act(async () => {
			channels[0]!.emit('stats', {
				deliver: { activeSincePrevTick: 33, active: 4, waiting: 12, delayed: 7 },
				inbox: { activeSincePrevTick: 1, active: 0, waiting: 0, delayed: 0 },
			});
		});
		expect(container.textContent).toContain('33');

		const inboxTab = Array.from(container.querySelectorAll('button')).find((b) => b.textContent?.trim() === pakkiI18n.ts._pakki.adminInbox)!;
		await act(async () => {
			inboxTab.click();
		});
		await flush();
		expect(channels[0]!.dispose).toHaveBeenCalled();
		expect(apiCalls.some((c) => c.endpoint === 'admin/queue/inbox-delayed')).toBe(true);
		expect(container.textContent).toContain(pakkiI18n.ts.noJobs);

		const retryBtn = Array.from(container.querySelectorAll('button')).find((b) => b.textContent?.includes(pakkiI18n.ts.retryAllQueuesNow))!;
		await act(async () => {
			retryBtn.click();
		});
		await flush();
		await confirmOverlayOk();
		expect(apiCalls.some((c) => c.endpoint === 'admin/queue/promote-jobs' && c.params.queue === 'inbox')).toBe(true);

		const clearBtn = Array.from(container.querySelectorAll('button')).find((b) => b.textContent?.includes(pakkiI18n.ts.clearQueue))!;
		await act(async () => {
			clearBtn.click();
		});
		await flush();
		await confirmOverlayOk();
		expect(apiCalls.some((c) => c.endpoint === 'admin/queue/clear' && c.params.queue === 'inbox' && c.params.state === '*')).toBe(true);
	});

	it('handles PakkiAdminJobQueuePage overview, queue controls, job timeline/logs/retry/remove, and search', async () => {
		const apiCalls: Array<{ endpoint: string; params: Record<string, unknown> }> = [];
		const baseTs = Date.UTC(2026, 2, 10, 12, 0, 0);
		const sampleJob = {
			id: 'job-42',
			name: 'deliverActivity',
			data: { host: 'target.example', activity: 'Create' },
			opts: { attempts: 3 },
			timestamp: baseTs,
			processedOn: baseTs + 1500,
			finishedOn: baseTs + 4000,
			progress: 80,
			attempts: 2,
			delay: 0,
			failedReason: 'HTTP 502',
			stacktrace: ['Error: HTTP 502\n  at deliver (worker.ts:12)'],
			returnValue: { status: 'failed' },
			isFailed: true,
		};
		const refreshedJob = { ...sampleJob, attempts: 3, isFailed: false, failedReason: '' };
		let isPaused = false;

		setPakkiApiRuntime({
			request: async <T = unknown>(endpoint: string, params: Record<string, unknown> = {}) => {
				apiCalls.push({ endpoint, params });
				if (endpoint === 'admin/queue/queues') {
					return [{
						name: 'deliver',
						counts: { active: 1500, delayed: 12, waiting: 45 },
						isPaused,
						metrics: {
							completed: { meta: { count: 2, prevTS: 0, prevCount: 0 }, data: [10, 20], count: 2 },
							failed: { meta: { count: 2, prevTS: 0, prevCount: 0 }, data: [1, 2], count: 2 },
						},
					}] as T;
				}
				if (endpoint === 'admin/queue/pause') {
					isPaused = true;
					return {} as T;
				}
				if (endpoint === 'admin/queue/resume') {
					isPaused = false;
					return {} as T;
				}
				if (endpoint === 'admin/queue/queue-stats') {
					return {
						name: 'deliver',
						qualifiedName: 'bull:deliver',
						counts: { active: 1500, delayed: 12, waiting: 45 },
						isPaused,
						metrics: {
							completed: { meta: { count: 2, prevTS: 0, prevCount: 0 }, data: [10, 20], count: 2 },
							failed: { meta: { count: 2, prevTS: 0, prevCount: 0 }, data: [1, 2], count: 2 },
						},
						db: {
							version: '7.2.0',
							mode: 'standalone',
							runId: 'run-1',
							processId: '101',
							port: 6379,
							os: 'Linux',
							uptime: 3600,
							memory: { total: 1024 * 1024, used: 512 * 1024, fragmentationRatio: 1.1, peak: 768 * 1024 },
							clients: { blocked: 0, connected: 4 },
						},
					} as T;
				}
				if (endpoint === 'admin/queue/jobs') return [sampleJob] as T;
				if (endpoint === 'admin/queue/show-job') return refreshedJob as T;
				if (endpoint === 'admin/queue/show-job-logs') return ['line 1: retrying delivery', 'line 2: done'] as T;
				return {} as T;
			},
			requestGet: async () => ({}) as never,
			connectChannel: () => ({ on: () => {}, off: () => {}, send: () => {}, dispose: () => {} }),
			subscribeNote: () => () => {},
		});

		const { render } = renderPage(createElement(PakkiAdminJobQueuePage));
		await render();
		await flush();

		const deliverCard = container.querySelector('[data-pakki-queue-card="deliver"]') as HTMLButtonElement;
		expect(deliverCard.textContent).toContain('1.50K');
		await act(async () => {
			deliverCard.click();
		});
		await flush();

		expect(container.textContent).toContain(pakkiI18n.ts.overview + ': deliver');
		expect(container.textContent).toContain('#101:6379 / run-1');
		expect(container.textContent).toContain('512KB');

		// Pause queue
		const pauseBtn = Array.from(container.querySelectorAll('button')).find((b) => b.textContent?.includes('Pause queue'))!;
		await act(async () => {
			pauseBtn.click();
		});
		await flush();
		await confirmOverlayOk();
		expect(apiCalls.some((c) => c.endpoint === 'admin/queue/pause' && c.params.queue === 'deliver')).toBe(true);
		expect(container.textContent).toContain('Resume queue');

		// Failed state tab
		const failedTab = Array.from(container.querySelectorAll('button')).find((b) => b.textContent?.trim() === pakkiI18n.ts._pakki.adminFailed)!;
		await act(async () => {
			failedTab.click();
		});
		await flush();
		expect(apiCalls.some((c) => c.endpoint === 'admin/queue/jobs' && Array.isArray(c.params.state) && c.params.state[0] === 'failed')).toBe(true);

		// Open job folder
		const jobRow = container.querySelector('[data-pakki-queue-job="job-42"]')!;
		expect(jobRow.textContent).toContain('2/3');
		expect(jobRow.textContent).toContain('80%');
		await act(async () => {
			(jobRow.querySelector('[data-testid="folder-header"]') as HTMLButtonElement).click();
		});
		await flush();

		expect(jobRow.textContent).toContain('2500ms');
		expect(jobRow.textContent).toContain('HTTP 502');
		expect(jobRow.textContent).toContain('2 of 3');

		// Timeline tab
		await act(async () => {
			Array.from(jobRow.querySelectorAll('button')).find((b) => b.textContent?.trim() === 'Timeline')!.click();
		});
		await flush();
		expect(jobRow.textContent).toContain(pakkiI18n.ts.done);
		expect(jobRow.textContent).toContain(pakkiI18n.ts._pakki.adminProcessed);
		expect(jobRow.textContent).toContain(`${pakkiI18n.ts._pakki.adminAttempt} #1`);
		expect(jobRow.textContent).toContain(pakkiI18n.ts._pakki.adminCreated);

		// Logs tab + Load logs
		await act(async () => {
			Array.from(jobRow.querySelectorAll('button')).find((b) => b.textContent?.trim() === 'Logs')!.click();
		});
		await flush();
		await act(async () => {
			Array.from(jobRow.querySelectorAll('button')).find((b) => b.textContent?.includes('Load logs'))!.click();
		});
		await flush();
		expect(jobRow.textContent).toContain('line 1: retrying delivery');

		// Promote (retry-job) & Remove (remove-job) & Refresh view
		await act(async () => {
			Array.from(jobRow.querySelectorAll('button')).find((b) => b.textContent?.trim() === 'Promote')!.click();
		});
		await flush();
		await confirmOverlayOk();
		expect(apiCalls.some((c) => c.endpoint === 'admin/queue/retry-job' && c.params.jobId === 'job-42')).toBe(true);

		await act(async () => {
			Array.from(jobRow.querySelectorAll('button')).find((b) => b.textContent?.trim() === 'Remove')!.click();
		});
		await flush();
		await confirmOverlayOk();
		expect(apiCalls.some((c) => c.endpoint === 'admin/queue/remove-job' && c.params.jobId === 'job-42')).toBe(true);

		await act(async () => {
			Array.from(jobRow.querySelectorAll('button')).find((b) => b.textContent?.includes('Refresh view'))!.click();
		});
		await flush();
		expect(jobRow.textContent).toContain('3/3');
	});

	it('renders PakkiAdminDatabasePage sorted table stats and handles 403 gracefully with retry', async () => {
		let shouldFail403 = true;

		setPakkiApiRuntime({
			request: async <T = unknown>(endpoint: string) => {
				if (endpoint === 'admin/get-table-stats') {
					if (shouldFail403) {
						throw Object.assign(new Error('Forbidden'), { code: 'ROLE_PERMISSION_DENIED', status: 403 });
					}
					return { user: { count: 120, size: 1024 * 16 }, note: { count: 5000, size: 1024 * 1024 * 2 } } as T;
				}
				return {} as T;
			},
			requestGet: async () => ({}) as never,
			connectChannel: () => ({ on: () => {}, off: () => {}, send: () => {}, dispose: () => {} }),
			subscribeNote: () => () => {},
		});

		const { render } = renderPage(createElement(PakkiAdminDatabasePage));
		await render();
		await flush();

		const errorResult = container.querySelector('[data-pakki-result="error"]');
		expect(errorResult).not.toBeNull();
		expect(errorResult?.textContent).toContain('Forbidden');

		shouldFail403 = false;
		const retryBtn = Array.from(container.querySelectorAll('button')).find((b) => b.textContent?.includes(pakkiI18n.ts.retry))!;
		await act(async () => {
			retryBtn.click();
		});
		await flush();

		expect(container.querySelector('[data-pakki-result="error"]')).toBeNull();
		const text = container.textContent ?? '';
		expect(text).toContain('2MB (5,000 recs)');
		expect(text).toContain('16KB (120 recs)');
		expect(text.indexOf('note')).toBeLessThan(text.indexOf('user'));
	});

	it('switching jobState in PakkiAdminJobQueuePage fetches jobs without clearing overview or refetching queue stats', async () => {
		let queueStatsCalls = 0;
		let jobsCalls = 0;
		setPakkiApiRuntime({
			request: async <T = unknown>(endpoint: string) => {
				if (endpoint === 'admin/queue/queues') {
					return [{
						name: 'deliver',
						counts: { active: 1, delayed: 0, waiting: 0 },
						isPaused: false,
						metrics: { completed: { meta: { count: 0, prevTS: 0, prevCount: 0 }, data: [], count: 0 }, failed: { meta: { count: 0, prevTS: 0, prevCount: 0 }, data: [], count: 0 } },
					}] as T;
				}
				if (endpoint === 'admin/queue/queue-stats') {
					queueStatsCalls += 1;
					return {
						name: 'deliver',
						qualifiedName: 'bull:deliver',
						counts: { active: 1, delayed: 0, waiting: 0 },
						isPaused: false,
						metrics: { completed: { meta: { count: 0, prevTS: 0, prevCount: 0 }, data: [], count: 0 }, failed: { meta: { count: 0, prevTS: 0, prevCount: 0 }, data: [], count: 0 } },
						db: { version: '7.2.0', mode: 'standalone', runId: 'r1', processId: '1', port: 6379, os: 'Linux', uptime: 10, memory: { total: 100, used: 50, fragmentationRatio: 1, peak: 60 }, clients: { blocked: 0, connected: 1 } },
					} as T;
				}
				if (endpoint === 'admin/queue/jobs') {
					jobsCalls += 1;
					return [] as T;
				}
				return {} as T;
			},
			requestGet: async () => ({}) as never,
			connectChannel: () => ({ on: () => {}, off: () => {}, send: () => {}, dispose: () => {} }),
			subscribeNote: () => () => {},
		});

		const { render } = renderPage(createElement(PakkiAdminJobQueuePage));
		await render();
		await flush();

		const deliverCard = container.querySelector('[data-pakki-queue-card="deliver"]') as HTMLButtonElement;
		await act(async () => {
			deliverCard.click();
		});
		await flush();

		expect(queueStatsCalls).toBe(1);
		expect(jobsCalls).toBe(1);
		expect(container.textContent).toContain(pakkiI18n.ts.overview + ': deliver');

		const failedTab = Array.from(container.querySelectorAll('button')).find((b) => b.textContent?.trim() === pakkiI18n.ts._pakki.adminFailed)!;
		await act(async () => {
			failedTab.click();
		});
		await flush();

		expect(jobsCalls).toBe(2);
		expect(queueStatsCalls).toBe(1);
	});
});
