/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import * as mfm from 'mfm-js';
import * as Misskey from 'misskey-js';
import { Fragment, useMemo } from 'react';
import { usePakkiCopy, usePakkiOverlay, usePakkiPreferences, usePakkiRouter, usePakkiSession } from '../../core/context.js';
import { MentionGroup } from '../motion/MentionGroup.js';
import { CustomEmoji } from './CustomEmoji.js';
import { computeMfmFnPresentation } from './mfm-fn.js';
import styles from './mfm.module.scss';
import { MfmBlurSpan, MfmClickableSpan, MfmSearchBlock } from './MfmInteractiveNodes.js';
import { MfmSparkle } from './MfmSparkle.js';
import { UnicodeEmoji } from './UnicodeEmoji.js';
import type { MentionGroupMember } from '../motion/MentionGroup.js';
import type { MfmNode } from 'mfm-js';
import type { entities } from 'misskey-js';
import type { MouseEvent, ReactNode } from 'react';

export type MfmRendererProps = {
	text: string;
	plain?: boolean;
	nowrap?: boolean;
	nyaize?: boolean | 'respect';
	author?: Pick<entities.UserLite, 'host' | 'isCat'> | null;
	emojiUrls?: Record<string, string> | null;
	disableMentionGroup?: boolean;
	className?: string;
};

type RenderContext = {
	nyaize: boolean;
	authorHost: string | null;
	localHost: string;
	emojiUrls: Record<string, string> | null | undefined;
	advancedMfm: boolean;
	animatedMfm: boolean;
	disableMentionGroup: boolean;
	onInternalNavigate: (path: string) => void;
	onCopyCode: (code: string) => void;
	tCopyCode: string;
	tSearch: string;
};

type GroupedToken =
	| { kind: 'node'; node: MfmNode }
	| { kind: 'mentionGroup'; members: MentionGroupMember[]; trailingWhitespace: string };

const WHITESPACE_ONLY_RE = /^[\s\u3000]*$/;

function resolveLocalHost(uri: string): string {
	try {
		return new URL(uri).host;
	} catch {
		return typeof window !== 'undefined' ? window.location.host : 'localhost';
	}
}

function isSafeHttpUrl(rawUrl: string): URL | null {
	try {
		const origin = typeof window !== 'undefined' ? window.location.origin : 'https://misskey.local';
		const parsed = new URL(rawUrl, origin);
		if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
		return parsed;
	} catch {
		return null;
	}
}

function formatReadableUrl(urlStr: string): string {
	const parsed = isSafeHttpUrl(urlStr);
	if (!parsed) return urlStr;
	let path = '';
	try {
		path = decodeURIComponent(parsed.pathname);
	} catch {
		path = parsed.pathname;
	}
	const displayPath = path === '/' ? '' : path;
	const raw = `${parsed.host}${displayPath}${parsed.search}${parsed.hash}`;
	return raw.length > 52 ? `${raw.slice(0, 49)}…` : raw;
}

function tokenizeNodes(nodes: readonly MfmNode[], disableMentionGroup: boolean, authorHost: string | null): GroupedToken[] {
	if (disableMentionGroup || nodes.length < 2) {
		return nodes.map((node) => ({ kind: 'node', node }));
	}
	const out: GroupedToken[] = [];
	let i = 0;
	while (i < nodes.length) {
		const cur = nodes[i];
		if (cur.type !== 'mention') {
			out.push({ kind: 'node', node: cur });
			i += 1;
			continue;
		}
		const members: MentionGroupMember[] = [{
			username: cur.props.username,
			host: cur.props.host ?? authorHost,
		}];
		let j = i + 1;
		let pendingWhitespace = '';
		while (j < nodes.length) {
			const next = nodes[j];
			if (next.type === 'mention') {
				members.push({
					username: next.props.username,
					host: next.props.host ?? authorHost,
				});
				pendingWhitespace = '';
				j += 1;
				continue;
			}
			if (next.type === 'text' && WHITESPACE_ONLY_RE.test(next.props.text)) {
				const lookahead = nodes[j + 1];
				if (lookahead?.type === 'mention') {
					j += 1;
					continue;
				}
				pendingWhitespace = next.props.text;
				j += 1;
			}
			break;
		}
		if (members.length >= 2) {
			out.push({
				kind: 'mentionGroup',
				members,
				trailingWhitespace: pendingWhitespace,
			});
			i = j;
		} else {
			out.push({ kind: 'node', node: cur });
			i += 1;
		}
	}
	return out;
}

function renderTextLines(text: string, keyPrefix: string, applyNyaize: boolean): ReactNode {
	const processed = applyNyaize ? Misskey.nyaize(text) : text;
	const parts = processed.split(/\r?\n/);
	return parts.map((line, idx) => (
		<Fragment key={`${keyPrefix}-l${idx}`}>
			{idx > 0 ? <br /> : null}
			{line}
		</Fragment>
	));
}

