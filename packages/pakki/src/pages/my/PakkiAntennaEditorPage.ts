/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { pakkiApi } from '../../core/api-client.js';
import { useOptionalPakkiBridge } from '../../core/host-context.js';
import { pakkiI18n } from '../../core/runtime.js';
import {
	cachePakkiAntennaEntity,
	evictPakkiAntennaEntity,
	removePakkiAntennaHighlight,
	setPakkiAntennaHighlightEnabled,
	usePakkiAntennaHighlightEnabled,
} from '../../runtime/antenna-highlight.js';
import { selectUser } from '../../drive/drive-launchers.js';
import { PakkiModalWindow } from '../../overlays/PakkiModalWindow.js';
import {
	pakkiApiWithDialog,
	pakkiConfirm,
	pakkiSuccess,
} from '../../overlays/PakkiOverlayHost.js';
import { h } from '../../shell/h.js';
import { PakkiButton } from '../../ui/PakkiButton.js';
import { PakkiInput } from '../../ui/PakkiInput.js';
import { PakkiLoading } from '../../ui/PakkiLoading.js';
import { PakkiPageWithHeader } from '../../ui/PakkiPageWithHeader.js';
import { PakkiSelect } from '../../ui/PakkiSelect.js';
import { PakkiSwitch } from '../../ui/PakkiSwitch.js';
import { PakkiTextarea } from '../../ui/PakkiTextarea.js';
import { PakkiResult } from '../shared/PakkiResult.js';
import { acct, usePakkiPageMetadata } from '../shared/route-url.js';
import styles from './pakki-my.module.scss';
import type { PakkiSelectItem } from '../../ui/PakkiSelect.js';
import type { PakkiPageHeaderAction } from '../../ui/PakkiPageHeader.js';
import type { PakkiModalWindowHandle } from '../../overlays/PakkiModalWindow.js';
import type * as Misskey from 'misskey-js';
import type { CSSProperties } from 'react';

export type PakkiAntennaEditorProps = {
	antenna?: Partial<Misskey.entities.Antenna>;
	onCreated?: (antenna: Misskey.entities.Antenna) => void;
	onUpdated?: (antenna: Misskey.entities.Antenna) => void;
	onDeleted?: () => void;
	className?: string;
	style?: CSSProperties;
};

type AntennaSource = Misskey.entities.Antenna['src'];

function formatKeywordLines(lines: readonly string[][] | undefined): string {
	return (lines ?? []).map((row) => row.join(' ')).join('\n');
}

function parseKeywordLines(raw: string): string[][] {
	return raw.trim().split('\n').map((line) => line.trim().split(' '));
}

