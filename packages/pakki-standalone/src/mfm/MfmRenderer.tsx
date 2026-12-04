/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Fragment, memo, type CSSProperties, type ReactNode } from 'react';
import type * as mfm from 'mfm-js';
import * as Misskey from 'misskey-js';
import { host as localHost, url as localUrl } from '@@/js/config.js';
import { dateTimeFormat } from '@@/js/intl-const.js';
import { maybeMakeRelative } from '@@/js/url.js';
import { i18n } from '@/core/i18n.js';
import { copyToClipboard } from '@/core/pakki-copy.js';
import { getPref, usePref } from '@/core/preferences.js';
import { navigateTo } from '@/core/router.js';
import { getCustomEmoji } from '@/core/session.js';
import {
	MfmCustomEmojiNode,
	MfmEmojiNode,
	MfmMentionInline,
	MfmSearchBox,
	MfmUrlNode,
	safeParseFloat,
	validColor,
	validTime,
} from '@/mfm/MfmLeafNodes.js';
import { MentionGroupPopover } from '@/mfm/MentionGroupPopover.js';
import { parseMfmCached } from '@/mfm/mfm-cache.js';
import styles from '@/mfm/mfm.module.scss';
import { cx } from '@/shell/h.js';
import { Icon } from '@/ui/index.js';

export type MfmRendererProps = {
	text: string;
	plain?: boolean;
	nowrap?: boolean;
	author?: Misskey.entities.UserLite;
	isNote?: boolean;
	emojiUrls?: Record<string, string>;
	rootScale?: number;
	nyaize?: boolean | 'respect';
	parsedNodes?: mfm.MfmNode[] | null;
	className?: string;
};

const QUOTE_STYLE: CSSProperties = {
	display: 'block',
	margin: '8px',
	padding: '6px 0 6px 12px',
	color: 'var(--MI_THEME-fg)',
	borderLeft: 'solid 3px var(--MI_THEME-fg)',
	opacity: 0.7,
};

const EMOJI_AUTO_SPACING_STYLE: CSSProperties = {
	marginInline: '0.12em',
};

