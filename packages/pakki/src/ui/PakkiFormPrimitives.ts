/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Fragment, useCallback, useEffect, useId, useRef, useState } from 'react';
import { useOptionalPakkiBridge } from '../core/host-context.js';
import { recordPakkiInteractionOrigin, spawnPakkiTapRipple, usePakkiAnimated } from '../core/pakki-choreography.js';
import { isPakkiLockedPrefKey } from '../core/pakki-locks.js';
import { copyPakkiClipboardText, pakkiI18n } from '../core/runtime.js';
import { useOptionalPakkiSettingsBridge, usePakkiPrefMeta } from '../core/settings-context.js';
import { pakkiToast } from '../overlays/PakkiOverlayHost.js';
import { cx, h } from '../shell/h.js';
import { PakkiButton } from './PakkiButton.js';
import { PakkiCondensedLine } from './PakkiCondensedLine.js';
import styles from './pakki-form-primitives.module.scss';
import type {
	ChangeEvent,
	CSSProperties,
	DragEvent,
	KeyboardEvent,
	MouseEvent as ReactMouseEvent,
	ReactNode,
} from 'react';

export type PakkiFormSectionProps = {
	first?: boolean;
	label?: ReactNode;
	description?: ReactNode;
	children?: ReactNode;
	className?: string;
	style?: CSSProperties;
};

export function PakkiFormSection({
	first = false,
	label,
	description,
	children,
	className,
	style,
}: PakkiFormSectionProps) {
	return h('div', {
		className: cx(styles.sectionRoot, first && styles.sectionRootFirst, className),
		style,
	},
	label != null && h('div', {
		className: cx(styles.sectionLabel, first && styles.sectionLabelFirst),
	}, label),
	description != null && h('div', {
		className: styles.sectionDescription,
		'data-pakki-caption': 'true',
	}, description),
	h('div', { className: styles.sectionMain }, children),
	);
}

export type PakkiFormLinkProps = {
	to?: string;
	active?: boolean;
	external?: boolean;
	behavior?: null | 'window' | 'browser';
	inline?: boolean;
	icon?: ReactNode;
	suffix?: ReactNode;
	children?: ReactNode;
	className?: string;
	style?: CSSProperties;
	onClick?: (ev: ReactMouseEvent<HTMLElement>) => void;
};

export function PakkiFormLink({
	to,
	active = false,
	external = false,
	behavior = null,
	inline = false,
	icon,
	suffix,
	children,
	className,
	style,
	onClick,
}: PakkiFormLinkProps) {
	const bridge = useOptionalPakkiBridge();
	const animated = usePakkiAnimated();
	const mainRef = useRef<HTMLElement | null>(null);
	const isExternal = Boolean(to && (external || behavior === 'browser'));

	const handleClick = useCallback((ev: ReactMouseEvent<HTMLElement>) => {
		spawnPakkiTapRipple(mainRef.current, ev, { animated });
		recordPakkiInteractionOrigin(ev);
		onClick?.(ev);
		if (ev.defaultPrevented || !to || external || behavior === 'browser') return;
		if (ev.metaKey || ev.ctrlKey || ev.shiftKey || ev.altKey || ev.button !== 0) return;
		if (bridge) {
			ev.preventDefault();
			bridge.actions.navigate(to);
		}
	}, [animated, behavior, bridge, external, onClick, to]);

	const inner = h(Fragment, null,
		icon != null && h('span', { className: styles.linkIcon }, icon),
		h('div', { className: styles.linkHeaderText },
			h(PakkiCondensedLine, { minScale: 2 / 3 }, children),
		),
		h('span', { className: styles.linkSuffix },
			suffix != null && h('span', { className: styles.linkSuffixText }, suffix),
			h('i', {
				className: isExternal ? cx('ti ti-external-link', styles.linkExternalIcon) : cx('ti ti-chevron-right', styles.linkChevron),
				'aria-hidden': true,
			}),
		),
	);

	if (to) {
		return h('div', {
			className: cx(styles.linkRoot, inline && styles.linkInline, className),
			style,
		},
		h('a', {
			ref: (el: HTMLAnchorElement | null) => {
				mainRef.current = el;
			},
			href: to,
			target: external || behavior === 'browser' ? '_blank' : undefined,
			rel: external || behavior === 'browser' ? 'noopener noreferrer' : undefined,
			className: cx('_button', styles.linkMain, active && styles.linkActive),
			onClick: handleClick,
		}, inner),
		);
	}

	return h('button', {
		type: 'button',
		className: cx('_button', styles.linkRoot, inline && styles.linkInline, className),
		style,
		onClick: handleClick,
	},
	h('div', {
		ref: (el: HTMLDivElement | null) => {
			mainRef.current = el;
		},
		className: cx('_button', styles.linkMain, active && styles.linkActive),
	}, inner),
	);
}