export function PakkiAntennaEditor({
	antenna,
	onCreated,
	onUpdated,
	onDeleted,
	className,
	style,
}: PakkiAntennaEditorProps) {
	const bridge = useOptionalPakkiBridge();

	const [name, setName] = useState(antenna?.name ?? '');
	const [src, setSrc] = useState<AntennaSource>(antenna?.src ?? 'all');
	const [userListId, setUserListId] = useState<string | null>(antenna?.userListId ?? null);
	const [users, setUsers] = useState(() => (antenna?.users ?? []).join('\n'));
	const [keywords, setKeywords] = useState(() => formatKeywordLines(antenna?.keywords));
	const [excludeKeywords, setExcludeKeywords] = useState(() => formatKeywordLines(antenna?.excludeKeywords));
	const [excludeBots, setExcludeBots] = useState(antenna?.excludeBots ?? false);
	const [withReplies, setWithReplies] = useState(antenna?.withReplies ?? false);
	const [localOnly, setLocalOnly] = useState(antenna?.localOnly ?? false);
	const [caseSensitive, setCaseSensitive] = useState(antenna?.caseSensitive ?? false);
	const syncedHighlight = usePakkiAntennaHighlightEnabled(antenna?.id ?? null);
	const [highlightTouched, setHighlightTouched] = useState(false);
	const [highlightKeywords, setHighlightKeywords] = useState(syncedHighlight);
	const [withFile, setWithFile] = useState(antenna?.withFile ?? false);
	const [excludeNotesInSensitiveChannel, setExcludeNotesInSensitiveChannel] = useState(
		antenna?.excludeNotesInSensitiveChannel ?? false,
	);
	const [userLists, setUserLists] = useState<Misskey.entities.UserList[] | null>(null);

	useEffect(() => {
		setName(antenna?.name ?? '');
		setSrc(antenna?.src ?? 'all');
		setUserListId(antenna?.userListId ?? null);
		setUsers((antenna?.users ?? []).join('\n'));
		setKeywords(formatKeywordLines(antenna?.keywords));
		setExcludeKeywords(formatKeywordLines(antenna?.excludeKeywords));
		setExcludeBots(antenna?.excludeBots ?? false);
		setWithReplies(antenna?.withReplies ?? false);
		setLocalOnly(antenna?.localOnly ?? false);
		setCaseSensitive(antenna?.caseSensitive ?? false);
		setHighlightTouched(false);
		setHighlightKeywords(syncedHighlight);
		setWithFile(antenna?.withFile ?? false);
		setExcludeNotesInSensitiveChannel(antenna?.excludeNotesInSensitiveChannel ?? false);
	}, [antenna?.id]);

	useEffect(() => {
		if (!highlightTouched && antenna?.id != null) {
			setHighlightKeywords(syncedHighlight);
		}
	}, [antenna?.id, highlightTouched, syncedHighlight]);

	useEffect(() => {
		if (src !== 'list' || userLists !== null) return undefined;
		let cancelled = false;
		void pakkiApi<Misskey.entities.UserList[]>('users/lists/list', {})
			.then((res) => {
				if (!cancelled && Array.isArray(res)) {
					setUserLists(res);
				}
			})
			.catch(() => {});
		return () => {
			cancelled = true;
		};
	}, [src, userLists]);

	const sourceOptions = useMemo<readonly PakkiSelectItem<AntennaSource>[]>(() => {
		const base: PakkiSelectItem<AntennaSource>[] = [
			{ value: 'all', label: pakkiI18n.ts._antennaSources.all },
			{ value: 'users', label: pakkiI18n.ts._antennaSources.users },
			{ value: 'users_blacklist', label: pakkiI18n.ts._antennaSources.userBlacklist },
		];
		if (src === 'list') {
			base.push({ value: 'list', label: pakkiI18n.ts._antennaSources.userList });
		} else if (src === 'home') {
			base.push({ value: 'home', label: pakkiI18n.ts._antennaSources.homeTimeline });
		}
		return base;
	}, [src]);

	const userListOptions = useMemo<readonly PakkiSelectItem<string>[]>(() => (
		(userLists ?? []).map((list) => ({
			value: list.id,
			label: list.name,
		}))
	), [userLists]);

	const handleAddUser = useCallback(async () => {
		const picked = bridge?.actions.pickUserWithOptions
			? await bridge.actions.pickUserWithOptions({ includeSelf: true })
			: await selectUser({ includeSelf: true });
		if (!picked) return;
		setUsers((prev) => {
			const base = prev.trim();
			const handle = `@${acct(picked)}`;
			return base ? `${base}\n${handle}` : handle;
		});
	}, [bridge]);

	const handleSave = useCallback(async () => {
		const antennaData = {
			name,
			src,
			userListId,
			excludeBots,
			withReplies,
			withFile,
			excludeNotesInSensitiveChannel,
			caseSensitive,
			localOnly,
			users: users.trim().split('\n').map((x) => x.trim()),
			keywords: parseKeywordLines(keywords),
			excludeKeywords: parseKeywordLines(excludeKeywords),
		};

		if (antenna?.id == null) {
			const res = await pakkiApiWithDialog<Misskey.entities.Antenna>('antennas/create', antennaData);
			cachePakkiAntennaEntity(res);
			if (res?.id) {
				setPakkiAntennaHighlightEnabled(res.id, highlightKeywords);
			}
			onCreated?.(res);
		} else {
			const res = await pakkiApiWithDialog<Misskey.entities.Antenna>('antennas/update', {
				...antennaData,
				antennaId: antenna.id,
			});
			cachePakkiAntennaEntity(res);
			setPakkiAntennaHighlightEnabled(antenna.id, highlightKeywords);
			onUpdated?.(res);
		}
	}, [
		antenna?.id,
		caseSensitive,
		excludeBots,
		excludeKeywords,
		excludeNotesInSensitiveChannel,
		highlightKeywords,
		keywords,
		localOnly,
		name,
		onCreated,
		onUpdated,
		src,
		userListId,
		users,
		withFile,
		withReplies,
	]);

	const handleDelete = useCallback(async () => {
		if (antenna?.id == null) return;
		const { canceled } = await pakkiConfirm({
			type: 'warning',
			text: pakkiI18n.tsx.removeAreYouSure({ x: antenna.name ?? name }),
		});
		if (canceled) return;
		await pakkiApi('antennas/delete', { antennaId: antenna.id });
		evictPakkiAntennaEntity(antenna.id);
		removePakkiAntennaHighlight(antenna.id);
		void pakkiSuccess();
		onDeleted?.();
	}, [antenna?.id, antenna?.name, name, onDeleted]);

	return h('div', {
		className: className ? ` _spacer ${className}` : '_spacer',
		style: { ['--MI_SPACER-w' as string]: '700px', ...style },
		'data-pakki-antenna-editor': antenna?.id ?? 'new',
	},
	h('div', { className: styles.editorForm },
		h(PakkiInput, {
			value: name,
			onChange: (next) => setName(String(next)),
			label: pakkiI18n.ts.name,
			ariaLabel: pakkiI18n.ts.name,
			maxlength: 100,
		}),
		h(PakkiSelect<AntennaSource>, {
			value: src,
			items: sourceOptions,
			label: pakkiI18n.ts.antennaSource,
			ariaLabel: pakkiI18n.ts.antennaSource,
			onChange: setSrc,
		}),
		src === 'list' && h(PakkiSelect<string>, {
			value: userListId,
			items: userListOptions,
			label: pakkiI18n.ts.userList,
			ariaLabel: pakkiI18n.ts.userList,
			onChange: setUserListId,
		}),
		(src === 'users' || src === 'users_blacklist') && h(PakkiTextarea, {
			value: users,
			onChange: setUsers,
			label: pakkiI18n.ts.users,
			ariaLabel: pakkiI18n.ts.users,
			caption: [
				pakkiI18n.ts.antennaUsersDescription,
				' ',
				h('button', {
					key: 'add-user',
					type: 'button',
					className: '_textButton',
					onClick: () => {
						void handleAddUser();
					},
				}, pakkiI18n.ts.addUser),
			],
		}),
		h(PakkiSwitch, {
			checked: excludeBots,
			onChange: setExcludeBots,
			label: pakkiI18n.ts.antennaExcludeBots,
			ariaLabel: pakkiI18n.ts.antennaExcludeBots,
		}),
		h(PakkiSwitch, {
			checked: withReplies,
			onChange: setWithReplies,
			label: pakkiI18n.ts.withReplies,
			ariaLabel: pakkiI18n.ts.withReplies,
		}),
		h(PakkiTextarea, {
			value: keywords,
			onChange: setKeywords,
			label: pakkiI18n.ts.antennaKeywords,
			ariaLabel: pakkiI18n.ts.antennaKeywords,
			caption: pakkiI18n.ts.antennaKeywordsDescription,
		}),
		h(PakkiTextarea, {
			value: excludeKeywords,
			onChange: setExcludeKeywords,
			label: pakkiI18n.ts.antennaExcludeKeywords,
			ariaLabel: pakkiI18n.ts.antennaExcludeKeywords,
			caption: pakkiI18n.ts.antennaKeywordsDescription,
		}),
		h(PakkiSwitch, {
			checked: localOnly,
			onChange: setLocalOnly,
			label: pakkiI18n.ts.localOnly,
			ariaLabel: pakkiI18n.ts.localOnly,
		}),
		h(PakkiSwitch, {
			checked: caseSensitive,
			onChange: setCaseSensitive,
			label: pakkiI18n.ts.caseSensitive,
			ariaLabel: pakkiI18n.ts.caseSensitive,
		}),
		h(PakkiSwitch, {
			checked: highlightKeywords,
			onChange: (next) => {
				setHighlightTouched(true);
				setHighlightKeywords(next);
			},
			label: pakkiI18n.ts.antennaHighlightKeywords,
			ariaLabel: pakkiI18n.ts.antennaHighlightKeywords,
		}),
		h(PakkiSwitch, {
			checked: withFile,
			onChange: setWithFile,
			label: pakkiI18n.ts.withFileAntenna,
			ariaLabel: pakkiI18n.ts.withFileAntenna,
		}),
		h(PakkiSwitch, {
			checked: excludeNotesInSensitiveChannel,
			onChange: setExcludeNotesInSensitiveChannel,
			label: pakkiI18n.ts.excludeNotesInSensitiveChannel,
			ariaLabel: pakkiI18n.ts.excludeNotesInSensitiveChannel,
		}),
	),
	h('div', { className: styles.editorActions },
		h(PakkiButton, {
			inline: true,
			primary: true,
			onClick: () => {
				void handleSave();
			},
		}, h('i', { className: 'ti ti-device-floppy', 'aria-hidden': true }), ' ', pakkiI18n.ts.save),
		antenna?.id != null && h(PakkiButton, {
			inline: true,
			danger: true,
			onClick: () => {
				void handleDelete();
			},
		}, h('i', { className: 'ti ti-trash', 'aria-hidden': true }), ' ', pakkiI18n.ts.delete),
	),
	);
}

