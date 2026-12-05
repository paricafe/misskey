<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<template>
<div
	v-if="!muted && !hideByPlugin && !isDeleted"
	ref="rootEl"
	v-hotkey="keymap"
	:class="[$style.root, { [$style.floatingDrawerRoot]: props.isFloatingDrawerCard }]"
	tabindex="0"
>
	<div ref="threadStackEl" :data-pakki-drawer-live-root="props.isFloatingDrawerCard ? 'true' : undefined" :class="$style.threadStack">
		<div v-if="appearNote.reply && appearNote.reply.replyId">
			<div v-if="!conversationLoaded" style="padding: 16px">
				<MkButton style="margin: 0 auto;" primary rounded @click="loadConversation">{{ i18n.ts.loadConversation }}</MkButton>
			</div>
			<MkNoteSub v-for="note in conversation" :key="note.id" :class="$style.replyToMore" :note="note" :threadContinue="isPakkiUi"/>
		</div>
		<MkNoteSub v-if="appearNote.replyId" :note="appearNote?.reply ?? null" :class="$style.replyTo" :threadContinue="isPakkiUi && !isRenote"/>
		<div v-if="isRenote" :class="$style.renote">
			<MkAvatar :class="$style.renoteAvatar" :user="note.user" link preview/>
			<i class="ti ti-repeat" style="margin-right: 4px;"></i>
			<span :class="$style.renoteText">
				<I18n :src="i18n.ts.renotedBy" tag="span">
					<template #user>
						<MkA v-user-preview="note.userId" :class="$style.renoteName" :to="userPage(note.user)">
							<MkUserName :user="note.user"/>
						</MkA>
					</template>
				</I18n>
			</span>
			<div :class="$style.renoteInfo">
				<button ref="renoteTime" class="_button" :class="$style.renoteTime" @mousedown.prevent="showRenoteMenu()">
					<i v-if="isMyRenote" class="ti ti-dots" style="margin-right: 4px;"></i>
					<MkTime :time="note.createdAt"/>
				</button>
				<span v-if="note.visibility !== 'public'" style="margin-left: 0.5em;" :title="i18n.ts._visibility[note.visibility]">
					<i v-if="note.visibility === 'home'" class="ti ti-home"></i>
					<i v-else-if="note.visibility === 'followers'" class="ti ti-lock"></i>
					<i v-else-if="note.visibility === 'specified'" ref="specified" class="ti ti-mail"></i>
				</span>
				<span v-if="note.localOnly" style="margin-left: 0.5em;" :title="i18n.ts._visibility['disableFederation']"><i class="ti ti-rocket-off"></i></span>
			</div>
		</div>
		<div v-if="isRenote && note.renote == null" :class="$style.deleted">
			{{ i18n.ts.deletedNote }}
		</div>
		<article v-else :class="[$style.note, { [$style.noteWithParentThread]: isPakkiUi && Boolean(appearNote.replyId) && !isRenote }]" @contextmenu.stop="onContextmenu">
			<header :class="$style.noteHeader">
				<MkAvatar :class="$style.noteHeaderAvatar" :user="appearNote.user" indicator link preview/>
				<div :class="$style.noteHeaderBody">
					<div>
						<MkA v-user-preview="appearNote.user.id" :class="$style.noteHeaderName" :to="userPage(appearNote.user)">
							<MkUserName :nowrap="false" :user="appearNote.user"/>
						</MkA>
						<span v-if="appearNote.user.isBot" :class="$style.isBot">bot</span>
						<div :class="$style.noteHeaderInfo">
							<span v-if="appearNote.visibility !== 'public'" style="margin-left: 0.5em;" :title="i18n.ts._visibility[appearNote.visibility]">
								<i v-if="appearNote.visibility === 'home'" class="ti ti-home"></i>
								<i v-else-if="appearNote.visibility === 'followers'" class="ti ti-lock"></i>
								<i v-else-if="appearNote.visibility === 'specified'" ref="specified" class="ti ti-mail"></i>
							</span>
							<span v-if="appearNote.localOnly" style="margin-left: 0.5em;" :title="i18n.ts._visibility['disableFederation']"><i class="ti ti-rocket-off"></i></span>
						</div>
					</div>
					<div :class="$style.noteHeaderUsernameAndBadgeRoles">
						<div :class="$style.noteHeaderUsername">
							<MkAcct :user="appearNote.user" :interactiveHost="true"/>
						</div>
						<div v-if="appearNote.user.badgeRoles" :class="$style.noteHeaderBadgeRoles">
							<img v-for="(role, i) in appearNote.user.badgeRoles" :key="i" v-tooltip="role.name" :class="$style.noteHeaderBadgeRole" :src="role.iconUrl!"/>
						</div>
					</div>
					<MkInstanceTicker v-if="showTicker && !isPakkiUi" :host="appearNote.user.host" :instance="appearNote.user.instance"/>
				</div>
			</header>
			<div :class="$style.noteContent">
				<p v-if="appearNote.cw != null" :class="$style.cw">
					<Mfm
						v-if="appearNote.cw != ''"
						:text="appearNote.cw"
						:author="appearNote.user"
						:nyaize="'respect'"
						:enableEmojiMenu="true"
						:enableEmojiMenuReaction="true"
						class="_textAutoSpacing"
					/>
					<MkCwButton v-model="showContent" :text="appearNote.text" :renote="appearNote.renote" :files="appearNote.files" :poll="appearNote.poll"/>
				</p>
				<div v-if="appearNote.cw == null || showContent">
					<span v-if="appearNote.isHidden" style="opacity: 0.5">({{ i18n.ts.private }})</span>
					<MkA v-if="appearNote.replyId && !(isPakkiUi && !isRenote)" :class="$style.noteReplyTarget" :to="`/notes/${appearNote.replyId}`"><i class="ti ti-arrow-back-up"></i></MkA>
					<Mfm
						v-if="appearNote.text"
						:parsedNodes="parsed"
						:text="appearNote.text"
						:author="appearNote.user"
						:nyaize="'respect'"
						:emojiUrls="appearNote.emojis"
						:enableEmojiMenu="true"
						:enableEmojiMenuReaction="true"
						class="_selectable _textAutoSpacing"
					/>
					<a v-if="appearNote.renote != null" :class="$style.rn">RN:</a>
					<div v-if="enableTranslateButton && canTranslate && appearNote.text" style="padding-top: 5px; color: var(--MI_THEME-accent);">
						<button v-if="!(translating || translation)" ref="translateButton" class="_button" @click.stop="translate()"><i class="ti ti-language-hiragana"></i>{{ i18n.ts.translate }}</button>
						<button v-else class="_button" @click.stop="translation = null">{{ i18n.ts.close }}</button>
					</div>
					<div v-if="translating || translation" :class="$style.translation">
						<MkLoading v-if="translating" mini/>
						<div v-else-if="translation">
							<b>{{ i18n.tsx.translatedFrom({ x: translation.sourceLang }) }}: </b>
							<Mfm :text="translation.text" :author="appearNote.user" :nyaize="'respect'" :emojiUrls="appearNote.emojis" class="_selectable _textAutoSpacing"/>
						</div>
					</div>
					<div v-if="appearNote.files && appearNote.files.length > 0">
						<MkMediaList ref="galleryEl" :mediaList="appearNote.files" :user="appearNote.user"/>
					</div>
					<MkPoll
						v-if="appearNote.poll"
						:noteId="appearNote.id"
						:multiple="appearNote.poll.multiple"
						:expiresAt="appearNote.poll.expiresAt"
						:choices="$appearNote.pollChoices"
						:author="appearNote.user"
						:emojiUrls="appearNote.emojis"
						:class="$style.poll"
					/>
					<div v-if="isEnabledUrlPreview">
						<MkUrlPreview v-for="url in urls" :key="url" :url="url" :compact="true" :detail="true" style="margin-top: 6px;"/>
					</div>
					<div v-if="appearNote.renoteId" :class="$style.quote"><MkNoteSimple :note="appearNote?.renote ?? null" :class="$style.quoteNote"/></div>
				</div>
				<MkA v-if="appearNote.channel && !inChannel && !isPakkiUi" :class="$style.channel" :to="`/channels/${appearNote.channel.id}`"><i class="ti ti-device-tv"></i> {{ appearNote.channel.name }}</MkA>
			</div>
			<footer :class="$style.noteFooter">
				<div :class="$style.noteFooterInfo">
					<span v-if="appearNote.updatedAt" style="margin-right: 0.5em;" :title="i18n.ts.edited"><i class="ti ti-pencil"></i></span>
					<MkA :to="notePage(appearNote)">
						<MkTime :time="appearNote.createdAt" mode="detail" colored/>
					</MkA>
					<span style="margin-left: 0.5em;">
						<span style="border: 1px solid var(--MI_THEME-divider); margin-right: 0.5em;"></span>
						<i v-if="appearNote.visibility === 'public'" class="ti ti-world"></i>
						<i v-else-if="appearNote.visibility === 'home'" class="ti ti-home"></i>
						<i v-else-if="appearNote.visibility === 'followers'" class="ti ti-lock"></i>
						<i v-else-if="appearNote.visibility === 'specified'" ref="specified" class="ti ti-mail"></i>
						<span style="margin-left: 0.3em;">{{ i18n.ts._visibility[appearNote.visibility] }}</span>
					</span>
				</div>
				<MkReactionsViewer
					v-if="appearNote.reactionAcceptance !== 'likeOnly' && !disableReactionsViewer"
					style="margin-top: 6px;"
					:reactions="$appearNote.reactions"
					:reactionEmojis="$appearNote.reactionEmojis"
					:myReaction="$appearNote.myReaction"
					:noteId="appearNote.id"
				/>
				<div :class="$style.noteFooterButtons">
					<button class="_button" :class="$style.noteFooterButton" @click="reply()">
						<i class="ti ti-arrow-back-up"></i>
						<p v-if="$appearNote.repliesCount > 0" :class="$style.noteFooterButtonCount">{{ number($appearNote.repliesCount) }}</p>
					</button>
					<template v-if="isPakkiUi">
						<button
							v-if="canPakkiRenote"
							ref="renoteButton"
							data-pakki-renote-button="true"
							:data-pakki-renote-active="pakkiRenote.isRenoted.value ? 'true' : 'false'"
							:aria-label="pakkiRenote.isRenoted.value ? i18n.ts.unrenote : i18n.ts.renote"
							:aria-pressed="pakkiRenote.isRenoted.value"
							:title="pakkiRenote.isRenoted.value ? i18n.ts.unrenote : i18n.ts.renote"
							:disabled="pakkiRenote.busy.value"
							class="_button"
							:class="[$style.noteFooterButton, { [$style.pakkiRenoteActive]: pakkiRenote.isRenoted.value }]"
							@click.stop="pakkiRenote.toggle()"
						>
							<i class="ti ti-repeat"></i>
							<p v-if="$appearNote.renoteCount > 0" :class="$style.noteFooterButtonCount">{{ number($appearNote.renoteCount) }}</p>
						</button>
						<button v-else class="_button" :class="$style.noteFooterButton" disabled>
							<i class="ti ti-ban"></i>
						</button>
						<button
							data-pakki-quote-button="true"
							:aria-label="i18n.ts.quote"
							:title="i18n.ts.quote"
							:disabled="!canPakkiRenote"
							class="_button"
							:class="$style.noteFooterButton"
							@click.stop="quote()"
						>
							<i class="ti ti-quote"></i>
						</button>
					</template>
					<template v-else>
						<button
							v-if="canRenote"
							ref="renoteButton"
							class="_button"
							:class="$style.noteFooterButton"
							@mousedown.prevent="renote()"
						>
							<i class="ti ti-repeat"></i>
							<p v-if="$appearNote.renoteCount > 0" :class="$style.noteFooterButtonCount">{{ number($appearNote.renoteCount) }}</p>
						</button>
						<button v-else class="_button" :class="$style.noteFooterButton" disabled>
							<i class="ti ti-ban"></i>
						</button>
					</template>
					<button
						v-if="isPakkiUi"
						ref="reactButton"
						data-pakki-react-button="true"
						:data-pakki-react-state="pakkiReactState"
						class="_button"
						:class="[$style.noteFooterButton, $style.pakkiReactButton, { [$style.pakkiReactButtonActive]: $appearNote.myReaction != null }]"
						@click="pakkiReactBtn.onClick"
					>
						<i v-if="$appearNote.myReaction == null" class="ti ti-heart"></i>
						<i v-else-if="isPakkiHeartReaction($appearNote.myReaction)" class="ti ti-heart-filled" :class="$style.pakkiHeartFilled"></i>
						<span v-else :class="$style.pakkiCustomReactionWrap">
							<MkReactionIcon :reaction="$appearNote.myReaction" :emojiUrl="pakkiMyReactionEmojiUrl"/>
						</span>
						<p v-if="(appearNote.reactionAcceptance === 'likeOnly' || prefer.s.showReactionsCount || disableReactionsViewer) && $appearNote.reactionCount > 0" :class="$style.noteFooterButtonCount">{{ number($appearNote.reactionCount) }}</p>
					</button>
					<template v-else>
						<button v-if="prefer.s.enableFallbackReactButton && $appearNote.myReaction == null && appearNote.reactionAcceptance !== 'likeOnly' && !disableReactionsViewer" ref="likeButton" :class="$style.noteFooterButton" class="_button" @click="like()">
							<i class="ti ti-heart"></i>
						</button>
						<button ref="reactButton" :class="$style.noteFooterButton" class="_button" @click="toggleReact()">
							<i v-if="(appearNote.reactionAcceptance === 'likeOnly' || disableReactionsViewer) && $appearNote.myReaction != null" class="ti ti-heart-filled" style="color: var(--MI_THEME-love);"></i>
							<i v-else-if="$appearNote.myReaction != null" class="ti ti-minus" style="color: var(--MI_THEME-accent);"></i>
							<i v-else-if="appearNote.reactionAcceptance === 'likeOnly' || disableReactionsViewer" class="ti ti-heart"></i>
							<i v-else class="ti ti-plus"></i>
							<p v-if="(appearNote.reactionAcceptance === 'likeOnly' || prefer.s.showReactionsCount || disableReactionsViewer) && $appearNote.reactionCount > 0" :class="$style.noteFooterButtonCount">{{ number($appearNote.reactionCount) }}</p>
						</button>
					</template>
					<button v-if="prefer.s.showClipButtonInNoteFooter" ref="clipButton" class="_button" :class="$style.noteFooterButton" @mousedown.prevent="clip()">
						<i class="ti ti-paperclip"></i>
				</button>
				<button
					v-if="isPakkiUi"
					ref="reactionPickerButton"
					data-pakki-reaction-picker-button="true"
					:aria-label="i18n.ts.doReaction"
					:title="i18n.ts.doReaction"
					:disabled="appearNote.reactionAcceptance === 'likeOnly' || disableReactionsViewer"
					class="_button"
					:class="$style.noteFooterButton"
					@click.stop="reactWithPicker(undefined, reactionPickerButton)"
				>
					<i class="ti ti-mood-plus"></i>
				</button>
				<button v-else ref="menuButton" class="_button" :class="$style.noteFooterButton" @mousedown.prevent="showMenu()">
					<i class="ti ti-dots"></i>
				</button>
				</div>
			</footer>
		</article>
	</div>
	<template v-if="!props.isFloatingDrawerCard && !(isRenote && note.renote == null)">
		<div :class="$style.tabs">
			<button class="_button" :class="[$style.tab, { [$style.tabActive]: tab === 'replies' }]" @click="tab = 'replies'"><i class="ti ti-arrow-back-up"></i> {{ i18n.ts.replies }}</button>
			<button class="_button" :class="[$style.tab, { [$style.tabActive]: tab === 'renotes' }]" @click="tab = 'renotes'"><i class="ti ti-repeat"></i> {{ i18n.ts.renotes }}</button>
			<button class="_button" :class="[$style.tab, { [$style.tabActive]: tab === 'reactions' }]" @click="tab = 'reactions'"><i class="ti ti-icons"></i> {{ i18n.ts.reactions }}</button>
		</div>
		<div>
			<div v-if="tab === 'replies'">
				<div v-if="!repliesLoaded" style="padding: 16px">
					<MkButton style="margin: 0 auto;" primary rounded @click="loadReplies">{{ i18n.ts.loadReplies }}</MkButton>
				</div>
				<MkNoteSub v-for="note in replies" :key="note.id" :note="note" :class="$style.reply" :detail="true"/>
			</div>
			<div v-else-if="tab === 'renotes'" :class="$style.tab_renotes">
				<MkPagination :paginator="renotesPaginator" :forceDisableInfiniteScroll="true">
					<template #default="{ items }">
						<div style="display: grid; grid-template-columns: repeat(auto-fill, minmax(270px, 1fr)); grid-gap: 12px;">
							<MkA v-for="item in items" :key="item.id" :to="userPage(item.user)">
								<MkUserCardMini :user="item.user" :withChart="false"/>
							</MkA>
						</div>
					</template>
				</MkPagination>
			</div>
			<div v-else-if="tab === 'reactions'" :class="$style.tab_reactions">
				<div :class="$style.reactionTabs">
					<button v-for="reaction in Object.keys($appearNote.reactions)" :key="reaction" :class="[$style.reactionTab, { [$style.reactionTabActive]: reactionTabType === reaction }]" class="_button" @click="reactionTabType = reaction">
						<MkReactionIcon :reaction="reaction"/>
						<span style="margin-left: 4px;">{{ $appearNote.reactions[reaction] }}</span>
					</button>
				</div>
				<MkPagination v-if="reactionTabType" :key="reactionTabType" :paginator="reactionsPaginator" :forceDisableInfiniteScroll="true">
					<template #default="{ items }">
						<div style="display: grid; grid-template-columns: repeat(auto-fill, minmax(270px, 1fr)); grid-gap: 12px;">
							<MkA v-for="item in items" :key="item.id" :to="userPage(item.user)">
								<MkUserCardMini :user="item.user" :withChart="false"/>
							</MkA>
						</div>
					</template>
				</MkPagination>
			</div>
		</div>
	</template>
