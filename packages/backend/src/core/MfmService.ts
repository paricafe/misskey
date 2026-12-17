/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { URL } from 'node:url';
import { Inject, Injectable } from '@nestjs/common';
import * as htmlParser from 'node-html-parser';
import type * as mfm from 'mfm-js';
import { DI } from '@/di-symbols.js';
import type { Config } from '@/config.js';
import { normalizeTag } from '@/misc/normalize-tag.js';
import type { IMentionedRemoteUsers } from '@/models/Note.js';
import { bindThis } from '@/decorators.js';
import { escapeHtml } from '@/misc/escape-html.js';
import { parseUntrustedHtml } from '@/misc/parse-untrusted-html.js';

const urlRegex = /^https?:\/\/[\w\/:%#@$&?!()\[\]~.,=+\-]+/;
const urlRegexFull = /^https?:\/\/[\w\/:%#@$&?!()\[\]~.,=+\-]+$/;

const WRAP_TAGS: Record<string, readonly [string, string]> = {
	H1: ['【', '】\n'],
	B: ['**', '**'],
	STRONG: ['**', '**'],
	SMALL: ['<small>', '</small>'],
	S: ['~~', '~~'],
	DEL: ['~~', '~~'],
	I: ['<i>', '</i>'],
	EM: ['<i>', '</i>'],
	CODE: ['`', '`'],
};

const PREFIX_TAGS: Record<string, string> = {
	P: '\n\n', H2: '\n\n', H3: '\n\n', H4: '\n\n', H5: '\n\n', H6: '\n\n',
	DIV: '\n', HEADER: '\n', FOOTER: '\n', ARTICLE: '\n', LI: '\n', DT: '\n', DD: '\n',
};

@Injectable()
export class MfmService {
	constructor(@Inject(DI.config) private config: Config) {}

	@bindThis
	public fromHtml(html: string, options: { hashtagNames?: string[]; hasQuote?: boolean } = {}): string {
		html = html.replace(/<br\s?\/?>\r?\n/gi, '\n');
		const normalizedHashtags = options.hashtagNames == null ? undefined : new Set(options.hashtagNames.map(normalizeTag));
		const doc = parseUntrustedHtml(`<div>${html}</div>`);
		let text = '';

		if (options.hasQuote) {
			for (const n of doc.children[0].children) {
				if (n.classList.contains('quote-inline') && n.querySelector('a') != null) {
					for (let k = 0; k < 2; k++) {
						const prev = n.previousElementSibling;
						if (prev?.tagName === 'BR' && n.previousSibling === prev) prev.remove();
						else break;
					}
					n.remove();
					break;
				}
			}
		}

		const getText = (node: htmlParser.Node): string => {
			if (node instanceof htmlParser.TextNode) return node.textContent;
			if (!(node instanceof htmlParser.HTMLElement)) return '';
			if (node.tagName === 'BR') return '\n';
			return node.childNodes != null ? node.childNodes.map(getText).join('') : '';
		};

		const analyzeChildren = (nodes: htmlParser.Node[] | null) => {
			if (nodes != null) for (const n of nodes) analyze(n);
		};

		const analyze = (node: htmlParser.Node) => {
			if (node instanceof htmlParser.TextNode) { text += node.textContent; return; }
			if (!(node instanceof htmlParser.HTMLElement)) return;

			if (node.tagName === 'BR') { text += '\n'; return; }
			if (node.tagName === 'A') {
				const txt = getText(node);
				const { rel, href } = node.attributes;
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
			if (node.tagName === 'RUBY') {
				let ruby: [string, string][] = [];
				for (const child of node.childNodes) {
					if (child instanceof htmlParser.TextNode && !/\s|\[|\]/.test(child.textContent)) { ruby.push([child.textContent, '']); continue; }
					if (!(child instanceof htmlParser.HTMLElement) || child.tagName === 'RP') continue;
					// 要素を含むrtは、部分木の走査を避けるため通常のテキストとして扱う
					if (child.tagName === 'RT' && ruby.length > 0 && !child.childNodes.some(n => n instanceof htmlParser.HTMLElement)) {
						const rt = getText(child);
						if (!/\s|\[|\]/.test(rt)) { ruby.at(-1)![1] = rt; continue; }
					}
					ruby = [];
					analyzeChildren(node.childNodes);
					break;
				}
				for (const [base, rt] of ruby) text += `$[ruby ${base} ${rt}]`;
				return;
			}
			if (node.tagName === 'PRE') {
				const c = node.childNodes[0];
				if (node.childNodes.length === 1 && c instanceof htmlParser.HTMLElement && c.tagName === 'CODE') {
					text += `\n\`\`\`\n${getText(c)}\n\`\`\`\n`;
				} else if (node.childNodes.length === 1 && c instanceof htmlParser.TextNode && c.textContent.startsWith('<code>') && c.textContent.endsWith('</code>')) {
					text += `\n\`\`\`\n${c.textContent.slice(6, -7)}\n\`\`\`\n`;
				} else {
					analyzeChildren(node.childNodes);
				}
				return;
			}
			if (node.tagName === 'BLOCKQUOTE') {
				const t = getText(node);
				if (t) text += `\n> ${t.split('\n').join('\n> ')}`;
				return;
			}
			const wrap = WRAP_TAGS[node.tagName];
			if (wrap) { text += wrap[0]; analyzeChildren(node.childNodes); text += wrap[1]; return; }
			const prefix = PREFIX_TAGS[node.tagName];
			if (prefix) text += prefix;
			analyzeChildren(node.childNodes);
		};

		for (const n of doc.childNodes) analyze(n);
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
