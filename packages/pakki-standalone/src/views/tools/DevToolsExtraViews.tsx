/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useEffect, useState, type ReactElement } from 'react';
import { Interpreter, Parser, values } from '@syuilo/aiscript';
import JSON5 from 'json5';
import s from './tools.module.scss';
import { pakkiApi } from '@/core/api.js';
import { i18n } from '@/core/i18n.js';
import { pk } from '@/core/pakki-copy.js';
import { updateDocumentTitle } from '@/core/router.js';
import { pakkiStorage } from '@/core/storage.js';
import { useSession } from '@/core/session.js';
import { pakkiFrameLoop } from '@/motion/frame-loop.js';
import { Button, CodeEditor, Input, SectionCard, Switch } from '@/ui/index.js';
import { PageWithHeader } from '@/views/PageWithHeader.js';

function formatAiValue(val: values.Value): string {
	if (val.type === 'str') return val.value;
	if (val.type === 'num' || val.type === 'bool') return String(val.value);
	if (val.type === 'null') return 'null';
	if (val.type === 'arr') return `[${val.value.map(formatAiValue).join(', ')}]`;
	if (val.type === 'obj') {
		const entries = Array.from(val.value.entries()).map(([k, v]) => `${k}: ${formatAiValue(v)}`);
		return `{ ${entries.join(', ')} }`;
	}
	if (val.type === 'error') return `Error(${val.value})`;
	return `<${val.type}>`;
}

export function ApiConsoleView(): ReactElement {
	const { account } = useSession();
	const [endpoint, setEndpoint] = useState('meta');
	const [endpoints, setEndpoints] = useState<string[]>([]);
	const [paramsSource, setParamsSource] = useState('{\n  detail: false,\n}');
	const [withCredential, setWithCredential] = useState(true);
	const [running, setRunning] = useState(false);
	const [elapsedMs, setElapsedMs] = useState<number | null>(null);
	const [responseText, setResponseText] = useState('');
	const [hasError, setHasError] = useState(false);

	useEffect(() => {
		updateDocumentTitle(pk('API 控制台', 'API Console', 'API コンソール'));
		pakkiApi<string[]>('endpoints', {}, null)
			.then((list) => setEndpoints(list))
			.catch(() => {});
	}, []);

	async function sendRequest(): Promise<void> {
		if (!endpoint.trim()) return;
		setRunning(true);
		setHasError(false);
		const started = window.performance.now();
		try {
			const parsed = paramsSource.trim() ? JSON5.parse(paramsSource) as Record<string, unknown> : {};
			const res = await pakkiApi(
				endpoint.trim(),
				parsed,
				withCredential && account?.token ? account.token : null,
			);
			setElapsedMs(Math.round(window.performance.now() - started));
			setResponseText(JSON.stringify(res ?? null, null, 2));
		} catch (err) {
			setElapsedMs(Math.round(window.performance.now() - started));
			setHasError(true);
			setResponseText(err instanceof Error ? err.message : String(err));
		} finally {
			setRunning(false);
		}
	}

	const suggestions = endpoints.filter((ep) => ep.includes(endpoint.trim())).slice(0, 12);

	return (
		<PageWithHeader
			title={pk('API 控制台', 'API Console', 'API コンソール')}
			subtitle={pk('调试并调用 Misskey API 接口', 'Inspect and run Misskey API endpoints', 'Misskey API エンドポイントの確認と実行')}
		>
			<div className={s.page}>
				<div className={s.card}>
					<div className={s.row}>
						<div className={s.grow}>
							<Input label={pk('接口端点', 'Endpoint', 'エンドポイント')} value={endpoint} onChange={setEndpoint} placeholder="notes/local-timeline" icon="terminal" />
						</div>
						<Switch checked={withCredential} onChange={setWithCredential} label={pk('附带认证令牌', 'Include Auth Token', '認証トークンを含める')} />
					</div>
					{suggestions.length > 0 ? (
						<div className={s.row}>
							{suggestions.map((ep) => (
								<button key={ep} type="button" className={s.chipBtn} onClick={() => setEndpoint(ep)}>
									{ep}
								</button>
							))}
						</div>
					) : null}
					<CodeEditor
						value={paramsSource}
						onChange={setParamsSource}
						language="json5"
						minHeight={140}
						placeholder="{}"
					/>
					<div className={s.row}>
						<Button variant="primary" pill loading={running} icon="player-play" onClick={() => { void sendRequest(); }}>
							{pk('发送请求', 'Send Request', 'リクエストを送信')}
						</Button>
						{elapsedMs !== null ? (
							<span className={s.badge} style={hasError ? { color: 'var(--MI_THEME-error, #ff6b6b)' } : undefined}>
								{elapsedMs} ms
							</span>
						) : null}
					</div>
				</div>

				{responseText ? (
					<SectionCard title={pk('响应结果', 'Response', 'レスポンス')} icon="code">
						<CodeEditor value={responseText} readOnly language="json" minHeight={220} />
					</SectionCard>
				) : null}
			</div>
		</PageWithHeader>
	);
}