</div>
<div v-else-if="muted" class="_panel" :class="$style.muted" @click="muted = false">
	<I18n :src="i18n.ts.userSaysSomething" tag="small">
		<template #name>
			<MkA v-user-preview="appearNote.userId" :to="userPage(appearNote.user)">
				<MkUserName :user="appearNote.user"/>
			</MkA>
		</template>
	</I18n>
</div>
</template>

<script lang="ts" setup>
import { inject, provide, ref, useTemplateRef, markRaw, computed, onMounted, onUnmounted, watch, getCurrentInstance } from 'vue';
import type { Component } from 'vue';
import * as Misskey from 'misskey-js';
import { ui } from '@@/js/config.js';
import { getEmojiNameFromReaction } from '@@/js/emoji-name.js';
import { useNote } from '@/composables/use-note.js';
import { PAKKI_DEFAULT_REACTION, isPakkiHeartReaction, usePakkiReactButton } from '@/composables/use-pakki-react-button.js';
import { usePakkiNoteCardMenu } from '@/composables/use-pakki-note-card-menu.js';
import { usePakkiRenote } from '@/composables/use-pakki-renote.js';
import { $i } from '@/i.js';
import { isPakkiUiMode } from '@/ui/ui-modes.js';
import { createRepliesRefreshScheduler } from '@/composables/use-replies-refresh.js';
import type { NoteChildrenChange } from '@/composables/use-replies-refresh.js';
import { prefer } from '@/preferences.js';
import { i18n } from '@/i18n.js';
import { userPage } from '@@/js/user.js';
import { notePage } from '@@/js/note.js';
import { isEnabledUrlPreview } from '@/utility/url-preview.js';
import { Paginator } from '@/utility/paginator.js';
import { misskeyApi } from '@/utility/misskey-api.js';
import number from '@/filters/number.js';
import { DI } from '@/di.js';
import type { Keymap } from '@/utility/hotkey.js';

