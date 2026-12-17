/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { pakkiApi } from '../../core/api-client.js';
import { useOptionalPakkiBridge } from '../../core/host-context.js';
import { pakkiI18n } from '../../core/runtime.js';
import { useOptionalPakkiSettingsBridge } from '../../core/settings-context.js';
import { PakkiTime } from '../../mfm/PakkiMfmLeafNodes.js';
import { PakkiModalWindow } from '../../overlays/PakkiModalWindow.js';
import {
	pakkiAlert,
	pakkiApiWithDialog,
	pakkiConfirm,
	pakkiInputText,
} from '../../overlays/PakkiOverlayHost.js';
import { cx, h } from '../../shell/h.js';
import { PakkiButton } from '../../ui/PakkiButton.js';
import {
	PakkiCodeEditor,
	PakkiFormLink,
	PakkiFormSection,
	PakkiFormSplit,
	PakkiKeyValue,
} from '../../ui/PakkiFormPrimitives.js';
import { PakkiInfo } from '../../ui/PakkiInfo.js';
import { PakkiInput } from '../../ui/PakkiInput.js';
import { PakkiLoading } from '../../ui/PakkiLoading.js';
import { PakkiPageWithHeader } from '../../ui/PakkiPageWithHeader.js';
import { PakkiTextarea } from '../../ui/PakkiTextarea.js';
import { PakkiResult } from '../shared/PakkiResult.js';
import { usePakkiPageMetadata } from '../shared/route-url.js';
import {
	buildRegistryKeysPath,
	buildRegistryValuePath,
	normalizeRegistryScope,
	parseJson5WithFallback,
	parseRegistryValuePath,
	resolveRegistryApiDomain,
	stringifyJson5WithFallback,
} from './tools-helpers.js';
import styles from './pakki-tools.module.scss';
import type * as Misskey from 'misskey-js';

type RegistryDetailResponse = {
	updatedAt: string;
	value: unknown;
};

type CreateRegistryKeyModalProps = {
	open: boolean;
	defaultScope: string;
	domain: string | null;
	onClose: () => void;
	onCreated: () => void;
};

function CreateRegistryKeyModal({
	open,
	defaultScope,
	domain,
	onClose,
	onCreated,
}: CreateRegistryKeyModalProps) {
	const settings = useOptionalPakkiSettingsBridge();
	const [keyInput, setKeyInput] = useState('');
	const [scopeInput, setScopeInput] = useState(defaultScope);
	const [valueInput, setValueInput] = useState('null');
	const [submitting, setSubmitting] = useState(false);

	useEffect(() => {
		if (open) {
			setKeyInput('');
			setScopeInput(defaultScope);
			setValueInput('null');
			setSubmitting(false);
		}
	}, [defaultScope, open]);

	const handleSubmit = useCallback(async () => {
		const trimmedKey = keyInput.trim();
		if (!trimmedKey || submitting) return;
		let parsedValue: unknown;
		try {
			parsedValue = parseJson5WithFallback(settings, valueInput);
		} catch {
			void pakkiAlert({
				type: 'error',
				text: pakkiI18n.ts.invalidValue,
			});
			return;
		}
		setSubmitting(true);
		try {
			await pakkiApiWithDialog('i/registry/set', {
				scope: normalizeRegistryScope(scopeInput),
				key: trimmedKey,
				value: parsedValue,
				...(domain != null ? { domain } : {}),
			});
			onClose();
			onCreated();
		} catch {
		} finally {
			setSubmitting(false);
		}
	}, [domain, keyInput, onClose, onCreated, scopeInput, settings, submitting, valueInput]);

	if (!open) return null;

	return h(PakkiModalWindow, {
		width: 480,
		height: 460,
		withOkButton: true,
		okButtonDisabled: submitting || keyInput.trim().length === 0,
		header: pakkiI18n.ts._registry.createKey,
		onClose,
		onEsc: onClose,
		onClick: onClose,
		onOk: () => {
			void handleSubmit();
		},
	},
	h('div', { className: styles.registryModalBody, 'data-pakki-registry-create-modal': 'true' },
		h(PakkiInput, {
			value: keyInput,
			label: pakkiI18n.ts._registry.key,
			autofocus: true,
			onChange: (next) => setKeyInput(String(next)),
		}),
		h(PakkiTextarea, {
			value: valueInput,
			code: true,
			label: pakkiI18n.ts.value,
			onChange: setValueInput,
		}),
		h(PakkiInput, {
			value: scopeInput,
			label: pakkiI18n.ts._registry.scope,
			placeholder: 'foo/bar',
			onChange: (next) => setScopeInput(String(next)),
		}),
	),
	);
}