export type PakkiAntennaEditorDialogProps = {
	antenna?: Partial<Misskey.entities.Antenna>;
	onCreated?: (antenna: Misskey.entities.Antenna) => void;
	onUpdated?: (antenna: Misskey.entities.Antenna) => void;
	onDeleted?: () => void;
	onClosed?: () => void;
};

export function PakkiAntennaEditorDialog({
	antenna,
	onCreated,
	onUpdated,
	onDeleted,
	onClosed,
}: PakkiAntennaEditorDialogProps) {
	const dialogRef = useRef<PakkiModalWindowHandle | null>(null);
	const isEdit = antenna?.id != null;

	const close = useCallback(() => {
		dialogRef.current?.close();
	}, []);

	return h(PakkiModalWindow, {
		ref: dialogRef,
		width: 560,
		height: 640,
		header: isEdit ? pakkiI18n.ts.editAntenna : pakkiI18n.ts.createAntenna,
		onClose: close,
		onClick: close,
		onEsc: close,
		onClosed,
	},
	h(PakkiAntennaEditor, {
		antenna,
		onCreated: (created) => {
			onCreated?.(created);
			close();
		},
		onUpdated: (updated) => {
			onUpdated?.(updated);
			close();
		},
		onDeleted: () => {
			onDeleted?.();
			close();
		},
	}),
	);
}

