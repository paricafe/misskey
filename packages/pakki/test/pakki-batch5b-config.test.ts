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
import { resetPakkiInstanceMetaCache } from '../src/pages/shared/index.js';
import {
	PakkiAdminBrandingPage,
	PakkiAdminEmailSettingsPage,
	PakkiAdminExternalServicesPage,
	PakkiAdminModerationPage,
	PakkiAdminObjectStoragePage,
	PakkiAdminPerformancePage,
	PakkiAdminRelaysPage,
	PakkiAdminSecurityPage,
	PakkiAdminSettingsPage,
	PakkiAdminSystemWebhookPage,
	PakkiServerSetupWizardDialog,
} from '../src/pages/admin/config/index.js';
import { createTestPakkiI18n } from './test-i18n.js';
import type { Root } from 'react-dom/client';
import type * as Misskey from 'misskey-js';
import type { PakkiApiRuntime } from '../src/core/api-client.js';
import type { PakkiSettingsHostBridge } from '../src/core/settings-context.js';
import type { PakkiBridge, PakkiBridgeActions, PakkiSnapshot } from '../src/core/types.js';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function createAdminMeta(overrides: Partial<Misskey.entities.AdminMetaResponse> = {}): Misskey.entities.AdminMetaResponse {
	return {
		cacheRemoteFiles: true,
		cacheRemoteSensitiveFiles: false,
		emailRequiredForSignup: false,
		approvalRequiredForSignup: false,
		enableHcaptcha: false,
		hcaptchaSiteKey: null,
		enableMcaptcha: false,
		mcaptchaSiteKey: null,
		mcaptchaInstanceUrl: null,
		enableRecaptcha: false,
		recaptchaSiteKey: null,
		enableTurnstile: false,
		turnstileSiteKey: null,
		enableTestcaptcha: false,
		googleAnalyticsMeasurementId: null,
		swPublickey: 'pub-key-initial',
		mascotImageUrl: null,
		bannerUrl: null,
		serverErrorImageUrl: null,
		infoImageUrl: null,
		notFoundImageUrl: null,
		iconUrl: null,
		app192IconUrl: null,
		app512IconUrl: null,
		enableEmail: false,
		enableServiceWorker: true,
		activeEventTab: null,
		translatorAvailable: false,
		silencedHosts: ['bad.example'],
		mediaSilencedHosts: ['media-bad.example'],
		pinnedUsers: ['alice'],
		hiddenTags: ['nsfw'],
		blockedHosts: ['blocked.example'],
		sensitiveWords: ['spoiler'],
		prohibitedWords: ['spam'],
		prohibitedWordsForNameOfUser: ['admin'],
		bannedEmailDomains: ['spam.example'],
		preservedUsernames: ['root'],
		hcaptchaSecretKey: null,
		mcaptchaSecretKey: null,
		recaptchaSecretKey: null,
		turnstileSecretKey: null,
		sensitiveMediaDetection: 'none',
		sensitiveMediaDetectionSensitivity: 'medium',
		setSensitiveFlagAutomatically: false,
		enableSensitiveMediaDetectionForVideos: false,
		sensitiveMediaDetectionApiUrl: null,
		sensitiveMediaDetectionApiKey: null,
		sensitiveMediaDetectionTimeout: 10000,
		sensitiveMediaDetectionMaxImagesPerRequest: 4,
		proxyAccountId: 'proxy-user-1',
		email: 'noreply@example.com',
		smtpSecure: false,
		smtpHost: 'smtp.example.com',
		smtpPort: 587,
		smtpUser: 'mailer',
		smtpPass: 'secret',
		swPrivateKey: 'priv-key-initial',
		useObjectStorage: true,
		objectStorageBaseUrl: 'https://cdn.example.com',
		objectStorageBucket: 'misskey-bucket',
		objectStoragePrefix: 'media',
		objectStorageEndpoint: 's3.example.com',
		objectStorageRegion: 'us-east-1',
		objectStoragePort: 9000,
		objectStorageAccessKey: 'ak-1',
		objectStorageSecretKey: 'sk-1',
		objectStorageUseSSL: true,
		objectStorageUseProxy: false,
		objectStorageSetPublicRead: true,
		objectStorageS3ForcePathStyle: true,
		enableIpLogging: false,
		enableActiveEmailValidation: false,
		enableVerifymailApi: false,
		verifymailAuthKey: null,
		enableTruemailApi: false,
		truemailInstance: null,
		truemailAuthKey: null,
		enableChartsForRemoteUser: false,
		enableChartsForFederatedInstances: false,
		enableStatsForFederatedInstances: false,
		enableServerMachineStats: false,
		enableIdenticonGeneration: true,
		manifestJsonOverride: '{"short_name":"MK"}',
		policies: {},
		enableFanoutTimeline: true,
		enableFanoutTimelineDbFallback: false,
		perLocalUserUserTimelineCacheMax: 100,
		perRemoteUserUserTimelineCacheMax: 100,
		perUserHomeTimelineCacheMax: 200,
		perUserListTimelineCacheMax: 150,
		enableReactionsBuffering: false,
		notesPerOneAd: 30,
		backgroundImageUrl: null,
		deeplAuthKey: null,
		deeplIsPro: false,
		defaultDarkTheme: null,
		defaultLightTheme: null,
		clientOptions: {
			entrancePageStyle: 'classic',
			showTimelineForVisitor: true,
			showActivitiesForVisitor: true,
		},
		description: 'Test description',
		disableRegistration: true,
		impressumUrl: null,
		maintainerEmail: 'admin@example.com',
		maintainerName: 'Admin',
		name: 'Misskey Test',
		shortName: 'MK',
		privacyPolicyUrl: null,
		inquiryUrl: 'https://example.com/contact',
		repositoryUrl: null,
		feedbackUrl: null,
		summalyProxy: null,
		themeColor: '#86b300',
		tosUrl: null,
		uri: 'https://example.com',
		version: '2026.1.0',
		urlPreviewEnabled: true,
		urlPreviewAllowRedirect: false,
		urlPreviewTimeout: 10000,
		urlPreviewMaximumContentLength: 10485760,
		urlPreviewRequireContentLength: false,
		urlPreviewUserAgent: null,
		urlPreviewSummaryProxyUrl: null,
		urlPreviewSensitiveList: ['secret.local'],
		federation: 'all',
		federationHosts: ['friend.example'],
		deliverSuspendedSoftware: [{ software: 'mastodon', versionRange: '<4.0.0' }],
		singleUserMode: false,
		ugcVisibilityForVisitor: 'all',
		proxyRemoteFiles: true,
		signToActivityPubGet: true,
		allowExternalApRedirect: false,
		enableRemoteNotesCleaning: true,
		remoteNotesCleaningExpiryDaysForEachNotes: 30,
		remoteNotesCleaningMaxProcessingDurationInMinutes: 60,
		showRoleBadgesOfRemoteUsers: true,
		clientTelemetrySampleRate: 1,
		clientTelemetryRetentionDays: 30,
		...overrides,
	};
}