export type PakkiFormSlotProps = {
	label?: ReactNode;
	caption?: ReactNode;
	keepCaption?: boolean;
	children?: ReactNode;
	className?: string;
	style?: CSSProperties;
};

export function PakkiFormSlot({
	label,
	caption,
	keepCaption = false,
	children,
	className,
	style,
}: PakkiFormSlotProps) {
	return h('div', { className, style },
		label != null && h('div', { className: styles.slotLabel }, label),
		h('div', null, children),
		caption != null && h('div', {
			className: styles.slotCaption,
			'data-pakki-caption': 'true',
		}, keepCaption ? h('span', { 'data-pakki-keep-caption': 'true' }, caption) : caption),
	);
}

export type PakkiFormSplitProps = {
	minWidth?: number;
	children?: ReactNode;
	className?: string;
	style?: CSSProperties;
};

export function PakkiFormSplit({
	minWidth = 210,
	children,
	className,
	style,
}: PakkiFormSplitProps) {
	return h('div', {
		className: cx(styles.splitRoot, className),
		style: {
			gridTemplateColumns: `repeat(auto-fill, minmax(${minWidth}px, 1fr))`,
			...style,
		},
	}, children);
}

export type PakkiKeyValueProps = {
	keyLabel: ReactNode;
	value: ReactNode;
	copy?: string | null;
	oneline?: boolean;
	className?: string;
	style?: CSSProperties;
};

export function PakkiKeyValue({
	keyLabel,
	value,
	copy = null,
	oneline = false,
	className,
	style,
}: PakkiKeyValueProps) {
	const handleCopy = useCallback(() => {
		if (!copy) return;
		copyPakkiClipboardText(copy);
		pakkiToast(pakkiI18n.ts.copiedToClipboard);
	}, [copy]);

	return h('div', {
		className: cx(styles.kvRoot, oneline && styles.kvOneline, className),
		style,
	},
	h('div', { className: styles.kvKey }, keyLabel),
	h('div', { className: cx(styles.kvValue, '_selectable') },
		value,
		copy != null && copy !== '' && h('button', {
			type: 'button',
			className: cx('_textButton', styles.kvCopyBtn),
			title: pakkiI18n.ts.copy,
			'aria-label': pakkiI18n.ts.copy,
			onClick: handleCopy,
		}, h('i', { className: 'ti ti-copy', 'aria-hidden': true })),
	),
	);
}

export type PakkiDisableSectionProps = {
	disabled?: boolean;
	children?: ReactNode;
	className?: string;
	style?: CSSProperties;
};

export function PakkiDisableSection({
	disabled = false,
	children,
	className,
	style,
}: PakkiDisableSectionProps) {
	return h('div', { className: cx(styles.disableRoot, className), style },
		h('div', {
			inert: disabled ? true : undefined,
			className: disabled ? styles.disableInnerDisabled : undefined,
		}, children),
		disabled && h('div', {
			className: styles.disableCover,
			'aria-hidden': true,
			'data-pakki-disable-cover': 'true',
		}),
	);
}

export type PakkiCodeEditorProps = {
	value: string;
	onChange: (next: string) => void;
	onSave?: (value: string) => void;
	manualSave?: boolean;
	lang?: string;
	label?: ReactNode;
	caption?: ReactNode;
	keepCaption?: boolean;
	rows?: number;
	disabled?: boolean;
	placeholder?: string;
	className?: string;
	style?: CSSProperties;
};

