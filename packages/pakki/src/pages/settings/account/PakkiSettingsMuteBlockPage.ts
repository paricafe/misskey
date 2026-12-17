/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useCallback, useEffect, useMemo, useState } from 'react';
import { normalizeCustomEmojiName } from '@@/js/emoji-name.js';
import { useOptionalPakkiBridge } from '../../../core/host-context.js';
import { formatPakkiDateTime } from '../../../core/locale-format.js';
import { pakkiI18n } from '../../../core/runtime.js';
import {
	usePakkiAccountDetails,
	usePakkiPref,
	usePakkiPrefMeta,
	usePakkiSettingsBridge,
} from '../../../core/settings-context.js';
import { PakkiCustomEmoji, PakkiEmoji } from '../../../mfm/PakkiMfmEmojiNodes.js';
import { PakkiTime } from '../../../mfm/PakkiMfmLeafNodes.js';
import { pakkiAlert, pakkiApiWithDialog, pakkiConfirm } from '../../../overlays/PakkiOverlayHost.js';
import { cx, h } from '../../../shell/h.js';
import { PakkiButton } from '../../../ui/PakkiButton.js';
import { PakkiFormSection, PakkiPreferenceContainer } from '../../../ui/PakkiFormPrimitives.js';
import { PakkiLoading } from '../../../ui/PakkiLoading.js';
import { PakkiSwitch } from '../../../ui/PakkiSwitch.js';
import { PakkiTabs } from '../../../ui/PakkiTabs.js';
import { PakkiTextarea } from '../../../ui/PakkiTextarea.js';
import { PakkiPaginationControl } from '../../shared/PakkiPaginationControl.js';
import { PakkiResult } from '../../shared/PakkiResult.js';
import { PakkiUserCardMini } from '../../shared/PakkiUserCard.js';
import { usePakkiPageMetadata } from '../../shared/route-url.js';
import { usePakkiPaginator } from '../../shared/use-pakki-paginator.js';
import styles from './pakki-settings-account.module.scss';
import type { PakkiTab } from '../../../ui/PakkiTabs.js';
import type * as Misskey from 'misskey-js';
import type { MouseEvent as ReactMouseEvent } from 'react';

export type PakkiSettingsMuteBlockTab =
	| 'words'
	| 'emojis'
	| 'instances'
	| 'mutedUsers'
	| 'renoteMutedUsers'
	| 'blockedUsers';

export type PakkiSettingsMuteBlockPageProps = {
	initialTab?: PakkiSettingsMuteBlockTab;
	onNavigate?: (path: string) => void;
};

type MutingRecord = Misskey.entities.Muting;
type RenoteMutingRecord = Misskey.entities.RenoteMuting;
type BlockingRecord = Misskey.entities.Blocking;

function serializeMutedWords(words: ReadonlyArray<string | readonly string[]>): string {
	return words
		.map((entry) => (Array.isArray(entry) ? entry.join(' ') : String(entry)))
		.join('\n');
}

export function parseMutedWordsText(raw: string): (string | string[])[] {
	const lines = raw
		.trim()
		.split('\n')
		.map((line) => line.trim())
		.filter((line) => line !== '');
	const result: (string | string[])[] = [];
	for (let i = 0; i < lines.length; i++) {
		const line = lines[i]!;
		const match = line.match(/^\/(.+)\/(.*)$/);
		if (match) {
			try {
				new RegExp(match[1]!, match[2]);
				result.push(line);
			} catch (err) {
				throw new Error(
					`${pakkiI18n.tsx.regexpErrorDescription({ tab: 'word mute', line: i + 1 })}\n${String(err)}`,
				);
			}
		} else {
			result.push(line.split(' '));
		}
	}
	return result;
}

function makeEmojiMuteKey(emoji: string): string {
	if (!(emoji.startsWith(':') && emoji.endsWith(':'))) return emoji;
	const clean = normalizeCustomEmojiName(emoji);
	const name = clean.split('@')[0] ?? clean;
	const atIndex = emoji.indexOf('@');
	if (atIndex === -1) return `:${name}:`;
	const host = emoji.slice(atIndex + 1, -1);
	if (!host || host === '.') return `:${name}:`;
	return `:${name}@${host}:`;
}