function renderRubyNode(node: mfm.MfmFn, ctx: RenderContext, key: string): ReactNode {
	if (node.children.length === 1 && node.children[0].type === 'text') {
		const raw = node.children[0].props.text;
		const splitIdx = raw.search(/[\s\u3000]+/);
		if (splitIdx > 0) {
			const base = raw.slice(0, splitIdx);
			const rt = raw.slice(splitIdx).trim();
			if (rt) {
				return (
					<ruby key={key}>
						{base}
						<rt>{rt}</rt>
					</ruby>
				);
			}
		}
	}
	return (
		<ruby key={key}>
			{renderNodeList(node.children, ctx, key)}
		</ruby>
	);
}

function renderAnchorUrl(
	urlStr: string,
	content: ReactNode,
	silent: boolean,
	ctx: RenderContext,
	key: string,
): ReactNode {
	const parsed = isSafeHttpUrl(urlStr);
	if (!parsed) {
		return <span key={key}>{content}</span>;
	}
	const currentOrigin = typeof window !== 'undefined' ? window.location.origin : '';
	const isInternal = Boolean(currentOrigin && parsed.origin === currentOrigin);

	const handleClick = (ev: MouseEvent<HTMLAnchorElement>) => {
		ev.stopPropagation();
		if (isInternal && !ev.metaKey && !ev.ctrlKey && !ev.shiftKey && !ev.altKey) {
			ev.preventDefault();
			ctx.onInternalNavigate(`${parsed.pathname}${parsed.search}${parsed.hash}`);
		}
	};

	return (
		<a
			key={key}
			href={parsed.toString()}
			className={styles.link}
			title={silent ? parsed.toString() : undefined}
			target={isInternal ? undefined : '_blank'}
			rel={isInternal ? undefined : 'nofollow noopener noreferrer'}
			onClick={handleClick}
		>
			{content}
		</a>
	);
}

function renderSingleNode(node: MfmNode, ctx: RenderContext, key: string): ReactNode {
	switch (node.type) {
		case 'quote': {
			const innerCtx: RenderContext = { ...ctx, nyaize: false };
			return (
				<blockquote key={key} className={styles.quote}>
					{renderNodeList(node.children, innerCtx, key)}
				</blockquote>
			);
		}
		case 'search':
			return (
				<MfmSearchBlock
					key={key}
					query={node.props.query}
					label={ctx.tSearch}
					onSearch={ctx.onInternalNavigate}
				/>
			);
		case 'blockCode':
			return (
				<div key={key} className={styles.codeBlock} onClick={(ev) => ev.stopPropagation()}>
					<div className={styles.codeHeader}>
						<span>{node.props.lang || 'code'}</span>
						<button
							type="button"
							className={styles.codeCopyBtn}
							onClick={() => ctx.onCopyCode(node.props.code)}
						>
							<i className="ti ti-copy" aria-hidden="true" />
							<span>{ctx.tCopyCode}</span>
						</button>
					</div>
					<pre className={styles.codePre}>
						<code>{node.props.code}</code>
					</pre>
				</div>
			);
		case 'mathBlock':
			return (
				<div key={key} className={styles.mathBlock}>
					<code>{node.props.formula}</code>
				</div>
			);
		case 'center':
			return (
				<div key={key} className={styles.center}>
					{renderNodeList(node.children, ctx, key)}
				</div>
			);
		case 'unicodeEmoji':
			return <UnicodeEmoji key={key} emoji={node.props.emoji} />;
		case 'emojiCode': {
			const name = node.props.name;
			const isLocalAuthor = !ctx.authorHost;
			return (
				<CustomEmoji
					key={key}
					name={name}
					host={isLocalAuthor ? null : ctx.authorHost}
					emojiUrls={ctx.emojiUrls}
				/>
			);
		}
		case 'bold':
			return <b key={key}>{renderNodeList(node.children, ctx, key)}</b>;
		case 'small':
			return <small key={key} className={styles.small}>{renderNodeList(node.children, ctx, key)}</small>;
		case 'italic':
			return <i key={key}>{renderNodeList(node.children, ctx, key)}</i>;
		case 'strike':
			return <s key={key}>{renderNodeList(node.children, ctx, key)}</s>;
		case 'inlineCode':
			return <code key={key} className={styles.inlineCode}>{node.props.code}</code>;
		case 'mathInline':
			return <code key={key} className={styles.mathInline}>{node.props.formula}</code>;
		case 'mention': {
			const effectiveHost = node.props.host ?? ctx.authorHost;
			const canonical = effectiveHost && effectiveHost !== ctx.localHost
				? `@${node.props.username}@${effectiveHost}`
				: `@${node.props.username}`;
			const path = `/${canonical}`;
			return (
				<a
					key={key}
					href={path}
					className={styles.mention}
					onClick={(ev) => {
						if (ev.metaKey || ev.ctrlKey || ev.shiftKey || ev.altKey) return;
						ev.preventDefault();
						ev.stopPropagation();
						ctx.onInternalNavigate(path);
					}}
				>
					{canonical}
				</a>
			);
		}
		case 'hashtag': {
			const path = `/tags/${encodeURIComponent(node.props.hashtag)}`;
			return (
				<a
					key={key}
					href={path}
					className={styles.hashtag}
					onClick={(ev) => {
						if (ev.metaKey || ev.ctrlKey || ev.shiftKey || ev.altKey) return;
						ev.preventDefault();
						ev.stopPropagation();
						ctx.onInternalNavigate(path);
					}}
				>
					#{node.props.hashtag}
				</a>
			);
		}
		case 'url':
			return renderAnchorUrl(node.props.url, formatReadableUrl(node.props.url), false, ctx, key);
		case 'link': {
			const innerCtx: RenderContext = { ...ctx, nyaize: false };
			return renderAnchorUrl(
				node.props.url,
				renderNodeList(node.children, innerCtx, key),
				node.props.silent,
				ctx,
				key,
			);
		}
		case 'fn': {
			if (!ctx.advancedMfm) {
				return <Fragment key={key}>{renderNodeList(node.children, ctx, key)}</Fragment>;
			}
			const pres = computeMfmFnPresentation(node.props.name, node.props.args, ctx.animatedMfm);
			if (pres.kind === 'ruby') {
				return renderRubyNode(node, ctx, key);
			}
			if (pres.kind === 'unixtime') {
				const formatted = pres.unixtimeSeconds != null
					? new Date(pres.unixtimeSeconds * 1000).toLocaleString()
					: null;
				return (
					<span key={key} className={styles.unixtime}>
						<i className="ti ti-clock" aria-hidden="true" />
						<span>{formatted ?? renderNodeList(node.children, ctx, key)}</span>
					</span>
				);
			}
			if (pres.kind === 'sparkle') {
				return <MfmSparkle key={key}>{renderNodeList(node.children, ctx, key)}</MfmSparkle>;
			}
			if (pres.kind === 'blur') {
				return <MfmBlurSpan key={key}>{renderNodeList(node.children, ctx, key)}</MfmBlurSpan>;
			}
			if (pres.kind === 'clickable') {
				return <MfmClickableSpan key={key}>{renderNodeList(node.children, ctx, key)}</MfmClickableSpan>;
			}
			return (
				<span key={key} className={pres.className} style={pres.style}>
					{renderNodeList(node.children, ctx, key)}
				</span>
			);
		}
		case 'plain':
			return (
				<Fragment key={key}>
					{renderNodeList(node.children, { ...ctx, nyaize: false }, key)}
				</Fragment>
			);
		case 'text':
			return renderTextLines(node.props.text, key, ctx.nyaize);
	}
}

