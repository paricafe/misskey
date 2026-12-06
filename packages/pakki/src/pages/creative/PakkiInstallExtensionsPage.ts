/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { pakkiApi } from '../../core/api-client.js';
import { useOptionalPakkiBridge } from '../../core/host-context.js';
import { pakkiI18n } from '../../core/runtime.js';
import { PakkiCode } from '../../mfm/PakkiMfmLeafNodes.js';
import { pakkiSuccess } from '../../overlays/PakkiOverlayHost.js';
import { cx, h } from '../../shell/h.js';
import { PakkiButton } from '../../ui/PakkiButton.js';
import { PakkiFolder } from '../../ui/PakkiFolder.js';
import { PakkiFormSplit, PakkiKeyValue } from '../../ui/PakkiFormPrimitives.js';
import { PakkiInfo } from '../../ui/PakkiInfo.js';
import { PakkiLoading } from '../../ui/PakkiLoading.js';
import { usePakkiPageMetadata } from '../shared/index.js';
import styles from './pakki-creative.module.scss';

type ParsedPluginExtension = {
	type: 'plugin';
	raw: string;
	meta: {
		name: string;
		version: string;
		author: string;
		description?: string;
		permissions?: string[];
	};
};

type ParsedThemeExtension = {
	type: 'theme';
	raw: string;
	meta: {
		name: string;
		author: string;
		base?: 'light' | 'dark';
	};
};

type ParsedExtension = ParsedPluginExtension | ParsedThemeExtension;

type InstallerErrorState = {
	title: string;
	description: string;
};