import MkNoteSub from '@/components/MkNoteSub.vue';
import MkNoteSimple from '@/components/MkNoteSimple.vue';
import MkReactionsViewer from '@/components/MkReactionsViewer.vue';
import MkMediaList from '@/components/MkMediaList.vue';
import MkCwButton from '@/components/MkCwButton.vue';
import MkPoll from '@/components/MkPoll.vue';
import MkUrlPreview from '@/components/MkUrlPreview.vue';
import MkInstanceTicker from '@/components/MkInstanceTicker.vue';
import MkUserCardMini from '@/components/MkUserCardMini.vue';
import MkPagination from '@/components/MkPagination.vue';
import MkReactionIcon from '@/components/MkReactionIcon.vue';
import MkButton from '@/components/MkButton.vue';

const props = withDefaults(defineProps<{
	note: Misskey.entities.Note;
	initialTab?: 'replies' | 'renotes' | 'reactions';
	isFloatingDrawerCard?: boolean;
	onCloseFloatingDrawer?: () => void;
}>(), {
	initialTab: 'replies',
	isFloatingDrawerCard: false,
});

const currentComponent = getCurrentInstance()?.type as Component | undefined;

const inChannel = inject(DI.inChannel, null);

const rootEl = useTemplateRef('rootEl');
const threadStackEl = useTemplateRef('threadStackEl');
const menuButton = useTemplateRef('menuButton');
const reactionPickerButton = useTemplateRef('reactionPickerButton');
const renoteButton = useTemplateRef('renoteButton');
const renoteTime = useTemplateRef('renoteTime');
const reactButton = useTemplateRef('reactButton');
const clipButton = useTemplateRef('clipButton');
const likeButton = useTemplateRef('likeButton');
const galleryEl = useTemplateRef('galleryEl');

