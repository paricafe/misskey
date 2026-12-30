/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

export type WordMuteRule = string | readonly string[];

export type WordMuteNoteLike = {
	readonly userId: string;
	readonly cw?: string | null;
	readonly text?: string | null;
};

export type WordMuteNoteTreeLike = WordMuteNoteLike & {
	readonly reply?: WordMuteNoteLike | null;
	readonly renote?: WordMuteNoteLike | null;
};

export type WordMuteActorLike = {
	readonly id?: string | null;
};

type CompiledRule =
	| { kind: 'single'; keyword: string; rawRule: WordMuteRule }
	| { kind: 'multi'; keywords: string[]; rawRule: WordMuteRule }
	| { kind: 'regex'; regex: RegExp; rawRule: WordMuteRule };

type CompiledWordMuteMatcher = {
	combinedSingleRegex: RegExp | null;
	nonSingleRules: Array<Exclude<CompiledRule, { kind: 'single' }>>;
	allRules: CompiledRule[];
};

const REGEX_RULE_RE = /^\/(.+)\/(.*)$/;
const compiledMatcherCache = new WeakMap<readonly WordMuteRule[], CompiledWordMuteMatcher>();

function escapeRegExpLiteral(value: string): string {
	return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function compileRegexRule(filter: string): RegExp | null {
	const parts = REGEX_RULE_RE.exec(filter);
	if (parts == null) return null;
	try {
		const validated = new RegExp(parts[1]!, parts[2]!);
		return (validated.global || validated.sticky)
			? new RegExp(parts[1]!, parts[2]!.replace(/[gy]/g, ''))
			: validated;
	} catch {
		return null;
	}
}

function getCompiledMatcher(mutedWords: readonly WordMuteRule[]): CompiledWordMuteMatcher {
	const cached = compiledMatcherCache.get(mutedWords);
	if (cached) return cached;

	const uniqueSingleKeywords = new Set<string>();
	const nonSingleRules: Array<Exclude<CompiledRule, { kind: 'single' }>> = [];
	const allRules: CompiledRule[] = [];

	for (let i = 0; i < mutedWords.length; i++) {
		const rule = mutedWords[i]!;
		if (Array.isArray(rule)) {
			const cleaned = rule.filter((keyword) => keyword !== '');
			if (cleaned.length === 0) continue;
			if (cleaned.length === 1) {
				const keyword = cleaned[0]!;
				uniqueSingleKeywords.add(keyword);
				allRules.push({ kind: 'single', keyword, rawRule: rule });
			} else {
				const entry: Exclude<CompiledRule, { kind: 'single' }> = {
					kind: 'multi',
					keywords: cleaned,
					rawRule: rule,
				};
				nonSingleRules.push(entry);
				allRules.push(entry);
			}
		} else {
			const regex = compileRegexRule(rule as string);
			if (regex == null) continue;
			const entry: Exclude<CompiledRule, { kind: 'single' }> = {
				kind: 'regex',
				regex,
				rawRule: rule,
			};
			nonSingleRules.push(entry);
			allRules.push(entry);
		}
	}

	const combinedSingleRegex = uniqueSingleKeywords.size > 0
		? new RegExp(Array.from(uniqueSingleKeywords, escapeRegExpLiteral).join('|'))
		: null;

	const compiled: CompiledWordMuteMatcher = {
		combinedSingleRegex,
		nonSingleRules,
		allRules,
	};
	compiledMatcherCache.set(mutedWords, compiled);
	return compiled;
}

function extractTargetText(note: WordMuteNoteLike): string {
	const cw = note.cw;
	const body = note.text;
	if (!cw) return body ? body.trim() : '';
	if (!body) return cw.trim();
	return `${cw}\n${body}`.trim();
}

function matchesNonSingleRule(
	rule: Exclude<CompiledRule, { kind: 'single' }>,
	text: string,
): boolean {
	if (rule.kind === 'multi') {
		for (let i = 0; i < rule.keywords.length; i++) {
			if (!text.includes(rule.keywords[i]!)) return false;
		}
		return true;
	}
	return rule.regex.test(text);
}

export function testWordMute(
	note: WordMuteNoteLike,
	me: WordMuteActorLike | null | undefined,
	mutedWords: readonly WordMuteRule[] | null | undefined,
): boolean {
	if (!mutedWords || mutedWords.length === 0) return false;
	if (me?.id != null && note.userId === me.id) return false;

	const text = extractTargetText(note);
	if (text === '') return false;

	const matcher = getCompiledMatcher(mutedWords);
	if (matcher.combinedSingleRegex !== null && matcher.combinedSingleRegex.test(text)) {
		return true;
	}

	for (let i = 0; i < matcher.nonSingleRules.length; i++) {
		if (matchesNonSingleRule(matcher.nonSingleRules[i]!, text)) {
			return true;
		}
	}

	return false;
}

export function matchWordMute<TRule extends WordMuteRule>(
	note: WordMuteNoteLike,
	me: WordMuteActorLike | null | undefined,
	mutedWords: readonly TRule[] | null | undefined,
): TRule[] | false {
	if (!mutedWords || mutedWords.length === 0) return false;
	if (me?.id != null && note.userId === me.id) return false;

	const text = extractTargetText(note);
	if (text === '') return false;

	const matcher = getCompiledMatcher(mutedWords);
	const singleHit = matcher.combinedSingleRegex !== null && matcher.combinedSingleRegex.test(text);
	if (!singleHit && matcher.nonSingleRules.length === 0) {
		return false;
	}

	const candidates = singleHit ? matcher.allRules : matcher.nonSingleRules;
	let matched: TRule[] | null = null;
	for (let i = 0; i < candidates.length; i++) {
		const entry = candidates[i]!;
		const isHit = entry.kind === 'single'
			? text.includes(entry.keyword)
			: matchesNonSingleRule(entry, text);
		if (isHit) {
			if (matched === null) matched = [];
			matched.push(entry.rawRule as TRule);
		}
	}

	return matched ?? false;
}

export function testNoteWordMute(
	noteToCheck: WordMuteNoteTreeLike,
	user: WordMuteActorLike | null | undefined,
	mutedWords: readonly WordMuteRule[] | null | undefined,
): boolean {
	if (!mutedWords || mutedWords.length === 0) return false;
	return testWordMute(noteToCheck, user, mutedWords)
		|| (noteToCheck.reply != null && testWordMute(noteToCheck.reply, user, mutedWords))
		|| (noteToCheck.renote != null && testWordMute(noteToCheck.renote, user, mutedWords));
}

export function matchNoteWordMute<TRule extends WordMuteRule>(
	noteToCheck: WordMuteNoteTreeLike,
	user: WordMuteActorLike | null | undefined,
	mutedWords: readonly TRule[] | null | undefined,
): TRule[] | false {
	if (!mutedWords || mutedWords.length === 0) return false;

	const result = matchWordMute(noteToCheck, user, mutedWords);
	if (Array.isArray(result)) return result;

	if (noteToCheck.reply != null) {
		const replyResult = matchWordMute(noteToCheck.reply, user, mutedWords);
		if (Array.isArray(replyResult)) return replyResult;
	}

	if (noteToCheck.renote != null) {
		const renoteResult = matchWordMute(noteToCheck.renote, user, mutedWords);
		if (Array.isArray(renoteResult)) return renoteResult;
	}

	return false;
}
