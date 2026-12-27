/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { memo } from 'react';
import * as Misskey from 'misskey-js';
import { Fragment, h } from '../shell/h.js';
import { PakkiCustomEmoji, PakkiEmoji } from './PakkiMfmEmojiNodes.js';
import {
	PakkiCode,
	PakkiCodeInline,
	PakkiGoogle,
	PakkiLink,
	PakkiMention,
	PakkiSparkle,
	PakkiTime,
	PakkiUrl,
} from './PakkiMfmLeafNodes.js';
import { PakkiMentionGroup } from './PakkiMentionGroup.js';
import {
	parseMfmCached,
	resolveMfmLocalHost,
	usePakkiMfmContext,
	usePakkiMfmNavigate,
} from './mfm-context.js';
import type { GetEmojiReactionAction } from './PakkiMfmEmojiNodes.js';
import type { PakkiMentionGroupMember } from './PakkiMentionGroup.js';
import type * as mfm from 'mfm-js';
import type { CSSProperties, MouseEvent as ReactMouseEvent, ReactNode } from 'react';
import type { PakkiMfmNavigationBehavior } from './mfm-context.js';
import './pakki-mfm.module.scss';

export function safeParseFloat(str: unknown): number | null {
	if (typeof str !== 'string' || str === '') return null;
	const num = Number.parseFloat(str);
	if (Number.isNaN(num)) return null;
	return num;
}

export function validMfmTime(t: string | boolean | null | undefined): string | null {
	if (t == null || typeof t === 'boolean') return null;
	return /^-?[0-9.]+s$/.test(t) ? t : null;
}

export function validMfmColor(c: unknown): string | null {
	if (typeof c !== 'string') return null;
	return /^[0-9a-f]{3,6}$/i.test(c) ? c : null;
}

type MentionNode = Extract<mfm.MfmNode, { type: 'mention' }>;

function isHorizontalSpaceText(node: mfm.MfmNode | undefined): boolean {
	return node != null && node.type === 'text' && /^[ \t]+$/.test(node.props.text);
}

export function collectConsecutiveMentionGroup(
	ast: mfm.MfmNode[],
	startIndex: number,
	resolveHost: (node: MentionNode) => string,
): { members: PakkiMentionGroupMember[]; endIndex: number } {
	const first = ast[startIndex] as MentionNode;
	const members: PakkiMentionGroupMember[] = [{
		username: first.props.username,
		host: resolveHost(first),
	}];
	let cursor = startIndex;
	while (cursor + 1 < ast.length) {
		const next = ast[cursor + 1];
		if (next?.type === 'mention') {
			members.push({
				username: next.props.username,
				host: resolveHost(next),
			});
			cursor += 1;
			continue;
		}
		if (isHorizontalSpaceText(next) && ast[cursor + 2]?.type === 'mention') {
			const afterGap = ast[cursor + 2] as MentionNode;
			members.push({
				username: afterGap.props.username,
				host: resolveHost(afterGap),
			});
			cursor += 2;
			continue;
		}
		break;
	}
	return { members, endIndex: cursor };
}

const QUOTE_STYLE: CSSProperties = {
	display: 'block',
	margin: '8px',
	padding: '6px 0 6px 12px',
	color: 'var(--MI_THEME-fg)',
	borderLeft: 'solid 3px var(--MI_THEME-fg)',
	opacity: 0.7,
};

const VALID_BORDER_STYLES = new Set([
	'hidden',
	'dotted',
	'dashed',
	'solid',
	'double',
	'groove',
	'ridge',
	'inset',
	'outset',
]);

export type PakkiMfmProps = {
	text: string;
	plain?: boolean;
	nowrap?: boolean;
	author?: Misskey.entities.UserLite;
	isNote?: boolean;
	emojiUrls?: Record<string, string>;
	rootScale?: number;
	nyaize?: boolean | 'respect';
	parsedNodes?: mfm.MfmNode[] | null;
	enableEmojiMenu?: boolean;
	enableEmojiMenuReaction?: boolean;
	getEmojiReactionAction?: GetEmojiReactionAction;
	linkNavigationBehavior?: PakkiMfmNavigationBehavior;
	className?: string;
	style?: CSSProperties;
	onClick?: (ev: ReactMouseEvent<HTMLSpanElement>) => void;
	onClickEv?: (id: string) => void;
};