const {
	note,
	appearNote,
	$appearNote,
	hideByPlugin,
	isRenote,
	showContent,
	isDeleted,
	translating,
	translation,
	muted,
	canRenote,
	canTranslate,
	isMyRenote,
	parsed,
	urls,
	showTicker,

	renote,
	quote,
	checkMyRenoteState,
	createDirectRenote,
	deleteDirectRenote,
	reply,
	react,
	reactViaMfmEmoji,
	reactWithPicker,
	undoReact,
	toggleReact,
	onContextmenu,
	showMenu,
	openPakkiNoteDrawer,
	clip,
	showRenoteMenu,
	translate,
	blur,
} = useNote(props, {
	rootEl,
	pakkiDrawerOriginEl: threadStackEl,
	menuButton,
	reactionPickerButton,
	renoteButton,
	renoteTime,
	reactButton,
	clipButton,
	likeButton,
}, {
	inChannel,
	onChildrenChanged,
	forceNoteCapture: true,
	isFloatingDrawerCard: props.isFloatingDrawerCard,
	onCloseFloatingDrawer: props.onCloseFloatingDrawer,
	buildPakkiFloatingCard: currentComponent && !props.isFloatingDrawerCard
		? (closeDrawer) => ({
			component: currentComponent,
			props: {
				note: props.note,
				initialTab: props.initialTab,
				isFloatingDrawerCard: true,
				onCloseFloatingDrawer: closeDrawer,
			},
		})
		: undefined,
});

