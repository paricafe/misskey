/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { cleanup, fireEvent, render, waitFor } from '@testing-library/vue';
import { defineComponent, h, nextTick, ref, shallowReactive } from 'vue';
import type * as Misskey from 'misskey-js';
import { clearMfmAstCachesForTest, parseMfmCached } from '@@/js/mfm-renderer.js';
import {
	ANTENNA_HIGHLIGHT_REGISTRY_KEY,
	ANTENNA_HIGHLIGHT_REGISTRY_SCOPE,
	resolveNoteMatchedKeywords,
} from '@@/js/antenna-keyword-highlight.js';

const mockState = vi.hoisted(() => ({
	apiMock: vi.fn(),
	apiWithDialogMock: vi.fn(),
	confirmMock: vi.fn(),
	successMock: vi.fn(),
	popupMenuMock: vi.fn(),
	preferences: {
		advancedMfm: true,
		animatedMfm: false,
		emojiStyle: 'twemoji',
		showNoteActionsOnlyHover: false,
		skipNoteRender: false,
		noteClickToOpen: false,
		showSoftWordMutedWord: false,
		disableReactionsViewer: true,
		enableTranslateButton: false,
		useStickyIcons: false,
		enableFallbackReactButton: false,
		showReactionsCount: false,
		showClipButtonInNoteFooter: false,
	},
	customEmojisMap: new Map<string, { url: string }>(),
	async stub(tag: string, testId: string) {
		const { defineComponent: dc, h: vh } = await import('vue');
		return {
			default: dc({
				inheritAttrs: false,
				setup(_props, { attrs, slots }) {
					return () => vh(tag, { 'data-testid': testId, ...attrs }, slots.default?.());
				},
			}),
		};
	},
}));

const makeStub = (tag: string, testId: string) => defineComponent({
	inheritAttrs: false,
	setup(_props, { attrs, slots }) {
		return () => h(tag, { 'data-testid': testId, ...attrs }, slots.default?.());
	},
});