export const PakkiMfm = memo(({
	text,
	plain = false,
	nowrap = false,
	author,
	isNote = true,
	emojiUrls,
	rootScale = 1,
	nyaize = false,
	parsedNodes = null,
	enableEmojiMenu = false,
	enableEmojiMenuReaction = false,
	getEmojiReactionAction,
	linkNavigationBehavior,
	className,
	style,
	onClick,
	onClickEv,
}: PakkiMfmProps) => {
	const mfmCtx = usePakkiMfmContext();
	const localHost = resolveMfmLocalHost(mfmCtx);
	const navigate = usePakkiMfmNavigate(mfmCtx);

	if (text == null || text === '') {
		return null;
	}

	const advancedMfm = mfmCtx?.advancedMfm ?? true;
	const animatedMfm = mfmCtx?.animatedMfm ?? true;
	const useAnim = advancedMfm && animatedMfm;
	const shouldNyaize = nyaize ? (nyaize === 'respect' ? Boolean(author?.isCat) : false) : false;

	const rootAst = parsedNodes ?? parseMfmCached(text, plain);

	const resolveMentionHost = (mentionToken: MentionNode): string => (
		(mentionToken.props.host == null && author && author.host != null ? author.host : mentionToken.props.host) ?? localHost
	);

	const renderFn = (
		token: Extract<mfm.MfmNode, { type: 'fn' }>,
		nodePath: string,
		scale: number,
		disableNyaize: boolean,
		inLink: boolean,
	): ReactNode => {
		const args = token.props.args;
		let fnStyle: CSSProperties | undefined;
		let childScale = scale;

		switch (token.props.name) {
			case 'tada': {
				const speed = validMfmTime(args.speed) ?? '1s';
				const delay = validMfmTime(args.delay) ?? '0s';
				fnStyle = {
					fontSize: '150%',
					...(useAnim ? { animation: `global-tada ${speed} linear infinite both`, animationDelay: delay } : {}),
				};
				break;
			}
			case 'jelly': {
				const speed = validMfmTime(args.speed) ?? '1s';
				const delay = validMfmTime(args.delay) ?? '0s';
				fnStyle = useAnim
					? { animation: `mfm-rubberBand ${speed} linear infinite both`, animationDelay: delay }
					: {};
				break;
			}
			case 'twitch': {
				const speed = validMfmTime(args.speed) ?? '0.5s';
				const delay = validMfmTime(args.delay) ?? '0s';
				fnStyle = useAnim
					? { animation: `mfm-twitch ${speed} ease infinite`, animationDelay: delay }
					: {};
				break;
			}
			case 'shake': {
				const speed = validMfmTime(args.speed) ?? '0.5s';
				const delay = validMfmTime(args.delay) ?? '0s';
				fnStyle = useAnim
					? { animation: `mfm-shake ${speed} ease infinite`, animationDelay: delay }
					: {};
				break;
			}
			case 'spin': {
				const direction = args.left ? 'reverse' : args.alternate ? 'alternate' : 'normal';
				const anime = args.x ? 'mfm-spinX' : args.y ? 'mfm-spinY' : 'mfm-spin';
				const speed = validMfmTime(args.speed) ?? '1.5s';
				const delay = validMfmTime(args.delay) ?? '0s';
				fnStyle = useAnim
					? { animation: `${anime} ${speed} linear infinite`, animationDirection: direction, animationDelay: delay }
					: {};
				break;
			}
			case 'jump': {
				const speed = validMfmTime(args.speed) ?? '0.75s';
				const delay = validMfmTime(args.delay) ?? '0s';
				fnStyle = useAnim
					? { animation: `mfm-jump ${speed} linear infinite`, animationDelay: delay }
					: {};
				break;
			}
			case 'bounce': {
				const speed = validMfmTime(args.speed) ?? '0.75s';
				const delay = validMfmTime(args.delay) ?? '0s';
				fnStyle = useAnim
					? { animation: `mfm-bounce ${speed} linear infinite`, transformOrigin: 'center bottom', animationDelay: delay }
					: {};
				break;
			}
			case 'flip': {
				const transform = (args.h && args.v)
					? 'scale(-1, -1)'
					: args.v
						? 'scaleY(-1)'
						: 'scaleX(-1)';
				fnStyle = { transform };
				break;
			}
			case 'x2':
				return h('span', { key: nodePath, className: advancedMfm ? 'mfm-x2' : undefined },
					...renderNodes(token.children, scale * 2, false, nodePath, inLink));
			case 'x3':
				return h('span', { key: nodePath, className: advancedMfm ? 'mfm-x3' : undefined },
					...renderNodes(token.children, scale * 3, false, nodePath, inLink));
			case 'x4':
				return h('span', { key: nodePath, className: advancedMfm ? 'mfm-x4' : undefined },
					...renderNodes(token.children, scale * 4, false, nodePath, inLink));
			case 'font': {
				const family = args.serif
					? 'serif'
					: args.monospace
						? 'monospace'
						: args.cursive
							? 'cursive'
							: args.fantasy
								? 'fantasy'
								: args.emoji
									? 'emoji'
									: args.math
										? 'math'
										: null;
				if (family) {
					fnStyle = { fontFamily: family };
				}
				break;
			}
			case 'blur':
				return h('span', { key: nodePath, className: '_mfm_blur_' },
					...renderNodes(token.children, scale, false, nodePath, inLink));
			case 'rainbow': {
				if (!useAnim) {
					return h('span', { key: nodePath, className: '_mfm_rainbow_fallback_' },
						...renderNodes(token.children, scale, false, nodePath, inLink));
				}
				const speed = validMfmTime(args.speed) ?? '1s';
				const delay = validMfmTime(args.delay) ?? '0s';
				fnStyle = { animation: `mfm-rainbow ${speed} linear infinite`, animationDelay: delay };
				break;
			}
			case 'sparkle': {
				const children = renderNodes(token.children, scale, false, nodePath, inLink);
				if (!useAnim) {
					return h(Fragment, { key: nodePath }, ...children);
				}
				return h(PakkiSparkle, { key: nodePath }, ...children);
			}
			case 'rotate': {
				const degrees = safeParseFloat(args.deg) ?? 90;
				fnStyle = { transform: `rotate(${degrees}deg)`, transformOrigin: 'center center' };
				break;
			}
			case 'position': {
				if (!advancedMfm) {
					fnStyle = {};
					break;
				}
				const x = safeParseFloat(args.x) ?? 0;
				const y = safeParseFloat(args.y) ?? 0;
				fnStyle = { transform: `translateX(${x}em) translateY(${y}em)` };
				break;
			}
			case 'scale': {
				if (!advancedMfm) {
					fnStyle = {};
					break;
				}
				const x = Math.min(safeParseFloat(args.x) ?? 1, 5);
				const y = Math.min(safeParseFloat(args.y) ?? 1, 5);
				fnStyle = { transform: `scale(${x}, ${y})` };
				childScale = scale * Math.max(x, y);
				break;
			}
			case 'fg': {
				const color = validMfmColor(args.color) ?? 'f00';
				fnStyle = { color: `#${color}`, overflowWrap: 'anywhere' };
				break;
			}
			case 'bg': {
				const color = validMfmColor(args.color) ?? 'f00';
				fnStyle = { backgroundColor: `#${color}`, overflowWrap: 'anywhere' };
				break;
			}
			case 'border': {
				const rawColor = validMfmColor(args.color);
				const color = rawColor ? `#${rawColor}` : 'var(--MI_THEME-accent)';
				const borderStyle = typeof args.style === 'string' && VALID_BORDER_STYLES.has(args.style)
					? args.style
					: 'solid';
				const width = safeParseFloat(args.width) ?? 1;
				const radius = safeParseFloat(args.radius) ?? 0;
				fnStyle = {
					border: `${width}px ${borderStyle} ${color}`,
					borderRadius: `${radius}px`,
					...(args.noclip ? {} : { overflow: 'clip' }),
				};
				break;
			}
			case 'ruby': {
				if (token.children.length === 1) {
					const child = token.children[0];
					let rawText = child?.type === 'text' ? child.props.text : '';
					if (!disableNyaize && shouldNyaize) {
						rawText = Misskey.nyaize(rawText);
					}
					const separator = rawText.includes('|') ? '|' : ' ';
					const sepIdx = rawText.indexOf(separator);
					const base = sepIdx === -1 ? rawText : rawText.slice(0, sepIdx);
					const rt = sepIdx === -1 ? '' : rawText.slice(sepIdx + 1);
					return h('ruby', { key: nodePath }, base, h('rt', null, rt));
				}
				const lastChild = token.children.at(-1);
				let rtText = lastChild?.type === 'text' ? lastChild.props.text : '';
				if (!disableNyaize && shouldNyaize) {
					rtText = Misskey.nyaize(rtText);
				}
				return h('ruby', { key: nodePath },
					...renderNodes(token.children.slice(0, -1), scale, false, nodePath, inLink),
					h('rt', null, rtText.trim()),
				);
			}
			case 'unixtime': {
				const child = token.children[0];
				const unixtime = Number.parseInt(child?.type === 'text' ? child.props.text : '', 10);
				return h('span', {
					key: nodePath,
					style: {
						display: 'inline-block',
						fontSize: '90%',
						border: 'solid 1px var(--MI_THEME-divider)',
						borderRadius: '999px',
						padding: '4px 10px 4px 6px',
					},
				},
				h('i', { className: 'ti ti-clock', style: { marginRight: '0.25em' } }),
				h(PakkiTime, { time: unixtime * 1000, mode: 'detail' }),
				);
			}
			case 'clickable':
				return h('span', {
					key: nodePath,
					style: { userSelect: 'none' },
					onClick: (ev: ReactMouseEvent<HTMLSpanElement>) => {
						ev.stopPropagation();
						ev.preventDefault();
						const clickEv = typeof args.ev === 'string' ? args.ev : '';
						onClickEv?.(clickEv);
					},
				}, ...renderNodes(token.children, scale, false, nodePath, inLink));
		}

		if (fnStyle === undefined) {
			return h('span', { key: nodePath },
				`$[${token.props.name} `,
				...renderNodes(token.children, childScale, false, nodePath, inLink),
				']',
			);
		}

		return h('span', {
			key: nodePath,
			style: { display: 'inline-block', ...fnStyle },
		}, ...renderNodes(token.children, childScale, false, nodePath, inLink));
	};

	const renderToken = (
		token: mfm.MfmNode,
		nodePath: string,
		scale: number,
		disableNyaize: boolean,
		inLink: boolean,
	): ReactNode => {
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
				return h(Fragment, { key: nodePath },
					lines.map((line, i) => h(Fragment, { key: i }, i > 0 ? h('br') : null, line)),
				);
			}
			case 'bold':
				return h('b', { key: nodePath }, ...renderNodes(token.children, scale, false, nodePath, inLink));
			case 'strike':
				return h('del', { key: nodePath }, ...renderNodes(token.children, scale, false, nodePath, inLink));
			case 'italic':
				return h('i', { key: nodePath, style: { fontStyle: 'oblique' } },
					...renderNodes(token.children, scale, false, nodePath, inLink));
			case 'fn':
				return renderFn(token, nodePath, scale, disableNyaize, inLink);
			case 'small':
				return h('small', { key: nodePath, style: { opacity: 0.7 } },
					...renderNodes(token.children, scale, false, nodePath, inLink));
			case 'center':
				return h('div', { key: nodePath, style: { textAlign: 'center' } },
					...renderNodes(token.children, scale, false, nodePath, inLink));
			case 'url':
				return h(PakkiUrl, {
					key: nodePath,
					url: token.props.url,
					rel: 'nofollow noopener',
					navigationBehavior: linkNavigationBehavior,
				});
			case 'link':
				return h(PakkiLink, {
					key: nodePath,
					url: token.props.url,
					rel: 'nofollow noopener',
					navigationBehavior: linkNavigationBehavior,
				}, ...renderNodes(token.children, scale, true, nodePath, true));
			case 'mention': {
				const mentionHost = resolveMentionHost(token);
				return h(PakkiMention, {
					key: nodePath,
					username: token.props.username,
					host: mentionHost,
					navigationBehavior: linkNavigationBehavior,
				});
			}
			case 'hashtag': {
				const to = isNote
					? `/tags/${encodeURIComponent(token.props.hashtag)}`
					: `/user-tags/${encodeURIComponent(token.props.hashtag)}`;
				return h('a', {
					key: nodePath,
					href: to,
					style: { color: 'var(--MI_THEME-hashtag)' },
					onContextMenu: mfmCtx?.onContextMenuLink
						? (ev: ReactMouseEvent<HTMLAnchorElement>) => {
							ev.stopPropagation();
							mfmCtx.onContextMenuLink?.(to, ev);
						}
						: undefined,
					onClick: (ev: ReactMouseEvent<HTMLAnchorElement>) => {
						ev.stopPropagation();
						if (!ev.metaKey && !ev.ctrlKey && !ev.shiftKey && !ev.altKey && ev.button === 0) {
							ev.preventDefault();
							navigate(to, linkNavigationBehavior);
						}
					},
				}, `#${token.props.hashtag}`);
			}
			case 'blockCode':
				return h(PakkiCode, {
					key: nodePath,
					code: token.props.code,
					lang: token.props.lang ?? undefined,
				});
			case 'inlineCode':
				return h(PakkiCodeInline, {
					key: nodePath,
					code: token.props.code,
				});
			case 'quote':
				return !nowrap
					? h('div', { key: nodePath, style: QUOTE_STYLE }, ...renderNodes(token.children, scale, true, nodePath, inLink))
					: h('span', { key: nodePath, style: QUOTE_STYLE }, ...renderNodes(token.children, scale, true, nodePath, inLink));
			case 'emojiCode': {
				const isLocal = author?.host == null || Boolean(mfmCtx?.hasLocalEmoji?.(token.props.name));
				if (isLocal) {
					return h(PakkiCustomEmoji, {
						key: nodePath,
						name: token.props.name,
						normal: plain,
						host: null,
						useOriginalSize: scale >= 2.5,
						menu: enableEmojiMenu,
						menuReaction: getEmojiReactionAction ?? enableEmojiMenuReaction,
						fallbackToImage: false,
					});
				}
				if (emojiUrls && emojiUrls[token.props.name] == null) {
					return h('span', { key: nodePath }, `:${token.props.name}:`);
				}
				return h(PakkiCustomEmoji, {
					key: nodePath,
					name: token.props.name,
					url: emojiUrls?.[token.props.name],
					normal: plain,
					host: author.host,
					useOriginalSize: scale >= 2.5,
					menu: enableEmojiMenu,
					menuReaction: false,
				});
			}
			case 'unicodeEmoji':
				return h(PakkiEmoji, {
					key: nodePath,
					emoji: token.props.emoji,
					menu: enableEmojiMenu,
					menuReaction: getEmojiReactionAction ?? enableEmojiMenuReaction,
				});
			case 'mathInline':
			case 'mathBlock':
				return h('code', { key: nodePath }, token.props.formula);
			case 'search':
				return h(PakkiGoogle, { key: nodePath, q: token.props.query });
			case 'plain':
				return h('span', { key: nodePath }, ...renderNodes(token.children, scale, true, nodePath, inLink));
			default:
				return null;
		}
	};

	const renderNodes = (
		ast: mfm.MfmNode[],
		scale: number,
		disableNyaize = false,
		path = '',
		inLink = false,
	): ReactNode[] => {
		const output: ReactNode[] = [];
		for (let index = 0; index < ast.length; index++) {
			const token = ast[index];
			if (!token) continue;
			const nodePath = `${path}/${index}`;
			if (token.type === 'mention' && !plain && !inLink) {
				const { members, endIndex } = collectConsecutiveMentionGroup(ast, index, resolveMentionHost);
				output.push(h(PakkiMentionGroup, {
					key: `${nodePath}:mg`,
					members,
					navigationBehavior: linkNavigationBehavior,
				}));
				index = endIndex;
				continue;
			}
			output.push(renderToken(token, nodePath, scale, disableNyaize, inLink));
		}
		return output;
	};

	const rootStyle: CSSProperties = {
		...(nowrap
			? { whiteSpace: 'pre', wordWrap: 'normal', overflow: 'hidden', textOverflow: 'ellipsis' }
			: { whiteSpace: 'pre-wrap' }),
		...style,
	};

	return h('span', {
		className,
		style: rootStyle,
		onClick,
	}, ...renderNodes(rootAst, rootScale));
});
