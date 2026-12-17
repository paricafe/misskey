/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { pakkiApi } from '../../core/api-client.js';
import { useOptionalPakkiBridge, useOptionalPakkiSnapshot } from '../../core/host-context.js';
import { pakkiI18n } from '../../core/runtime.js';
import {
	pakkiAlert,
	pakkiApiWithDialog,
	pakkiConfirm,
	pakkiPopupMenu,
} from '../../overlays/PakkiOverlayHost.js';
import { h } from '../../shell/h.js';
import { PakkiButton } from '../../ui/PakkiButton.js';
import { PakkiCodeEditor } from '../../ui/PakkiFormPrimitives.js';
import { PakkiInput } from '../../ui/PakkiInput.js';
import { PakkiLoading } from '../../ui/PakkiLoading.js';
import { PakkiPageWithHeader } from '../../ui/PakkiPageWithHeader.js';
import { PakkiSelect } from '../../ui/PakkiSelect.js';
import { PakkiTextarea } from '../../ui/PakkiTextarea.js';
import { PakkiResult } from '../shared/PakkiResult.js';
import { usePakkiPageMetadata } from '../shared/route-url.js';
import styles from './pakki-play.module.scss';
import type * as Misskey from 'misskey-js';
import type { MouseEvent as ReactMouseEvent } from 'react';

export type PakkiPlayEditPageProps = {
	flashId?: string;
};