vi.mock('@/components/global/MkUrl.vue', async () => {
	const { defineComponent: dc, h: vh } = await import('vue');
	return { default: dc({ props: ['url'], setup: (p) => () => vh('a', { 'data-testid': 'url', href: p.url }, p.url) }) };
});
vi.mock('@/components/global/MkTime.vue', () => mockState.stub('span', 'time'));
vi.mock('@/components/MkLink.vue', () => mockState.stub('a', 'link'));
vi.mock('@/components/MkMention.vue', async () => {
	const { defineComponent: dc, h: vh } = await import('vue');
	return { default: dc({ props: ['username', 'host'], setup: (p) => () => vh('span', { 'data-testid': 'mention' }, `@${p.username}`) }) };
});
vi.mock('@/components/global/MkEmoji.vue', async () => {
	const { defineComponent: dc, h: vh } = await import('vue');
	return { default: dc({ props: ['emoji'], setup: (p) => () => vh('span', { 'data-testid': 'emoji' }, p.emoji) }) };
});
vi.mock('@/components/global/MkCustomEmoji.vue', async () => {
	const { defineComponent: dc, h: vh } = await import('vue');
	return { default: dc({ props: ['name'], setup: (p) => () => vh('span', { 'data-testid': 'custom-emoji' }, `:${p.name}:`) }) };
});
vi.mock('@/components/MkCode.vue', async () => {
	const { defineComponent: dc, h: vh } = await import('vue');
	return { default: dc({ props: ['code'], setup: (p) => () => vh('pre', { 'data-testid': 'block-code' }, p.code) }) };
});
vi.mock('@/components/MkCodeInline.vue', async () => {
	const { defineComponent: dc, h: vh } = await import('vue');
	return { default: dc({ props: ['code'], setup: (p) => () => vh('code', { 'data-testid': 'inline-code' }, p.code) }) };
});
vi.mock('@/components/MkGoogle.vue', () => mockState.stub('div', 'search'));
vi.mock('@/components/MkSparkle.vue', () => mockState.stub('span', 'sparkle'));
vi.mock('@/components/global/MkA.vue', async () => {
	const { defineComponent: dc, h: vh } = await import('vue');
	return {
		default: dc({
			props: ['to'],
			setup: (p, { attrs, slots }) => () => vh('a', { 'data-testid': 'mk-a', href: p.to, ...attrs }, slots.default?.()),
		}),
	};
});
vi.mock('@/preferences.js', () => ({ prefer: { s: mockState.preferences } }));
vi.mock('@/custom-emojis.js', () => ({ customEmojisMap: mockState.customEmojisMap }));
vi.mock('@/utility/misskey-api.js', () => ({ misskeyApi: mockState.apiMock }));
vi.mock('@/i.js', () => ({ $i: { id: 'user-1', username: 'alice', host: null } }));
vi.mock('@/i18n.js', () => ({
	i18n: {
		ts: new Proxy({ _antennaSources: { all: 'All', users: 'Users', userBlacklist: 'Blacklist' } }, {
			get: (target, prop) => typeof prop === 'string' && prop in target ? target[prop as keyof typeof target] : String(prop),
		}),
		tsx: new Proxy({}, { get: (_target, prop) => () => String(prop) }),
	},
}));
vi.mock('@/os.js', () => ({
	apiWithDialog: mockState.apiWithDialogMock,
	confirm: mockState.confirmMock,
	success: mockState.successMock,
	popupMenu: mockState.popupMenuMock,
	selectUser: vi.fn(),
}));
vi.mock('@/router', () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock('@/router.js', () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock('@/utility/route-warmup.js', () => ({ prefetchResolvedRoute: vi.fn() }));
vi.mock('@/utility/emoji-warmup.js', () => ({ warmClassicEmojiSearchIntent: vi.fn() }));
vi.mock('@/utility/url-preview.js', async () => {
	const { ref: vr } = await import('vue');
	return { isEnabledUrlPreview: vr(false) };
});
vi.mock('@/utility/get-note-summary.js', () => ({ getNoteSummary: (note: Misskey.entities.Note) => note.text ?? '' }));
vi.mock('@/utility/focus.js', () => ({ focusPrev: vi.fn(), focusNext: vi.fn() }));
vi.mock('@/filters/number.js', () => ({ default: (num: number) => String(num) }));
vi.mock('@/components/MkNoteSub.vue', async () => {
	const { defineComponent: dc, h: vh } = await import('vue');
	return {
		default: dc({
			props: ['note'],
			setup: (p) => () => vh('div', { 'data-testid': 'note-sub' }, p.note?.text ?? ''),
		}),
	};
});
vi.mock('@/components/MkNoteSimple.vue', async () => {
	const { defineComponent: dc, h: vh } = await import('vue');
	return {
		default: dc({
			props: ['note'],
			setup: (p) => () => vh('div', { 'data-testid': 'note-simple' }, p.note?.text ?? ''),
		}),
	};
});
vi.mock('@/components/MkNoteHeader.vue', () => mockState.stub('div', 'note-header'));
vi.mock('@/components/MkReactionsViewer.vue', () => mockState.stub('div', 'reactions'));
vi.mock('@/components/MkMediaList.vue', () => mockState.stub('div', 'media'));
vi.mock('@/components/MkCwButton.vue', async () => {
	const { defineComponent: dc, h: vh } = await import('vue');
	return {
		default: dc({
			props: ['modelValue'],
			emits: ['update:modelValue'],
			setup: (p, { emit }) => () => vh('button', {
				'data-testid': 'cw-toggle',
				onClick: () => emit('update:modelValue', !p.modelValue),
			}, p.modelValue ? 'hide' : 'show'),
		}),
	};
});
vi.mock('@/components/MkPoll.vue', () => mockState.stub('div', 'poll'));
vi.mock('@/components/MkUrlPreview.vue', () => mockState.stub('div', 'url-preview'));
vi.mock('@/composables/use-collapse-animation.js', async () => {
	const { ref: vr } = await import('vue');
	return { isAnimating: vr(false), useCollapseAnimation: () => ({ isAnimating: vr(false) }) };
});
vi.mock('@/composables/use-note.js', async () => {
	const { ref: vr, shallowReactive: vsr } = await import('vue');
	const { parseMfmCached: pmc } = await import('@@/js/mfm-renderer.js');
	return {
		useNote: (props: { note: Misskey.entities.Note }) => {
			const isRenote = !props.note.isHidden && props.note.text == null && props.note.cw == null && props.note.renoteId != null;
			const appearNote = vsr(isRenote && props.note.renote ? props.note.renote : props.note);
			return {
				note: props.note,
				appearNote,
				$appearNote: appearNote,
				hideByPlugin: vr(false),
				isRenote,
				showContent: vr(false),
				translating: vr(false),
				translation: vr(null),
				muted: vr(false),
				hardMuted: vr(false),
				collapsed: vr(false),
				renoteCollapsed: vr(false),
				inReplyToCollapsed: vr(false),
				parsed: appearNote.text ? pmc(appearNote.text) : null,
				urls: vr([]),
				isLong: vr(false),
				canRenote: vr(true),
				canTranslate: vr(false),
				renote: vi.fn(),
				reply: vi.fn(),
				react: vi.fn(),
				reactViaMfmEmoji: vi.fn(),
				toggleReact: vi.fn(),
				onContextmenu: vi.fn(),
				showMenu: vi.fn(),
				clip: vi.fn(),
				showRenoteMenu: vi.fn(),
				translate: vi.fn(),
				blur: vi.fn(),
			};
		},
	};
});
vi.mock('@/components/MkButton.vue', async () => {
	const { defineComponent: dc, h: vh } = await import('vue');
	return {
		default: dc({
			emits: ['click'],
			setup: (_props, { slots, emit }) => () => vh('button', { type: 'button', onClick: (ev: Event) => emit('click', ev) }, slots.default?.()),
		}),
	};
});
vi.mock('@/components/MkInput.vue', async () => {
	const { defineComponent: dc, h: vh } = await import('vue');
	return {
		default: dc({
			props: ['modelValue'],
			emits: ['update:modelValue'],
			setup: (p, { slots, emit }) => () => vh('label', [slots.label?.(), vh('input', { value: p.modelValue, onInput: (ev: Event) => emit('update:modelValue', (ev.target as HTMLInputElement).value) })]),
		}),
	};
});
vi.mock('@/components/MkTextarea.vue', async () => {
	const { defineComponent: dc, h: vh } = await import('vue');
	return {
		default: dc({
			props: ['modelValue'],
			emits: ['update:modelValue'],
			setup: (p, { slots, emit }) => () => vh('label', [slots.label?.(), vh('textarea', { value: p.modelValue, onInput: (ev: Event) => emit('update:modelValue', (ev.target as HTMLTextAreaElement).value) })]),
		}),
	};
});
vi.mock('@/components/MkSelect.vue', async () => {
	const { defineComponent: dc, h: vh } = await import('vue');
	return {
		default: dc({
			props: ['modelValue', 'items'],
			emits: ['update:modelValue'],
			setup: (_props, { slots }) => () => vh('div', slots.label?.()),
		}),
	};
});
vi.mock('@/components/MkSwitch.vue', async () => {
	const { defineComponent: dc, h: vh } = await import('vue');
	return {
		default: dc({
			props: ['modelValue'],
			emits: ['update:modelValue'],
			setup: (p, { slots, emit }) => () => vh('label', [
				vh('input', {
					type: 'checkbox',
					checked: Boolean(p.modelValue),
					onChange: (ev: Event) => emit('update:modelValue', (ev.target as HTMLInputElement).checked),
				}),
				slots.default?.(),
			]),
		}),
	};
});
import Mfm from '@/components/global/MkMfm.js';
import MkNoteBody from '@/components/MkNote.body.vue';
import MkAntennaEditor from '@/components/MkAntennaEditor.vue';
import {
	handleClassicAntennaHighlightRegistryUpdated,
	isClassicAntennaHighlightEnabled,
	pruneClassicAntennaHighlights,
	reconcileClassicAntennaHighlightScopeRecord,
	removeClassicAntennaHighlight,
	resetClassicAntennaHighlightForTest,
	setClassicAntennaHighlightEnabled,
} from '@/utility/antenna-highlight.js';

function makeUser(isCat = false): Misskey.entities.UserLite {
	return {
		id: 'u1',
		username: 'alice',
		name: 'Alice',
		host: null,
		avatarUrl: '/avatar.png',
		avatarBlurhash: null,
		avatarDecorations: [],
		isBot: false,
		isCat,
		emojis: {},
		onlineStatus: 'online',
		badgeRoles: [],
	};
}

function makeNote(overrides: Partial<Misskey.entities.Note> = {}): Misskey.entities.Note {
	return {
		id: 'n1',
		createdAt: '2026-01-01T00:00:00.000Z',
		userId: 'u1',
		user: makeUser(),
		text: null,
		cw: null,
		visibility: 'public',
		renoteCount: 0,
		repliesCount: 0,
		reactions: {},
		reactionEmojis: {},
		reactionCount: 0,
		reactionAcceptance: null,
		...overrides,
	};
}

function makeAntenna(overrides: Partial<Misskey.entities.Antenna> = {}): Misskey.entities.Antenna {
	return {
		id: 'ant-1',
		createdAt: '2026-01-01T00:00:00.000Z',
		name: 'Watch',
		src: 'all',
		userListId: null,
		users: [],
		keywords: [['alpha']],
		excludeKeywords: [],
		excludeBots: false,
		withReplies: false,
		withFile: false,
		excludeNotesInSensitiveChannel: false,
		caseSensitive: false,
		localOnly: false,
		isActive: true,
		hasUnreadNote: false,
		notify: false,
		...overrides,
	};
}

describe('Classic antenna keyword underline integration', () => {
	beforeEach(() => {
		window.localStorage.clear();
		clearMfmAstCachesForTest();
		mockState.apiMock.mockReset().mockResolvedValue(undefined);
		mockState.apiWithDialogMock.mockReset();
		mockState.confirmMock.mockReset().mockResolvedValue({ canceled: false });
		mockState.successMock.mockReset();
		mockState.popupMenuMock.mockReset();
		resetClassicAntennaHighlightForTest('user-1');
	});

	afterEach(cleanup);

	test('mfm-renderer slices before nyaize, keeps hashtag/emoji/url highlights, protects blur/mention/code/plain, and leaves cached AST untouched', () => {
		const text = 'バナナ\n#alphaTopic 🎨 :blob: https://example.com/alpha @alpha `alpha`\n```js\nalpha\n```\n$[blur alpha] $[ruby バナナ|ばなな] <plain>@alpha</plain> $\\(alpha\\)$';
		const ast = parseMfmCached(text);
		const astSnapshot = JSON.stringify(ast);
		const keywords = resolveNoteMatchedKeywords(
			{
				keywords: [['バナナ', 'alpha', '🎨', ':blob:', 'ばなな']],
				caseSensitive: false,
			},
			{ text },
		);

		const rendered = render(Mfm, {
			props: {
				text,
				parsedNodes: ast,
				author: makeUser(true),
				nyaize: 'respect',
				highlightKeywords: keywords,
				highlightCaseSensitive: false,
			},
		});

		const marks = Array.from(rendered.container.querySelectorAll('mark._antennaHighlight'));
		const markTexts = marks.map((el) => el.textContent);
		expect(markTexts).toContain('バニャニャ');
		expect(markTexts).toContain('alpha');
		expect(markTexts).toContain('🎨');
		expect(markTexts).toContain(':blob:');
		expect(markTexts).toContain('https://example.com/alpha');
		expect(markTexts).toContain('ばにゃにゃ');
		expect(rendered.container.querySelector('[data-testid="mk-a"]')?.getAttribute('href')).toBe('/tags/alphaTopic');
		expect(rendered.container.querySelector('[data-testid="mk-a"] mark._antennaHighlight')?.textContent).toBe('alpha');
		expect(rendered.container.querySelector('._mfm_blur_ mark._antennaHighlight')?.textContent).toBe('alpha');
		expect(rendered.container.querySelector('[data-testid="mention"] mark')).toBeNull();
		expect(rendered.container.querySelector('[data-testid="inline-code"] mark')).toBeNull();
		expect(rendered.container.querySelector('[data-testid="block-code"] mark')).toBeNull();
		expect(JSON.stringify(ast)).toBe(astSnapshot);

		const plainRendered = render(Mfm, {
			props: {
				text: 'alpha plain text',
				plain: true,
				highlightKeywords: [{ raw: 'alpha', needle: 'alpha' }],
				highlightCaseSensitive: false,
			},
		});
		expect(plainRendered.container.querySelectorAll('mark._antennaHighlight')).toHaveLength(0);
	});

	test('MkNote.body highlights only active non-renote main note, prevents collapsed CW spoiler leak, and updates reactively', async () => {
		const antenna = ref<Misskey.entities.Antenna | null>(makeAntenna({
			id: 'ant-live',
			keywords: [['secret', 'title']],
		}));
		setClassicAntennaHighlightEnabled('ant-live', true);

		const note = makeNote({
			id: 'cw-note',
			cw: 'title warning',
			text: 'secret body',
			replyId: 'parent-1',
			reply: makeNote({ id: 'parent-1', text: 'secret title reply' }),
			renoteId: 'quote-1',
			renote: makeNote({ id: 'quote-1', text: 'secret title quoted' }),
		});

		const globalConfig = {
			components: {
				Mfm,
				MkA: makeStub('a', 'mk-a'),
				MkAvatar: makeStub('div', 'avatar'),
				MkTime: makeStub('span', 'time'),
				MkUserName: makeStub('span', 'user-name'),
				MkLoading: makeStub('div', 'loading'),
				I18n: makeStub('span', 'i18n'),
			},
			directives: {
				hotkey: () => {},
				userPreview: () => {},
			},
			provide: {
				currentAntenna: antenna,
			},
		};

		const view = render(MkNoteBody, {
			props: { note },
			global: globalConfig,
		});

		const initialMarks = Array.from(view.container.querySelectorAll('mark._antennaHighlight')).map((el) => el.textContent);
		expect(initialMarks).toEqual(['title']);
		expect(view.container.querySelector('[data-testid="note-sub"] mark')).toBeNull();

		await fireEvent.click(view.getByTestId('cw-toggle'));
		const expandedMarks = Array.from(view.container.querySelectorAll('mark._antennaHighlight')).map((el) => el.textContent);
		expect(expandedMarks).toEqual(['title', 'secret']);
		expect(view.container.querySelector('[data-testid="note-simple"] mark')).toBeNull();

		setClassicAntennaHighlightEnabled('ant-live', false);
		await nextTick();
		expect(view.container.querySelectorAll('mark._antennaHighlight')).toHaveLength(0);

		setClassicAntennaHighlightEnabled('ant-live', true);
		const pureRenote = makeNote({
			id: 'rn-1',
			text: null,
			cw: null,
			renoteId: 'orig-1',
			renote: makeNote({ id: 'orig-1', text: 'secret title original' }),
		});
		const renoteView = render(MkNoteBody, {
			props: { note: pureRenote },
			global: globalConfig,
		});
		expect(renoteView.container.querySelectorAll('mark._antennaHighlight')).toHaveLength(0);
	});

	test('sync store persists, reconciles LWW, handles registryUpdated, prunes stale ids, and wires MkAntennaEditor create/delete', async () => {
		setClassicAntennaHighlightEnabled('ant-1', true);
		expect(isClassicAntennaHighlightEnabled('ant-1')).toBe(true);
		await waitFor(() => expect(mockState.apiMock).toHaveBeenCalledWith('i/registry/set', expect.objectContaining({
			scope: [...ANTENNA_HIGHLIGHT_REGISTRY_SCOPE],
			key: ANTENNA_HIGHLIGHT_REGISTRY_KEY,
			value: expect.objectContaining({ byId: { 'ant-1': true } }),
		})));

		await reconcileClassicAntennaHighlightScopeRecord({
			[ANTENNA_HIGHLIGHT_REGISTRY_KEY]: { byId: { 'ant-2': true }, updatedAt: Date.now() + 10_000 },
		});
		expect(isClassicAntennaHighlightEnabled('ant-1')).toBe(false);
		expect(isClassicAntennaHighlightEnabled('ant-2')).toBe(true);

		handleClassicAntennaHighlightRegistryUpdated({
			scope: [...ANTENNA_HIGHLIGHT_REGISTRY_SCOPE],
			key: ANTENNA_HIGHLIGHT_REGISTRY_KEY,
			value: { byId: { 'ant-2': true, 'ant-3': true }, updatedAt: Date.now() + 20_000 },
		});
		expect(isClassicAntennaHighlightEnabled('ant-3')).toBe(true);

		pruneClassicAntennaHighlights(['ant-3']);
		expect(isClassicAntennaHighlightEnabled('ant-2')).toBe(false);
		expect(isClassicAntennaHighlightEnabled('ant-3')).toBe(true);

		removeClassicAntennaHighlight('ant-3');
		expect(isClassicAntennaHighlightEnabled('ant-3')).toBe(false);

		mockState.apiWithDialogMock.mockResolvedValueOnce(makeAntenna({ id: 'ant-created', name: 'New' }));
		const createView = render(MkAntennaEditor);
		const highlightCheckbox = createView.getByLabelText('antennaHighlightKeywords') as HTMLInputElement;
		await fireEvent.click(highlightCheckbox);
		await fireEvent.click(createView.getByRole('button', { name: 'save' }));
		await waitFor(() => expect(isClassicAntennaHighlightEnabled('ant-created')).toBe(true));

		const editView = render(MkAntennaEditor, { props: { antenna: makeAntenna({ id: 'ant-created' }) } });
		await fireEvent.click(editView.getByRole('button', { name: 'delete' }));
		await waitFor(() => expect(isClassicAntennaHighlightEnabled('ant-created')).toBe(false));
	});
});