export function ScratchpadView(): ReactElement {
	const [code, setCode] = useState(
		() => pakkiStorage.getItem('scratchpad') || '<: "Hello from Pakki AiScript!"\n<: `2 + 3 = {2 + 3}`',
	);
	const [logs, setLogs] = useState<string[]>([]);
	const [running, setRunning] = useState(false);
	const [durationMs, setDurationMs] = useState<number | null>(null);

	useEffect(() => {
		updateDocumentTitle(i18n.ts.scratchpad);
	}, []);

	function saveCode(next: string): void {
		setCode(next);
		pakkiStorage.setItem('scratchpad', next);
	}

	async function runScript(): Promise<void> {
		setRunning(true);
		const output: string[] = [];
		const started = window.performance.now();
		try {
			const parser = new Parser();
			const ast = parser.parse(code);
			const interpreter = new Interpreter(
				{
					'Mk:api': values.FN_NATIVE(async ([epArg, paramArg]) => {
						const epName = epArg?.type === 'str' ? epArg.value : '';
						const payload = (paramArg?.type === 'obj' ? Object.fromEntries(paramArg.value.entries()) : {}) as Record<string, unknown>;
						const res = await pakkiApi(epName, payload);
						return values.STR(JSON.stringify(res));
					}),
				},
				{
					out: (val) => {
						output.push(formatAiValue(val));
					},
					err: (err) => {
						output.push(`ERROR: ${String(err)}`);
					},
					log: (type, params) => {
						if (type === 'end' && params?.val) {
							const rawVal = 'type' in params.val ? params.val : params.val.value;
							output.push(`=> ${formatAiValue(rawVal)}`);
						}
					},
				},
			);
			await interpreter.exec(ast);
		} catch (err) {
			output.push(`${pk('语法/运行错误', 'Syntax/Runtime Error', '構文/実行時エラー')}: ${err instanceof Error ? err.message : String(err)}`);
		} finally {
			setDurationMs(Math.round(window.performance.now() - started));
			setLogs(output);
			setRunning(false);
		}
	}

	return (
		<PageWithHeader
			title={i18n.ts.scratchpad}
			subtitle={pk('运行本地 AiScript 代码片段', 'Run local AiScript snippets', 'ローカルの AiScript スニペットを実行')}
		>
			<div className={s.page}>
				<div className={s.card}>
					<CodeEditor value={code} onChange={saveCode} language="aiscript" minHeight={220} />
					<div className={s.row}>
						<Button variant="primary" pill loading={running} icon="player-play" onClick={() => { void runScript(); }}>
							{pk('运行脚本', 'Run Script', 'スクリプトを実行')}
						</Button>
						<Button variant="ghost" pill icon="trash" onClick={() => setLogs([])}>
							{pk('清空输出', 'Clear Output', '出力をクリア')}
						</Button>
						{durationMs !== null ? <span className={s.badge}>{durationMs} ms</span> : null}
					</div>
				</div>
				<SectionCard title={i18n.ts.output} icon="terminal">
					<pre className={s.consoleLog}>{logs.length > 0 ? logs.join('\n') : pk('（暂无输出）', '(No output yet)', '（まだ出力はありません）')}</pre>
				</SectionCard>
			</div>
		</PageWithHeader>
	);
}