function isHttpUrl(raw: string | null): raw is string {
	return Boolean(raw && /^https?:\/\//i.test(raw));
}

export type PakkiInstallExtensionsPageProps = {
	query: URLSearchParams;
};

export function PakkiInstallExtensionsPage({ query }: PakkiInstallExtensionsPageProps) {
	const bridge = useOptionalPakkiBridge();
	const url = query.get('url');
	const hash = query.get('hash');

	const [phase, setPhase] = useState<'loading' | 'confirm' | 'error'>('loading');
	const [extension, setExtension] = useState<ParsedExtension | null>(null);
	const [errorInfo, setErrorInfo] = useState<InstallerErrorState | null>(null);
	const [installing, setInstalling] = useState(false);

	const closeTimerRef = useRef<number | null>(null);

	useEffect(() => () => {
		if (closeTimerRef.current != null) {
			window.clearTimeout(closeTimerRef.current);
			closeTimerRef.current = null;
		}
	}, []);

	const metadata = useMemo(() => ({
		title: pakkiI18n.ts._externalResourceInstaller.title,
		icon: 'ti ti-download',
	}), []);
	usePakkiPageMetadata(metadata);

	const closeInstaller = useCallback(() => {
		if (typeof window !== 'undefined' && typeof window.close === 'function' && window.opener) {
			window.close();
		} else {
			bridge?.actions.navigate('/');
		}
	}, [bridge]);

	useEffect(() => {
		let cancelled = false;

		const runFetch = async () => {
			setPhase('loading');
			setExtension(null);
			setErrorInfo(null);

			if (!url || !hash) {
				setErrorInfo({
					title: pakkiI18n.ts._externalResourceInstaller._errors._invalidParams.title,
					description: pakkiI18n.ts._externalResourceInstaller._errors._invalidParams.description,
				});
				setPhase('error');
				return;
			}

			let res: { type: string; data: string };
			try {
				res = await pakkiApi<{ type: string; data: string }>('fetch-external-resources', {
					url,
					hash,
				});
			} catch (err) {
				if (cancelled) return;
				const errId = (err as { id?: string } | null)?.id;
				if (errId === 'bb774091-7a15-4a70-9dc5-6ac8cf125856') {
					setErrorInfo({
						title: pakkiI18n.ts._externalResourceInstaller._errors._failedToFetch.title,
						description: pakkiI18n.ts._externalResourceInstaller._errors._failedToFetch.parseErrorDescription,
					});
				} else if (errId === '693ba8ba-b486-40df-a174-72f8279b56a4') {
					setErrorInfo({
						title: pakkiI18n.ts._externalResourceInstaller._errors._hashUnmatched.title,
						description: pakkiI18n.ts._externalResourceInstaller._errors._hashUnmatched.description,
					});
				} else {
					setErrorInfo({
						title: pakkiI18n.ts._externalResourceInstaller._errors._failedToFetch.title,
						description: pakkiI18n.ts._externalResourceInstaller._errors._failedToFetch.fetchErrorDescription,
					});
				}
				setPhase('error');
				return;
			}

			if (cancelled) return;

			if (!res) {
				setErrorInfo({
					title: pakkiI18n.ts._externalResourceInstaller._errors._failedToFetch.title,
					description: pakkiI18n.ts._externalResourceInstaller._errors._failedToFetch.fetchErrorDescription,
				});
				setPhase('error');
				return;
			}

			const themeBridge = bridge?.actions.theme;
			if (res.type === 'plugin') {
				try {
					if (!themeBridge) throw new Error('Missing theme/plugin bridge');
					const meta = await themeBridge.parsePluginMeta(res.data);
					if (cancelled) return;
					setExtension({
						type: 'plugin',
						raw: res.data,
						meta,
					});
					setPhase('confirm');
				} catch {
					if (cancelled) return;
					setErrorInfo({
						title: pakkiI18n.ts._externalResourceInstaller._errors._pluginParseFailed.title,
						description: pakkiI18n.ts._externalResourceInstaller._errors._pluginParseFailed.description,
					});
					setPhase('error');
				}
				return;
			}

			if (res.type === 'theme') {
				try {
					if (!themeBridge) throw new Error('Missing theme/plugin bridge');
					const parsed = themeBridge.parseThemeCode(res.data);
					if (cancelled) return;
					setExtension({
						type: 'theme',
						raw: res.data,
						meta: {
							name: parsed.name,
							author: parsed.author,
							base: parsed.base,
						},
					});
					setPhase('confirm');
				} catch (err) {
					if (cancelled) return;
					const msg = err instanceof Error ? err.message.toLowerCase() : '';
					setErrorInfo({
						title: pakkiI18n.ts._externalResourceInstaller._errors._themeParseFailed.title,
						description: msg === 'this theme is already installed'
							? pakkiI18n.ts._theme.alreadyInstalled
							: pakkiI18n.ts._externalResourceInstaller._errors._themeParseFailed.description,
					});
					setPhase('error');
				}
				return;
			}

			setErrorInfo({
				title: pakkiI18n.ts._externalResourceInstaller._errors._resourceTypeNotSupported.title,
				description: pakkiI18n.ts._externalResourceInstaller._errors._resourceTypeNotSupported.description,
			});
			setPhase('error');
		};

		void runFetch();
		return () => {
			cancelled = true;
		};
	}, [bridge, hash, url]);

	const handleInstall = async () => {
		if (!extension || !bridge?.actions.theme || installing) return;
		setInstalling(true);
		const themeBridge = bridge.actions.theme;
		try {
			if (extension.type === 'plugin') {
				try {
					await themeBridge.installPluginCode(extension.raw, extension.meta);
					void pakkiSuccess();
					closeTimerRef.current = window.setTimeout(() => {
						closeInstaller();
					}, 3000);
				} catch {
					setErrorInfo({
						title: pakkiI18n.ts._externalResourceInstaller._errors._pluginInstallFailed.title,
						description: pakkiI18n.ts._externalResourceInstaller._errors._pluginInstallFailed.description,
					});
					setPhase('error');
				}
			} else {
				await themeBridge.installThemeCode(extension.raw);
				void pakkiSuccess();
				closeTimerRef.current = window.setTimeout(() => {
					closeInstaller();
				}, 3000);
			}
		} finally {
			setInstalling(false);
		}
	};

	const permissionsDict = pakkiI18n.ts._permissions as Record<string, string | undefined>;
	const baseLabel = extension?.type === 'theme'
		? ({
			light: pakkiI18n.ts.light,
			dark: pakkiI18n.ts.dark,
			none: pakkiI18n.ts.none,
		}[extension.meta.base ?? 'none'])
		: null;

	return h('div', { className: styles.installerSpacer, 'data-pakki-page': 'install-extensions' },
		h('div', { className: styles.stack },
			h('div', { className: styles.extInstallerRoot },
				h(PakkiKeyValue, {
					keyLabel: pakkiI18n.ts._externalResourceInstaller._vendorInfo.endpoint,
					value: isHttpUrl(url)
						? h('a', { href: url, target: '_blank', rel: 'noopener noreferrer', className: '_link' }, url)
						: (url ?? pakkiI18n.ts.none),
				}),
				h(PakkiKeyValue, {
					keyLabel: pakkiI18n.ts._externalResourceInstaller._vendorInfo.hashVerify,
					value: hash ?? pakkiI18n.ts.none,
				}),
			),
			phase === 'loading' && h(PakkiLoading),
			phase === 'error' && errorInfo && h('div', { className: styles.extInstallerRoot },
				h('div', { className: cx(styles.extInstallerIconWrapper, styles.extInstallerIconError) },
					h('i', { className: 'ti ti-exclamation-mark', 'aria-hidden': true }),
				),
				h('h2', { className: styles.extInstallerTitle }, errorInfo.title),
				h('p', { className: styles.extInstallerDesc }, errorInfo.description),
				h('div', { className: styles.buttonsRow, style: { justifyContent: 'center' } },
					h(PakkiButton, { onClick: closeInstaller }, pakkiI18n.ts.close),
				),
			),
			phase === 'confirm' && extension && h('div', { className: styles.extInstallerRoot },
				h('div', { className: styles.extInstallerIconWrapper },
					h('i', {
						className: extension.type === 'plugin' ? 'ti ti-plug' : 'ti ti-palette',
						'aria-hidden': true,
					}),
				),
				h('h2', { className: styles.extInstallerTitle },
					extension.type === 'plugin'
						? pakkiI18n.ts._externalResourceInstaller._plugin.title
						: pakkiI18n.ts._externalResourceInstaller._theme.title,
				),
				h(PakkiInfo, { warn: true }, pakkiI18n.ts._externalResourceInstaller.checkVendorBeforeInstall),
				h(PakkiFolder, {
					defaultOpen: true,
					icon: h('i', { className: 'ti ti-info-circle' }),
					label: pakkiI18n.ts.metadata,
				},
				h('div', { className: styles.smallStack },
					h(PakkiFormSplit, null,
						h(PakkiKeyValue, {
							keyLabel: pakkiI18n.ts.name,
							value: extension.meta.name,
						}),
						h(PakkiKeyValue, {
							keyLabel: pakkiI18n.ts.author,
							value: extension.meta.author,
						}),
					),
					extension.type === 'plugin'
						? h('div', { className: styles.smallStack },
							h(PakkiKeyValue, {
								keyLabel: pakkiI18n.ts.description,
								value: extension.meta.description ?? pakkiI18n.ts.none,
							}),
							h(PakkiKeyValue, {
								keyLabel: pakkiI18n.ts.version,
								value: extension.meta.version,
							}),
							h(PakkiKeyValue, {
								keyLabel: pakkiI18n.ts.permission,
								value: extension.meta.permissions && extension.meta.permissions.length > 0
									? h('ul', { className: styles.extInstallerKVList },
										extension.meta.permissions.map((perm) => h('li', { key: perm }, permissionsDict[perm] ?? perm)),
									)
									: pakkiI18n.ts.none,
							}),
						)
						: h(PakkiKeyValue, {
							keyLabel: pakkiI18n.ts._externalResourceInstaller._meta.base,
							value: baseLabel ?? pakkiI18n.ts.none,
						}),
				),
				),
				h(PakkiFolder, {
					defaultOpen: false,
					icon: h('i', { className: 'ti ti-code' }),
					label: extension.type === 'plugin' ? pakkiI18n.ts._plugin.viewSource : pakkiI18n.ts._theme.code,
				}, h(PakkiCode, { code: extension.raw, forceShow: true })),
				h('div', { className: styles.buttonsRow, style: { justifyContent: 'center' } },
					h(PakkiButton, {
						primary: true,
						wait: installing,
						onClick: () => { void handleInstall(); },
					}, pakkiI18n.ts.install),
					h(PakkiButton, { onClick: closeInstaller }, pakkiI18n.ts.cancel),
				),
			),
		),
	);
}

export function PakkiInstallExtensionsRedirect({ query }: PakkiInstallExtensionsPageProps) {
	const bridge = useOptionalPakkiBridge();
	const qs = query.toString();

	useEffect(() => {
		const target = qs ? `/install-extensions?${qs}` : '/install-extensions';
		bridge?.actions.navigate(target, { mode: 'replace' });
	}, [bridge, qs]);

	return h(PakkiLoading);
}
