/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useMemo, useState } from 'react';
import { useOptionalPakkiBridge, useOptionalPakkiSnapshot } from '../../core/host-context.js';
import { pakkiAlert, pakkiPopupMenu } from '../../overlays/PakkiOverlayHost.js';
import { PakkiSystemIcon } from '../../overlays/PakkiSystemIcon.js';
import { h } from '../../shell/h.js';
import { PakkiButton } from '../../ui/PakkiButton.js';
import { PakkiFolder } from '../../ui/PakkiFolder.js';
import { PakkiKeyValue } from '../../ui/PakkiFormPrimitives.js';
import { PakkiPageWithHeader } from '../../ui/PakkiPageWithHeader.js';
import { PakkiSelect } from '../../ui/PakkiSelect.js';
import { PakkiResult, usePakkiPageMetadata } from '../shared/index.js';
import styles from './pakki-creative.module.scss';
import type { PakkiResultType } from '../shared/index.js';
import type { PakkiSystemIconType } from '../../overlays/PakkiSystemIcon.js';
import type { PakkiMenuItemInput } from '../../overlays/PakkiMenu.js';
import type { MouseEvent as ReactMouseEvent } from 'react';

export function PakkiDebugPage() {
	const bridge = useOptionalPakkiBridge();
	const snapshot = useOptionalPakkiSnapshot();
	const [resultType, setResultType] = useState<PakkiResultType>('empty');
	const [iconType, setIconType] = useState<PakkiSystemIconType>('info');

	const metadata = useMemo(() => ({
		title: 'DEBUG ROOM',
		icon: 'ti ti-help-circle',
	}), []);
	usePakkiPageMetadata(metadata);

	const openConeMenu = (
		ev: ReactMouseEvent<HTMLElement>,
		enablePredictionCone: boolean,
		showPredictionCone: boolean,
	) => {
		const items: PakkiMenuItemInput[] = [{
			type: 'parent',
			text: 'XXXXXXXXXXXXXXXXXXXXXXXXXXXXXXX',
			children: [
				{ text: 'Option', action: () => {} },
				{ text: 'Option', action: () => {} },
				{ text: 'Option', action: () => {} },
			],
		}, {
			type: 'parent',
			text: 'XXXXXXXXXXXXXXXXXXXXXXXXXXXXXXX',
			children: [
				{ text: 'Option', action: () => {} },
				{ text: 'Option', action: () => {} },
				{
					type: 'parent',
					text: 'XXXXXXXXXXXXXXXXXXXXXXXXXXXXXXX',
					children: [
						{ text: 'Option', action: () => {} },
						{ text: 'Option', action: () => {} },
						{ text: 'Option', action: () => {} },
					],
				},
				{ text: 'Option', action: () => {} },
			],
		}, {
			text: 'Leaf Action',
			action: () => {},
		}];

		void pakkiPopupMenu(items, ev.currentTarget, {
			debugDisablePredictionCone: !enablePredictionCone,
			debugShowPredictionCone: showPredictionCone,
		});
	};

	return h(PakkiPageWithHeader, { metadata },
		h('div', { className: styles.narrowSpacer, 'data-pakki-page': 'debug' },
			h('div', { className: styles.stack },
				h(PakkiFolder, { defaultOpen: true, label: 'Icons' },
					h('div', { className: styles.smallStack },
						h(PakkiResult, { type: resultType }),
						h(PakkiSelect, {
							value: resultType,
							onChange: (next) => {
								if (next === 'empty' || next === 'notFound' || next === 'error') {
									setResultType(next);
								}
							},
							items: [
								{ value: 'empty', label: 'empty' },
								{ value: 'notFound', label: 'notFound' },
								{ value: 'error', label: 'error' },
							],
						}),
						h(PakkiSystemIcon, { type: iconType, className: styles.debugSystemIcon }),
						h(PakkiSelect, {
							value: iconType,
							onChange: (next) => {
								if (
									next === 'info'
									|| next === 'question'
									|| next === 'success'
									|| next === 'warn'
									|| next === 'error'
									|| next === 'waiting'
								) {
									setIconType(next);
								}
							},
							items: [
								{ value: 'info', label: 'info' },
								{ value: 'question', label: 'question' },
								{ value: 'success', label: 'success' },
								{ value: 'warn', label: 'warn' },
								{ value: 'error', label: 'error' },
								{ value: 'waiting', label: 'waiting' },
							],
						}),
						h('div', { className: styles.buttonsRow },
							h(PakkiButton, {
								onClick: () => { void pakkiAlert({ type: 'error', title: 'Error', text: 'error' }); },
							}, 'Error'),
							h(PakkiButton, {
								onClick: () => { void pakkiAlert({ type: 'warning', title: 'Warning', text: 'warning' }); },
							}, 'Warning'),
							h(PakkiButton, {
								onClick: () => { void pakkiAlert({ type: 'info', title: 'Info', text: 'info' }); },
							}, 'Info'),
							h(PakkiButton, {
								onClick: () => { void pakkiAlert({ type: 'success', title: 'Success', text: 'success' }); },
							}, 'Success'),
							h(PakkiButton, {
								onClick: () => { void pakkiAlert({ type: 'question', title: 'Question', text: 'question' }); },
							}, 'Question'),
						),
					),
				),
				h(PakkiFolder, { defaultOpen: true, label: 'Nested menu guard (a.k.a "prediction cone")' },
					h('div', { className: styles.buttonsRow },
						h(PakkiButton, {
							onClick: (ev) => openConeMenu(ev, false, false),
						}, 'select without guard'),
						h(PakkiButton, {
							onClick: (ev) => openConeMenu(ev, true, false),
						}, 'select with guard'),
						h(PakkiButton, {
							onClick: (ev) => openConeMenu(ev, true, true),
						}, 'select with guard (visualize)'),
					),
				),
				h(PakkiFolder, { defaultOpen: false, label: 'Runtime diagnostics' },
					h('div', { className: styles.smallStack },
						h(PakkiKeyValue, { keyLabel: 'Viewport', value: snapshot?.viewport ?? 'desktop' }),
						h(PakkiKeyValue, { keyLabel: 'Theme', value: snapshot?.darkMode ? 'dark' : 'light' }),
						h(PakkiKeyValue, { keyLabel: 'Contrast', value: snapshot?.pakkiContrast ?? 'medium' }),
						h(PakkiKeyValue, { keyLabel: 'AiScript', value: snapshot?.aiscriptVersion ?? 'unknown' }),
						h('div', { className: styles.buttonsRow },
							h(PakkiButton, {
								onClick: () => bridge?.actions.triggerConfetti?.({ duration: 2000 }),
							}, 'Confetti'),
						),
					),
				),
			),
		),
	);
}
