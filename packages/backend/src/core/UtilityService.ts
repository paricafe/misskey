/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { URL, domainToASCII } from 'node:url';
import { Inject, Injectable } from '@nestjs/common';
import semver from 'semver';
import { DI } from '@/di-symbols.js';
import type { Config } from '@/config.js';
import { bindThis } from '@/decorators.js';
import { testRe2 } from '@/misc/re2-cache.js';
import { MiMeta, SoftwareSuspension } from '@/models/Meta.js';
import { MiInstance } from '@/models/system-models.js';

const PUNY_CACHE_LIMIT = 4096;

@Injectable()
export class UtilityService {
	private readonly punyCache = new Map<string, string>();
	private selfHostPuny: string | undefined;

	constructor(
		@Inject(DI.config)
		private config: Config,

		@Inject(DI.meta)
		private meta: MiMeta,
	) {
	}

	private getSelfHostPuny(): string {
		return (this.selfHostPuny ??= this.toPuny(this.config.host));
	}

	@bindThis
	public getFullApAccount(username: string, host: string | null): string {
		return host ? `${username}@${this.toPuny(host)}` : `${username}@${this.getSelfHostPuny()}`;
	}

	@bindThis
	public isSelfHost(host: string | null): boolean {
		if (host == null) return true;
		return this.getSelfHostPuny() === this.toPuny(host);
	}

	@bindThis
	public isUriLocal(uri: string): boolean {
		return this.punyHost(uri) === this.getSelfHostPuny();
	}

	@bindThis
	public validateEmailFormat(email: string): boolean {
		const regexp = /^[a-zA-Z0-9.!#$%&'*+\/=?^_`{|}~-]+@[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?(?:\.[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?)*$/;
		return regexp.test(email);
	}

	@bindThis
	public compileHostMatcher(hosts: readonly string[] | undefined): (host: string | null) => boolean {
		if (hosts == null || hosts.length === 0) return () => false;
		const hostSet = new Set<string>();
		for (const h of hosts) {
			if (h === '' || h.startsWith('.')) {
				return (host: string | null) => this.isBlockedHost(hosts as string[], host);
			}
			hostSet.add(h);
		}
		return (host: string | null): boolean => {
			if (host == null) return false;
			const lower = host.toLowerCase();
			let idx = -1;
			while (true) {
				const suffix = idx === -1 ? lower : lower.slice(idx + 1);
				if (hostSet.has(suffix)) return true;
				idx = lower.indexOf('.', idx + 1);
				if (idx === -1) break;
			}
			return false;
		};
	}

	@bindThis
	public isBlockedHost(blockedHosts: string[], host: string | null): boolean {
		if (host == null || blockedHosts.length === 0) return false;
		const dotHost = `.${host.toLowerCase()}`;
		for (let i = 0; i < blockedHosts.length; i++) {
			const entry = blockedHosts[i];
			if (dotHost.length > entry.length && dotHost.charCodeAt(dotHost.length - entry.length - 1) === 46 && dotHost.endsWith(entry)) {
				return true;
			}
		}
		return false;
	}

	@bindThis
	public isSilencedHost(silencedHosts: string[] | undefined, host: string | null): boolean {
		if (!silencedHosts || silencedHosts.length === 0 || host == null) return false;
		const dotHost = `.${host.toLowerCase()}`;
		for (let i = 0; i < silencedHosts.length; i++) {
			const entry = silencedHosts[i];
			if (dotHost.length > entry.length && dotHost.charCodeAt(dotHost.length - entry.length - 1) === 46 && dotHost.endsWith(entry)) {
				return true;
			}
		}
		return false;
	}

	@bindThis
	public isMediaSilencedHost(silencedHosts: string[] | undefined, host: string | null): boolean {
		if (!silencedHosts || silencedHosts.length === 0 || host == null) return false;
		const lower = host.toLowerCase();
		return silencedHosts.some(x => lower === x);
	}

	@bindThis
	public concatNoteContentsForKeyWordCheck(content: {
		cw?: string | null;
		text?: string | null;
		pollChoices?: string[] | null;
		others?: string[] | null;
	}): string {
		return `${content.cw ?? ''}${content.text ?? ''}\n${(content.pollChoices ?? []).join('\n')}\n${(content.others ?? []).join('\n')}`;
	}

	@bindThis
	public isKeyWordIncluded(text: string, keyWords: string[]): boolean {
		if (keyWords.length === 0) return false;
		if (text === '') return false;

		const regexpregexp = /^\/(.+)\/(.*)$/;

		const matched = keyWords.some(filter => {
			const regexp = filter.match(regexpregexp);
			if (!regexp) {
				const words = filter.split(' ');
				return words.every(keyword => text.includes(keyword));
			}
			try {
				return testRe2(regexp[1], regexp[2], text);
			} catch (_) {
				return false;
			}
		});

		return matched;
	}

	@bindThis
	public extractDbHost(uri: string): string {
		const url = new URL(uri);
		return this.toPuny(url.host);
	}

	@bindThis
	public toPuny(host: string): string {
		const cached = this.punyCache.get(host);
		if (cached !== undefined) return cached;
		const result = domainToASCII(host.toLowerCase());
		if (this.punyCache.size >= PUNY_CACHE_LIMIT) {
			const oldestKey = this.punyCache.keys().next().value;
			if (oldestKey !== undefined) {
				this.punyCache.delete(oldestKey);
			}
		}
		this.punyCache.set(host, result);
		return result;
	}

	@bindThis
	public toPunyNullable(host: string | null | undefined): string | null {
		if (host == null) return null;
		return this.toPuny(host);
	}

	@bindThis
	public punyHost(url: string): string {
		const urlObj = new URL(url);
		const host = `${this.toPuny(urlObj.hostname)}${urlObj.port.length > 0 ? ':' + urlObj.port : ''}`;
		return host;
	}

	@bindThis
	public isFederationAllowedHost(host: string): boolean {
		if (this.isSelfHost(host)) return true;
		if (this.meta.federation === 'none') return false;
		if (this.meta.federation === 'specified' && !this.meta.federationHosts.some(x => `.${host.toLowerCase()}`.endsWith(`.${x}`))) return false;
		if (this.isBlockedHost(this.meta.blockedHosts, host)) return false;

		return true;
	}

	@bindThis
	public isFederationAllowedUri(uri: string): boolean {
		const host = this.extractDbHost(uri);
		return this.isFederationAllowedHost(host);
	}

	@bindThis
	public isDeliverSuspendedSoftware(software: Pick<MiInstance, 'softwareName' | 'softwareVersion'>): SoftwareSuspension | undefined {
		if (software.softwareName == null) return undefined;
		if (software.softwareVersion == null) {
			return this.meta.deliverSuspendedSoftware.find(x =>
				x.software === software.softwareName
				&& x.versionRange.trim() === '*');
		} else {
			const softwareVersion = software.softwareVersion;
			return this.meta.deliverSuspendedSoftware.find(x =>
				x.software === software.softwareName
				&& semver.satisfies(softwareVersion, x.versionRange, { includePrerelease: true }));
		}
	}
}