export type PakkiAntennaEditorPageProps = {
	antennaId?: string;
	className?: string;
	style?: CSSProperties;
};

export function PakkiAntennaEditorPage({
	antennaId,
	className,
	style,
}: PakkiAntennaEditorPageProps) {
	const bridge = useOptionalPakkiBridge();
	const isEdit = antennaId != null && antennaId !== '' && antennaId !== 'create';

	const [antenna, setAntenna] = useState<Misskey.entities.Antenna | null>(null);
	const [loading, setLoading] = useState(isEdit);
	const [error, setError] = useState(false);

	const fetchAntenna = useCallback(async () => {
		if (!isEdit || !antennaId) {
			setAntenna(null);
			setLoading(false);
			setError(false);
			return;
		}
		setLoading(true);
		setError(false);
		try {
			const res = await pakkiApi<Misskey.entities.Antenna>('antennas/show', { antennaId });
			cachePakkiAntennaEntity(res);
			setAntenna(res);
		} catch {
			setAntenna(null);
			setError(true);
		} finally {
			setLoading(false);
		}
	}, [antennaId, isEdit]);

	useEffect(() => {
		void fetchAntenna();
	}, [fetchAntenna]);

	const metadata = useMemo(() => ({
		title: isEdit ? pakkiI18n.ts.editAntenna : pakkiI18n.ts.createAntenna,
		icon: 'ti ti-antenna',
	}), [isEdit]);
	usePakkiPageMetadata(metadata, [isEdit]);

	const handleDoneAndReturn = useCallback(() => {
		bridge?.actions.invalidateCache?.('antennas');
		bridge?.actions.navigate('/my/antennas');
	}, [bridge]);

	const headerActions = useMemo<readonly PakkiPageHeaderAction[]>(() => (
		isEdit && antenna
			? [{
				icon: 'ti ti-timeline',
				text: pakkiI18n.ts.timeline,
				handler: () => {
					bridge?.actions.navigate(`/timeline/antenna/${antenna.id}`);
				},
			}]
			: []
	), [antenna, bridge, isEdit]);

	return h(PakkiPageWithHeader, {
		metadata,
		actions: headerActions,
		className,
		style,
	},
	h('div', {
		'data-pakki-my-page': isEdit ? 'antenna-edit' : 'antenna-create',
	},
	isEdit
		? (loading
			? h(PakkiLoading)
			: error || !antenna
				? h(PakkiResult, { type: 'error' },
					h(PakkiButton, {
						primary: true,
						rounded: true,
						inline: true,
						onClick: () => {
							void fetchAntenna();
						},
					}, pakkiI18n.ts.retry),
				)
				: h(PakkiAntennaEditor, {
					antenna,
					onUpdated: handleDoneAndReturn,
					onDeleted: handleDoneAndReturn,
				}))
		: h(PakkiAntennaEditor, {
			onCreated: handleDoneAndReturn,
		}),
	),
	);
}
