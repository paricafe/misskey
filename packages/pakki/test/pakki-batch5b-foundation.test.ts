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
	PakkiBarChart,
	PakkiLineChart,
	resetPakkiInstanceMetaCache,
} from '../src/pages/shared/index.js';
import {
	PakkiAdminShell,
	PakkiCodeDiff,
	PakkiDataGrid,
	PakkiFormFooter,
	formatPakkiKmg,
	hasPakkiGridViolations,
	showPakkiSystemWebhookEditorDialog,
	usePakkiForm,
} from '../src/pages/admin/shared/index.js';
import { createTestPakkiI18n } from './test-i18n.js';
import type { Root } from 'react-dom/client';
import type { PakkiApiRuntime } from '../src/core/api-client.js';
import type { PakkiSettingsHostBridge } from '../src/core/settings-context.js';
import type { PakkiBridge, PakkiBridgeActions, PakkiSnapshot } from '../src/core/types.js';
import type { PakkiGridColumn } from '../src/pages/admin/shared/index.js';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function createSnapshot(overrides: Partial<PakkiSnapshot> = {}): PakkiSnapshot {
	return {
		fullPath: '/admin/overview',
		isTimelineRoute: false,
		pageNeedWideArea: false,
		darkMode: false,
		animation: false,
		viewport: 'desktop',
		uiMode: 'pakki',
		user: {
			id: 'admin1',
			username: 'admin',
			name: 'Admin',
			avatarUrl: '/avatar.png',
			followingCount: 0,
			followersCount: 0,
			isAdmin: true,
			isModerator: true,
			chatAvailable: true,
			hasUnreadNotification: false,
			unreadNotificationsCount: 0,
			hasUnreadChatMessages: false,
		},
		instanceName: 'Misskey',
		instanceIconUrl: '/favicon.ico',
		localHost: 'example.com',
		federation: 'all',
		maxNoteTextLength: 3000,
		timelineSrc: 'home',
		timelineTabs: [],
		pinnedListIds: [],
		pinnedAntennaIds: [],
		timelineFilter: { withRenotes: true, withReplies: false, withSensitive: true, onlyFiles: false },
		canFilterReplies: false,
		defaultVisibility: 'public',
		defaultLocalOnly: false,
		navPrimary: [],
		navSecondary: [],
		navMobileDrawer: [],
		hasSecondaryUnread: false,
		themePreviewMode: false,
		allowSignup: true,
		pakkiFont: 'sans',
		pakkiContrast: 'medium',
		...overrides,
	};
}

function createBridge(snapshot: PakkiSnapshot, actions: Partial<PakkiBridgeActions> = {}): PakkiBridge {
	return {
		subscribe: () => () => {},
		getSnapshot: () => snapshot,
		actions: ({
			navigate: vi.fn(),
			goBack: vi.fn(),
			openCompose: vi.fn(async () => {}),
			publishQuickNote: vi.fn(async () => true),
			uploadFiles: vi.fn(async () => []),
			pickDriveFiles: vi.fn(async () => []),
			toggleFileSensitive: vi.fn(async () => true),
			editFileCaption: vi.fn(async () => null),
			pickEmoji: vi.fn(),
			pickUser: vi.fn(async () => null),
			switchUi: vi.fn(),
			toggleDarkMode: vi.fn(async () => {}),
			setPakkiContrast: vi.fn(),
			toggleTimelineFilter: vi.fn(),
			setTimelineSrc: vi.fn(),
			reloadTimeline: vi.fn(),
			loadTimelineSources: vi.fn(async () => ({ lists: [], antennas: [] })),
			togglePinnedList: vi.fn(async () => {}),
			togglePinnedAntenna: vi.fn(async () => {}),
			openListsMenu: vi.fn(async () => {}),
			openAntennasMenu: vi.fn(async () => {}),
			loadStoredAccounts: vi.fn(async () => []),
			switchStoredAccount: vi.fn(async () => {}),
			addExistingAccount: vi.fn(async () => {}),
			createAdditionalAccount: vi.fn(async () => {}),
			openInstanceMenu: vi.fn(),
			clearCache: vi.fn(async () => {}),
			openSignin: vi.fn(async () => {}),
			openSignup: vi.fn(async () => {}),
			loadTrends: vi.fn(async () => []),
			reorderNavPrimary: vi.fn(),
			addNavPrimaryItem: vi.fn(),
			removeNavPrimaryItem: vi.fn(),
			reorderDrawerNav: vi.fn(),
			setPageMetadata: vi.fn(),
			...actions,
		}) as PakkiBridgeActions,
		dispose: vi.fn(),
	};
}

