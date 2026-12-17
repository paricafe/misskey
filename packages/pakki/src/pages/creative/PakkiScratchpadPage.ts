/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useOptionalPakkiBridge } from '../../core/host-context.js';
import { pakkiI18n } from '../../core/runtime.js';
import { cx, h } from '../../shell/h.js';
import { PakkiButton } from '../../ui/PakkiButton.js';
import { PakkiFolder } from '../../ui/PakkiFolder.js';
import { PakkiCodeEditor } from '../../ui/PakkiFormPrimitives.js';
import { PakkiInfo } from '../../ui/PakkiInfo.js';
import { PakkiPageWithHeader } from '../../ui/PakkiPageWithHeader.js';
import { PakkiAsUi } from '../shared/PakkiAsUi.js';
import { usePakkiPageMetadata } from '../shared/route-url.js';
import styles from './pakki-creative.module.scss';
import type {
	PakkiAsUiRoot,
	PakkiScratchpadInspectorItem,
	PakkiScratchpadLog,
	PakkiScratchpadSession,
} from '../../core/types.js';

const DEFAULT_SCRATCHPAD_CODE = '/// @ 0.19.0\n<: "Hello world!"';

export function PakkiScratchpadPage() {
	const bridge = useOptionalPakkiBridge();
	const [code, setCode] = useState(DEFAULT_SCRATCHPAD_CODE);
	const [uiRoot, setUiRoot] = useState<PakkiAsUiRoot | null>(null);
	const [uiVersion, setUiVersion] = useState(0);
	const [logs, setLogs] = useState<readonly PakkiScratchpadLog[]>([]);
	const [inspectorItems, setInspectorItems] = useState<readonly PakkiScratchpadInspectorItem[]>([]);

	const sessionRef = useRef<PakkiScratchpadSession | null>(null);
	const unsubRef = useRef<(() => void) | null>(null);

	const abortSession = useCallback(() => {
		unsubRef.current?.();
		unsubRef.current = null;
		sessionRef.current?.abort();
		sessionRef.current = null;
	}, []);

	useEffect(() => () => {
		abortSession();
	}, [abortSession]);

	const handleRun = useCallback(() => {
		abortSession();
		setUiRoot(null);
		setUiVersion(0);
		setLogs([]);
		setInspectorItems([]);
		const runner = bridge?.actions.runScratchpadSession;
		if (!runner) return;
		const session = runner(code);
		sessionRef.current = session;
		unsubRef.current = session.subscribe(() => {
			const snap = session.getSnapshot();
			setUiRoot(snap.root);
			setUiVersion(snap.version);
			setLogs(snap.logs);
			setInspectorItems(snap.inspectorItems);
		});
		const initial = session.getSnapshot();
		setUiRoot(initial.root);
		setUiVersion(initial.version);
		setLogs(initial.logs);
		setInspectorItems(initial.inspectorItems);
	}, [abortSession, bridge, code]);

	const metadata = useMemo(() => ({
		title: pakkiI18n.ts.scratchpad,
		icon: 'ti ti-terminal-2',
	}), []);
	usePakkiPageMetadata(metadata);

	return h(PakkiPageWithHeader, { metadata },
		h('div', { className: styles.spacer, 'data-pakki-page': 'scratchpad' },
			h('div', { className: styles.stack },
				h(PakkiInfo, null, pakkiI18n.ts.scratchpadDescription),
				h(PakkiCodeEditor, {
					value: code,
					onChange: setCode,
					onSave: handleRun,
					lang: 'aiscript',
					label: pakkiI18n.ts.scratchpad,
				}),
				h('div', { className: styles.buttonsRow },
					h(PakkiButton, {
						primary: true,
						onClick: handleRun,
					}, h('i', { className: 'ti ti-player-play', 'aria-hidden': true }), ' ', pakkiI18n.ts.start),
				),
				h(PakkiFolder, { defaultOpen: true, label: pakkiI18n.ts.output },
					h('div', { className: styles.smallStack },
						uiRoot != null && h('div', { 'data-as-ui-version': uiVersion },
							h(PakkiAsUi, { component: uiRoot }),
						),
						h('div', { className: styles.logList },
							logs.map((entry) => h('div', {
								key: entry.id,
								className: cx(
									styles.logEntry,
									entry.type === 'end' && styles.logEnd,
									entry.type === 'error' && styles.logError,
								),
							}, entry.text)),
						),
					),
				),
				h(PakkiFolder, { defaultOpen: false, label: pakkiI18n.ts.uiInspector },
					h('div', { className: styles.smallStack },
						h(PakkiInfo, null, pakkiI18n.ts.uiInspectorDescription),
						inspectorItems.map((item) => h('div', { key: item.id, className: styles.inspectorItem },
							h('div', { className: styles.inspectorHeader },
								h('span', null, item.type),
								h('span', null, `(${item.id})`),
								h('span', { className: styles.inspectorBadge }, item.shown ? pakkiI18n.ts._pakki.stateShown : pakkiI18n.ts._pakki.stateHidden),
							),
							h('pre', { className: styles.inspectorProps }, item.propsJson),
						)),
					),
				),
			),
		),
	);
}