provide(DI.mfmEmojiReactCallback, reactViaMfmEmoji);

const isPakkiUi = isPakkiUiMode(ui);

usePakkiNoteCardMenu({
	getOriginEl: () => threadStackEl.value,
	isEnabled: () => isPakkiUi && !props.isFloatingDrawerCard,
	onOpenDrawer: (origin, anchorX) => openPakkiNoteDrawer(origin, anchorX),
});
const disableReactionsViewer = ref(prefer.s.disableReactionsViewer);
const enableTranslateButton = ref(prefer.s.enableTranslateButton);
const canPakkiRenote = computed(() => canRenote && (!appearNote.channel || appearNote.channel.allowRenoteToExternal));

const pakkiRenote = usePakkiRenote({
	getNoteId: () => appearNote.id,
	getRenoteCount: () => $appearNote.renoteCount,
	canRenote: () => canPakkiRenote.value,
	initialIsMyPureRenote: isPakkiUi && isRenote && isMyRenote,
	checkServerRenoteState: () => checkMyRenoteState(),
	onCreateRenote: () => createDirectRenote(),
	onDeleteRenote: () => deleteDirectRenote(),
});

const pakkiReactState = computed(() => {
	const reaction = $appearNote.myReaction;
	if (reaction == null) return 'idle';
	return isPakkiHeartReaction(reaction) ? 'heart' : 'custom';
});

const pakkiMyReactionEmojiUrl = computed(() => {
	const reaction = $appearNote.myReaction;
	if (reaction == null || isPakkiHeartReaction(reaction)) return undefined;
	return $appearNote.reactionEmojis[getEmojiNameFromReaction(reaction)];
});

const pakkiReactBtn = usePakkiReactButton({
	getMyReaction: () => $appearNote.myReaction,
	canPickCustom: () => appearNote.reactionAcceptance !== 'likeOnly' && !disableReactionsViewer.value,
	onQuickHeart: () => {
		react(PAKKI_DEFAULT_REACTION);
	},
	onUndo: () => {
		undoReact();
	},
	onOpenPicker: () => {
		void reactWithPicker();
	},
});

function like() {
	react(prefer.s.defaultLike);
}

const tab = ref(props.initialTab);
const reactionTabType = ref<string | null>(null);