function extractCustomEmojiName(emoji: string): string {
	return normalizeCustomEmojiName(emoji).split('@')[0] ?? '';
}

function extractCustomEmojiHost(emoji: string): string | null {
	const atIndex = emoji.indexOf('@');
	if (atIndex === -1) return null;
	const host = emoji.slice(atIndex + 1, -1);
	return host === '' || host === '.' ? null : host;
}

function WordMuteEditor({
	label,
	caption,
	initialWords,
	dataTestIdPrefix,
	onSave,
}: {
	label: string;
	caption: string;
	initialWords: ReadonlyArray<string | readonly string[]>;
	dataTestIdPrefix: string;
	onSave: (parsed: (string | string[])[]) => Promise<void>;
}) {
	const [text, setText] = useState(() => serializeMutedWords(initialWords));
	const [dirty, setDirty] = useState(false);
	const [saving, setSaving] = useState(false);

	useEffect(() => {
		if (!dirty) {
			setText(serializeMutedWords(initialWords));
		}
	}, [dirty, initialWords]);

	const handleSave = useCallback(async () => {
		let parsed: (string | string[])[];
		try {
			parsed = parseMutedWordsText(text);
		} catch (err) {
			void pakkiAlert({
				type: 'error',
				title: pakkiI18n.ts.regexpError,
				text: err instanceof Error ? err.message : String(err),
			});
			return;
		}
		setSaving(true);
		try {
			await onSave(parsed);
			setDirty(false);
		} finally {
			setSaving(false);
		}
	}, [onSave, text]);

	return h('div', { className: styles.sectionGapSm },
		h(PakkiTextarea, {
			value: text,
			label,
			caption,
			onChange: (next) => {
				setText(next);
				setDirty(true);
			},
		}),
		h('div', { className: styles.buttonRow },
			h(PakkiButton, {
				primary: true,
				inline: true,
				wait: saving,
				disabled: !dirty,
				dataTestId: `${dataTestIdPrefix}-save`,
				onClick: () => {
					void handleSave();
				},
			}, h('i', { className: 'ti ti-device-floppy', 'aria-hidden': true }), ' ', pakkiI18n.ts.save),
		),
	);
}

function MutedUserTabList<T extends { id: string; createdAt: string }>({
	endpoint,
	unmuteEndpoint,
	actionLabel,
	extractUser,
	renderExtraMeta,
	onNavigate,
}: {
	endpoint: string;
	unmuteEndpoint: string;
	actionLabel: string;
	extractUser: (item: T) => Misskey.entities.UserDetailed;
	renderExtraMeta?: (item: T) => ReturnType<typeof h> | null;
	onNavigate?: (path: string) => void;
}) {
	const paginator = usePakkiPaginator<T>({
		endpoint,
		params: {},
		initialLimit: 10,
	});
	const [expandedIds, setExpandedIds] = useState<Set<string>>(() => new Set());
	const [removingId, setRemovingId] = useState<string | null>(null);

	const toggleExpand = useCallback((id: string) => {
		setExpandedIds((prev) => {
			const next = new Set(prev);
			if (next.has(id)) {
				next.delete(id);
			} else {
				next.add(id);
			}
			return next;
		});
	}, []);

	const handleRemove = useCallback(async (item: T) => {
		const targetUser = extractUser(item);
		setRemovingId(item.id);
		try {
			await pakkiApiWithDialog(unmuteEndpoint, { userId: targetUser.id });
			paginator.removeItem(item.id);
		} catch {
		} finally {
			setRemovingId(null);
		}
	}, [extractUser, paginator, unmuteEndpoint]);

	return h('div', { className: styles.sectionGap },
		h(PakkiPaginationControl, { paginator }),
		paginator.fetching
			? h(PakkiLoading)
			: paginator.error
				? h(PakkiResult, { type: 'error' },
					h(PakkiButton, {
						primary: true,
						rounded: true,
						inline: true,
						onClick: () => {
							void paginator.init();
						},
					}, pakkiI18n.ts.retry),
				)
				: paginator.items.length === 0
					? h(PakkiResult, { type: 'empty', emptyIcon: 'people', text: pakkiI18n.ts.noUsers })
					: h('div', { className: styles.sectionGapSm },
						paginator.items.map((item) => {
							const user = extractUser(item);
							const expanded = expandedIds.has(item.id);
							return h('div', {
								key: item.id,
								className: styles.userListItem,
								'data-pakki-mute-item-id': item.id,
							},
							h('div', { className: styles.userItemMain },
								h(PakkiUserCardMini, {
									className: styles.userItemCard,
									user,
									link: true,
									onNavigate,
								}),
								h('button', {
									type: 'button',
									className: cx('_button', styles.iconBtn),
									'aria-expanded': expanded,
									'aria-label': pakkiI18n.ts.details,
									onClick: () => toggleExpand(item.id),
								}, h('i', { className: expanded ? 'ti ti-chevron-up' : 'ti ti-chevron-down', 'aria-hidden': true })),
								h(PakkiButton, {
									small: true,
									rounded: true,
									wait: removingId === item.id,
									dataTestId: `mute-remove-${user.id}`,
									onClick: () => {
										void handleRemove(item);
									},
								}, actionLabel),
							),
							expanded && h('div', { className: styles.userItemMeta },
								h('div', null, pakkiI18n.ts.createdAt, ': ', h(PakkiTime, { time: item.createdAt, mode: 'detail' })),
								renderExtraMeta?.(item),
							),
							);
						}),
						paginator.canFetchOlder && h('div', { className: styles.buttonRowCenter },
							h(PakkiButton, {
								rounded: true,
								wait: paginator.moreFetching,
								onClick: () => {
									void paginator.fetchOlder();
								},
							}, pakkiI18n.ts.loadMore),
						),
					),
	);
}