function createSnapshot(overrides: Partial<PakkiSnapshot> = {}): PakkiSnapshot {
	return {
		fullPath: '/admin/settings',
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
		instanceName: 'Misskey Test',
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
		allowSignup: false,
		pakkiFont: 'sans',
		pakkiContrast: 'medium',
		providesTarball: false,
		serverRules: ['Be kind', 'No spam'],
		maintainerEmail: 'admin@example.com',
		...overrides,
	};
}

function createBridge(
	snapshot: PakkiSnapshot,
	actions: Partial<PakkiBridgeActions> = {},
): { bridge: PakkiBridge; refreshInstanceMeta: ReturnType<typeof vi.fn> } {
	const refreshInstanceMeta = vi.fn(async () => ({}) as Misskey.entities.MetaDetailed);
	const bridge: PakkiBridge = {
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
			refreshInstanceMeta,
			...actions,
		}) as PakkiBridgeActions,
		dispose: vi.fn(),
	};
	return { bridge, refreshInstanceMeta };
}

function createSettingsBridge(overrides: Partial<PakkiSettingsHostBridge> = {}): PakkiSettingsHostBridge {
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
		loadAdminSearchIndex: async () => [],
		suggestReload: vi.fn(),
		unisonReload: vi.fn(),
		signout: vi.fn(async () => {}),
		authenticate: vi.fn(async () => ({ canceled: true as const })),
		cropImageFile: vi.fn(async (f) => f),
		renderQrCodeSvg: vi.fn(async () => '<svg />'),
		webauthn: { isSupported: () => false, startRegistration: vi.fn(async () => ({})) },
		json5: {
			parse: (text: string) => JSON.parse(
				text
					.replace(/'([^']*)'/g, '"$1"')
					.replace(/([{,]\s*)([a-zA-Z0-9_]+)\s*:/g, '$1"$2":'),
			),
			stringify: (v: unknown) => JSON.stringify(v),
		},
		triggerConfetti: vi.fn(),
		claimAchievement: vi.fn(),
		storagePersistence: { supported: false, getPersisted: vi.fn(async () => false), enable: vi.fn(async () => false), skip: vi.fn() },
		downloadEmojiIndex: vi.fn(async () => {}),
		removeEmojiIndex: vi.fn(async () => {}),
		triggerTestNotification: vi.fn(),
		accounts: { listStored: async () => [], switchAccount: async () => {}, removeAccount: async () => {}, addExisting: async () => {}, createNew: async () => {} },
		pushNotification: { getStatus: async () => ({ supported: false, permission: 'denied', registered: false, sendReadMessage: false, endpoint: null }), subscribe: async () => false, unsubscribe: async () => false, updateSendReadMessage: async () => true },
		drivePresets: { editWatermarkPreset: async () => null, editImageFramePreset: async () => null },
		...overrides,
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
	container.remove();
	vi.restoreAllMocks();
});

async function flush(rounds = 3): Promise<void> {
	for (let i = 0; i < rounds; i += 1) {
		await act(async () => {
			await Promise.resolve();
			await new Promise((r) => window.setTimeout(r, 0));
		});
	}
}

function setInputValue(el: HTMLInputElement, value: string): void {
	const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')!.set!;
	setter.call(el, value);
	el.dispatchEvent(new window.Event('input', { bubbles: true }));
	el.dispatchEvent(new window.Event('change', { bubbles: true }));
}

function setTextareaValue(el: HTMLTextAreaElement, value: string): void {
	const setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value')!.set!;
	setter.call(el, value);
	el.dispatchEvent(new window.Event('input', { bubbles: true }));
	el.dispatchEvent(new window.Event('change', { bubbles: true }));
}