function useRegistryNavigation(onNavigate?: (path: string) => void) {
	const bridge = useOptionalPakkiBridge();

	const navigateTo = useCallback((path: string) => {
		if (onNavigate) {
			onNavigate(path);
		} else if (bridge) {
			bridge.actions.navigate(path);
		} else if (typeof window !== 'undefined') {
			window.location.href = path;
		}
	}, [bridge, onNavigate]);

	const navigateBack = useCallback((fallbackPath: string) => {
		if (onNavigate) {
			onNavigate(fallbackPath);
		} else if (bridge?.actions.goBack) {
			bridge.actions.goBack();
		} else if (typeof window !== 'undefined') {
			window.location.href = fallbackPath;
		}
	}, [bridge, onNavigate]);

	return { navigateTo, navigateBack };
}

export type PakkiRegistryPageProps = {
	onNavigate?: (path: string) => void;
};

export function PakkiRegistryPage({ onNavigate }: PakkiRegistryPageProps) {
	const { navigateTo } = useRegistryNavigation(onNavigate);

	const metadata = useMemo(() => ({
		title: pakkiI18n.ts.registry,
		icon: 'ti ti-adjustments',
	}), []);
	usePakkiPageMetadata(metadata);

	const [scopesWithDomain, setScopesWithDomain] = useState<Misskey.entities.IRegistryScopesWithDomainResponse | null>(null);
	const [loading, setLoading] = useState(true);
	const [error, setError] = useState(false);
	const [createModalOpen, setCreateModalOpen] = useState(false);
	const [reloadSeq, setReloadSeq] = useState(0);

	useEffect(() => {
		let cancelled = false;
		setLoading(true);
		setError(false);

		void pakkiApi<Misskey.entities.IRegistryScopesWithDomainResponse>('i/registry/scopes-with-domain', {})
			.then((res) => {
				if (cancelled) return;
				setScopesWithDomain(Array.isArray(res) ? res : []);
				setLoading(false);
			})
			.catch(() => {
				if (cancelled) return;
				setError(true);
				setLoading(false);
			});

		return () => {
			cancelled = true;
		};
	}, [reloadSeq]);

	return h(PakkiPageWithHeader, {
		metadata,
		actions: [],
		tabs: [],
	},
	h('div', {
		className: cx('_spacer', styles.pageSpacer),
		style: { ['--MI_SPACER-w' as string]: '600px', ['--MI_SPACER-min' as string]: '16px' },
		'data-pakki-page': 'registry',
	},
	h('div', { className: styles.stackMd },
		h(PakkiInfo, { warn: true }, pakkiI18n.ts.editTheseSettingsMayBreakAccount),
		h('div', { className: styles.registryToolbar },
			h(PakkiButton, {
				primary: true,
				rounded: true,
				dataTestId: 'registry-create-key',
				onClick: () => setCreateModalOpen(true),
			}, h('i', { className: 'ti ti-plus', 'aria-hidden': true }), ' ', pakkiI18n.ts._registry.createKey),
		),
		loading && h('div', { className: styles.loadingCenter }, h(PakkiLoading)),
		!loading && error && h(PakkiResult, { type: 'error' },
			h(PakkiButton, {
				primary: true,
				rounded: true,
				onClick: () => setReloadSeq((n) => n + 1),
			}, pakkiI18n.ts.retry),
		),
		!loading && !error && scopesWithDomain != null && (
			scopesWithDomain.length === 0
				? h(PakkiResult, { type: 'empty' })
				: h('div', { className: styles.stackMd },
					scopesWithDomain.map((domainEntry) => {
						const domainKey = domainEntry.domain ?? '@';
						const domainLabel = domainEntry.domain ? domainEntry.domain.toUpperCase() : pakkiI18n.ts.system;
						return h(PakkiFormSection, {
							key: domainEntry.domain ?? 'system',
							label: domainLabel,
						},
						h('div', { className: styles.stackSm },
							domainEntry.scopes.map((scope) => {
								const cleanScope = scope.filter(Boolean);
								const targetPath = buildRegistryKeysPath(domainKey, cleanScope);
								const label = cleanScope.length === 0 ? '(root)' : cleanScope.join('/');
								return h(PakkiFormLink, {
									key: `${domainKey}:${label}`,
									to: targetPath,
									className: '_monospace',
									onClick: onNavigate
										? (ev) => {
											ev.preventDefault();
											navigateTo(targetPath);
										}
										: undefined,
								}, label);
							}),
						),
						);
					}),
				)
		),
	),
	),
	h(CreateRegistryKeyModal, {
		open: createModalOpen,
		defaultScope: '',
		domain: null,
		onClose: () => setCreateModalOpen(false),
		onCreated: () => setReloadSeq((n) => n + 1),
	}),
	);
}