export function DebugView(): ReactElement {
	const { account, instance } = useSession();
	const [fps, setFps] = useState(0);
	const [activeCallbacks, setActiveCallbacks] = useState(0);
	const [viewport, setViewport] = useState({ w: window.innerWidth, h: window.innerHeight, dpr: window.devicePixelRatio || 1 });
	const [themeVars, setThemeVars] = useState<Array<[string, string]>>([]);
	const [storageEntries, setStorageEntries] = useState<Array<{ key: string; bytes: number }>>([]);

	function inspectEnvironment(): void {
		const style = window.getComputedStyle(window.document.documentElement);
		const vars: Array<[string, string]> = [];
		const sampleNames = [
			'--MI_THEME-bg', '--MI_THEME-panel', '--MI_THEME-accent', '--MI_THEME-fg',
			'--MI_THEME-divider', '--MI_THEME-accentedBg', '--MI_THEME-shadow',
		];
		for (const name of sampleNames) {
			const val = style.getPropertyValue(name).trim();
			if (val) vars.push([name, val]);
		}
		setThemeVars(vars);
		const entries: Array<{ key: string; bytes: number }> = [];
		for (let i = 0; i < window.localStorage.length; i += 1) {
			const key = window.localStorage.key(i);
			if (!key) continue;
			const raw = window.localStorage.getItem(key) ?? '';
			entries.push({ key, bytes: raw.length * 2 });
		}
		entries.sort((a, b) => b.bytes - a.bytes);
		setStorageEntries(entries);
		setViewport({ w: window.innerWidth, h: window.innerHeight, dpr: window.devicePixelRatio || 1 });
	}

	useEffect(() => {
		updateDocumentTitle(pk('调试诊断', 'Debug Diagnostics', 'デバッグ診断'));
		inspectEnvironment();
		let frames = 0;
		let lastSample = window.performance.now();
		const remove = pakkiFrameLoop.add({
			step: () => {
				frames += 1;
				const now = window.performance.now();
				if (now - lastSample >= 500) {
					setFps(Math.round((frames * 1000) / (now - lastSample)));
					setActiveCallbacks(pakkiFrameLoop.activeCount());
					frames = 0;
					lastSample = now;
				}
				return true;
			},
		});
		return remove;
	}, []);

	const totalBytes = storageEntries.reduce((acc, item) => acc + item.bytes, 0);

	return (
		<PageWithHeader
			title={pk('Pakki 调试面板', 'Pakki Debug', 'Pakki デバッグ')}
			subtitle={pk('帧循环、主题令牌、会话与本地存储', 'Frame loop, theme tokens, session & storage', 'フレームループ・テーマトークン・セッション・ストレージ')}
		>
			<div className={s.page}>
				<div className={s.row}>
					<Button variant="tonal" pill icon="refresh" onClick={inspectEnvironment}>
						{pk('刷新快照', 'Refresh Snapshot', 'スナップショットを更新')}
					</Button>
				</div>
				<div className={s.split}>
					<SectionCard title={pk('运行时与帧循环', 'Runtime & Frame Loop', 'ランタイムとフレームループ')} icon="cpu">
						<div className={s.stack}>
							<div>
								{pk('帧循环速率：', 'Frame Loop Rate: ', 'フレームループ速度: ')}
								<strong>{fps} FPS</strong> ({pk(`${activeCallbacks} 个活跃监听`, `${activeCallbacks} active listeners`, `${activeCallbacks} 件のアクティブリスナー`)})
							</div>
							<div>
								{pk('视口尺寸：', 'Viewport: ', 'ビューポート: ')}
								<strong>{viewport.w} × {viewport.h}</strong> {pk(`(${viewport.dpr}x 像素比)`, `@ ${viewport.dpr}x DPR`, `@ ${viewport.dpr}x DPR`)}
							</div>
							<div>
								{pk('会话：', 'Session: ', 'セッション: ')}
								<strong>{account ? `@${account.username} (${account.id})` : pk('未登录', 'Signed out', '未ログイン')}</strong>
							</div>
							<div>
								{i18n.ts.instance}: <strong>{instance.name || window.location.host}</strong> ({instance.version})
							</div>
						</div>
					</SectionCard>

					<SectionCard title={pk('当前主题变量', 'Active Theme Variables', '有効なテーマ変数')} icon="palette">
						<div className={s.stack}>
							{themeVars.map(([k, v]) => (
								<div key={k} className={s.row}>
									<span
										style={{
											width: '14px',
											height: '14px',
											borderRadius: '4px',
											background: v,
											border: '1px solid rgba(128,128,128,0.4)',
											display: 'inline-block',
										}}
									/>
									<code>{k}</code>
									<span className={s.muted}>{v}</span>
								</div>
							))}
						</div>
					</SectionCard>
				</div>

				<SectionCard
					title={pk(
						`本地存储 (${(totalBytes / 1024).toFixed(1)} KB)`,
						`Local Storage (${(totalBytes / 1024).toFixed(1)} KB)`,
						`ローカルストレージ (${(totalBytes / 1024).toFixed(1)} KB)`,
					)}
					icon="database"
				>
					<div className={s.tableWrap}>
						<table className={s.table}>
							<thead>
								<tr>
									<th>{i18n.ts._registry.key}</th>
									<th>{i18n.ts.size}</th>
								</tr>
							</thead>
							<tbody>
								{storageEntries.slice(0, 30).map((item) => (
									<tr key={item.key}>
										<td><code>{item.key}</code></td>
										<td>{(item.bytes / 1024).toFixed(2)} KB</td>
									</tr>
								))}
							</tbody>
						</table>
					</div>
				</SectionCard>
			</div>
		</PageWithHeader>
	);
}