function createPlayPresets(aiScriptVersion: string) {
	const presetDefault = `/// @ ${aiScriptVersion}

var name = ""

Ui:render([
\tUi:C:textInput({
\t\tlabel: "Your name"
\t\tonInput: @(v) { name = v }
\t})
\tUi:C:button({
\t\ttext: "Hello"
\t\tonClick: @() {
\t\t\tMk:dialog(null, \`Hello, {name}!\`)
\t\t}
\t})
])
`;

	const presetOmikuji = `/// @ ${aiScriptVersion}
// ユーザーごとに日替わりのおみくじのプリセット

let choices = [
\t"ｷﾞｶﾞ吉"
\t"大吉"
\t"吉"
\t"中吉"
\t"小吉"
\t"末吉"
\t"凶"
\t"大凶"
]

let random = Math:gen_rng(\`{THIS_ID}{USER_ID}{Date:year()}{Date:month()}{Date:day()}\`)
let chosen = choices[random(0, (choices.len - 1))]
let result = \`今日のあなたの運勢は **{chosen}** です。\`

Ui:render([
\tUi:C:container({
\t\talign: 'center'
\t\tchildren: [
\t\t\tUi:C:mfm({ text: result })
\t\t\tUi:C:postFormButton({
\t\t\t\ttext: "投稿する"
\t\t\t\trounded: true
\t\t\t\tprimary: true
\t\t\t\tform: {
\t\t\t\t\ttext: \`{result}{Str:lf}{THIS_URL}\`
\t\t\t\t}
\t\t\t})
\t\t]
\t})
])
`;

	const presetShuffle = `/// @ ${aiScriptVersion}
// 巻き戻し可能な文字シャッフルのプリセット

let string = "ペペロンチーノ"
let length = string.len
var results = []
var cursor = 0

@main() {
\tif (cursor != 0) {
\t\tresults = results.slice(0, (cursor + 1))
\t\tcursor = 0
\t}

\tlet chars = []
\tfor (let i, length) {
\t\tlet r = Math:rnd(0, (length - 1))
\t\tchars.push(string.pick(r))
\t}
\tlet result = chars.join("")
\tresults.push(result)
\trender(result)
}

@back() {
\tcursor = cursor + 1
\tlet result = results[results.len - (cursor + 1)]
\trender(result)
}

@forward() {
\tcursor = cursor - 1
\tlet result = results[results.len - (cursor + 1)]
\trender(result)
}

@render(result) {
\tUi:render([
\t\tUi:C:container({
\t\t\talign: 'center'
\t\t\tchildren: [
\t\t\t\tUi:C:mfm({ text: result })
\t\t\t\tUi:C:buttons({
\t\t\t\t\tbuttons: [{
\t\t\t\t\t\ttext: "←"
\t\t\t\t\t\tdisabled: !(results.len > 1 && (results.len - cursor) > 1)
\t\t\t\t\t\tonClick: back
\t\t\t\t\t}, {
\t\t\t\t\t\ttext: "→"
\t\t\t\t\t\tdisabled: !(results.len > 1 && cursor > 0)
\t\t\t\t\t\tonClick: forward
\t\t\t\t\t}, {
\t\t\t\t\t\ttext: "引き直す"
\t\t\t\t\t\tonClick: main
\t\t\t\t\t}]
\t\t\t\t})
\t\t\t\tUi:C:postFormButton({
\t\t\t\t\ttext: "投稿する"
\t\t\t\t\trounded: true
\t\t\t\t\tprimary: true
\t\t\t\t\tform: {
\t\t\t\t\t\ttext: \`{result}{Str:lf}{THIS_URL}\`
\t\t\t\t\t}
\t\t\t\t})
\t\t\t]
\t\t})
\t])
}

main()
`;

	const presetQuiz = `/// @ ${aiScriptVersion}
let title = '地理クイズ'

let qas = [{
\tq: 'オーストラリアの首都は？'
\tchoices: ['シドニー', 'キャンベラ', 'メルボルン']
\ta: 'キャンベラ'
\taDescription: '最大の都市はシドニーですが首都はキャンベラです。'
}, {
\tq: '国土面積2番目の国は？'
\tchoices: ['カナダ', 'アメリカ', '中国']
\ta: 'カナダ'
\taDescription: '大きい順にロシア、カナダ、アメリカ、中国です。'
}, {
\tq: '二重内陸国ではないのは？'
\tchoices: ['リヒテンシュタイン', 'ウズベキスタン', 'レソト']
\ta: 'レソト'
\taDescription: 'レソトは(一重)内陸国です。'
}, {
\tq: '閘門がない運河は？'
\tchoices: ['キール運河', 'スエズ運河', 'パナマ運河']
\ta: 'スエズ運河'
\taDescription: 'スエズ運河は高低差がないので閘門はありません。'
}]

let qaEls = [Ui:C:container({
\talign: 'center'
\tchildren: [
\t\tUi:C:text({
\t\t\tsize: 1.5
\t\t\tbold: true
\t\t\ttext: title
\t\t})
\t]
})]

var qn = 0
each (let qa, qas) {
\tqn += 1
\tqa.id = Util:uuid()
\tqaEls.push(Ui:C:container({
\t\talign: 'center'
\t\tbgColor: '#000'
\t\tfgColor: '#fff'
\t\tpadding: 16
\t\trounded: true
\t\tchildren: [
\t\t\tUi:C:text({
\t\t\t\ttext: \`Q{qn} {qa.q}\`
\t\t\t})
\t\t\tUi:C:select({
\t\t\t\titems: qa.choices.map(@(c) {{ text: c, value: c }})
\t\t\t\tonChange: @(v) { qa.userAnswer = v }
\t\t\t})
\t\t\tUi:C:container({
\t\t\t\tchildren: []
\t\t\t}, \`{qa.id}:a\`)
\t\t]
\t}, qa.id))
}

@finish() {
\tvar score = 0

\teach (let qa, qas) {
\t\tlet correct = qa.userAnswer == qa.a
\t\tif (correct) score += 1
\t\tlet el = Ui:get(\`{qa.id}:a\`)
\t\tel.update({
\t\t\tchildren: [
\t\t\t\tUi:C:text({
\t\t\t\t\tsize: 1.2
\t\t\t\t\tbold: true
\t\t\t\t\tcolor: if (correct) '#f00' else '#00f'
\t\t\t\t\ttext: if (correct) '🎉正解' else '不正解'
\t\t\t\t})
\t\t\t\tUi:C:text({
\t\t\t\t\ttext: qa.aDescription
\t\t\t\t})
\t\t\t]
\t\t})
\t}

\tlet result = \`{title}の結果は{qas.len}問中{score}問正解でした。\`
\tUi:get('footer').update({
\t\tchildren: [
\t\t\tUi:C:postFormButton({
\t\t\t\ttext: '結果を共有'
\t\t\t\trounded: true
\t\t\t\tprimary: true
\t\t\t\tform: {
\t\t\t\t\ttext: \`{result}{Str:lf}{THIS_URL}\`
\t\t\t\t}
\t\t\t})
\t\t]
\t})
}

qaEls.push(Ui:C:container({
\talign: 'center'
\tchildren: [
\t\tUi:C:button({
\t\t\ttext: '答え合わせ'
\t\t\tprimary: true
\t\t\trounded: true
\t\t\tonClick: finish
\t\t})
\t]
}, 'footer'))

Ui:render(qaEls)
`;

	const presetTimeline = `/// @ ${aiScriptVersion}
// APIリクエストを行いローカルタイムラインを表示するプリセット

@fetch() {
\tUi:render([
\t\tUi:C:container({
\t\t\talign: 'center'
\t\t\tchildren: [
\t\t\t\tUi:C:text({ text: "読み込み中..." })
\t\t\t]
\t\t})
\t])

\tlet notes = Mk:api("notes/local-timeline", {})
\tlet noteEls = []
\teach (let note, notes) {
\t\tlet userName = if Core:type(note.user.name) == "str" note.user.name else note.user.username
\t\tlet noteText = if Core:type(note.text) == "str" note.text else "（リノートもしくはメディア・投票のみのノート）"

\t\tlet el = Ui:C:container({
\t\t\tbgColor: "#444"
\t\t\tfgColor: "#fff"
\t\t\tpadding: 10
\t\t\trounded: true
\t\t\tchildren: [
\t\t\t\tUi:C:mfm({
\t\t\t\t\ttext: userName
\t\t\t\t\tbold: true
\t\t\t\t})
\t\t\t\tUi:C:mfm({
\t\t\t\t\ttext: noteText
\t\t\t\t})
\t\t\t]
\t\t})
\t\tnoteEls.push(el)
\t}

\tUi:render([
\t\tUi:C:text({ text: "ローカル タイムライン" })
\t\tUi:C:button({
\t\t\ttext: "更新"
\t\t\tonClick: @() {
\t\t\t\tfetch()
\t\t\t}
\t\t})
\t\tUi:C:container({
\t\t\tchildren: noteEls
\t\t})
\t])
}

fetch()
`;

	return {
		presetDefault,
		presetOmikuji,
		presetShuffle,
		presetQuiz,
		presetTimeline,
	};
}