export function PakkiCodeEditor({
	value,
	onChange,
	onSave,
	manualSave = false,
	lang,
	label,
	caption,
	keepCaption = false,
	rows = 10,
	disabled = false,
	placeholder,
	className,
	style,
}: PakkiCodeEditorProps) {
	const [draft, setDraft] = useState(value);
	const textareaId = useId();

	useEffect(() => {
		setDraft(value);
	}, [value]);

	const activeValue = manualSave ? draft : value;
	const dirty = manualSave && draft !== value;

	const updateValue = useCallback((next: string) => {
		if (manualSave) {
			setDraft(next);
		} else {
			onChange(next);
		}
	}, [manualSave, onChange]);

	const handleChange = useCallback((ev: ChangeEvent<HTMLTextAreaElement>) => {
		updateValue(ev.target.value);
	}, [updateValue]);

	const handleKeyDown = useCallback((ev: KeyboardEvent<HTMLTextAreaElement>) => {
		const el = ev.currentTarget;
		if (ev.key === 'Tab') {
			ev.preventDefault();
			const start = el.selectionStart;
			const end = el.selectionEnd;
			const next = activeValue.slice(0, start) + '\t' + activeValue.slice(end);
			updateValue(next);
			queueMicrotask(() => {
				el.selectionStart = el.selectionEnd = start + 1;
			});
			return;
		}
		if (ev.key === 'Enter') {
			const start = el.selectionStart;
			const end = el.selectionEnd;
			const lineStart = activeValue.lastIndexOf('\n', start - 1) + 1;
			const currentLine = activeValue.slice(lineStart, start);
			const indentMatch = currentLine.match(/^[ \t]+/);
			if (indentMatch?.[0]) {
				ev.preventDefault();
				const indent = indentMatch[0];
				const next = `${activeValue.slice(0, start)}\n${indent}${activeValue.slice(end)}`;
				updateValue(next);
				queueMicrotask(() => {
					el.selectionStart = el.selectionEnd = start + 1 + indent.length;
				});
			}
		}
	}, [activeValue, updateValue]);

	const handleSaveClick = useCallback(() => {
		onChange(draft);
		onSave?.(draft);
	}, [draft, onChange, onSave]);

	return h('div', { className: cx(styles.codeEditorRoot, className), style },
		label != null && h('div', { id: `${textareaId}-label`, className: styles.slotLabel }, label),
		h('textarea', {
			id: textareaId,
			'aria-labelledby': label != null ? `${textareaId}-label` : undefined,
			className: styles.codeEditorTextarea,
			value: activeValue,
			rows,
			disabled,
			placeholder,
			spellCheck: false,
			'data-lang': lang,
			onChange: handleChange,
			onKeyDown: handleKeyDown,
		}),
		caption != null && h('div', {
			className: styles.slotCaption,
			'data-pakki-caption': 'true',
		}, keepCaption ? h('span', { 'data-pakki-keep-caption': 'true' }, caption) : caption),
		dirty && h('div', { className: styles.codeEditorActions },
			h(PakkiButton, {
				primary: true,
				onClick: handleSaveClick,
			}, h('i', { className: 'ti ti-check', 'aria-hidden': true }), ' ', pakkiI18n.ts.save),
		),
	);
}

type ActiveGroupDrag<T> = {
	listId: string;
	group: string;
	item: T;
	removeFromSource: () => void;
};

let activeGroupDrag: ActiveGroupDrag<unknown> | null = null;

export type PakkiDraggableListProps<T extends { id: string }> = {
	items: readonly T[];
	onChange: (next: T[]) => void;
	direction?: 'vertical' | 'horizontal';
	withGaps?: boolean;
	manualDragStart?: boolean;
	group?: string;
	renderItem: (
		item: T,
		helpers: {
			index: number;
			dragStartProps: {
				draggable: boolean;
				onDragStart: (ev: DragEvent<HTMLElement>) => void;
			};
		},
	) => ReactNode;
	footer?: ReactNode;
	className?: string;
	style?: CSSProperties;
};