export function PakkiSettingsMuteBlockPage({
	initialTab = 'words',
	onNavigate,
}: PakkiSettingsMuteBlockPageProps) {
	const bridge = usePakkiSettingsBridge();
	const hostBridge = useOptionalPakkiBridge();
	const account = usePakkiAccountDetails();

	const allowFederation = bridge.instanceInfo.federation !== 'none';
	const [tab, setTab] = useState<PakkiSettingsMuteBlockTab>(() => (
		initialTab === 'instances' && !allowFederation ? 'words' : initialTab
	));

	const [showSoftWordMutedWord, setShowSoftWordMutedWord] = usePakkiPref<boolean>('showSoftWordMutedWord', false);
	const [mutingEmojis, setMutingEmojis] = usePakkiPref<string[]>('mutingEmojis', []);
	const mutingEmojisMeta = usePakkiPrefMeta('mutingEmojis');

	const [instanceMutesText, setInstanceMutesText] = useState(() => (account?.mutedInstances ?? []).join('\n'));
	const [instanceMutesDirty, setInstanceMutesDirty] = useState(false);
	const [savingInstances, setSavingInstances] = useState(false);

	useEffect(() => {
		if (!instanceMutesDirty) {
			setInstanceMutesText((account?.mutedInstances ?? []).join('\n'));
		}
	}, [account?.mutedInstances, instanceMutesDirty]);

	const metadata = useMemo(() => ({
		title: pakkiI18n.ts.muteAndBlock,
		icon: 'ti ti-ban',
	}), []);
	usePakkiPageMetadata(metadata, [metadata.title]);

	const tabs = useMemo<readonly PakkiTab<PakkiSettingsMuteBlockTab>[]>(() => {
		const list: PakkiTab<PakkiSettingsMuteBlockTab>[] = [
			{ key: 'words', title: pakkiI18n.ts.wordMute, icon: 'ti ti-message-off' },
			{ key: 'emojis', title: pakkiI18n.ts.emojiMute, icon: 'ti ti-mood-off' },
		];
		if (allowFederation) {
			list.push({ key: 'instances', title: pakkiI18n.ts.instanceMute, icon: 'ti ti-planet-off' });
		}
		list.push(
			{ key: 'mutedUsers', title: pakkiI18n.ts.mutedUsers, icon: 'ti ti-eye-off' },
			{ key: 'renoteMutedUsers', title: `${pakkiI18n.ts.mutedUsers} (${pakkiI18n.ts.renote})`, icon: 'ti ti-repeat-off' },
			{ key: 'blockedUsers', title: pakkiI18n.ts.blockedUsers, icon: 'ti ti-ban' },
		);
		return list;
	}, [allowFederation]);

	const handleSaveSoftWords = useCallback(async (mutedWords: (string | string[])[]) => {
		const res = await pakkiApiWithDialog<Misskey.entities.MeDetailed>('i/update', { mutedWords });
		bridge.account.updateLocally({
			mutedWords: (res?.mutedWords ?? mutedWords) as ReadonlyArray<string | string[]>,
		});
	}, [bridge]);

	const handleSaveHardWords = useCallback(async (hardMutedWords: (string | string[])[]) => {
		const res = await pakkiApiWithDialog<Misskey.entities.MeDetailed>('i/update', { hardMutedWords });
		bridge.account.updateLocally({
			hardMutedWords: (res?.hardMutedWords ?? hardMutedWords) as ReadonlyArray<string | string[]>,
		});
	}, [bridge]);

	const handleSaveMutedInstances = useCallback(async () => {
		const mutes = instanceMutesText
			.trim()
			.split('\n')
			.map((line) => line.trim())
			.filter((line) => line !== '');
		setSavingInstances(true);
		try {
			const res = await pakkiApiWithDialog<Misskey.entities.MeDetailed>('i/update', {
				mutedInstances: mutes,
			});
			const nextList = res?.mutedInstances ?? mutes;
			bridge.account.updateLocally({ mutedInstances: nextList });
			setInstanceMutesText(nextList.join('\n'));
			setInstanceMutesDirty(false);
		} finally {
			setSavingInstances(false);
		}
	}, [bridge, instanceMutesText]);

	const handleAddEmojiMute = useCallback((ev: ReactMouseEvent<HTMLElement>) => {
		hostBridge?.actions.pickEmoji(ev.currentTarget, (emoji) => {
			if (!emoji) return;
			const key = makeEmojiMuteKey(emoji);
			if (!mutingEmojis.includes(key)) {
				setMutingEmojis([...mutingEmojis, key]);
			}
		});
	}, [hostBridge, mutingEmojis, setMutingEmojis]);

	const handleUnmuteEmoji = useCallback(async (emoji: string) => {
		const { canceled } = await pakkiConfirm({
			type: 'question',
			title: pakkiI18n.tsx.unmuteX({ x: emoji }),
		});
		if (canceled) return;
		const key = makeEmojiMuteKey(emoji);
		setMutingEmojis(mutingEmojis.filter((entry) => entry !== key));
	}, [mutingEmojis, setMutingEmojis]);

	if (!account) {
		return h(PakkiResult, { type: 'empty', text: pakkiI18n.ts.signinRequired });
	}

	return h('div', { className: styles.pageRoot, 'data-pakki-settings-page': 'mute-block' },
		h(PakkiTabs<PakkiSettingsMuteBlockTab>, {
			tabs,
			tab,
			onTabChange: setTab,
		}),
		tab === 'words' && h('div', { className: styles.sectionGap, 'data-pakki-mute-tab': 'words' },
			h(PakkiFormSection, {
				first: true,
				label: pakkiI18n.ts.wordMute,
			},
			h('div', { className: styles.sectionGap },
				h(PakkiPreferenceContainer, { prefKey: 'showSoftWordMutedWord' },
					h(PakkiSwitch, {
						checked: showSoftWordMutedWord,
						label: pakkiI18n.ts.showMutedWord,
						onChange: (next) => {
							setShowSoftWordMutedWord(next);
							bridge.suggestReload();
						},
					}),
				),
				h(WordMuteEditor, {
					label: pakkiI18n.ts._wordMute.muteWords,
					caption: `${pakkiI18n.ts._wordMute.muteWordsDescription}\n${pakkiI18n.ts._wordMute.muteWordsDescription2}`,
					initialWords: account.mutedWords,
					dataTestIdPrefix: 'word-mute-soft',
					onSave: handleSaveSoftWords,
				}),
			),
			),
			h(PakkiFormSection, {
				label: pakkiI18n.ts.hardWordMute,
			},
			h(WordMuteEditor, {
				label: pakkiI18n.ts._wordMute.muteWords,
				caption: `${pakkiI18n.ts._wordMute.muteWordsDescription}\n${pakkiI18n.ts._wordMute.muteWordsDescription2}`,
				initialWords: account.hardMutedWords,
				dataTestIdPrefix: 'word-mute-hard',
				onSave: handleSaveHardWords,
			}),
			),
		),
		tab === 'emojis' && h('div', { className: styles.sectionGap, 'data-pakki-mute-tab': 'emojis' },
			h('div', { className: styles.emojiGrid },
				mutingEmojis.map((emoji) => h('button', {
					key: emoji,
					type: 'button',
					className: cx('_button', styles.emojiItemBtn),
					title: emoji,
					onClick: () => {
						void handleUnmuteEmoji(emoji);
					},
				},
				emoji.startsWith(':')
					? h(PakkiCustomEmoji, {
						name: extractCustomEmojiName(emoji),
						host: extractCustomEmojiHost(emoji),
						normal: true,
						ignoreMuted: true,
					})
					: h(PakkiEmoji, {
						emoji,
						ignoreMuted: true,
					}),
				)),
			),
			h('div', { className: styles.buttonRow },
				h(PakkiButton, {
					primary: true,
					inline: true,
					disabled: !hostBridge,
					dataTestId: 'emoji-mute-add',
					onClick: handleAddEmojiMute,
				}, h('i', { className: 'ti ti-plus', 'aria-hidden': true }), ' ', pakkiI18n.ts.add),
			),
			h('div', { className: styles.divider }),
			h(PakkiSwitch, {
				checked: mutingEmojisMeta.isSyncEnabled,
				label: h('span', null,
					h('i', { className: 'ti ti-cloud-cog', 'aria-hidden': true }),
					' ',
					pakkiI18n.ts.syncBetweenDevices,
				),
				onChange: (next) => {
					void bridge.prefs.setSyncEnabled('mutingEmojis', next);
				},
			}),
		),
		tab === 'instances' && allowFederation && h('div', { className: styles.sectionGap, 'data-pakki-mute-tab': 'instances' },
			h(PakkiTextarea, {
				value: instanceMutesText,
				label: pakkiI18n.ts._instanceMute.heading,
				caption: `${pakkiI18n.ts._instanceMute.instanceMuteDescription}\n${pakkiI18n.ts._instanceMute.instanceMuteDescription2}`,
				onChange: (next) => {
					setInstanceMutesText(next);
					setInstanceMutesDirty(true);
				},
			}),
			h('div', { className: styles.buttonRow },
				h(PakkiButton, {
					primary: true,
					inline: true,
					wait: savingInstances,
					disabled: !instanceMutesDirty,
					dataTestId: 'instance-mute-save',
					onClick: () => {
						void handleSaveMutedInstances();
					},
				}, h('i', { className: 'ti ti-device-floppy', 'aria-hidden': true }), ' ', pakkiI18n.ts.save),
			),
		),
		tab === 'mutedUsers' && h(MutedUserTabList<MutingRecord>, {
			key: 'mutedUsers',
			endpoint: 'mute/list',
			unmuteEndpoint: 'mute/delete',
			actionLabel: pakkiI18n.ts.unmute,
			extractUser: (item) => item.mutee,
			renderExtraMeta: (item) => h('div', null,
				item.expiresAt
					? `${pakkiI18n.ts.dateAndTime}: ${formatPakkiDateTime(item.expiresAt)}`
					: pakkiI18n.ts.indefinitely,
			),
			onNavigate,
		}),
		tab === 'renoteMutedUsers' && h(MutedUserTabList<RenoteMutingRecord>, {
			key: 'renoteMutedUsers',
			endpoint: 'renote-mute/list',
			unmuteEndpoint: 'renote-mute/delete',
			actionLabel: pakkiI18n.ts.renoteUnmute,
			extractUser: (item) => item.mutee,
			onNavigate,
		}),
		tab === 'blockedUsers' && h(MutedUserTabList<BlockingRecord>, {
			key: 'blockedUsers',
			endpoint: 'blocking/list',
			unmuteEndpoint: 'blocking/delete',
			actionLabel: pakkiI18n.ts.unblock,
			extractUser: (item) => item.blockee,
			onNavigate,
		}),
	);
}