export type PakkiRegistryKeysPageProps = {
	domain?: string;
	path?: string;
	onNavigate?: (path: string) => void;
};

export function PakkiRegistryKeysPage({
	domain = '@',
	path = '',
	onNavigate,
}: PakkiRegistryKeysPageProps) {
	const { navigateTo } = useRegistryNavigation(onNavigate);

	const metadata = useMemo(() => ({
		title: pakkiI18n.ts.registry,
		icon: 'ti ti-adjustments',
	}), []);
	usePakkiPageMetadata(metadata);

	const scope = useMemo(() => normalizeRegistryScope(path), [path]);
	const apiDomain = useMemo(() => resolveRegistryApiDomain(domain), [domain]);
	const domainDisplay = domain === '@' || !domain ? pakkiI18n.ts.system : domain.toUpperCase();
	const scopeDisplay = scope.length === 0 ? '(root)' : scope.join('/');

	const [keys, setKeys] = useState<Array<[string, string]>>([]);
	const [loading, setLoading] = useState(true);
	const [error, setError] = useState(false);
	const [reloadSeq, setReloadSeq] = useState(0);

	useEffect(() => {
		let cancelled = false;
		setLoading(true);
		setError(false);

		void pakkiApi<Record<string, string>>('i/registry/keys-with-type', {
			scope,
			domain: apiDomain,
		})
			.then((res) => {
				if (cancelled) return;
				const sorted = Object.entries(res ?? {}).sort((a, b) => a[0].localeCompare(b[0]));
				setKeys(sorted);
				setLoading(false);
			})
			.catch(() => {
				if (cancelled) return;
				setError(true);
				setLoading(false);
			});

		return () => {
			cancelled = true;
		};
	}, [apiDomain, reloadSeq, scope]);

	const handleCreateKey = useCallback(async () => {
		const res = await pakkiInputText({
			title: pakkiI18n.ts._registry.createKey,
			text: pakkiI18n.ts._registry.key,
			minLength: 1,
		});
		if (res.canceled || !res.result) return;
		const keyName = res.result.trim();
		if (!keyName) return;
		navigateTo(buildRegistryValuePath(domain, scope, keyName));
	}, [domain, navigateTo, scope]);

	return h(PakkiPageWithHeader, {
		metadata,
		actions: [],
		tabs: [],
	},
	h('div', {
		className: cx('_spacer', styles.pageSpacer),
		style: { ['--MI_SPACER-w' as string]: '600px', ['--MI_SPACER-min' as string]: '16px' },
		'data-pakki-page': 'registry-keys',
	},
	h('div', { className: styles.stackMd },
		h(PakkiInfo, { warn: true }, pakkiI18n.ts.editTheseSettingsMayBreakAccount),
		h(PakkiFormSplit, null,
			h(PakkiKeyValue, {
				keyLabel: pakkiI18n.ts._registry.domain,
				value: domainDisplay,
			}),
			h(PakkiKeyValue, {
				keyLabel: pakkiI18n.ts._registry.scope,
				value: scopeDisplay,
			}),
		),
		h('div', { className: styles.registryToolbar },
			h(PakkiButton, {
				primary: true,
				rounded: true,
				dataTestId: 'registry-keys-create',
				onClick: () => {
					void handleCreateKey();
				},
			}, h('i', { className: 'ti ti-plus', 'aria-hidden': true }), ' ', pakkiI18n.ts._registry.createKey),
		),
		loading && h('div', { className: styles.loadingCenter }, h(PakkiLoading)),
		!loading && error && h(PakkiResult, { type: 'error' },
			h(PakkiButton, {
				primary: true,
				rounded: true,
				onClick: () => setReloadSeq((n) => n + 1),
			}, pakkiI18n.ts.retry),
		),
		!loading && !error && h(PakkiFormSection, {
			label: pakkiI18n.ts._registry.keys,
		},
		keys.length === 0
			? h(PakkiResult, { type: 'empty' })
			: h('div', { className: styles.stackSm },
				keys.map(([keyName, valType]) => {
					const targetPath = buildRegistryValuePath(domain, scope, keyName);
					return h(PakkiFormLink, {
						key: keyName,
						to: targetPath,
						className: '_monospace',
						suffix: h('span', { className: styles.registryTypeBadge }, String(valType).toUpperCase()),
						onClick: onNavigate
							? (ev) => {
								ev.preventDefault();
								navigateTo(targetPath);
							}
							: undefined,
					}, keyName);
				}),
			),
		),
	),
	),
	);
}