const renotesPaginator = markRaw(new Paginator('notes/renotes', {
	limit: 10,
	params: {
		noteId: appearNote.id,
	},
}));

const reactionsPaginator = markRaw(new Paginator('notes/reactions', {
	limit: 10,
	computedParams: computed(() => ({
		noteId: appearNote.id,
		type: reactionTabType.value,
	})),
}));

const replies = ref<Misskey.entities.Note[]>([]);
const repliesLoaded = ref(false);

async function refreshReplies(): Promise<void> {
	replies.value = await misskeyApi('notes/children', {
		noteId: appearNote.id,
		limit: 30,
	});
}

async function loadReplies(): Promise<void> {
	try {
		await refreshReplies();
		repliesLoaded.value = true;
	} catch {
		repliesRefreshScheduler.invalidate();
	} finally {
		repliesRefreshScheduler.activate();
	}
}

const repliesRefreshScheduler = createRepliesRefreshScheduler({
	isActive: () => tab.value === 'replies',
	isLoaded: () => repliesLoaded.value,
	refresh: refreshReplies,
	remove: (childId) => {
		replies.value = replies.value.filter(reply => reply.id !== childId);
	},
	throttleMs: 1000,
});

function onChildrenChanged(event: NoteChildrenChange): void {
	repliesRefreshScheduler.notify(event);
}

watch(tab, (value) => {
	if (value === 'replies') repliesRefreshScheduler.activate();
});

onUnmounted(() => repliesRefreshScheduler.dispose());

const conversation = ref<Misskey.entities.Note[]>([]);
const conversationLoaded = ref(false);

function loadConversation() {
	conversationLoaded.value = true;
	if (appearNote.replyId == null) return;
	misskeyApi('notes/conversation', {
		noteId: appearNote.replyId,
	}).then(res => {
		conversation.value = res.reverse();
	});
}

onMounted(() => {
	loadReplies();
	loadConversation();
	if (isPakkiUi && $i != null) {
		void pakkiRenote.hydrateServerState();
	}
});

const keymap = {
	'r': () => reply(),
	'e|a|plus': () => react(),
	'q': () => isPakkiUi ? (canPakkiRenote.value ? quote() : undefined) : renote(),
	'm': () => showMenu(),
	'c': () => {
		if (!prefer.s.showClipButtonInNoteFooter) return;
		clip();
	},
	'o': () => {
		galleryEl.value?.openGallery();
	},
	'v|enter': () => {
		if (appearNote.cw != null) {
			showContent.value = !showContent.value;
		}
	},
	'esc': {
		allowRepeat: true,
		callback: () => blur(),
	},
} as const satisfies Keymap;
</script>

<style lang="scss" module>
.root {
	position: relative;
	transition: box-shadow 0.1s ease;
	overflow: clip;
	contain: content;

	&:focus-visible {
		outline: none;

		&::after {
			content: "";
			pointer-events: none;
			display: block;
			position: absolute;
			z-index: 10;
			top: 0;
			left: 0;
			right: 0;
			bottom: 0;
			margin: auto;
			width: calc(100% - 8px);
			height: calc(100% - 8px);
			border: dashed 2px var(--MI_THEME-focus);
			border-radius: var(--MI-radius);
			box-sizing: border-box;
		}
	}
}

.replyTo {
	opacity: 0.7;
	padding-bottom: 0;
}

.threadStack {
	display: contents;
}

.replyToMore {
	opacity: 0.7;
}

.renote {
	display: flex;
	align-items: center;
	padding: 16px 32px 8px 32px;
	line-height: 28px;
	white-space: pre;
	color: var(--MI_THEME-renote);
}

.renoteAvatar {
	flex-shrink: 0;
	display: inline-block;
	width: 28px;
	height: 28px;
	margin: 0 8px 0 0;
	border-radius: 6px;
}

.renoteText {
	overflow: hidden;
	flex-shrink: 1;
	text-overflow: ellipsis;
	white-space: nowrap;
}

.renoteName {
	font-weight: bold;
}

.renoteInfo {
	margin-left: auto;
	font-size: 0.9em;
}

.renoteTime {
	flex-shrink: 0;
	color: inherit;
}

.renote + .note {
	padding-top: 8px;
}

.note {
	padding: 32px;
	font-size: 1.2em;

	&:hover > .main > .footer > .button {
		opacity: 1;
	}
}

.noteHeader {
	display: flex;
	position: relative;
	margin-bottom: 16px;
	align-items: center;
}

.noteHeaderAvatar {
	display: block;
	flex-shrink: 0;
	width: 58px;
	height: 58px;
}

.noteHeaderBody {
	flex: 1;
	display: flex;
	flex-direction: column;
	justify-content: center;
	padding-left: 16px;
	font-size: 0.95em;
}

.noteHeaderName {
	font-weight: bold;
	line-height: 1.3;
}

.isBot {
	display: inline-block;
	margin: 0 0.5em;
	padding: 4px 6px;
	font-size: 80%;
	line-height: 1;
	border: solid 0.5px var(--MI_THEME-divider);
	border-radius: 4px;
}

.noteHeaderInfo {
	float: right;
}

.noteHeaderUsernameAndBadgeRoles {
	display: flex;
}