function createSettingsBridge(): PakkiSettingsHostBridge {
	return {
		prefs: {
			get: <T = unknown>() => undefined as T,
			commit: vi.fn(),
			reset: vi.fn(),
			getDefault: <T = unknown>() => undefined as T,
			subscribe: () => () => {},
			isLocked: () => false,
			getMeta: () => ({ isAccountOverrided: false, isSyncEnabled: false }),
			setAccountOverride: vi.fn(),
			setSyncEnabled: vi.fn(async () => false),
			openPerPrefMenu: vi.fn(),
			openProfileMenu: vi.fn(),
			enableAutoBackup: vi.fn(async () => {}),
			forceCloudBackup: vi.fn(async () => {}),
			listCloudBackups: vi.fn(async () => []),
			deleteCloudBackup: vi.fn(async () => {}),
		},
		store: { get: <T = unknown>() => undefined as T, set: vi.fn(async () => {}), subscribe: () => () => {} },
		account: { get: () => null, subscribe: () => () => {}, updateLocally: vi.fn(), replaceLocally: vi.fn() },
		instanceInfo: { name: 'Misskey', hostname: 'example.com', port: '443', enableEmail: false, enableUrlPreview: true, federation: 'all', swPublickey: null },
		isPakkiUi: true,
		isSafeMode: false,
		langs: [['en-US', 'English']],
		loadSettingsSearchIndex: async () => [],
		loadAdminSearchIndex: async () => [
			{ id: 'adminRuleItem', path: '/admin/moderation', label: 'Server rules', keywords: ['rules'], parentId: undefined },
		],
		suggestReload: vi.fn(),
		unisonReload: vi.fn(),
		signout: vi.fn(async () => {}),
		authenticate: vi.fn(async () => ({ canceled: true as const })),
		cropImageFile: vi.fn(async (f) => f),
		renderQrCodeSvg: vi.fn(async () => '<svg />'),
		webauthn: { isSupported: () => false, startRegistration: vi.fn(async () => ({})) },
		triggerConfetti: vi.fn(),
		claimAchievement: vi.fn(),
		storagePersistence: { supported: false, getPersisted: vi.fn(async () => false), enable: vi.fn(async () => false), skip: vi.fn() },
		downloadEmojiIndex: vi.fn(async () => {}),
		removeEmojiIndex: vi.fn(async () => {}),
		triggerTestNotification: vi.fn(),
		accounts: { listStored: async () => [], switchAccount: async () => {}, removeAccount: async () => {}, addExisting: async () => {}, createNew: async () => {} },
		pushNotification: { getStatus: async () => ({ supported: false, permission: 'denied', registered: false, sendReadMessage: false, endpoint: null }), subscribe: async () => false, unsubscribe: async () => false, updateSendReadMessage: async () => true },
		drivePresets: { editWatermarkPreset: async () => null, editImageFramePreset: async () => null },
	};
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
	await act(async () => {
		root.unmount();
	});
	clearPakkiOverlaysForTest();
	resetPakkiApiRuntime();
	vi.restoreAllMocks();
	container.remove();
});

async function flush(): Promise<void> {
	await act(async () => {
		await Promise.resolve();
		await new Promise((r) => window.setTimeout(r, 0));
	});
}