export type PakkiRegistryValuePageProps = {
	domain?: string;
	path?: string;
	onNavigate?: (path: string) => void;
};

export function PakkiRegistryValuePage({
	domain = '@',
	path = '',
	onNavigate,
}: PakkiRegistryValuePageProps) {
	const settings = useOptionalPakkiSettingsBridge();
	const settingsRef = useRef(settings);
	settingsRef.current = settings;
	const { navigateBack } = useRegistryNavigation(onNavigate);

	const metadata = useMemo(() => ({
		title: pakkiI18n.ts.registry,
		icon: 'ti ti-adjustments',
	}), []);
	usePakkiPageMetadata(metadata);

	const { scope, key } = useMemo(() => parseRegistryValuePath(path), [path]);
	const apiDomain = useMemo(() => resolveRegistryApiDomain(domain), [domain]);
	const domainDisplay = domain === '@' || !domain ? pakkiI18n.ts.system : domain.toUpperCase();
	const scopeDisplay = scope.length === 0 ? '(root)' : scope.join('/');
	const fallbackBackPath = useMemo(() => buildRegistryKeysPath(domain, scope), [domain, scope]);

	const [detail, setDetail] = useState<RegistryDetailResponse | null>(null);
	const [valueForEditor, setValueForEditor] = useState('');
	const [isNewKey, setIsNewKey] = useState(false);
	const [loading, setLoading] = useState(true);
	const [error, setError] = useState(false);
	const [reloadSeq, setReloadSeq] = useState(0);

	useEffect(() => {
		if (!key) {
			setLoading(false);
			setError(true);
			return undefined;
		}
		let cancelled = false;
		setLoading(true);
		setError(false);
		setIsNewKey(false);

		void pakkiApi<RegistryDetailResponse>('i/registry/get-detail', {
			scope,
			key,
			domain: apiDomain,
		})
			.then((res) => {
				if (cancelled) return;
				setDetail(res);
				setValueForEditor(stringifyJson5WithFallback(settingsRef.current, res.value, '\t'));
				setIsNewKey(false);
				setLoading(false);
			})
			.catch((err: unknown) => {
				if (cancelled) return;
				const errObj = err && typeof err === 'object' ? (err as { code?: unknown; id?: unknown }) : null;
				if (errObj?.code === 'NO_SUCH_KEY' || errObj?.id === '97a1e8e7-c0f7-47d2-957a-92e61256e01a') {
					setDetail(null);
					setValueForEditor('null');
					setIsNewKey(true);
					setError(false);
					setLoading(false);
					return;
				}
				setError(true);
				setLoading(false);
			});

		return () => {
			cancelled = true;
		};
	}, [apiDomain, key, reloadSeq, scope]);

	const handleSave = useCallback(async () => {
		let parsed: unknown;
		try {
			parsed = parseJson5WithFallback(settings, valueForEditor);
		} catch {
			void pakkiAlert({
				type: 'error',
				text: pakkiI18n.ts.invalidValue,
			});
			return;
		}
		const { canceled } = await pakkiConfirm({
			type: 'warning',
			text: pakkiI18n.ts.saveConfirm,
		});
		if (canceled) return;
		try {
			await pakkiApiWithDialog('i/registry/set', {
				scope,
				key,
				value: parsed,
				domain: apiDomain,
			});
			setIsNewKey(false);
			setDetail({
				updatedAt: new Date().toISOString(),
				value: parsed,
			});
		} catch {
		}
	}, [apiDomain, key, scope, settings, valueForEditor]);

	const handleDelete = useCallback(async () => {
		const { canceled } = await pakkiConfirm({
			type: 'warning',
			text: pakkiI18n.ts.deleteConfirm,
		});
		if (canceled) return;
		try {
			await pakkiApiWithDialog('i/registry/remove', {
				scope,
				key,
				domain: apiDomain,
			});
			navigateBack(fallbackBackPath);
		} catch {
		}
	}, [apiDomain, fallbackBackPath, key, navigateBack, scope]);

	return h(PakkiPageWithHeader, {
		metadata,
		actions: [],
		tabs: [],
	},
	h('div', {
		className: cx('_spacer', styles.pageSpacer),
		style: { ['--MI_SPACER-w' as string]: '600px', ['--MI_SPACER-min' as string]: '16px' },
		'data-pakki-page': 'registry-value',
	},
	h('div', { className: styles.stackMd },
		h(PakkiInfo, { warn: true }, pakkiI18n.ts.editTheseSettingsMayBreakAccount),
		loading && h('div', { className: styles.loadingCenter }, h(PakkiLoading)),
		!loading && error && h(PakkiResult, { type: 'error' },
			h(PakkiButton, {
				primary: true,
				rounded: true,
				onClick: () => setReloadSeq((n) => n + 1),
			}, pakkiI18n.ts.retry),
		),
		!loading && !error && (detail != null || isNewKey) && h('div', { className: styles.stackMd },
			h(PakkiFormSplit, null,
				h(PakkiKeyValue, {
					keyLabel: pakkiI18n.ts._registry.domain,
					value: domainDisplay,
				}),
				h(PakkiKeyValue, {
					keyLabel: pakkiI18n.ts._registry.scope,
					value: scopeDisplay,
				}),
				h(PakkiKeyValue, {
					keyLabel: pakkiI18n.ts._registry.key,
					value: key,
				}),
			),
			h(PakkiCodeEditor, {
				value: valueForEditor,
				lang: 'json5',
				label: `${pakkiI18n.ts.value} (JSON)`,
				onChange: setValueForEditor,
			}),
			h('div', { className: styles.registryActionBar },
				h(PakkiButton, {
					primary: true,
					rounded: true,
					dataTestId: 'registry-value-save',
					onClick: () => {
						void handleSave();
					},
				}, h('i', { className: 'ti ti-device-floppy', 'aria-hidden': true }), ' ', pakkiI18n.ts.save),
				!isNewKey && h(PakkiButton, {
					danger: true,
					rounded: true,
					dataTestId: 'registry-value-delete',
					onClick: () => {
						void handleDelete();
					},
				}, h('i', { className: 'ti ti-trash', 'aria-hidden': true }), ' ', pakkiI18n.ts.delete),
			),
			detail?.updatedAt && h(PakkiKeyValue, {
				keyLabel: pakkiI18n.ts.updatedAt,
				value: h('span', { className: styles.tabular },
					h(PakkiTime, { time: detail.updatedAt, mode: 'detail' }),
				),
			}),
		),
	),
	),
	);
}