.noteHeaderUsername {
	margin-bottom: 2px;
	margin-right: 0.5em;
	line-height: 1.3;
	word-wrap: anywhere;
}

.noteHeaderBadgeRoles {
	margin: 0 .5em 0 0;
}

.noteHeaderBadgeRole {
	height: 1.3em;
	vertical-align: -20%;

	& + .noteHeaderBadgeRole {
		margin-left: 0.2em;
	}
}

.noteContent {
	container-type: inline-size;
	overflow-wrap: break-word;
}

.cw {
	cursor: default;
	display: block;
	margin: 0;
	padding: 0;
	overflow-wrap: break-word;
}

.noteReplyTarget {
	color: var(--MI_THEME-accent);
	margin-right: 0.5em;
}

.rn {
	margin-left: 4px;
	font-style: oblique;
	color: var(--MI_THEME-renote);
}

.translation {
	border: solid 0.5px var(--MI_THEME-divider);
	border-radius: var(--MI-radius);
	padding: 12px;
	margin-top: 8px;
}

.poll {
	font-size: 80%;
}

.quote {
	padding: 8px 0;
}

.quoteNote {
	padding: 16px;
	border: dashed 1px var(--MI_THEME-renote);
	border-radius: 8px;
	overflow: clip;
}

.channel {
	opacity: 0.7;
	font-size: 80%;
}

.noteFooter {
	display: flex;
	flex-direction: column;
}

.noteFooterButtons {
	display: flex;
	align-items: center;
	justify-content: space-around;
}

.noteFooterInfo {
	margin: 16px 0;
	opacity: 0.7;
	font-size: 0.9em;
}

.noteFooterButton {
	margin: 0;
	padding: 8px;
	opacity: 0.7;
	white-space: nowrap;
	flex-shrink: 0;

	&:hover {
		color: var(--MI_THEME-fgHighlighted);
	}
}

.noteFooterButtonCount {
	display: inline;
	margin: 0 0 0 8px;
	opacity: 0.7;
	white-space: nowrap;

	&.reacted {
		color: var(--MI_THEME-accent);
	}
}

.reply:not(:first-child) {
	border-top: solid 0.5px var(--MI_THEME-divider);
}

.tabs {
	border-top: solid 0.5px var(--MI_THEME-divider);
	border-bottom: solid 0.5px var(--MI_THEME-divider);
	display: flex;
}

.tab {
	flex: 1;
	padding: 12px 8px;
	border-top: solid 2px transparent;
	border-bottom: solid 2px transparent;
}

.tabActive {
	border-bottom: solid 2px var(--MI_THEME-accent);
}

.tab_renotes {
	padding: 16px;
}

.tab_reactions {
	padding: 16px;
}

.reactionTabs {
	display: flex;
	gap: 8px;
	flex-wrap: wrap;
	margin-bottom: 8px;
}

.reactionTab {
	padding: 4px 6px;
	border: solid 1px var(--MI_THEME-divider);
	border-radius: 6px;
}

.reactionTabActive {
	border-color: var(--MI_THEME-accent);
}

@container (max-width: 500px) {
	.root {
		font-size: 0.9em;
	}
}

@container (max-width: 450px) {
	.renote {
		padding: 8px 16px 0 16px;
	}

	.note {
		padding: 16px;
	}

	.noteHeaderAvatar {
		width: 50px;
		height: 50px;
	}
}

@container (max-width: 350px) {
	.noteFooterButton {
		padding: 6px;
		font-size: 0.95em;
	}
}

@container (max-width: 300px) {
	.root {
		font-size: 0.825em;
	}

	.noteHeaderAvatar {
		width: 50px;
		height: 50px;
	}

	.noteFooterButton {
		padding: 5px;
		font-size: 0.9em;
	}
}

.muted {
	padding: 8px;
	text-align: center;
	opacity: 0.7;
}

.deleted {
	text-align: center;
	padding: 32px;
	margin: 6px 32px 32px;
	--color: light-dark(rgba(0, 0, 0, 0.05), rgba(0, 0, 0, 0.15));
	background-size: auto auto;
	background-image: repeating-linear-gradient(135deg, transparent, transparent 10px, var(--color) 4px, var(--color) 14px);
	border-radius: 8px;
}