export const MfmRenderer = memo(({
	text,
	plain = false,
	nowrap = false,
	author,
	isNote = true,
	emojiUrls,
	rootScale = 1,
	nyaize = false,
	parsedNodes,
	className,
}: MfmRendererProps) => {
	const advancedMfm = usePref('advancedMfm');
	const animatedMfm = usePref('animatedMfm');
	const emojiAutoSpacing = getPref('emojiAutoSpacing');
	const useAnim = advancedMfm && animatedMfm;
	const shouldNyaize = nyaize === 'respect' ? Boolean(author?.isCat) : Boolean(nyaize);

	if (!text) return null;

	const rootAst = parsedNodes ?? parseMfmCached(text, plain);

	const resolveMentionHost = (token: Extract<mfm.MfmNode, { type: 'mention' }>): string => (
		(token.props.host == null && author && author.host != null ? author.host : token.props.host) ?? localHost
	);
	const isHorizontalSpaceText = (node: mfm.MfmNode | undefined): boolean => (
		node != null && node.type === 'text' && /^[ \t]+$/.test(node.props.text)
	);

	const renderNodes = (ast: mfm.MfmNode[], scale: number, disableNyaize = false, path = '', inLink = false): ReactNode[] => {
		const out: ReactNode[] = [];
		for (let index = 0; index < ast.length; index++) {
			const token = ast[index];
			const nodePath = `${path}/${index}`;
			if (token.type === 'mention' && !plain && !inLink) {
				const members = [{ username: token.props.username, host: resolveMentionHost(token) }];
				let cursor = index;
				while (cursor + 1 < ast.length) {
					const next = ast[cursor + 1];
					if (next.type === 'mention') {
						members.push({ username: next.props.username, host: resolveMentionHost(next) });
						cursor += 1;
						continue;
					}
					if (isHorizontalSpaceText(next) && ast[cursor + 2]?.type === 'mention') {
						const afterGap = ast[cursor + 2] as Extract<mfm.MfmNode, { type: 'mention' }>;
						members.push({ username: afterGap.props.username, host: resolveMentionHost(afterGap) });
						cursor += 2;
						continue;
					}
					break;
				}
				out.push(<MentionGroupPopover key={`${nodePath}:mg`} members={members} />);
				index = cursor;
				continue;
			}
			out.push(renderToken(token, nodePath, scale, disableNyaize, inLink));
		}
		return out;
	};

	const renderToken = (token: mfm.MfmNode, nodePath: string, scale: number, disableNyaize: boolean, inLink: boolean): ReactNode => {
		switch (token.type) {
			case 'text': {
				let content = token.props.text.replace(/(\r\n|\n|\r)/g, '\n');
				if (!disableNyaize && shouldNyaize) {
					content = Misskey.nyaize(content);
				}
				if (plain) {
					return content.replace(/\n/g, ' ');
				}
				const lines = content.split('\n');
				return (
					<Fragment key={nodePath}>
						{lines.map((line, i) => (
							<Fragment key={i}>
								{i > 0 && <br />}
								{line}
							</Fragment>
						))}
					</Fragment>
				);
			}
			case 'bold':
				return <b key={nodePath}>{renderNodes(token.children, scale, false, nodePath, inLink)}</b>;
			case 'strike':
				return <del key={nodePath}>{renderNodes(token.children, scale, false, nodePath, inLink)}</del>;
			case 'italic':
				return <i key={nodePath} style={{ fontStyle: 'oblique' }}>{renderNodes(token.children, scale, false, nodePath, inLink)}</i>;
			case 'small':
				return <small key={nodePath} style={{ opacity: 0.7 }}>{renderNodes(token.children, scale, false, nodePath, inLink)}</small>;
			case 'center':
				return <div key={nodePath} style={{ textAlign: 'center' }}>{renderNodes(token.children, scale, false, nodePath, inLink)}</div>;
			case 'plain':
				return <span key={nodePath}>{renderNodes(token.children, scale, true, nodePath, inLink)}</span>;
			case 'quote':
				return nowrap
					? <span key={nodePath} style={QUOTE_STYLE}>{renderNodes(token.children, scale, true, nodePath, inLink)}</span>
					: <div key={nodePath} style={QUOTE_STYLE}>{renderNodes(token.children, scale, true, nodePath, inLink)}</div>;
			case 'url':
				return <MfmUrlNode key={nodePath} url={token.props.url} />;
			case 'link': {
				const maybeRel = maybeMakeRelative(token.props.url, localUrl);
				const self = maybeRel !== token.props.url && maybeRel !== '';
				return (
					<a
						key={nodePath}
						href={self ? maybeRel : token.props.url}
						className="_link"
						style={{ wordBreak: 'break-all' }}
						rel="nofollow noopener"
						target={self ? undefined : '_blank'}
						onClick={(ev) => {
							ev.stopPropagation();
							if (self && !ev.metaKey && !ev.ctrlKey && !ev.shiftKey && !ev.altKey) {
								ev.preventDefault();
								navigateTo(maybeRel);
							}
						}}
					>
						{renderNodes(token.children, scale, true, nodePath, true)}
						{!self && <Icon name="external-link" className={styles.externalIcon} />}
					</a>
				);
			}
			case 'mention': {
				const mentionHost = resolveMentionHost(token);
				return <MfmMentionInline key={nodePath} username={token.props.username} host={mentionHost} />;
			}
			case 'hashtag': {
				const to = isNote ? `/tags/${encodeURIComponent(token.props.hashtag)}` : `/user-tags/${encodeURIComponent(token.props.hashtag)}`;
				return (
					<a
						key={nodePath}
						href={to}
						style={{ color: 'var(--MI_THEME-hashtag)' }}
						onClick={(ev) => {
							ev.stopPropagation();
							if (!ev.metaKey && !ev.ctrlKey && !ev.shiftKey && !ev.altKey) {
								ev.preventDefault();
								navigateTo(to);
							}
						}}
					>
						#{token.props.hashtag}
					</a>
				);
			}
			case 'inlineCode':
				return <code key={nodePath} className={styles.inlineCode}>{token.props.code}</code>;
			case 'blockCode':
				return (
					<div key={nodePath} className={styles.codeBlockRoot}>
						<button type="button" className={cx('_button', styles.codeBlockCopy)} onClick={(ev) => { ev.stopPropagation(); copyToClipboard(token.props.code); }}>
							<Icon name="copy" />
						</button>
						<pre className={cx('_selectable', styles.codeBlockPre)}><code>{token.props.code}</code></pre>
					</div>
				);
			case 'mathInline':
			case 'mathBlock':
				return <code key={nodePath}>{token.props.formula}</code>;
			case 'search':
				return <MfmSearchBox key={nodePath} query={token.props.query} />;
			case 'unicodeEmoji':
				return emojiAutoSpacing ? (
					<span key={nodePath} style={EMOJI_AUTO_SPACING_STYLE}>
						<MfmEmojiNode emoji={token.props.emoji} />
					</span>
				) : (
					<MfmEmojiNode key={nodePath} emoji={token.props.emoji} />
				);
			case 'emojiCode': {
				const isLocalOrKnown = author?.host == null || getCustomEmoji(token.props.name) != null;
				if (!isLocalOrKnown && emojiUrls && emojiUrls[token.props.name] == null) {
					return <span key={nodePath}>:{token.props.name}:</span>;
				}
				const customEmoji = (
					<MfmCustomEmojiNode
						name={token.props.name}
						host={isLocalOrKnown ? null : author?.host}
						url={isLocalOrKnown ? undefined : emojiUrls?.[token.props.name]}
						normal={plain}
						useOriginalSize={scale >= 2.5}
					/>
				);
				return emojiAutoSpacing ? (
					<span key={nodePath} style={EMOJI_AUTO_SPACING_STYLE}>
						{customEmoji}
					</span>
				) : (
					<Fragment key={nodePath}>{customEmoji}</Fragment>
				);
			}
			case 'fn':
				return renderFnNode(token, nodePath, scale, disableNyaize, inLink);
			default:
				return null;
		}
	};

	const renderFnNode = (
		token: Extract<mfm.MfmNode, { type: 'fn' }>,
		nodePath: string,
		scale: number,
		disableNyaize: boolean,
		inLink: boolean,
	): ReactNode => {
		const args = token.props.args;
		let cssStyle: CSSProperties | undefined;
		let nextScale = scale;
		switch (token.props.name) {
			case 'tada': {
				const speed = validTime(args.speed) ?? '1s';
				const delay = validTime(args.delay) ?? '0s';
				cssStyle = { fontSize: '150%', ...(useAnim ? { animation: `global-tada ${speed} linear infinite both`, animationDelay: delay } : {}) };
				break;
			}
			case 'jelly': {
				const speed = validTime(args.speed) ?? '1s';
				const delay = validTime(args.delay) ?? '0s';
				cssStyle = useAnim ? { animation: `mfm-rubberBand ${speed} linear infinite both`, animationDelay: delay } : {};
				break;
			}
			case 'twitch': {
				const speed = validTime(args.speed) ?? '0.5s';
				const delay = validTime(args.delay) ?? '0s';
				cssStyle = useAnim ? { animation: `mfm-twitch ${speed} ease infinite`, animationDelay: delay } : {};
				break;
			}
			case 'shake': {
				const speed = validTime(args.speed) ?? '0.5s';
				const delay = validTime(args.delay) ?? '0s';
				cssStyle = useAnim ? { animation: `mfm-shake ${speed} ease infinite`, animationDelay: delay } : {};
				break;
			}
			case 'spin': {
				const dir = args.left ? 'reverse' : args.alternate ? 'alternate' : 'normal';
				const anim = args.x ? 'mfm-spinX' : args.y ? 'mfm-spinY' : 'mfm-spin';
				const speed = validTime(args.speed) ?? '1.5s';
				const delay = validTime(args.delay) ?? '0s';
				cssStyle = useAnim ? { animation: `${anim} ${speed} linear infinite`, animationDirection: dir, animationDelay: delay } : {};
				break;
			}
			case 'jump': {
				const speed = validTime(args.speed) ?? '0.75s';
				const delay = validTime(args.delay) ?? '0s';
				cssStyle = useAnim ? { animation: `mfm-jump ${speed} linear infinite`, animationDelay: delay } : {};
				break;
			}
			case 'bounce': {
				const speed = validTime(args.speed) ?? '0.75s';
				const delay = validTime(args.delay) ?? '0s';
				cssStyle = useAnim ? { animation: `mfm-bounce ${speed} linear infinite`, transformOrigin: 'center bottom', animationDelay: delay } : {};
				break;
			}
			case 'flip': {
				const t = (args.h && args.v) ? 'scale(-1, -1)' : args.v ? 'scaleY(-1)' : 'scaleX(-1)';
				cssStyle = { transform: t };
				break;
			}
			case 'x2':
				return <span key={nodePath} className={advancedMfm ? 'mfm-x2' : ''}>{renderNodes(token.children, scale * 2, false, nodePath, inLink)}</span>;
			case 'x3':
				return <span key={nodePath} className={advancedMfm ? 'mfm-x3' : ''}>{renderNodes(token.children, scale * 3, false, nodePath, inLink)}</span>;
			case 'x4':
				return <span key={nodePath} className={advancedMfm ? 'mfm-x4' : ''}>{renderNodes(token.children, scale * 4, false, nodePath, inLink)}</span>;
			case 'font': {
				const family = args.serif ? 'serif' : args.monospace ? 'monospace' : args.cursive ? 'cursive' : args.fantasy ? 'fantasy' : args.emoji ? 'emoji' : args.math ? 'math' : undefined;
				if (family) cssStyle = { fontFamily: family };
				break;
			}
			case 'blur':
				return <span key={nodePath} className="_mfm_blur_" tabIndex={0}>{renderNodes(token.children, scale, false, nodePath, inLink)}</span>;
			case 'rainbow': {
				if (!useAnim) return <span key={nodePath} className="_mfm_rainbow_fallback_">{renderNodes(token.children, scale, false, nodePath, inLink)}</span>;
				cssStyle = { animation: `mfm-rainbow ${validTime(args.speed) ?? '1s'} linear infinite`, animationDelay: validTime(args.delay) ?? '0s' };
				break;
			}
			case 'sparkle':
				return <Fragment key={nodePath}>{renderNodes(token.children, scale, false, nodePath, inLink)}</Fragment>;
			case 'rotate':
				cssStyle = { transform: `rotate(${safeParseFloat(args.deg) ?? 90}deg)`, transformOrigin: 'center center' };
				break;
			case 'position':
				if (advancedMfm) {
					cssStyle = { transform: `translateX(${safeParseFloat(args.x) ?? 0}em) translateY(${safeParseFloat(args.y) ?? 0}em)` };
				}
				break;
			case 'scale':
				if (advancedMfm) {
					const x = Math.min(safeParseFloat(args.x) ?? 1, 5);
					const y = Math.min(safeParseFloat(args.y) ?? 1, 5);
					cssStyle = { transform: `scale(${x}, ${y})` };
					nextScale = scale * Math.max(x, y);
				} else {
					cssStyle = {};
				}
				break;
			case 'fg':
				cssStyle = { color: `#${validColor(args.color) ?? 'f00'}`, overflowWrap: 'anywhere' };
				break;
			case 'bg':
				cssStyle = { backgroundColor: `#${validColor(args.color) ?? 'f00'}`, overflowWrap: 'anywhere' };
				break;
			case 'border': {
				const c = validColor(args.color);
				const col = c ? `#${c}` : 'var(--MI_THEME-accent)';
				const bs = typeof args.style === 'string' && ['hidden', 'dotted', 'dashed', 'solid', 'double', 'groove', 'ridge', 'inset', 'outset'].includes(args.style) ? args.style : 'solid';
				const w = safeParseFloat(args.width) ?? 1;
				const r = safeParseFloat(args.radius) ?? 0;
				cssStyle = { border: `${w}px ${bs} ${col}`, borderRadius: `${r}px`, ...(args.noclip ? {} : { overflow: 'clip' }) };
				break;
			}
			case 'ruby': {
				const first = token.children[0];
				if (token.children.length === 1 && first) {
					let txt = first.type === 'text' ? first.props.text : '';
					if (!disableNyaize && shouldNyaize) txt = Misskey.nyaize(txt);
					const sep = txt.includes('|') ? '|' : ' ';
					const idx = txt.indexOf(sep);
					const base = idx === -1 ? txt : txt.slice(0, idx);
					const rt = idx === -1 ? '' : txt.slice(idx + 1);
					return <ruby key={nodePath}>{base}<rt>{rt}</rt></ruby>;
				}
				const last = token.children.at(-1);
				let rtText = last?.type === 'text' ? last.props.text : '';
				if (!disableNyaize && shouldNyaize) rtText = Misskey.nyaize(rtText);
				return <ruby key={nodePath}>{renderNodes(token.children.slice(0, -1), scale, false, nodePath, inLink)}<rt>{rtText.trim()}</rt></ruby>;
			}
			case 'unixtime': {
				const child = token.children[0];
				const ux = Number.parseInt(child?.type === 'text' ? child.props.text : '', 10);
				return (
					<span key={nodePath} style={{ display: 'inline-block', fontSize: '90%', border: 'solid 1px var(--MI_THEME-divider)', borderRadius: '999px', padding: '4px 10px 4px 6px' }}>
						<Icon name="clock" style={{ marginRight: '0.25em' }} />
						<span>{Number.isFinite(ux) ? dateTimeFormat.format(new Date(ux * 1000)) : i18n.ts._ago.invalid}</span>
					</span>
				);
			}
			default:
				return <span key={nodePath}>$[{token.props.name} {renderNodes(token.children, nextScale, false, nodePath, inLink)}]</span>;
		}
		return (
			<span key={nodePath} style={{ display: 'inline-block', ...cssStyle }}>
				{renderNodes(token.children, nextScale, false, nodePath, inLink)}
			</span>
		);
	};

	return (
		<span
			className={className}
			style={nowrap ? { whiteSpace: 'pre', wordWrap: 'normal', overflow: 'hidden', textOverflow: 'ellipsis' } : { whiteSpace: 'pre-wrap' }}
		>
			{renderNodes(rootAst, rootScale)}
		</span>
	);
});