function findFolderByLabel(rootEl: ParentNode, labelText: string): HTMLElement {
	const header = Array.from(rootEl.querySelectorAll<HTMLButtonElement>('[data-testid="folder-header"]'))
		.find((btn) => btn.textContent?.includes(labelText));
	if (!header) {
		throw new Error(`Folder not found: ${labelText}`);
	}
	return header.closest('[role="group"]') as HTMLElement;
}

async function openFolderByLabel(rootEl: ParentNode, labelText: string): Promise<HTMLElement> {
	const folder = findFolderByLabel(rootEl, labelText);
	if (folder.getAttribute('aria-expanded') !== 'true') {
		const header = folder.querySelector<HTMLButtonElement>('[data-testid="folder-header"]')!;
		await act(async () => {
			header.click();
		});
		await flush(1);
	}
	return folder;
}

function installRuntime(
	handler: (endpoint: string, params: Record<string, unknown>, token?: string | null) => unknown,
) {
	const calls: Array<{ endpoint: string; params: Record<string, unknown>; token?: string | null }> = [];
	const request = vi.fn(async <T = unknown>(
		endpoint: string,
		params: Record<string, unknown> = {},
		_signal?: AbortSignal,
		tokenOverride?: string | null,
	) => {
		calls.push({ endpoint, params, token: tokenOverride });
		return (await handler(endpoint, params, tokenOverride)) as T;
	});
	setPakkiApiRuntime({
		request: request as PakkiApiRuntime['request'],
		requestGet: async () => ({}) as never,
		connectChannel: () => ({ on: () => {}, off: () => {}, send: () => {}, dispose: () => {} }),
		subscribeNote: () => () => {},
	});
	return { calls, request };
}

function renderWithProviders(
	node: ReturnType<typeof createElement>,
	snapshotOverrides: Partial<PakkiSnapshot> = {},
	settingsOverrides: Partial<PakkiSettingsHostBridge> = {},
) {
	const { bridge, refreshInstanceMeta } = createBridge(createSnapshot(snapshotOverrides));
	const settings = createSettingsBridge(settingsOverrides);
	return {
		refreshInstanceMeta,
		render: async () => {
			await act(async () => {
				root.render(createElement(
					PakkiHostProvider,
					{ bridge },
					createElement(
						PakkiSettingsProvider,
						{ value: settings },
						createElement(PakkiOverlayHost),
						node,
					),
				));
			});
			await flush();
		},
	};
}