:global(body[data-ui='pakki']) {
	.root {
		background: transparent !important;
		border-radius: 0 !important;
	}

	.floatingDrawerRoot {
		margin: 0;
	}

	.threadStack {
		display: block;
		border-radius: var(--pakki-radius-xl);
		corner-shape: var(--pakki-corner);
		background: var(--pakki-surface);
		overflow: clip;
		transition: transform 160ms var(--pakki-ease-out);

		&[data-pakki-press-holding='true'] {
			transform: scale(0.992);
			user-select: none !important;
			-webkit-user-select: none !important;
			-webkit-touch-callout: none !important;
		}
	}

	.threadStack .replyToMore,
	.threadStack .replyTo {
		opacity: 1;
		margin-bottom: 0;
		border-radius: 0;
		background: transparent;
		padding: 22px 22px 0 22px;
		--pakki-thread-avatar-col: 44px;
		--pakki-thread-avatar-gap: 12px;
	}

	.threadStack .replyToMore + .replyToMore,
	.threadStack div:has(> .replyToMore) + .replyTo {
		padding-top: 4px;
	}

	.renote {
		padding: 14px 22px 0 22px;
		color: var(--pakki-fg-muted);
		font-size: 0.9em;
	}

	.note {
		margin-top: 0;
		padding: 22px 22px 18px;
		border-radius: 0;
		background: transparent;
		font-size: 1.06rem;
	}

	.noteWithParentThread {
		padding-top: 4px;
	}

	.noteHeaderAvatar {
		width: 44px;
		height: 44px;
	}

	@container (max-width: 450px) {
		.threadStack .replyToMore,
		.threadStack .replyTo {
			padding: 18px 18px 0 18px;
			--pakki-thread-avatar-col: 40px;
			--pakki-thread-avatar-gap: 12px;
		}

		.threadStack .replyToMore + .replyToMore,
		.threadStack div:has(> .replyToMore) + .replyTo {
			padding-top: 4px;
		}

		.renote {
			padding: 12px 18px 0 18px;
		}

		.note {
			padding: 18px 18px 14px;
		}

		.noteWithParentThread {
			padding-top: 4px;
		}

		.noteHeaderAvatar {
			width: 40px;
			height: 40px;
		}
	}

	.noteHeaderBody {
		padding-left: 12px;
	}

	.noteHeaderUsername {
		color: var(--pakki-fg-muted);
		opacity: 1;
		font-size: 0.84em;
	}

	.channel {
		display: none !important;
	}

	.quoteNote {
		--pakki-fade-bg: var(--pakki-surface-nested);
		padding: 14px 16px;
		border: none;
		border-radius: var(--pakki-radius-md);
		corner-shape: var(--pakki-corner);
		background: var(--pakki-surface-nested);
	}

	.noteFooterButtons {
		display: flex;
		align-items: center;
		justify-content: space-between;
		width: 100%;
		margin-bottom: -6px;
		gap: 0;
	}

	.noteFooterButton {
		flex: 1 1 0;
		display: inline-flex;
		align-items: center;
		justify-content: center;
		min-width: 0;
		height: 36px;
		padding: 6px 4px;
		opacity: 1;
		border-radius: var(--pakki-radius-xs);
		corner-shape: var(--pakki-corner);
		color: var(--pakki-fg-muted);
		-webkit-tap-highlight-color: transparent;
		transition:
			background-color 140ms var(--pakki-ease-out),
			color 140ms var(--pakki-ease-out),
			transform 120ms var(--pakki-ease-press);

		@media (hover: hover) and (pointer: fine) {
			&:hover {
				background: var(--pakki-surface-nested);
				color: var(--MI_THEME-fg);
			}
		}

		&:active:not(:disabled) {
			background: var(--pakki-surface-nested);
			color: var(--MI_THEME-fg);
			transform: scale(0.94);
		}

		&:disabled {
			opacity: 0.36;
			cursor: default;

			@media (hover: hover) and (pointer: fine) {
				&:hover {
					background: transparent;
					color: var(--pakki-fg-muted);
				}
			}
		}
	}

	.noteFooterButtonCount {
		margin: 0 0 0 5px;
		font-size: 0.86em;
	}

	.pakkiRenoteActive {
		color: var(--MI_THEME-success) !important;

		@media (hover: hover) and (pointer: fine) {
			&:hover {
				color: var(--MI_THEME-success) !important;
			}
		}
	}

	.pakkiReactButton {
		-webkit-touch-callout: none;
		-webkit-user-select: none;
		user-select: none;
	}

	.pakkiHeartFilled {
		color: var(--MI_THEME-love);
	}

	.pakkiCustomReactionWrap {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		font-size: 1.05em;
		line-height: 1;
		pointer-events: none;

		img {
			height: 1.15em;
			max-width: 1.4em;
			object-fit: contain;
			vertical-align: middle;
		}
	}

	.tabs {
		border: none;
		margin: 12px 0;
		padding: 4px;
		gap: 4px;
		border-radius: var(--pakki-radius-md);
		corner-shape: var(--pakki-corner);
		background: var(--pakki-surface-control-hover);
	}

	.tab {
		border: none;
		border-radius: var(--pakki-radius-sm);
		corner-shape: var(--pakki-corner);
		padding: 8px 10px;
		color: var(--pakki-fg-muted);
	}

	.tabActive {
		border: none;
		background: var(--pakki-surface-nested);
		color: var(--MI_THEME-fgHighlighted);
		font-weight: 700;
		box-shadow: var(--pakki-shadow-segment);
	}

	.reactionTab {
		padding: 5px 10px;
		border: none;
		border-radius: var(--pakki-radius-xs);
		corner-shape: var(--pakki-corner);
		background: var(--pakki-surface-control);
	}

	.reactionTabActive {
		background: var(--pakki-cta-bg);
		color: var(--pakki-cta-fg);
		font-weight: 700;
	}

	.reply:not(:first-child) {
		border-top: none;
	}

	.deleted {
		margin: 8px 16px;
		padding: 20px;
		border: none;
		border-radius: var(--pakki-radius-md);
		corner-shape: var(--pakki-corner);
		background: var(--pakki-surface-nested);
	}
}
</style>