export function PakkiDraggableList<T extends { id: string }>({
	items,
	onChange,
	direction = 'vertical',
	withGaps = false,
	manualDragStart = false,
	group,
	renderItem,
	footer,
	className,
	style,
}: PakkiDraggableListProps<T>) {
	const listId = useId();
	const [draggingId, setDraggingId] = useState<string | null>(null);
	const [overId, setOverId] = useState<string | null>(null);

	const reorderWithin = useCallback((sourceId: string, targetId: string) => {
		const fromIndex = items.findIndex((item) => item.id === sourceId);
		const toIndex = items.findIndex((item) => item.id === targetId);
		if (fromIndex < 0 || toIndex < 0 || fromIndex === toIndex) return;
		const next = items.slice();
		const [moved] = next.splice(fromIndex, 1);
		if (moved) {
			next.splice(toIndex, 0, moved);
			onChange(next);
		}
	}, [items, onChange]);

	const startDrag = useCallback((item: T, ev: DragEvent<HTMLElement>) => {
		setDraggingId(item.id);
		if (ev.dataTransfer) {
			ev.dataTransfer.effectAllowed = 'move';
			try {
				ev.dataTransfer.setData('text/plain', item.id);
			} catch {
			}
		}
		if (group) {
			activeGroupDrag = {
				listId,
				group,
				item,
				removeFromSource: () => {
					onChange(items.filter((entry) => entry.id !== item.id));
				},
			};
		}
	}, [group, items, listId, onChange]);

	const handleContainerDrop = useCallback((ev: DragEvent<HTMLDivElement>) => {
		ev.preventDefault();
		setOverId(null);
		setDraggingId(null);
		if (!group || !activeGroupDrag || activeGroupDrag.group !== group || activeGroupDrag.listId === listId) {
			activeGroupDrag = null;
			return;
		}
		const incoming = activeGroupDrag.item as T;
		if (!items.some((entry) => entry.id === incoming.id)) {
			activeGroupDrag.removeFromSource();
			onChange([...items, incoming]);
		}
		activeGroupDrag = null;
	}, [group, items, listId, onChange]);

	return h('div', {
		className: cx(
			styles.draggableList,
			direction === 'horizontal' && styles.draggableListHorizontal,
			withGaps && styles.draggableListGaps,
			className,
		),
		style,
		onDragOver: (ev: DragEvent<HTMLDivElement>) => {
			if (group && activeGroupDrag && activeGroupDrag.group === group) {
				ev.preventDefault();
			}
		},
		onDrop: handleContainerDrop,
	},
	...items.map((item, index) => {
		const dragStartProps = {
			draggable: true,
			onDragStart: (ev: DragEvent<HTMLElement>) => startDrag(item, ev),
		};

		return h('div', {
			key: item.id,
			draggable: !manualDragStart,
			className: cx(
				styles.draggableItem,
				draggingId === item.id && styles.draggableItemDragging,
				overId === item.id && styles.draggableItemDropTarget,
			),
			onDragStart: manualDragStart ? undefined : (ev: DragEvent<HTMLDivElement>) => startDrag(item, ev),
			onDragEnd: () => {
				setDraggingId(null);
				setOverId(null);
				activeGroupDrag = null;
			},
			onDragOver: (ev: DragEvent<HTMLDivElement>) => {
				ev.preventDefault();
				if (overId !== item.id) {
					setOverId(item.id);
				}
			},
			onDrop: (ev: DragEvent<HTMLDivElement>) => {
				ev.preventDefault();
				ev.stopPropagation();
				setOverId(null);
				if (group && activeGroupDrag && activeGroupDrag.group === group && activeGroupDrag.listId !== listId) {
					const incoming = activeGroupDrag.item as T;
					if (!items.some((entry) => entry.id === incoming.id)) {
						activeGroupDrag.removeFromSource();
						const targetIndex = items.findIndex((entry) => entry.id === item.id);
						const next = items.slice();
						next.splice(targetIndex >= 0 ? targetIndex : next.length, 0, incoming);
						onChange(next);
					}
					activeGroupDrag = null;
					return;
				}
				const sourceId = draggingId ?? ev.dataTransfer?.getData('text/plain');
				if (sourceId) {
					reorderWithin(sourceId, item.id);
				}
				setDraggingId(null);
			},
		}, renderItem(item, { index, dragStartProps }));
	}),
	footer,
	);
}

export type PakkiPreferenceContainerProps = {
	prefKey: string;
	children?: ReactNode;
	className?: string;
	style?: CSSProperties;
};

export function PakkiPreferenceContainer({
	prefKey,
	children,
	className,
	style,
}: PakkiPreferenceContainerProps) {
	const bridge = useOptionalPakkiSettingsBridge();
	const meta = usePakkiPrefMeta(prefKey);
	const locked = isPakkiLockedPrefKey(prefKey) || Boolean(bridge?.prefs.isLocked(prefKey));

	const handleButtonClick = useCallback((ev: ReactMouseEvent<HTMLButtonElement>) => {
		if (locked || !bridge) return;
		bridge.prefs.openPerPrefMenu(prefKey, ev.currentTarget, false);
	}, [bridge, locked, prefKey]);

	const handleContextMenu = useCallback((ev: ReactMouseEvent<HTMLDivElement>) => {
		if (locked || !bridge) return;
		ev.preventDefault();
		ev.stopPropagation();
		bridge.prefs.openPerPrefMenu(prefKey, { pageX: ev.pageX, pageY: ev.pageY }, true);
	}, [bridge, locked, prefKey]);

	if (locked) {
		return h('div', { className, style }, children);
	}

	return h('div', {
		className: cx(styles.prefContainerRoot, className),
		style,
		'data-pakki-pref-container': prefKey,
		onContextMenu: handleContextMenu,
	},
	h('div', { className: styles.prefContainerBody }, children),
	bridge && h('div', { className: styles.prefContainerMenu },
		meta.isSyncEnabled && h('i', { className: cx('ti ti-cloud-cog', styles.prefContainerBadge), 'aria-hidden': true }),
		meta.isAccountOverrided && h('i', { className: cx('ti ti-user-cog', styles.prefContainerBadge), 'aria-hidden': true }),
		h('button', {
			type: 'button',
			className: cx('_button', styles.prefContainerDotsBtn),
			'aria-label': pakkiI18n.ts.options,
			onClick: handleButtonClick,
		}, h('i', { className: 'ti ti-dots', 'aria-hidden': true })),
	),
	);
}
