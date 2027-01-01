/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { createVisibilityAwareInterval } from '@@/js/interval.js';
import type { StorageProvider } from '@/preferences/manager.js';
import { cloudBackup } from '@/preferences/utility.js';
import { miLocalStorage } from '@/local-storage.js';
import { isSameScope, PreferencesManager } from '@/preferences/manager.js';
import { store } from '@/store.js';
import { $i } from '@/i.js';
import { TypedBroadcastChannel as BroadcastChannel } from '@/utility/typed-broadcast-channel.js';
import { misskeyApi } from '@/utility/misskey-api.js';
import { fetchRegistryScopeAll } from '@/utility/registry-bulk-loader.js';
import { scheduleClassicRegistryRemoteLoad } from '@/lib/pizzax.js';
import { TAB_ID } from '@/tab-id.js';
import { reconcileClassicAntennaHighlightScopeRecord } from '@/utility/antenna-highlight.js';

const syncGroup = 'default';
const CLOUD_BULK_BOOT_TIMEOUT_MS = 15_000;
let initialCloudBulkScheduled = false;

const io: StorageProvider = {
	load: () => {
		const savedProfileRaw = miLocalStorage.getItem('preferences');
		if (savedProfileRaw == null) {
			return null;
		} else {
			return JSON.parse(savedProfileRaw);
		}
	},

	save: (ctx) => {
		miLocalStorage.setItem('preferences', JSON.stringify(ctx.profile));
	},

	cloudGet: async (ctx) => {
		try {
			const cloudData = await misskeyApi('i/registry/get', {
				scope: ['client', 'preferences', 'sync'],
				key: syncGroup + ':' + ctx.key,
			}) as [any, any][];
			const target = cloudData.find(([scope]) => isSameScope(scope, ctx.scope));
			if (target == null) return null;
			return {
				value: target[1],
			};
		} catch (err: any) {
			if (err.code === 'NO_SUCH_KEY') {
				return null;
			} else {
				throw err;
			}
		}
	},

	cloudSet: async (ctx) => {
		let cloudData: [any, any][] = [];
		try {
			cloudData = await misskeyApi('i/registry/get', {
				scope: ['client', 'preferences', 'sync'],
				key: syncGroup + ':' + ctx.key,
			}) as [any, any][];
		} catch (err: any) {
			if (err.code === 'NO_SUCH_KEY') {
				cloudData = [];
			} else {
				throw err;
			}
		}

		const i = cloudData.findIndex(([scope]) => isSameScope(scope, ctx.scope));

		if (i === -1) {
			cloudData.push([ctx.scope, ctx.value]);
		} else {
			cloudData[i] = [ctx.scope, ctx.value];
		}

		await misskeyApi('i/registry/set', {
			scope: ['client', 'preferences', 'sync'],
			key: syncGroup + ':' + ctx.key,
			value: cloudData,
		});
	},

	cloudGetBulk: async (ctx) => {
		if ($i == null || ctx.needs.length === 0) return {};
		let scopeRecord: Record<string, unknown>;
		if (!initialCloudBulkScheduled) {
			initialCloudBulkScheduled = true;
			scopeRecord = await new Promise<Record<string, unknown>>((resolve, reject) => {
				let settled = false;
				const timeoutId = window.setTimeout(() => {
					if (settled) return;
					settled = true;
					reject(new Error('Preferences cloud sync timed out'));
				}, CLOUD_BULK_BOOT_TIMEOUT_MS);
				scheduleClassicRegistryRemoteLoad('boot:preferences:sync', async (signal) => {
					if (settled) return;
					try {
						const data = await fetchRegistryScopeAll(['client', 'preferences', 'sync'], { signal });
						if (settled) return;
						settled = true;
						window.clearTimeout(timeoutId);
						resolve(data);
					} catch (err) {
						if (settled) return;
						settled = true;
						window.clearTimeout(timeoutId);
						reject(err);
					}
				});
			});
		} else {
			scopeRecord = await fetchRegistryScopeAll(['client', 'preferences', 'sync']);
		}

		const res = {} as Partial<Record<string, any>>;
		for (const need of ctx.needs) {
			const rawKey = `${syncGroup}:${need.key}`;
			if (!Object.prototype.hasOwnProperty.call(scopeRecord, rawKey)) continue;
			const cloudData = scopeRecord[rawKey];
			if (!Array.isArray(cloudData)) continue;
			const target = (cloudData as [any, any][]).find(([scope]) => isSameScope(scope, need.scope));
			if (target != null) {
				res[need.key] = target[1];
			}
		}

		void reconcileClassicAntennaHighlightScopeRecord(scopeRecord);

		return res;
	},
};

export const prefer = new PreferencesManager(io, $i);

if ($i != null) {
	scheduleClassicRegistryRemoteLoad('boot:antenna-highlight:sync', async (signal) => {
		try {
			const data = await fetchRegistryScopeAll(['client', 'preferences', 'sync'], { signal });
			await reconcileClassicAntennaHighlightScopeRecord(data);
		} catch {
		}
	});
}

let latestPreferencesUpdate: {
	tabId: string;
	timestamp: number;
} | null = null;

const preferencesChannel = new BroadcastChannel<{
	type: 'preferencesUpdate';
	tabId: string;
	timestamp: number;
}>('preferences');

prefer.on('committed', () => {
	latestPreferencesUpdate = {
		tabId: TAB_ID,
		timestamp: Date.now(),
	};
	preferencesChannel.postMessage({
		type: 'preferencesUpdate',
		tabId: TAB_ID,
		timestamp: latestPreferencesUpdate.timestamp,
	});
});

preferencesChannel.addEventListener('message', (ev) => {
	const msg = ev.data;
	if (msg.type === 'preferencesUpdate') {
		if (msg.tabId === TAB_ID) return;
		if (latestPreferencesUpdate != null) {
			if (msg.timestamp <= latestPreferencesUpdate.timestamp) return;
		}
		prefer.reloadProfile();
		if (_DEV_) console.log('prefer:received update from other tab');
		latestPreferencesUpdate = {
			tabId: msg.tabId,
			timestamp: msg.timestamp,
		};
	}
});

let latestBackupAt = 0;

createVisibilityAwareInterval(() => {
	if ($i == null) return;
	if (!store.s.enablePreferencesAutoCloudBackup) return;
	if (prefer.profile.modifiedAt <= latestBackupAt) return;

	cloudBackup().then(() => {
		latestBackupAt = Date.now();
	}).catch(() => {});
}, 1000 * 60 * 3);

if (_DEV_) {
	(window as any).prefer = prefer;
	(window as any).cloudBackup = cloudBackup;
}