export function PakkiPlayEditPage({ flashId }: PakkiPlayEditPageProps) {
	const bridge = useOptionalPakkiBridge();
	const snapshot = useOptionalPakkiSnapshot();
	const aiScriptVersion = snapshot?.aiscriptVersion ?? '0.19.0';
	const presets = useMemo(() => createPlayPresets(aiScriptVersion), [aiScriptVersion]);

	const [loading, setLoading] = useState(Boolean(flashId));
	const [error, setError] = useState<unknown>(null);
	const [loadedFlash, setLoadedFlash] = useState<Misskey.entities.Flash | null>(null);
	const [saving, setSaving] = useState(false);
	const savingRef = useRef(false);
	const [title, setTitle] = useState('New Play');
	const [summary, setSummary] = useState('');
	const [visibility, setVisibility] = useState<'public' | 'private'>('public');
	const [script, setScript] = useState(presets.presetDefault);

	const loadFlash = useCallback(async () => {
		if (!flashId) {
			setLoadedFlash(null);
			setLoading(false);
			return;
		}
		setLoading(true);
		setError(null);
		try {
			const res = await pakkiApi<Misskey.entities.Flash>('flash/show', { flashId });
			setLoadedFlash(res);
			setTitle(res.title);
			setSummary(res.summary ?? '');
			setVisibility(res.visibility);
			setScript(res.script);
		} catch (err) {
			setError(err);
		} finally {
			setLoading(false);
		}
	}, [flashId]);

	useEffect(() => {
		void loadFlash();
	}, [loadFlash]);

	const metadata = useMemo(() => ({
		title: loadedFlash ? `${pakkiI18n.ts._play.edit}: ${loadedFlash.title}` : pakkiI18n.ts._play.new,
		icon: 'ti ti-pencil',
	}), [loadedFlash]);
	usePakkiPageMetadata(metadata);

	const handleSelectPreset = (ev: ReactMouseEvent<HTMLElement>) => {
		void pakkiPopupMenu([{
			text: pakkiI18n.ts._pakki.playPresetOmikuji,
			action: () => setScript(presets.presetOmikuji),
		}, {
			text: pakkiI18n.ts.shuffle,
			action: () => setScript(presets.presetShuffle),
		}, {
			text: pakkiI18n.ts._pakki.playPresetQuiz,
			action: () => setScript(presets.presetQuiz),
		}, {
			text: pakkiI18n.ts._pakki.playPresetTimelineViewer,
			action: () => setScript(presets.presetTimeline),
		}], ev.currentTarget);
	};

	const handleSave = async () => {
		if (savingRef.current) return;
		savingRef.current = true;
		setSaving(true);
		try {
			const flashPermissions = (loadedFlash as (Misskey.entities.Flash & { permissions?: string[] }) | null)?.permissions;
			const payload = {
				title,
				summary,
				permissions: Array.isArray(flashPermissions) ? [...flashPermissions] : ([] as string[]),
				script,
				visibility,
			};
			if (loadedFlash) {
				await pakkiApiWithDialog('flash/update', {
					flashId: loadedFlash.id,
					...payload,
				});
			} else {
				const created = await pakkiApiWithDialog<Misskey.entities.Flash>('flash/create', payload);
				setLoadedFlash(created);
				bridge?.actions.navigate(`/play/${created.id}/edit`);
			}
		} finally {
			savingRef.current = false;
			setSaving(false);
		}
	};

	const handleShow = () => {
		if (!loadedFlash) {
			void pakkiAlert({ text: pakkiI18n.ts._pakki.pleaseSaveFirst });
			return;
		}
		if (bridge?.actions.openPageWindow) {
			bridge.actions.openPageWindow(`/play/${loadedFlash.id}`);
		} else {
			bridge?.actions.navigate(`/play/${loadedFlash.id}`);
		}
	};

	const handleDelete = async () => {
		if (!loadedFlash) return;
		const { canceled } = await pakkiConfirm({
			type: 'warning',
			text: pakkiI18n.tsx.deleteAreYouSure({ x: loadedFlash.title }),
		});
		if (canceled) return;
		await pakkiApiWithDialog('flash/delete', { flashId: loadedFlash.id });
		bridge?.actions.navigate('/play');
	};

	const footer = (!loading && error == null)
		? h('div', { className: styles.footer },
			h('div', { className: styles.footerInner },
				h(PakkiButton, {
					primary: true,
					disabled: saving,
					wait: saving,
					onClick: () => { void handleSave(); },
				}, h('i', { className: 'ti ti-check', 'aria-hidden': true }), ' ', pakkiI18n.ts.save),
				h(PakkiButton, {
					onClick: handleShow,
				}, h('i', { className: 'ti ti-eye', 'aria-hidden': true }), ' ', pakkiI18n.ts.show),
				loadedFlash && h(PakkiButton, {
					danger: true,
					onClick: () => { void handleDelete(); },
				}, h('i', { className: 'ti ti-trash', 'aria-hidden': true }), ' ', pakkiI18n.ts.delete),
			),
		)
		: undefined;

	return h(PakkiPageWithHeader, {
		metadata,
		footer,
	},
	h('div', { className: styles.editSpacer, 'data-pakki-page': 'play-edit' },
		loading
			? h(PakkiLoading)
			: error != null
				? h(PakkiResult, { type: 'error' },
					h(PakkiButton, { onClick: () => { void loadFlash(); } }, pakkiI18n.ts.reload),
				)
				: h('div', { className: styles.editForm },
					h(PakkiInput, {
						value: title,
						onChange: (next) => setTitle(String(next)),
						label: pakkiI18n.ts._play.title,
					}),
					h(PakkiSelect, {
						value: visibility,
						onChange: (next) => {
							if (next === 'public' || next === 'private') setVisibility(next);
						},
						label: pakkiI18n.ts.visibility,
						caption: pakkiI18n.ts._play.visibilityDescription,
						items: [
							{ value: 'public', label: pakkiI18n.ts.public },
							{ value: 'private', label: pakkiI18n.ts.private },
						],
					}),
					h(PakkiTextarea, {
						value: summary,
						onChange: setSummary,
						label: pakkiI18n.ts._play.summary,
					}),
					h(PakkiButton, {
						primary: true,
						onClick: handleSelectPreset,
					}, pakkiI18n.ts.selectFromPresets, ' ', h('i', { className: 'ti ti-chevron-down', 'aria-hidden': true })),
					h(PakkiCodeEditor, {
						value: script,
						onChange: setScript,
						lang: 'is',
						label: pakkiI18n.ts._play.script,
					}),
				),
	),
	);
}