describe('Pakki Batch 5B.0 Admin Foundation', () => {
	it.each([
		{ viewport: 'desktop', width: 960, split: 'wide-full' },
		{ viewport: 'desktop', width: 576, split: 'narrow' },
		{ viewport: 'mobile', width: 620, split: 'narrow' },
	] as const)('keeps admin warnings and lookup accessible and only redirects in wide mode ($viewport, $width px)', async ({ viewport, width, split }) => {
		vi.spyOn(HTMLDivElement.prototype, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, width, 800));
		const request = vi.fn(async (endpoint: string) => {
			if (endpoint === 'meta') {
				return {
					name: 'Misskey',
					maintainerName: null,
					maintainerEmail: null,
					inquiryUrl: null,
					disableRegistration: false,
					enableEmail: false,
					iconUrl: '/icon.png',
				};
			}
			if (endpoint === 'admin/abuse-user-reports') return [{ id: 'ab1' }];
			if (endpoint === 'admin/show-users') return [{ id: 'u2' }];
			return [];
		});
		setPakkiApiRuntime({
			request: request as PakkiApiRuntime['request'],
			requestGet: async () => ({}) as never,
			connectChannel: () => ({ on: () => {}, off: () => {}, send: () => {}, dispose: () => {} }),
			subscribeNote: () => () => {},
		});

		const navigate = vi.fn();
		const bridge = createBridge(createSnapshot({ fullPath: '/admin', viewport }), { navigate });
		const settings = createSettingsBridge();

		await act(async () => {
			root.render(createElement(
				PakkiHostProvider,
				{ bridge },
				createElement(
					PakkiSettingsProvider,
					{ value: settings },
					createElement(PakkiOverlayHost),
					createElement(PakkiAdminShell, { activePath: '/admin', onNavigate: navigate }, createElement('div', null, 'Overview child')),
				),
			));
		});
		await flush();

		expect(container.querySelector('[data-pakki-admin-shell="true"]')?.getAttribute('data-pakki-split-mode')).toBe(split);
		if (split === 'narrow') expect(navigate).not.toHaveBeenCalled();
		else expect(navigate).toHaveBeenCalledWith('/admin/overview');
		expect(container.textContent).toContain(pakkiI18n.ts.thereIsUnresolvedAbuseReportWarning);
		expect(container.textContent).toContain(pakkiI18n.ts.pendingUserApprovals);
		expect(container.querySelector('a[href="/admin/ads"]')).toBeNull();

		const lookupBtn = Array.from(container.querySelectorAll('button')).find((b) => b.textContent?.includes(pakkiI18n.ts.lookup));
		expect(lookupBtn).toBeDefined();
		await act(async () => {
			lookupBtn?.click();
		});
		await flush();
		expect(window.document.body.textContent).toContain(`${pakkiI18n.ts.user} (${pakkiI18n.ts.email})`);
	});

	it('tracks dirty count, discards, and saves via usePakkiForm + PakkiFormFooter', async () => {
		const onSave = vi.fn(async () => {});

		function Harness() {
			const form = usePakkiForm({ name: 'Misskey', port: 443 }, onSave);
			return createElement('div', null,
				createElement('button', {
					type: 'button',
					'data-testid': 'mutate',
					onClick: () => form.setField('name', 'Changed'),
				}, 'Mutate'),
				createElement('div', { 'data-testid': 'name-val' }, form.values.name),
				createElement(PakkiFormFooter, { form }),
			);
		}

		await act(async () => {
			root.render(createElement(Harness));
		});

		const saveBtn = () => Array.from(container.querySelectorAll('button')).find((b) => b.textContent?.includes(pakkiI18n.ts.save))!;
		const discardBtn = () => Array.from(container.querySelectorAll('button')).find((b) => b.textContent?.includes(pakkiI18n.ts.discard))!;
		expect(saveBtn().disabled).toBe(true);

		await act(async () => {
			container.querySelector<HTMLButtonElement>('[data-testid="mutate"]')?.click();
		});
		expect(saveBtn().disabled).toBe(false);
		expect(container.textContent).toContain(pakkiI18n.tsx.thereAreNChanges({ n: 1 }));

		await act(async () => {
			discardBtn().click();
		});
		expect(container.querySelector('[data-testid="name-val"]')?.textContent).toBe('Misskey');

		await act(async () => {
			container.querySelector<HTMLButtonElement>('[data-testid="mutate"]')?.click();
		});
		await act(async () => {
			saveBtn().click();
		});
		await flush();
		expect(onSave).toHaveBeenCalledTimes(1);
		expect(saveBtn().disabled).toBe(true);
	});

	it('renders PakkiBarChart, bipolar PakkiLineChart, PakkiCodeDiff, and formatPakkiKmg', async () => {
		expect(formatPakkiKmg(1500)).toBe('1.5K');
		expect(formatPakkiKmg(2_500_000, 2)).toBe('2.50M');

		await act(async () => {
			root.render(createElement('div', null,
				createElement(PakkiBarChart, {
					series: [
						{ key: 'read', label: 'Read', points: [{ label: 'Mon', value: 12 }, { label: 'Tue', value: 18 }] },
						{ key: 'write', label: 'Write', points: [{ label: 'Mon', value: 6 }, { label: 'Tue', value: 9 }] },
					],
				}),
				createElement(PakkiLineChart, {
					allowNegative: true,
					absTickLabels: true,
					series: [
						{ key: 'ok', label: 'Succ', points: [{ label: '00', value: 10 }, { label: '01', value: 20 }] },
						{ key: 'err', label: 'Fail', points: [{ label: '00', value: -5 }, { label: '01', value: -8 }] },
					],
				}),
				createElement(PakkiCodeDiff, { oldString: 'a\nb', newString: 'a\nc' }),
			));
		});

		expect(container.querySelector('[data-pakki-bar-chart="true"] rect')).not.toBeNull();
		expect(container.querySelector('[data-pakki-line-chart="true"]')).not.toBeNull();
		const diff = container.querySelector('[data-pakki-code-diff="true"]');
		expect(diff?.textContent).toContain('b');
		expect(diff?.textContent).toContain('c');

		const bigOld = Array.from({ length: 260 }, (_, i) => `line_${i}`).join('\n');
		const bigNew = Array.from({ length: 260 }, (_, i) => (i === 130 ? 'line_130_changed' : `line_${i}`)).join('\n');
		await act(async () => {
			root.render(createElement(PakkiCodeDiff, { oldString: bigOld, newString: bigNew, context: 1 }));
		});
		const bigDiff = container.querySelector('[data-pakki-code-diff="true"]');
		expect(bigDiff?.textContent).toContain('...');
		expect(bigDiff?.textContent).toContain('line_129');
		expect(bigDiff?.textContent).toContain('line_130_changed');
		expect(bigDiff?.textContent).toContain('line_131');
		expect(bigDiff?.textContent).not.toContain('line_50');
	});

	it('validates cells, highlights dirty/error rows, and deletes selection in PakkiDataGrid', async () => {
		type EmojiRow = { id: string; checked: boolean; name: string };
		const columns: PakkiGridColumn<EmojiRow>[] = [
			{ key: 'checked', title: 'Del', type: 'boolean', editable: true },
			{ key: 'name', title: 'Name', type: 'string', editable: true, required: true, unique: true, regex: /^[a-z0-9_]+$/ },
		];
		const initialRows: EmojiRow[] = [
			{ id: 'e1', checked: false, name: 'blob_happy' },
			{ id: 'e2', checked: false, name: 'blob_sad' },
		];
		const onDeleteKey = vi.fn();
		const onChangeRows = vi.fn();

		await act(async () => {
			root.render(createElement(PakkiDataGrid<EmojiRow>, {
				columns,
				initialRows,
				rows: [
					{ id: 'e1', checked: false, name: 'blob_happy' },
					{ id: 'e2', checked: true, name: 'BAD!' },
				],
				rowKey: (r) => r.id,
				onChangeRows,
				onDeleteKey,
			}));
		});

		expect(hasPakkiGridViolations(columns, [{ id: 'e1', checked: false, name: 'BAD!' }])).toBe(true);
		expect(hasPakkiGridViolations(columns, initialRows)).toBe(false);
		expect(container.textContent).toContain(pakkiI18n.tsx._gridComponent._error.patternNotMatch({ pattern: '^[a-z0-9_]+$' }));

		const nameCell = container.querySelectorAll('tbody tr td')[1] as HTMLElement;
		await act(async () => {
			nameCell.click();
		});
		const grid = container.querySelector('[data-pakki-data-grid="true"]') as HTMLElement;
		const input = grid.querySelector('input[type="text"]') as HTMLInputElement | null;
		if (input) {
			await act(async () => {
				input.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
			});
		}
		await act(async () => {
			grid.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Delete', bubbles: true }));
		});
		expect(onDeleteKey).toHaveBeenCalledTimes(1);
	});

	it('creates a webhook through PakkiSystemWebhookEditor', async () => {
		const calls: Array<{ endpoint: string; params: Record<string, unknown> }> = [];
		setPakkiApiRuntime({
			request: async <T = unknown>(endpoint: string, params: Record<string, unknown> = {}) => {
				calls.push({ endpoint, params });
				if (endpoint === 'admin/system-webhook/create') {
					return { id: 'wh1', name: params.name } as T;
				}
				return {} as T;
			},
			requestGet: async () => ({}) as never,
			connectChannel: () => ({ on: () => {}, off: () => {}, send: () => {}, dispose: () => {} }),
			subscribeNote: () => () => {},
		});

		await act(async () => {
			root.render(createElement(PakkiOverlayHost));
		});

		let resultPromise!: ReturnType<typeof showPakkiSystemWebhookEditorDialog>;
		await act(async () => {
			resultPromise = showPakkiSystemWebhookEditorDialog({ mode: 'create' });
		});
		await flush();

		const inputs = Array.from(window.document.body.querySelectorAll<HTMLInputElement>('input'));
		await act(async () => {
			for (const [idx, val] of ['Alerts', 'https://hooks.example.com/misskey', 'sec123'].entries()) {
				const input = inputs[idx]!;
				const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
				setter.call(input, val);
				input.dispatchEvent(new window.Event('input', { bubbles: true }));
			}
		});
		await flush();

		const okBtn = Array.from(window.document.body.querySelectorAll('button')).find((b) => b.textContent?.trim() === pakkiI18n.ts.ok)!;
		await act(async () => {
			okBtn.click();
		});
		await flush();

		const res = await resultPromise;
		expect(res).toEqual({ canceled: false, id: 'wh1' });
		expect(calls[0]?.endpoint).toBe('admin/system-webhook/create');
	});
});
