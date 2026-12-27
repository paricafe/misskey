/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { URL } from 'node:url';
import { Inject, Injectable } from '@nestjs/common';
import { isTag, isText, type ChildNode } from 'domhandler';
import { findOne, removeElement } from 'domutils';
import { DI } from '@/di-symbols.js';
import type { Config } from '@/config.js';
import { normalizeTag } from '@/misc/normalize-tag.js';
import type { IMentionedRemoteUsers } from '@/models/Note.js';
import { bindThis } from '@/decorators.js';
import { escapeHtml } from '@/misc/escape-html.js';
import { hasClass, parseUntrustedHtml } from '@/misc/parse-untrusted-html.js';
import type * as mfm from 'mfm-js';

const urlRegex = /^https?:\/\/[\w\/:%#@$&?!()\[\]~.,=+\-]+/;
const urlRegexFull = /^https?:\/\/[\w\/:%#@$&?!()\[\]~.,=+\-]+$/;

const WRAP_TAGS: Record<string, readonly [string, string]> = {
	h1: ['【', '】\n'],
	b: ['**', '**'],
	strong: ['**', '**'],
	small: ['<small>', '</small>'],
	s: ['~~', '~~'],
	del: ['~~', '~~'],
	i: ['<i>', '</i>'],
	em: ['<i>', '</i>'],
	code: ['`', '`'],
};

const PREFIX_TAGS: Record<string, string> = {
	p: '\n\n', h2: '\n\n', h3: '\n\n', h4: '\n\n', h5: '\n\n', h6: '\n\n',
	div: '\n', header: '\n', footer: '\n', article: '\n', li: '\n', dt: '\n', dd: '\n',
};

@Injectable()
export class MfmService {
	constructor(@Inject(DI.config) private config: Config) {}

	@bindThis
	public fromHtml(html: string, options: { hashtagNames?: string[]; hasQuote?: boolean } = {}): string {
		html = html.replace(/<br\s?\/?>\r?\n/gi, '\n');
		const normalizedHashtags = options.hashtagNames == null ? undefined : new Set(options.hashtagNames.map(normalizeTag));
		const doc = parseUntrustedHtml(html);
		let text = '';

		if (options.hasQuote) {
			for (const n of doc.children) {
				if (isTag(n) && hasClass(n, 'quote-inline') && findOne(el => el.name === 'a', n.children) != null) {
					for (let k = 0; k < 2; k++) {
						const prev = n.prev;
						if (prev != null && isTag(prev) && prev.name === 'br') removeElement(prev);
						else break;
					}
					removeElement(n);
					break;
				}
			}
		}

		const getText = (node: ChildNode): string => {
			if (isText(node)) return node.data;
			if (!isTag(node)) return '';
			if (node.name === 'br') return '\n';
			return node.children.map(getText).join('');
		};

		const analyzeChildren = (nodes: ChildNode[]) => {
			for (const n of nodes) analyze(n);
		};

		const analyze = (node: ChildNode) => {
			if (isText(node)) { text += node.data; return; }
			if (!isTag(node)) return;

			if (node.name === 'br') { text += '\n'; return; }
			if (node.name === 'a') {
				const txt = getText(node);
				const { rel, href } = node.attribs;
				if (normalizedHashtags && href != null && normalizedHashtags.has(normalizeTag(txt))) {
					text += txt;
				} else if (txt.startsWith('@') && !(rel != null && rel.startsWith('me '))) {
					const part = txt.split('@');
					if (part.length === 2 && href) {
						const hostname = URL.parse(href)?.hostname;
						text += hostname ? `${txt}@${hostname}` : txt;
					} else if (part.length === 3) text += txt;
				} else if (href || txt) {
					if (!href) text += txt;
					else if (!txt || txt === href) text += href.match(urlRegexFull) ? href : `<${href}>`;
					else text += href.match(urlRegex) && !href.match(urlRegexFull) ? `[${txt}](<${href}>)` : `[${txt}](${href})`;
				}
				return;
			}
			if (node.name === 'ruby') {
				let ruby: [string, string][] = [];
				for (const child of node.children) {
					if (isText(child) && !/\s|\[|\]/.test(child.data)) { ruby.push([child.data, '']); continue; }
					if (!isTag(child) || child.name === 'rp') continue;
					if (child.name === 'rt' && ruby.length > 0 && !child.children.some(isTag)) {
						const rt = getText(child);
						if (!/\s|\[|\]/.test(rt)) { ruby.at(-1)![1] = rt; continue; }
					}
					ruby = [];
					analyzeChildren(node.children);
					break;
				}
				for (const [base, rt] of ruby) text += `$[ruby ${base} ${rt}]`;
				return;
			}
			if (node.name === 'pre') {
				const c = node.children[0];
				if (node.children.length === 1 && isTag(c) && c.name === 'code') {
					text += `\n\`\`\`\n${getText(c)}\n\`\`\`\n`;
				} else {
					analyzeChildren(node.children);
				}
				return;
			}
			if (node.name === 'blockquote') {
				const t = getText(node);
				if (t) text += `\n> ${t.split('\n').join('\n> ')}`;
				return;
			}
			const wrap = WRAP_TAGS[node.name];
			if (wrap) { text += wrap[0]; analyzeChildren(node.children); text += wrap[1]; return; }
			const prefix = PREFIX_TAGS[node.name];
			if (prefix) text += prefix;
			analyzeChildren(node.children);
		};

		analyzeChildren(doc.children);
		return text.trim();
	}

	@bindThis
	public toHtml(nodes: mfm.MfmNode[] | null, mentionedRemoteUsers: IMentionedRemoteUsers = [], extraHtml: string | null = null) {
		if (nodes == null) return null;

		const renderChildren = (children?: mfm.MfmNode[]): string => children == null ? '' : children.map(render).join('');
		const fnDefault = (node: mfm.MfmFn) => `<i>${renderChildren(node.children)}</i>`;
		const render = (node: mfm.MfmNode): string => {
			switch (node.type) {
				case 'bold': return `<b>${renderChildren(node.children)}</b>`;
				case 'small': return `<small>${renderChildren(node.children)}</small>`;
				case 'strike': return `<del>${renderChildren(node.children)}</del>`;
				case 'italic': return `<i>${renderChildren(node.children)}</i>`;
				case 'quote': return `<blockquote>${renderChildren(node.children)}</blockquote>`;
				case 'center': return `<div style="text-align: center;">${renderChildren(node.children)}</div>`;
				case 'plain': return `<span>${renderChildren(node.children)}</span>`;
				case 'blockCode': return `<pre><code>${escapeHtml(node.props.code)}</code></pre>`;
				case 'inlineCode': return `<code>${escapeHtml(node.props.code)}</code>`;
				case 'mathInline': return `<code>${escapeHtml(node.props.formula)}</code>`;
				case 'mathBlock': return `<pre><code>${escapeHtml(node.props.formula)}</code></pre>`;
				case 'emojiCode': return `\u200B:${escapeHtml(node.props.name)}:\u200B`;
				case 'unicodeEmoji': return node.props.emoji;
				case 'hashtag': return `<a href="${escapeHtml(`${this.config.url}/tags/${encodeURIComponent(node.props.hashtag)}`)}" rel="tag">#${escapeHtml(node.props.hashtag)}</a>`;
				case 'search': return `<a href="${escapeHtml(`https://www.google.com/search?q=${encodeURIComponent(node.props.query)}`)}">${escapeHtml(node.props.content)}</a>`;
				case 'text': return node.props.text.split(/\r\n|\r|\n/).map(escapeHtml).join('<br />');
				case 'url':
					try { return `<a href="${escapeHtml(new URL(node.props.url).href)}">${escapeHtml(node.props.url)}</a>`; } catch { return escapeHtml(node.props.url); }
				case 'link':
					try { return `<a href="${escapeHtml(new URL(node.props.url).href)}">${renderChildren(node.children)}</a>`; } catch { return `[${renderChildren(node.children)}](${escapeHtml(node.props.url)})`; }
				case 'mention': {
					const { username, host, acct } = node.props;
					const remote = mentionedRemoteUsers.find(u => u.username.toLowerCase() === username.toLowerCase() && u.host?.toLowerCase() === host?.toLowerCase());
					const href = remote ? (remote.url || remote.uri) : `${this.config.url}/${acct.endsWith(`@${this.config.url}`) ? acct.substring(0, acct.length - this.config.url.length - 1) : acct}`;
					try { return `<a href="${escapeHtml(new URL(href).href)}" class="u-url mention">${escapeHtml(acct)}</a>`; } catch { return escapeHtml(acct); }
				}
				case 'fn':
					if (node.props.name === 'unixtime') {
						const t = node.children[0].type === 'text' ? node.children[0].props.text : '';
						try {
							const iso = new Date(parseInt(t, 10) * 1000).toISOString();
							return `<time datetime="${escapeHtml(iso)}">${escapeHtml(iso)}</time>`;
						} catch { return fnDefault(node); }
					}
					if (node.props.name === 'ruby') {
						if (node.children.length === 1) {
							const c = node.children[0];
							const t = c.type === 'text' ? c.props.text : '';
							const idx = t.indexOf(t.includes('|') ? '|' : ' ');
							const base = idx === -1 ? t : t.slice(0, idx);
							const rt = idx === -1 ? '' : t.slice(idx + 1);
							return `<ruby>${escapeHtml(base)}<rp>(</rp><rt>${escapeHtml(rt)}</rt><rp>)</rp></ruby>`;
						}
						const rt = node.children.at(-1);
						if (!rt) return fnDefault(node);
						const rtText = rt.type === 'text' ? rt.props.text : '';
						return `<ruby>${renderChildren(node.children.slice(0, -1))}<rp>(</rp><rt>${escapeHtml(rtText.trim())}</rt><rp>)</rp></ruby>`;
					}
					return fnDefault(node);
			}
		};

		return `${renderChildren(nodes)}${extraHtml ?? ''}`;
	}
}