function renderNodeList(nodes: readonly MfmNode[], ctx: RenderContext, keyPrefix: string): ReactNode {
	const tokens = tokenizeNodes(nodes, ctx.disableMentionGroup, ctx.authorHost);
	return tokens.map((token, idx) => {
		const tokenKey = `${keyPrefix}-${idx}`;
		if (token.kind === 'mentionGroup') {
			return (
				<Fragment key={tokenKey}>
					<MentionGroup members={token.members} />
					{token.trailingWhitespace ? renderTextLines(token.trailingWhitespace, `${tokenKey}-ws`, false) : null}
				</Fragment>
			);
		}
		return renderSingleNode(token.node, ctx, tokenKey);
	});
}

export function MfmRenderer(props: MfmRendererProps) {
	const { store: router } = usePakkiRouter();
	const { state: prefs } = usePakkiPreferences();
	const { state: sessionState } = usePakkiSession();
	const { store: overlay } = usePakkiOverlay();
	const { t } = usePakkiCopy();

	const ast = useMemo(() => {
		if (!props.text) return [] as MfmNode[];
		return props.plain ? mfm.parseSimple(props.text) : mfm.parse(props.text);
	}, [props.plain, props.text]);

	const ctx: RenderContext = {
		nyaize: props.nyaize === true || (props.nyaize === 'respect' && Boolean(props.author?.isCat)),
		authorHost: props.author?.host ?? null,
		localHost: resolveLocalHost(sessionState.meta.uri),
		emojiUrls: props.emojiUrls,
		advancedMfm: props.plain ? false : prefs.advancedMfm,
		animatedMfm: props.plain ? false : prefs.animatedMfm,
		disableMentionGroup: Boolean(props.plain || props.nowrap || props.disableMentionGroup),
		onInternalNavigate: (path) => router.navigate(path),
		onCopyCode: (code) => {
			if (typeof window !== 'undefined' && window.navigator.clipboard?.writeText) {
				void window.navigator.clipboard.writeText(code).then(() => {
					overlay.toast(t('codeCopied'), 'success');
				}).catch(() => {});
			}
		},
		tCopyCode: t('copyCode'),
		tSearch: t('navSearch'),
	};

	const rendered = renderNodeList(ast, ctx, 'mfm');

	if (props.nowrap) {
		return <span className={`${styles.nowrap} ${props.className ?? ''}`}>{rendered}</span>;
	}

	return <div className={`${styles.mfmRoot} ${props.className ?? ''}`}>{rendered}</div>;
}