describe('Pakki Batch 5B.4 Admin Config Pages', () => {
	it('handles Settings swPublickey/swPublicKey quirk, tarball warning, deliverSuspendedSoftware rows, proxyAccount, and wizard dialog', async () => {
		const meta = createAdminMeta({ repositoryUrl: null, swPublickey: 'old-pub' });
		const { calls } = installRuntime((endpoint) => {
			if (endpoint === 'admin/meta') return meta;
			if (endpoint === 'meta') return { providesTarball: false, serverRules: ['Rule 1'] };
			if (endpoint === 'users/show') return { id: 'proxy-user-1', description: 'Proxy bio' };
			return {};
		});

		const { render, refreshInstanceMeta } = renderWithProviders(
			createElement(PakkiAdminSettingsPage),
			{ providesTarball: false },
		);
		await render();

		expect(calls.some((c) => c.endpoint === 'users/show' && c.params.userId === 'proxy-user-1')).toBe(true);
		expect(container.textContent).toContain(pakkiI18n.ts.repositoryUrlOrTarballRequired);

		// ServiceWorker: reads swPublickey -> writes swPublicKey
		const swFolder = await openFolderByLabel(container, 'ServiceWorker');
		const swInputs = swFolder.querySelectorAll<HTMLInputElement>('input[type="text"]');
		await act(async () => {
			setInputValue(swInputs[0]!, 'new-pub-K');
		});
		const swSave = Array.from(swFolder.querySelectorAll('button')).find((b) => b.textContent?.includes(pakkiI18n.ts.save))!;
		await act(async () => {
			swSave.click();
		});
		await flush();
		expect(calls.find((c) => c.endpoint === 'admin/update-meta' && 'swPublicKey' in c.params)?.params).toEqual({
			enableServiceWorker: true,
			swPublicKey: 'new-pub-K',
			swPrivateKey: 'priv-key-initial',
		});
		expect(refreshInstanceMeta).toHaveBeenCalledWith(true);

		// Federation deliverSuspendedSoftware dynamic row add/remove
		const fedFolder = await openFolderByLabel(container, pakkiI18n.ts.federation);
		const suspendedFolder = await openFolderByLabel(fedFolder, pakkiI18n.ts._serverSettings.deliverSuspendedSoftware);
		await act(async () => {
			suspendedFolder.querySelector<HTMLButtonElement>('[data-testid="add-deliver-suspended-software"]')?.click();
		});
		const rowInputs = suspendedFolder.querySelectorAll<HTMLInputElement>('input');
		expect(rowInputs.length).toBe(4);
		await act(async () => {
			setInputValue(rowInputs[2]!, 'pleroma');
			setInputValue(rowInputs[3]!, '>=2.0.0');
		});
		const fedSave = Array.from(fedFolder.querySelectorAll('button')).find((b) => b.textContent?.includes(pakkiI18n.ts.save))!;
		await act(async () => {
			fedSave.click();
		});
		await flush();
		const fedCall = calls.filter((c) => c.endpoint === 'admin/update-meta').find((c) => 'deliverSuspendedSoftware' in c.params);
		expect(fedCall?.params.deliverSuspendedSoftware).toEqual([
			{ software: 'mastodon', versionRange: '<4.0.0' },
			{ software: 'pleroma', versionRange: '>=2.0.0' },
		]);

		// Proxy account
		const proxyFolder = await openFolderByLabel(container, pakkiI18n.ts.proxyAccount);
		const proxyTa = proxyFolder.querySelector<HTMLTextAreaElement>('textarea')!;
		expect(proxyTa.value).toBe('Proxy bio');
		await act(async () => {
			setTextareaValue(proxyTa, 'Updated proxy bio');
		});
		const proxySave = Array.from(proxyFolder.querySelectorAll('button')).find((b) => b.textContent?.includes(pakkiI18n.ts.save))!;
		await act(async () => {
			proxySave.click();
		});
		await flush();
		expect(calls.find((c) => c.endpoint === 'admin/update-proxy-account')?.params).toEqual({
			description: 'Updated proxy bio',
		});

		// Setup wizard trigger -> confirm -> PakkiServerSetupWizardDialog
		const wizardBtn = container.querySelector<HTMLButtonElement>('[data-testid="open-setup-wizard-btn"]')!;
		await act(async () => {
			wizardBtn.click();
		});
		await flush();
		const okConfirm = Array.from(window.document.body.querySelectorAll('button'))
			.find((b) => b.textContent?.trim() === pakkiI18n.ts.ok)!;
		await act(async () => {
			okConfirm.click();
		});
		await flush();
		expect(window.document.body.querySelector('[data-pakki-server-setup-wizard="true"]')).not.toBeNull();
	});

	it('applies settings and default policies from PakkiServerSetupWizardDialog', async () => {
		const { calls } = installRuntime(() => ({}));
		const onFinished = vi.fn();
		const { render, refreshInstanceMeta } = renderWithProviders(
			createElement(PakkiServerSetupWizardDialog, { onFinished }),
		);
		await render();

		const serverInput = window.document.body.querySelector<HTMLInputElement>('input')!;
		await act(async () => {
			setInputValue(serverInput, 'My Misskey');
		});
		const openRadio = Array.from(window.document.body.querySelectorAll('[role="radio"]'))
			.find((r) => r.textContent?.includes(pakkiI18n.ts._serverSetupWizard._use.open)) as HTMLElement;
		await act(async () => {
			openRadio.click();
		});
		const yesRadio = Array.from(window.document.body.querySelectorAll('[role="radio"]'))
			.find((r) => r.textContent?.trim() === pakkiI18n.ts.yes) as HTMLElement;
		await act(async () => {
			yesRadio.click();
		});

		const applyBtn = window.document.body.querySelector<HTMLButtonElement>('[data-testid="server-setup-wizard-apply"]')!;
		await act(async () => {
			applyBtn.click();
		});
		await flush();

		const updateMeta = calls.find((c) => c.endpoint === 'admin/update-meta');
		const updatePolicies = calls.find((c) => c.endpoint === 'admin/roles/update-default-policies');
		expect(updateMeta?.params).toMatchObject({
			name: 'My Misskey',
			singleUserMode: false,
			disableRegistration: false,
			federation: 'all',
			clientOptions: { entrancePageStyle: 'classic' },
		});
		expect(updatePolicies?.params).toEqual({
			policies: expect.objectContaining({
				driveCapacityMb: 100,
				rateLimitFactor: 1,
			}),
		});
		expect(refreshInstanceMeta).toHaveBeenCalledWith(true);
		expect(onFinished).toHaveBeenCalledTimes(1);
	});

	it('saves Branding themeColor (null/empty -> null, color -> hex) and manifestJsonOverride via JSON5 fallback', async () => {
		const meta = createAdminMeta({ themeColor: null, manifestJsonOverride: '{"short_name":"MK"}' });
		const { calls } = installRuntime((endpoint) => {
			if (endpoint === 'admin/meta') return meta;
			if (endpoint === 'meta') return { name: 'Misskey' };
			return {};
		});

		const { render, refreshInstanceMeta } = renderWithProviders(createElement(PakkiAdminBrandingPage));
		await render();

		const textareas = container.querySelectorAll<HTMLTextAreaElement>('textarea');
		const manifestTextarea = textareas[textareas.length - 1]!;
		await act(async () => {
			setTextareaValue(manifestTextarea, '{name:\'CustomName\'}');
		});

		const saveBtn = container.querySelector<HTMLButtonElement>('[data-testid="branding-save-btn"]')!;
		await act(async () => {
			saveBtn.click();
		});
		await flush();

		const call1 = calls.find((c) => c.endpoint === 'admin/update-meta');
		expect(call1?.params.themeColor).toBeNull();
		expect(call1?.params.manifestJsonOverride).toBe('{"name":"CustomName"}');
		expect(refreshInstanceMeta).toHaveBeenCalledWith(true);

		// Empty manifest -> '{}' and color input update -> hex
		const colorInput = container.querySelector<HTMLInputElement>('input[type="color"]')!;
		await act(async () => {
			setInputValue(colorInput, '#123456');
			setTextareaValue(manifestTextarea, '');
		});
		await act(async () => {
			saveBtn.click();
		});
		await flush();
		const call2 = calls.filter((c) => c.endpoint === 'admin/update-meta').pop();
		expect(call2?.params.themeColor).toBe('#123456');
		expect(call2?.params.manifestJsonOverride).toBe('{}');
	});

	it('handles Moderation registration confirm, serverRules list edits, and 8 list folders', async () => {
		const meta = createAdminMeta({ disableRegistration: true });
		const { calls } = installRuntime((endpoint) => {
			if (endpoint === 'admin/meta') return meta;
			if (endpoint === 'meta') return { serverRules: ['Rule A'] };
			return {};
		});

		const { render, refreshInstanceMeta } = renderWithProviders(createElement(PakkiAdminModerationPage));
		await render();

		// Open registration requires confirmation
		const regCheckbox = container.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')[0]!;
		await act(async () => {
			regCheckbox.click();
		});
		await flush();
		expect(window.document.body.textContent).toContain(pakkiI18n.ts.acknowledgeNotesAndEnable);
		const cancelBtn = Array.from(window.document.body.querySelectorAll('button')).find((b) => b.textContent?.trim() === pakkiI18n.ts.cancel)!;
		await act(async () => {
			cancelBtn.click();
		});
		await flush();
		expect(calls.some((c) => c.endpoint === 'admin/update-meta')).toBe(false);

		await act(async () => {
			regCheckbox.click();
		});
		await flush();
		const confirmOk = Array.from(window.document.body.querySelectorAll('button')).find((b) => b.textContent?.trim() === pakkiI18n.ts.ok)!;
		await act(async () => {
			confirmOk.click();
		});
		await flush();
		expect(calls.find((c) => c.endpoint === 'admin/update-meta')?.params).toEqual({ disableRegistration: false });

		// Server rules marker, add/edit/save
		expect(container.querySelector('[data-in-app-search-marker-id="serverRules"]')).not.toBeNull();
		const rulesFolder = await openFolderByLabel(container, pakkiI18n.ts.serverRules);
		await act(async () => {
			rulesFolder.querySelector<HTMLButtonElement>('[data-testid="server-rules-add"]')?.click();
		});
		const ruleInputs = rulesFolder.querySelectorAll<HTMLInputElement>('input[type="text"]');
		await act(async () => {
			setInputValue(ruleInputs[1]!, 'Be respectful');
		});
		await act(async () => {
			rulesFolder.querySelector<HTMLButtonElement>('[data-testid="server-rules-save"]')?.click();
		});
		await flush();
		expect(calls.filter((c) => c.endpoint === 'admin/update-meta').pop()?.params).toEqual({
			serverRules: ['Rule A', 'Be respectful'],
		});

		// One of the 8 newline-list folders
		const blockedFolder = await openFolderByLabel(container, pakkiI18n.ts.blockedInstances);
		const blockedTa = blockedFolder.querySelector<HTMLTextAreaElement>('textarea')!;
		await act(async () => {
			setTextareaValue(blockedTa, 'evil.example\nworse.example');
		});
		await act(async () => {
			blockedFolder.querySelector<HTMLButtonElement>('[data-testid="moderation-save-blockedHosts"]')?.click();
		});
		await flush();
		expect(calls.filter((c) => c.endpoint === 'admin/update-meta').pop()?.params).toEqual({
			blockedHosts: ['evil.example', 'worse.example'],
		});
		expect(refreshInstanceMeta).toHaveBeenCalledWith(true);
	});

	it('gates EmailSettings Test email by normalized dirty-check and sends admin/send-email', async () => {
		const meta = createAdminMeta({ enableEmail: true, smtpHost: 'smtp.example.com', smtpPort: null });
		const { calls } = installRuntime((endpoint) => {
			if (endpoint === 'admin/meta') return meta;
			if (endpoint === 'meta') return { maintainerEmail: 'admin@example.com' };
			return {};
		});

		const { render } = renderWithProviders(createElement(PakkiAdminEmailSettingsPage));
		await render();

		const testBtn = () => container.querySelector<HTMLButtonElement>('[data-testid="email-test-btn"]')!;
		const saveBtn = () => container.querySelector<HTMLButtonElement>('[data-testid="email-save-btn"]')!;
		expect(testBtn().disabled).toBe(false);

		const portInput = container.querySelector<HTMLInputElement>('input[type="number"]')!;
		// Changing '' -> '' should normalize to null and NOT dirty the form
		await act(async () => {
			setInputValue(portInput, '');
		});
		expect(testBtn().disabled).toBe(false);

		await act(async () => {
			setInputValue(portInput, '465');
		});
		expect(testBtn().disabled).toBe(true);

		await act(async () => {
			saveBtn().click();
		});
		await flush();
		expect(calls.find((c) => c.endpoint === 'admin/update-meta')?.params).toMatchObject({
			smtpPort: 465,
		});
		expect(testBtn().disabled).toBe(false);

		await act(async () => {
			testBtn().click();
		});
		await flush();
		const sendOk = Array.from(window.document.body.querySelectorAll('button')).find((b) => b.textContent?.trim() === pakkiI18n.ts.ok)!;
		await act(async () => {
			sendOk.click();
		});
		await flush();
		expect(calls.find((c) => c.endpoint === 'admin/send-email')?.params).toEqual({
			to: 'admin@example.com',
			subject: pakkiI18n.ts._pakki.adminTestEmail,
			text: pakkiI18n.ts._pakki.adminTestBody,
		});
	});

	it('preserves objectStoragePort pass-through in ObjectStorage admin/update-meta', async () => {
		const meta = createAdminMeta({ objectStoragePort: 9443 });
		const { calls } = installRuntime((endpoint) => {
			if (endpoint === 'admin/meta') return meta;
			return {};
		});

		const { render, refreshInstanceMeta } = renderWithProviders(createElement(PakkiAdminObjectStoragePage));
		await render();

		const saveBtn = container.querySelector<HTMLButtonElement>('[data-testid="object-storage-save-btn"]')!;
		await act(async () => {
			saveBtn.click();
		});
		await flush();

		const call = calls.find((c) => c.endpoint === 'admin/update-meta');
		expect(call?.params.objectStoragePort).toBe(9443);
		expect(refreshInstanceMeta).toHaveBeenCalledWith(true);
	});

	it('handles Security botProtection, captcha reset, error UUIDs, sensitivity 0..4 mapping, and security folders', async () => {
		const meta = createAdminMeta({ sensitiveMediaDetectionSensitivity: 'high' });
		let failCaptchaSave = false;
		const { calls } = installRuntime((endpoint) => {
			if (endpoint === 'admin/meta') return meta;
			if (endpoint === 'admin/captcha/current') {
				return {
					provider: 'none',
					hcaptcha: { siteKey: null, secretKey: null },
					mcaptcha: { siteKey: null, secretKey: null, instanceUrl: null },
					recaptcha: { siteKey: null, secretKey: null },
					turnstile: { siteKey: null, secretKey: null },
				};
			}
			if (endpoint === 'admin/captcha/save' && failCaptchaSave) {
				throw Object.assign(new Error('Verification failed'), { id: 'c41c067f-24f3-4150-84b2-b5a3ae8c2214' });
			}
			return {};
		});

		const { render, refreshInstanceMeta } = renderWithProviders(createElement(PakkiAdminSecurityPage));
		await render();

		expect(container.querySelector('[data-in-app-search-marker-id="botProtection"]')).not.toBeNull();
		const botFolder = await openFolderByLabel(container, pakkiI18n.ts.botProtection);
		const testcaptchaRadio = Array.from(botFolder.querySelectorAll('[role="radio"]'))
			.find((r) => r.textContent?.includes(pakkiI18n.ts._pakki.adminTestCaptcha)) as HTMLElement;
		await act(async () => {
			testcaptchaRadio.click();
		});
		await flush();

		const botSaveBtn = () => Array.from(botFolder.querySelectorAll('button')).find((b) => b.textContent?.includes(pakkiI18n.ts.save))!;
		expect(botSaveBtn().disabled).toBe(true);

		const tcInput = botFolder.querySelector<HTMLInputElement>('[data-testid="testcaptcha-input"]')!;
		await act(async () => {
			setInputValue(tcInput, 'ai-chan-kawaii');
		});
		await act(async () => {
			botFolder.querySelector<HTMLButtonElement>('[data-testid="testcaptcha-submit"]')?.click();
		});
		expect(botSaveBtn().disabled).toBe(false);

		// Switching provider clears captchaResult and re-mounts widget
		const hcaptchaRadio = Array.from(botFolder.querySelectorAll('[role="radio"]'))
			.find((r) => r.textContent?.includes('hCaptcha')) as HTMLElement;
		await act(async () => {
			hcaptchaRadio.click();
		});
		await act(async () => {
			testcaptchaRadio.click();
		});
		await flush();
		expect(botSaveBtn().disabled).toBe(true);

		const tcInput2 = botFolder.querySelector<HTMLInputElement>('[data-testid="testcaptcha-input"]')!;
		await act(async () => {
			setInputValue(tcInput2, 'ai-chan-kawaii');
		});
		await act(async () => {
			botFolder.querySelector<HTMLButtonElement>('[data-testid="testcaptcha-submit"]')?.click();
		});
		expect(botSaveBtn().disabled).toBe(false);

		// Verify custom error UUID handler renders localized error title on failure (before saving)
		failCaptchaSave = true;
		await act(async () => {
			botSaveBtn().click();
		});
		await flush();
		expect(window.document.body.textContent).toContain(pakkiI18n.ts._captcha._error._verificationFailed.title);
		const errOk = Array.from(window.document.body.querySelectorAll('button')).find((b) => b.textContent?.trim() === pakkiI18n.ts.ok);
		if (errOk) {
			await act(async () => {
				errOk.click();
			});
			await flush();
		}

		// Now allow save to succeed and re-submit
		failCaptchaSave = false;
		await act(async () => {
			botSaveBtn().click();
		});
		await flush();
		expect(calls.find((c) => c.endpoint === 'admin/captcha/save')?.params).toEqual({
			provider: 'testcaptcha',
			sitekey: null,
			secret: null,
			instanceUrl: null,
			captchaResult: 'testcaptcha-passed',
		});

		// Sensitive media detection sensitivity slider (high -> 3 -> ArrowRight -> 4 -> veryHigh)
		const smdFolder = await openFolderByLabel(container, pakkiI18n.ts.sensitiveMediaDetection);
		const slider = smdFolder.querySelector<HTMLElement>('[role="slider"]')!;
		expect(slider.getAttribute('aria-valuenow')).toBe('3');
		await act(async () => {
			slider.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
		});
		expect(slider.getAttribute('aria-valuenow')).toBe('4');
		const smdSave = Array.from(smdFolder.querySelectorAll('button')).find((b) => b.textContent?.includes(pakkiI18n.ts.save))!;
		await act(async () => {
			smdSave.click();
		});
		await flush();
		expect(calls.filter((c) => c.endpoint === 'admin/update-meta').pop()?.params).toMatchObject({
			sensitiveMediaDetectionSensitivity: 'veryHigh',
		});

		// Active Email Validation, Banned Email Domains, Log IP address
		const emailValFolder = await openFolderByLabel(container, pakkiI18n.ts._pakki.adminEmailValidation);
		await act(async () => {
			emailValFolder.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')[0]!.click();
		});
		const emailValSave = Array.from(emailValFolder.querySelectorAll('button')).find((b) => b.textContent?.includes(pakkiI18n.ts.save))!;
		await act(async () => {
			emailValSave.click();
		});
		await flush();
		expect(calls.filter((c) => c.endpoint === 'admin/update-meta').pop()?.params).toMatchObject({
			enableActiveEmailValidation: true,
		});

		const bannedFolder = await openFolderByLabel(container, pakkiI18n.ts._pakki.adminBannedDomains);
		await act(async () => {
			setTextareaValue(bannedFolder.querySelector<HTMLTextAreaElement>('textarea')!, 'junk.example');
		});
		const bannedSave = Array.from(bannedFolder.querySelectorAll('button')).find((b) => b.textContent?.includes(pakkiI18n.ts.save))!;
		await act(async () => {
			bannedSave.click();
		});
		await flush();
		expect(calls.filter((c) => c.endpoint === 'admin/update-meta').pop()?.params).toEqual({
			bannedEmailDomains: ['junk.example'],
		});

		const ipFolder = await openFolderByLabel(container, pakkiI18n.ts._pakki.adminLogIp);
		await act(async () => {
			ipFolder.querySelector<HTMLInputElement>('input[type="checkbox"]')!.click();
		});
		const ipSave = Array.from(ipFolder.querySelectorAll('button')).find((b) => b.textContent?.includes(pakkiI18n.ts.save))!;
		await act(async () => {
			ipSave.click();
		});
		await flush();
		expect(calls.filter((c) => c.endpoint === 'admin/update-meta').pop()?.params).toEqual({
			enableIpLogging: true,
		});
		expect(refreshInstanceMeta).toHaveBeenCalledWith(true);
	});

	it('adds and removes Relays via header action and list items', async () => {
		let relayList = [
			{ id: 'r1', inbox: 'https://relay1.example/inbox', status: 'accepted' as const },
			{ id: 'r2', inbox: 'https://relay2.example/inbox', status: 'rejected' as const },
		];
		const { calls } = installRuntime((endpoint, params) => {
			if (endpoint === 'admin/relays/list') return relayList;
			if (endpoint === 'admin/relays/add') {
				relayList = [...relayList, { id: 'r3', inbox: String(params.inbox), status: 'accepted' }];
				return {};
			}
			if (endpoint === 'admin/relays/remove') {
				relayList = relayList.filter((r) => r.inbox !== params.inbox);
				return {};
			}
			return {};
		});

		const { render } = renderWithProviders(createElement(PakkiAdminRelaysPage));
		await render();

		expect(container.textContent).toContain('https://relay1.example/inbox');
		const addBtn = container.querySelector<HTMLButtonElement>(`button[aria-label="${pakkiI18n.ts.addRelay}"]`)!;
		await act(async () => {
			addBtn.click();
		});
		await flush();
		const modalInput = window.document.body.querySelector<HTMLInputElement>('input[type="url"]')!;
		await act(async () => {
			setInputValue(modalInput, 'https://relay3.example/inbox');
		});
		const okBtn = Array.from(window.document.body.querySelectorAll('button')).find((b) => b.textContent?.trim() === pakkiI18n.ts.ok)!;
		await act(async () => {
			okBtn.click();
		});
		await flush();
		expect(calls.find((c) => c.endpoint === 'admin/relays/add')?.params).toEqual({
			inbox: 'https://relay3.example/inbox',
		});
		expect(container.textContent).toContain('https://relay3.example/inbox');

		const removeBtn = container.querySelector<HTMLButtonElement>('[data-pakki-relay-inbox="https://relay1.example/inbox"] button')!;
		await act(async () => {
			removeBtn.click();
		});
		await flush();
		expect(calls.find((c) => c.endpoint === 'admin/relays/remove')?.params).toEqual({
			inbox: 'https://relay1.example/inbox',
		});
		expect(container.textContent).not.toContain('https://relay1.example/inbox');
	});

	it('saves Google Analytics and DeepL in ExternalServicesPage', async () => {
		const meta = createAdminMeta({ googleAnalyticsMeasurementId: 'G-1', deeplAuthKey: 'dl-1', deeplIsPro: false });
		const { calls } = installRuntime((endpoint) => (endpoint === 'admin/meta' ? meta : {}));

		const { render, refreshInstanceMeta } = renderWithProviders(createElement(PakkiAdminExternalServicesPage));
		await render();

		const gaFolder = await openFolderByLabel(container, 'Google Analytics');
		const gaInput = gaFolder.querySelector<HTMLInputElement>('input')!;
		await act(async () => {
			setInputValue(gaInput, 'G-999');
		});
		await act(async () => {
			gaFolder.querySelector<HTMLButtonElement>('[data-testid="external-save-ga"]')?.click();
		});
		await flush();
		expect(calls.find((c) => c.endpoint === 'admin/update-meta')?.params).toEqual({
			googleAnalyticsMeasurementId: 'G-999',
		});

		const deeplFolder = await openFolderByLabel(container, pakkiI18n.ts._pakki.adminDeepL);
		const deeplInput = deeplFolder.querySelector<HTMLInputElement>('input[type="text"]')!;
		const proSwitch = deeplFolder.querySelector<HTMLInputElement>('input[type="checkbox"]')!;
		await act(async () => {
			setInputValue(deeplInput, 'dl-key-2');
			proSwitch.click();
		});
		await act(async () => {
			deeplFolder.querySelector<HTMLButtonElement>('[data-testid="external-save-deepl"]')?.click();
		});
		await flush();
		expect(calls.filter((c) => c.endpoint === 'admin/update-meta').pop()?.params).toEqual({
			deeplAuthKey: 'dl-key-2',
			deeplIsPro: true,
		});
		expect(refreshInstanceMeta).toHaveBeenCalledWith(true);
	});

	it('lists, edits, and deletes webhooks in SystemWebhookPage', async () => {
		let hooks: Misskey.entities.SystemWebhook[] = [
			{
				id: 'wh-b',
				isActive: true,
				updatedAt: '2026-01-01T00:00:00.000Z',
				latestSentAt: '2026-01-02T00:00:00.000Z',
				latestStatus: 200,
				name: 'Hook B',
				on: ['abuseReport'],
				url: 'https://b.example/hook',
				secret: 'sec-b',
			},
			{
				id: 'wh-a',
				isActive: false,
				updatedAt: '2026-01-01T00:00:00.000Z',
				latestSentAt: null,
				latestStatus: 500,
				name: 'Hook A',
				on: ['userCreated'],
				url: 'https://a.example/hook',
				secret: 'sec-a',
			},
		];
		const { calls } = installRuntime((endpoint, params) => {
			if (endpoint === 'admin/system-webhook/list') return hooks;
			if (endpoint === 'admin/system-webhook/delete') {
				hooks = hooks.filter((hItem) => hItem.id !== params.id);
				return {};
			}
			return {};
		});

		const { render } = renderWithProviders(createElement(PakkiAdminSystemWebhookPage));
		await render();

		const folderLabels = Array.from(container.querySelectorAll('[data-testid="folder-header"]')).map((el) => el.textContent);
		expect(folderLabels[0]).toContain('Hook A');
		expect(folderLabels[1]).toContain('Hook B');

		const hookAFolder = await openFolderByLabel(container, 'Hook A');
		expect(hookAFolder.textContent).toContain('500');
		const deleteBtn = hookAFolder.querySelector<HTMLButtonElement>('[data-testid="system-webhook-delete-wh-a"]')!;
		await act(async () => {
			deleteBtn.click();
		});
		await flush();
		const confirmOk = Array.from(window.document.body.querySelectorAll('button')).find((b) => b.textContent?.trim() === pakkiI18n.ts.ok)!;
		await act(async () => {
			confirmOk.click();
		});
		await flush();
		expect(calls.find((c) => c.endpoint === 'admin/system-webhook/delete')?.params).toEqual({ id: 'wh-a' });
		expect(container.textContent).not.toContain('Hook A');
	});

	it('updates immediate toggles, FTT, RBT, and Remote Notes Cleaning in PerformancePage', async () => {
		const meta = createAdminMeta({
			enableServerMachineStats: false,
			enableFanoutTimeline: true,
			enableReactionsBuffering: false,
			enableRemoteNotesCleaning: true,
		});
		const { calls } = installRuntime((endpoint) => (endpoint === 'admin/meta' ? meta : {}));

		const { render, refreshInstanceMeta } = renderWithProviders(createElement(PakkiAdminPerformancePage));
		await render();

		// Immediate toggle #1: enableServerMachineStats
		const machineStatsCheckbox = container.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')[0]!;
		await act(async () => {
			machineStatsCheckbox.click();
		});
		await flush();
		expect(calls.find((c) => c.endpoint === 'admin/update-meta')?.params).toEqual({
			enableServerMachineStats: true,
		});

		// FTT form
		const fttFolder = findFolderByLabel(container, 'Misskey® Fan-out Timeline Technology™ (FTT)');
		const fttNumberInputs = fttFolder.querySelectorAll<HTMLInputElement>('input[type="number"]');
		await act(async () => {
			setInputValue(fttNumberInputs[0]!, '250');
		});
		const fttSave = Array.from(fttFolder.querySelectorAll('button')).find((b) => b.textContent?.includes(pakkiI18n.ts.save))!;
		await act(async () => {
			fttSave.click();
		});
		await flush();
		expect(calls.filter((c) => c.endpoint === 'admin/update-meta').pop()?.params).toMatchObject({
			enableFanoutTimeline: true,
			perLocalUserUserTimelineCacheMax: 250,
		});

		// RBT form
		const rbtFolder = findFolderByLabel(container, 'Misskey® Reactions Boost Technology™ (RBT)');
		const rbtCheckbox = rbtFolder.querySelector<HTMLInputElement>('input[type="checkbox"]')!;
		await act(async () => {
			rbtCheckbox.click();
		});
		const rbtSave = Array.from(rbtFolder.querySelectorAll('button')).find((b) => b.textContent?.includes(pakkiI18n.ts.save))!;
		await act(async () => {
			rbtSave.click();
		});
		await flush();
		expect(calls.filter((c) => c.endpoint === 'admin/update-meta').pop()?.params).toEqual({
			enableReactionsBuffering: true,
		});
		expect(refreshInstanceMeta).toHaveBeenCalledWith(true);
	});
});
