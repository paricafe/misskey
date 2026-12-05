<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<template>
<div
	v-if="!hardMuted && !hideByPlugin && muted === false"
	ref="rootEl"
	v-hotkey="keymap"
	:data-pakki-drawer-live-root="props.isFloatingDrawerCard && !props.embeddedInThread ? 'true' : undefined"
	:class="[
		$style.root,
		{
			[$style.embeddedRoot]: embeddedInThread,
			[$style.showActionsOnlyHover]: prefer.s.showNoteActionsOnlyHover,
			[$style.skipRender]: prefer.s.skipNoteRender,
		},
	]"
	tabindex="0"
>
	<div v-if="!embeddedInThread && appearNote.reply && inReplyToCollapsed && !isRenote" :class="$style.collapsedInReplyTo">
		<MkAvatar :class="$style.collapsedInReplyToAvatar" :user="appearNote.reply.user" link preview/>
		<Mfm :text="getNoteSummary(appearNote.reply)" :plain="true" :nowrap="true" :author="appearNote.reply.user" :nyaize="'respect'" :class="[$style.collapsedInReplyToText, '_textAutoSpacing']" @click.stop="inReplyToCollapsed = false"/>
	</div>
	<template v-if="!embeddedInThread && isPakkiThreadMode">
		<MkNoteSub
			v-if="hasAncestorAboveParent && rootNote"
			ref="standaloneRootSubRef"
			:note="rootNote"
			:class="$style.replyTo"
			:threadContinue="!hasCollapsedMiddle || standaloneRootLine.connected"
			:threadLineScale="hasCollapsedMiddle ? standaloneRootLine.scale : 1"
			:hasFoldBelow="hasCollapsedMiddle"
			:hideReplyIcon="true"
			data-pakki-thread-root="true"
		/>
		<MkPakkiThreadFold
			v-if="hasCollapsedMiddle && parentNote"
			:fetchNoteId="appearNote.id"
			:upperBoundId="rootNote?.id ?? null"
			:lowerBoundId="parentNote.id"
			:excludeIds="standaloneFoldExcludeIds"
			:mock="mock"
			@lineProgress="onStandaloneFoldLine"
		/>
		<MkNoteSub
			:note="parentNote"
			:class="[$style.replyTo, { [$style.replyToNested]: hasAncestorAboveParent }]"
			:threadContinue="true"
			:hideReplyIcon="hasAncestorAboveParent"
			data-pakki-thread-parent="true"
		/>
	</template>
	<MkNoteSub
		v-else-if="!embeddedInThread && appearNote.replyId && !renoteCollapsed && !inReplyToCollapsed"
		:note="appearNote?.reply ?? null"
		:class="$style.replyTo"
		:threadContinue="isPakkiUi && !isRenote && !pinned"
	/>
	<div v-if="pinned" :class="$style.tip"><i class="ti ti-pin"></i> {{ i18n.ts.pinnedNote }}</div>
	<div v-if="isRenote" :class="$style.renote">
		<div v-if="note.channel" :class="$style.colorBar" :style="{ background: note.channel.color }"></div>
		<MkAvatar :class="$style.renoteAvatar" :user="note.user" link preview/>
		<i class="ti ti-repeat" style="margin-right: 4px;"></i>
		<I18n :src="i18n.ts.renotedBy" tag="span" :class="$style.renoteText">
			<template #user>
				<MkA v-user-preview="note.userId" :class="$style.renoteUserName" :to="userPage(note.user)">
					<MkUserName :user="note.user"/>
				</MkA>
			</template>
		</I18n>
		<div :class="$style.renoteInfo">
			<button ref="renoteTime" :class="$style.renoteTime" class="_button" @mousedown.prevent="showRenoteMenu()">
				<i class="ti ti-dots" :class="$style.renoteMenu"></i>
				<MkTime :time="note.createdAt"/>
			</button>
			<span v-if="note.visibility !== 'public'" style="margin-left: 0.5em;" :title="i18n.ts._visibility[note.visibility]">
				<i v-if="note.visibility === 'home'" class="ti ti-home"></i>
				<i v-else-if="note.visibility === 'followers'" class="ti ti-lock"></i>
				<i v-else-if="note.visibility === 'specified'" ref="specified" class="ti ti-mail"></i>
			</span>
			<span v-if="note.localOnly" style="margin-left: 0.5em;" :title="i18n.ts._visibility['disableFederation']"><i class="ti ti-rocket-off"></i></span>
			<span v-if="note.channel && !isPakkiUi" style="margin-left: 0.5em;" :title="note.channel.name"><i class="ti ti-device-tv"></i></span>
		</div>
	</div>
	<div v-if="isRenote && note.renote == null" :class="$style.deleted">
		{{ i18n.ts.deletedNote }}
	</div>
	<div v-else-if="renoteCollapsed" :class="$style.collapsedRenoteTarget">
		<MkAvatar :class="$style.collapsedRenoteTargetAvatar" :user="appearNote.user" link preview/>
		<Mfm :text="getNoteSummary(appearNote)" :plain="true" :nowrap="true" :author="appearNote.user" :nyaize="'respect'" :class="[$style.collapsedRenoteTargetText, '_textAutoSpacing']" @click.stop="renoteCollapsed = false; inReplyToCollapsed = false"/>
	</div>
	<article
		v-else
		ref="articleEl"
		:data-pakki-drawer-live-root="props.isFloatingDrawerCard && props.embeddedInThread ? 'true' : undefined"
		:class="[
			$style.article,
			{
				[$style.embeddedArticle]: embeddedInThread,
				[$style.articleInThread]: !embeddedInThread && isPakkiUi && Boolean(appearNote.replyId) && !renoteCollapsed && !inReplyToCollapsed && !isRenote && !pinned,
			},
		]"
		@contextmenu.stop="onContextmenu"
	>
		<div v-if="appearNote.channel" :class="$style.colorBar" :style="{ background: appearNote.channel.color }"></div>
		<div v-if="embeddedInThread" :class="$style.embeddedAvatarCol">
			<MkAvatar
				:class="[$style.avatar, $style.embeddedAvatar, prefer.s.useStickyIcons ? $style.useSticky : null]"
				:user="appearNote.user"
				:link="!mock"
				:preview="!mock"
				data-pakki-thread-avatar="true"
			/>
			<div
				v-if="threadContinue"
				data-pakki-thread-line="true"
				:class="$style.embeddedThreadLine"
				:style="embeddedThreadLineStyle"
			></div>
		</div>
		<MkAvatar v-else :class="[$style.avatar, prefer.s.useStickyIcons ? $style.useSticky : null]" :user="appearNote.user" :link="!mock" :preview="!mock"/>
		<div :class="$style.main">
			<MkNoteHeader :note="appearNote" :mini="true"/>
			<div :class="[{ [$style.noteClickToOpen]: !props.mock && prefer.s.noteClickToOpen }]" @click.stop="prefer.s.noteClickToOpen ? noteClickToOpen(appearNote.id, $event) : undefined">
				<div style="container-type: inline-size;">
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
						<MkCwButton v-model="showContent" :text="appearNote.text" :renote="appearNote.renote" :files="appearNote.files" :poll="appearNote.poll" style="margin: 4px 0;" @click.stop/>
					</p>
					<div
						v-if="appearNote.cw == null || showContent"
						ref="longContentEl"
						data-pakki-long-note-wrap="true"
						:class="[{ [$style.contentCollapsed]: isLong && (collapsed || longCollapseAnimating) }]"
					>
						<div :class="$style.text">
							<span v-if="appearNote.isHidden" style="opacity: 0.5">({{ i18n.ts.private }})</span>
							<MkA v-if="appearNote.replyId && !(isPakkiUi && !renoteCollapsed && !inReplyToCollapsed && !isRenote && !pinned)" :class="$style.replyIcon" :to="`/notes/${appearNote.replyId}`"><i class="ti ti-arrow-back-up"></i></MkA>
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
						</div>
						<div v-if="appearNote.files && appearNote.files.length > 0" style="margin-top: 8px;">
							<MkMediaList ref="galleryEl" :mediaList="appearNote.files" :user="appearNote.user" @click.stop/>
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
							<MkUrlPreview v-for="url in urls" :key="url" :url="url" :compact="true" :detail="false" :class="$style.urlPreview"/>
						</div>
						<div v-if="appearNote.renoteId" :class="$style.quote"><MkNoteSimple :note="appearNote?.renote ?? null" :class="$style.quoteNote"/></div>
						<button v-if="isLong && collapsed" type="button" :class="$style.collapsed" class="_button" data-pakki-long-toggle="more" @click.stop="collapsed = false">
							<span :class="$style.collapsedLabel">{{ i18n.ts.showMore }}</span>
						</button>
						<button v-else-if="isLong && !collapsed" type="button" :class="$style.showLess" class="_button" data-pakki-long-toggle="less" @click.stop="collapsed = true">
							<span :class="$style.showLessLabel">{{ i18n.ts.showLess }}</span>
						</button>
					</div>
					<MkA v-if="appearNote.channel && !inChannel && !isPakkiUi" :class="$style.channel" :to="`/channels/${appearNote.channel.id}`"><i class="ti ti-device-tv"></i> {{ appearNote.channel.name }}</MkA>
				</div>
			</div>
			<MkReactionsViewer
				v-if="appearNote.reactionAcceptance !== 'likeOnly' && !disableReactionsViewer"
				style="margin-top: 6px;"
				:reactions="$appearNote.reactions"
				:reactionEmojis="$appearNote.reactionEmojis"
				:myReaction="$appearNote.myReaction"
				:noteId="appearNote.id"
				:maxNumber="16"
				@mockUpdateMyReaction="emitUpdReaction"
			>
				<template #more>
					<MkA :to="`/notes/${appearNote.id}/reactions`" :class="[$style.reactionOmitted]">{{ i18n.ts.more }}</MkA>
				</template>
			</MkReactionsViewer>
			<footer :class="$style.footer">
				<button :class="$style.footerButton" class="_button" @click="reply()">
					<i class="ti ti-arrow-back-up"></i>
					<p v-if="$appearNote.repliesCount > 0" :class="$style.footerButtonCount">{{ number($appearNote.repliesCount) }}</p>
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
						:class="[$style.footerButton, { [$style.pakkiRenoteActive]: pakkiRenote.isRenoted.value }]"
						class="_button"
						@click.stop="pakkiRenote.toggle()"
					>
						<i class="ti ti-repeat"></i>
						<p v-if="$appearNote.renoteCount > 0" :class="$style.footerButtonCount">{{ number($appearNote.renoteCount) }}</p>
					</button>
					<button v-else :class="$style.footerButton" class="_button" disabled>
						<i class="ti ti-ban"></i>
					</button>
					<button
						data-pakki-quote-button="true"
						:aria-label="i18n.ts.quote"
						:title="i18n.ts.quote"
						:disabled="!canPakkiRenote"
						:class="$style.footerButton"
						class="_button"
						@click.stop="quote()"
					>
						<i class="ti ti-quote"></i>
					</button>
				</template>
				<template v-else>
					<button
						v-if="canRenote"
						ref="renoteButton"
						:class="$style.footerButton"
						class="_button"
						@mousedown.prevent="renote()"
					>
						<i class="ti ti-repeat"></i>
						<p v-if="$appearNote.renoteCount > 0" :class="$style.footerButtonCount">{{ number($appearNote.renoteCount) }}</p>
					</button>
					<button v-else :class="$style.footerButton" class="_button" disabled>
						<i class="ti ti-ban"></i>
					</button>
				</template>
				<button
					v-if="isPakkiUi"
					ref="reactButton"
					data-pakki-react-button="true"
					:data-pakki-react-state="pakkiReactState"
					:class="[$style.footerButton, $style.pakkiReactButton, { [$style.pakkiReactButtonActive]: $appearNote.myReaction != null }]"
					class="_button"
					@click="pakkiReactBtn.onClick"
				>
					<i v-if="$appearNote.myReaction == null" class="ti ti-heart"></i>
					<i v-else-if="isPakkiHeartReaction($appearNote.myReaction)" class="ti ti-heart-filled" :class="$style.pakkiHeartFilled"></i>
					<span v-else :class="$style.pakkiCustomReactionWrap">
						<MkReactionIcon :reaction="$appearNote.myReaction" :emojiUrl="pakkiMyReactionEmojiUrl"/>
					</span>
					<p v-if="(appearNote.reactionAcceptance === 'likeOnly' || prefer.s.showReactionsCount || disableReactionsViewer) && $appearNote.reactionCount > 0" :class="$style.footerButtonCount">{{ number($appearNote.reactionCount) }}</p>
				</button>
				<template v-else>
					<button v-if="prefer.s.enableFallbackReactButton && $appearNote.myReaction == null && appearNote.reactionAcceptance !== 'likeOnly' && !disableReactionsViewer" ref="likeButton" :class="$style.footerButton" class="_button" @click.stop="like()">
						<i class="ti ti-heart"></i>
					</button>
					<button ref="reactButton" :class="$style.footerButton" class="_button" @click="handleToggleReact()">
						<i v-if="(appearNote.reactionAcceptance === 'likeOnly' || disableReactionsViewer) && $appearNote.myReaction != null" class="ti ti-heart-filled" style="color: var(--MI_THEME-love);"></i>
						<i v-else-if="$appearNote.myReaction != null" class="ti ti-minus" style="color: var(--MI_THEME-accent);"></i>
						<i v-else-if="appearNote.reactionAcceptance === 'likeOnly' || disableReactionsViewer" class="ti ti-heart"></i>
						<i v-else class="ti ti-plus"></i>
						<p v-if="(appearNote.reactionAcceptance === 'likeOnly' || prefer.s.showReactionsCount || disableReactionsViewer) && $appearNote.reactionCount > 0" :class="$style.footerButtonCount">{{ number($appearNote.reactionCount) }}</p>
					</button>
				</template>
				<button v-if="prefer.s.showClipButtonInNoteFooter" ref="clipButton" :class="$style.footerButton" class="_button" @mousedown.prevent="clip()">
					<i class="ti ti-paperclip"></i>
				</button>
				<button
					v-if="isPakkiUi"
					ref="reactionPickerButton"
					data-pakki-reaction-picker-button="true"
					:aria-label="i18n.ts.doReaction"
					:title="i18n.ts.doReaction"
					:disabled="appearNote.reactionAcceptance === 'likeOnly' || disableReactionsViewer"
					:class="$style.footerButton"
					class="_button"
					@click.stop="reactWithPicker(props.mock ? applyPakkiMockReaction : undefined, reactionPickerButton)"
				>
					<i class="ti ti-mood-plus"></i>
				</button>
				<button v-else ref="menuButton" :class="$style.footerButton" class="_button" @mousedown.prevent="showMenu()">
					<i class="ti ti-dots"></i>
				</button>
			</footer>
		</div>
	</article>
</div>
<div v-else-if="!hardMuted && !hideByPlugin" :class="$style.muted" @click="muted = false">
	<I18n v-if="muted === 'sensitiveMute'" :src="i18n.ts.userSaysSomethingSensitive" tag="small">
		<template #name>
			<MkA v-user-preview="appearNote.userId" :to="userPage(appearNote.user)">
				<MkUserName :user="appearNote.user"/>
			</MkA>
		</template>
	</I18n>
	<I18n v-else-if="showSoftWordMutedWord !== true" :src="i18n.ts.userSaysSomething" tag="small">
		<template #name>
			<MkA v-user-preview="appearNote.userId" :to="userPage(appearNote.user)">
				<MkUserName :user="appearNote.user"/>
			</MkA>
		</template>
	</I18n>
	<I18n v-else :src="i18n.ts.userSaysSomethingAbout" tag="small">
		<template #name>
			<MkA v-user-preview="appearNote.userId" :to="userPage(appearNote.user)">
				<MkUserName :user="appearNote.user"/>
			</MkA>
		</template>
		<template #word>
			{{ Array.isArray(muted) ? muted.map(words => Array.isArray(words) ? words.join() : words).slice(0, 3).join(' ') : muted }}
		</template>
	</I18n>
</div>
<div v-else>
</div>
</template>

<script lang="ts" setup>
import { inject, ref, useTemplateRef, provide, computed, watch, getCurrentInstance } from 'vue';
import * as Misskey from 'misskey-js';
import { ui } from '@@/js/config.js';
import { getEmojiNameFromReaction } from '@@/js/emoji-name.js';
import type { Component, Ref } from 'vue';
import type { Keymap } from '@/utility/hotkey.js';
import { useNote } from '@/composables/use-note.js';
import { useHeightCollapse } from '@/composables/use-height-collapse.js';
import { PAKKI_DEFAULT_REACTION, isPakkiHeartReaction, usePakkiReactButton } from '@/composables/use-pakki-react-button.js';
import { usePakkiNoteCardMenu } from '@/composables/use-pakki-note-card-menu.js';
import { usePakkiRenote } from '@/composables/use-pakki-renote.js';
import { isPakkiUiMode } from '@/ui/ui-modes.js';
import { prefer } from '@/preferences.js';
import { i18n } from '@/i18n.js';
import { userPage } from '@@/js/user.js';
import { getNoteSummary } from '@/utility/get-note-summary.js';
import { isEnabledUrlPreview } from '@/utility/url-preview.js';
import { focusPrev, focusNext } from '@/utility/focus.js';
import number from '@/filters/number.js';
import { DI } from '@/di.js';
import { useRouter } from '@/router';

import MkNoteSub from '@/components/MkNoteSub.vue';
import MkPakkiThreadFold from '@/components/MkPakkiThreadFold.vue';
import MkNoteHeader from '@/components/MkNoteHeader.vue';
import MkNoteSimple from '@/components/MkNoteSimple.vue';
import MkReactionsViewer from '@/components/MkReactionsViewer.vue';
import MkReactionIcon from '@/components/MkReactionIcon.vue';
import MkMediaList from '@/components/MkMediaList.vue';
import MkCwButton from '@/components/MkCwButton.vue';
import MkPoll from '@/components/MkPoll.vue';
import MkUrlPreview from '@/components/MkUrlPreview.vue';

const props = withDefaults(defineProps<{
	note: Misskey.entities.Note;
	pinned?: boolean;
	mock?: boolean;
	withHardMute?: boolean;
	embeddedInThread?: boolean;
	threadContinue?: boolean;
	threadLineScale?: number;
	isFloatingDrawerCard?: boolean;
	onCloseFloatingDrawer?: () => void;
}>(), {
	mock: false,
	embeddedInThread: false,
	threadContinue: false,
	threadLineScale: 1,
	isFloatingDrawerCard: false,
});

const emit = defineEmits<{
	(ev: 'reaction', emoji: string): void;
	(ev: 'removeReaction', emoji: string): void;
}>();

const router = useRouter();

provide(DI.mock, props.mock);

const inTimeline = inject<boolean>('inTimeline', false);
const tl_withSensitive = inject<Ref<boolean>>('tl_withSensitive', ref(true));
const inChannel = inject(DI.inChannel, null);
const currentClip = inject<Ref<Misskey.entities.Clip> | null>('currentClip', null);
const currentAntenna = inject<Ref<Misskey.entities.Antenna | null> | null>('currentAntenna', null);

const rootEl = useTemplateRef('rootEl');
const articleEl = useTemplateRef('articleEl');
const menuButton = useTemplateRef('menuButton');
const reactionPickerButton = useTemplateRef('reactionPickerButton');
const renoteButton = useTemplateRef('renoteButton');
const renoteTime = useTemplateRef('renoteTime');
const reactButton = useTemplateRef('reactButton');
const clipButton = useTemplateRef('clipButton');
const likeButton = useTemplateRef('likeButton');
const galleryEl = useTemplateRef('galleryEl');
const longContentEl = useTemplateRef<HTMLElement>('longContentEl');
const pakkiDrawerOriginEl = computed(() => (props.embeddedInThread ? articleEl.value : rootEl.value));
const currentComponent = getCurrentInstance()?.type as Component | undefined;

const {
	note,
	appearNote,
	$appearNote,
	hideByPlugin,
	isRenote,
	showContent,
	translating,
	translation,
	muted,
	hardMuted,
	collapsed,
	renoteCollapsed,
	inReplyToCollapsed,
	parsed,
	urls,
	isLong,
	canRenote,
	canTranslate,
	isMyRenote,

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
	pakkiDrawerOriginEl,
	menuButton,
	reactionPickerButton,
	renoteButton,
	renoteTime,
	reactButton,
	clipButton,
	likeButton,
}, {
	inTimeline,
	tl_withSensitive,
	inChannel,
	currentClip,
	currentAntenna,
	isFloatingDrawerCard: props.isFloatingDrawerCard,
	onCloseFloatingDrawer: props.onCloseFloatingDrawer,
	buildPakkiFloatingCard: currentComponent && !props.isFloatingDrawerCard
		? (closeDrawer) => ({
			component: currentComponent,
			props: {
				note: props.note,
				pinned: props.pinned,
				mock: props.mock,
				withHardMute: props.withHardMute,
				embeddedInThread: props.embeddedInThread,
				threadContinue: props.threadContinue,
				threadLineScale: props.threadLineScale,
				isFloatingDrawerCard: true,
				onCloseFloatingDrawer: closeDrawer,
			},
		})
		: undefined,
});

provide(DI.mfmEmojiReactCallback, reactViaMfmEmoji);

const { isAnimating: longCollapseAnimating, cancelImmediately: cancelLongCollapseAnim } = useHeightCollapse({
	el: longContentEl,
	collapsed,
});

watch(() => appearNote.id, () => {
	cancelLongCollapseAnim();
});

const isPakkiUi = isPakkiUiMode(ui);

usePakkiNoteCardMenu({
	getOriginEl: () => pakkiDrawerOriginEl.value,
	isEnabled: () => isPakkiUi && !props.mock && !props.isFloatingDrawerCard,
	onOpenDrawer: (origin, anchorX) => openPakkiNoteDrawer(origin, anchorX),
});
const isPakkiThreadMode = computed(() => (
	!props.embeddedInThread && isPakkiUi && Boolean(appearNote.replyId) && !renoteCollapsed.value && !inReplyToCollapsed.value && !isRenote && !props.pinned
));
const parentNote = computed(() => appearNote.reply ?? null);
const hasAncestorAboveParent = computed(() => (
	isPakkiThreadMode.value && Boolean(parentNote.value?.replyId)
));
const standaloneRootSubRef = useTemplateRef<{ threadLineEl?: HTMLDivElement | null }>('standaloneRootSubRef');
const standaloneFoldExcludeIds = computed(() => [appearNote.id]);
const standaloneRootLine = ref<{ connected: boolean; scale: number }>({
	connected: false,
	scale: 0,
});

watch(() => appearNote.id, () => {
	standaloneRootLine.value = { connected: false, scale: 0 };
});

const rootNote = computed<Misskey.entities.Note | null>(() => {
	if (!hasAncestorAboveParent.value) return null;
	const backendRoot = appearNote.threadRoot ?? null;
	if (backendRoot && backendRoot.id !== parentNote.value?.id && backendRoot.id !== appearNote.id) {
		return backendRoot;
	}
	return null;
});

const hasCollapsedMiddle = computed(() => (
	hasAncestorAboveParent.value && (!rootNote.value || parentNote.value?.replyId !== rootNote.value.id)
));

const embeddedThreadLineStyle = computed(() => {
	const s = Math.max(0, Math.min(1, props.threadLineScale ?? 1));
	return s < 0.999
		? {
			transform: `scaleY(${s.toFixed(4)})`,
			opacity: s <= 0.005 ? '0' : Math.min(1, s / 0.35).toFixed(3),
		}
		: undefined;
});

function applyThreadLineDomStyle(el: HTMLElement, scale: number): void {
	const s = Math.max(0, Math.min(1, scale));
	if (s >= 0.999) {
		el.style.transform = '';
		el.style.opacity = '';
	} else {
		el.style.transform = `scaleY(${s.toFixed(4)})`;
		el.style.opacity = s <= 0.005 ? '0' : Math.min(1, s / 0.35).toFixed(3);
	}
}

function onStandaloneFoldLine(payload: { connected: boolean; scale: number }): void {
	const lineEl = standaloneRootSubRef.value?.threadLineEl ?? null;
	if (lineEl) {
		applyThreadLineDomStyle(lineEl, payload.scale);
		if (payload.scale <= 0.001 || payload.scale >= 0.999) {
			standaloneRootLine.value = payload;
		}
		return;
	}
	standaloneRootLine.value = payload;
}

const showSoftWordMutedWord = computed(() => prefer.s.showSoftWordMutedWord);
const disableReactionsViewer = ref(prefer.s.disableReactionsViewer);
const enableTranslateButton = ref(prefer.s.enableTranslateButton);
const canPakkiRenote = computed(() => canRenote && (!appearNote.channel || appearNote.channel.allowRenoteToExternal));

const pakkiRenote = usePakkiRenote({
	getNoteId: () => appearNote.id,
	getRenoteCount: () => $appearNote.renoteCount,
	canRenote: () => canPakkiRenote.value,
	initialIsMyPureRenote: isPakkiUi && isRenote && isMyRenote,
	checkServerRenoteState: () => props.mock ? Promise.resolve(false) : checkMyRenoteState(),
	onCreateRenote: async () => {
		if (props.mock) {
			$appearNote.renoteCount++;
			return true;
		}
		return await createDirectRenote();
	},
	onDeleteRenote: async () => {
		if (props.mock) {
			$appearNote.renoteCount = Math.max(0, $appearNote.renoteCount - 1);
			return true;
		}
		return await deleteDirectRenote();
	},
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

function applyPakkiMockReaction(reaction: string) {
	const prev = $appearNote.myReaction;
	if (prev != null) {
		emit('removeReaction', prev);
		if ($appearNote.reactions[prev] != null) {
			$appearNote.reactions[prev] = Math.max(0, $appearNote.reactions[prev] - 1);
			if ($appearNote.reactions[prev] === 0) delete $appearNote.reactions[prev];
		}
		$appearNote.reactionCount = Math.max(0, $appearNote.reactionCount - 1);
	}
	emit('reaction', reaction);
	$appearNote.reactions[reaction] = ($appearNote.reactions[reaction] ?? 0) + 1;
	$appearNote.reactionCount++;
	$appearNote.myReaction = reaction;
}

const pakkiReactBtn = usePakkiReactButton({
	getMyReaction: () => $appearNote.myReaction,
	canPickCustom: () => appearNote.reactionAcceptance !== 'likeOnly' && !disableReactionsViewer.value,
	onQuickHeart: () => {
		if (props.mock) {
			applyPakkiMockReaction(PAKKI_DEFAULT_REACTION);
		} else {
			react(PAKKI_DEFAULT_REACTION);
		}
	},
	onUndo: () => {
		const prev = $appearNote.myReaction;
		if (props.mock && prev != null) {
			emit('removeReaction', prev);
			if ($appearNote.reactions[prev] != null) {
				$appearNote.reactions[prev] = Math.max(0, $appearNote.reactions[prev] - 1);
				if ($appearNote.reactions[prev] === 0) delete $appearNote.reactions[prev];
			}
			$appearNote.reactionCount = Math.max(0, $appearNote.reactionCount - 1);
			$appearNote.myReaction = null;
		} else {
			undoReact();
		}
	},
	onOpenPicker: () => {
		void reactWithPicker(applyPakkiMockReaction);
	},
});

function handleToggleReact() {
	toggleReact((reaction) => {
		if ($appearNote.myReaction === reaction) {
			emit('removeReaction', reaction);
		} else {
			emit('reaction', reaction);
			$appearNote.reactions[reaction] = 1;
			$appearNote.reactionCount++;
			$appearNote.myReaction = reaction;
		}
	});
}

function emitUpdReaction(emoji: string, delta: number) {
	if (delta < 0) {
		emit('removeReaction', emoji);
	} else if (delta > 0) {
		emit('reaction', emoji);
	}
}

function noteClickToOpen(id: string, ev: MouseEvent) {
	if (props.mock) return;
	if (ev.target instanceof Element && ev.target.closest('a, button, [role="button"], input, textarea, summary, label') != null) return;
	const selection = window.document.getSelection();
	if (selection?.toString().length === 0) {
		router.push(`/notes/${id}` as any);
	}
}

function like() {
	react(prefer.s.defaultLike);
}

const keymap = {
	'r': () => {
		if (renoteCollapsed.value) return;
		reply();
	},
	'e|a|plus': () => {
		if (renoteCollapsed.value) return;
		react();
	},
	'q': () => {
		if (renoteCollapsed.value) return;
		if (isPakkiUi) {
			if (canPakkiRenote.value) quote();
		} else {
			renote();
		}
	},
	'm': () => {
		if (renoteCollapsed.value) return;
		showMenu();
	},
	'c': () => {
		if (renoteCollapsed.value) return;
		if (!prefer.s.showClipButtonInNoteFooter) return;
		clip();
	},
	'o': () => {
		if (renoteCollapsed.value) return;
		galleryEl.value?.openGallery();
	},
	'v|enter': () => {
		if (renoteCollapsed.value) {
			renoteCollapsed.value = false;
		} else if (appearNote.cw != null) {
			showContent.value = !showContent.value;
		} else if (isLong.value) {
			collapsed.value = !collapsed.value;
		}
	},
	'esc': {
		allowRepeat: true,
		callback: () => blur(),
	},
	'up|k|shift+tab': {
		allowRepeat: true,
		callback: () => focusPrev(rootEl.value),
	},
	'down|j|tab': {
		allowRepeat: true,
		callback: () => focusNext(rootEl.value),
	},
} as const satisfies Keymap;
</script>

<style lang="scss" module>
.root {
	position: relative;
	font-size: 1.05em;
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

	.footer {
		display: flex;
		align-items: center;
		justify-content: space-between;
		position: relative;
		z-index: 1;
		margin-top: 0.4em;
		max-width: 400px;
	}

	:global(body:not([data-ui='pakki'])) &:hover > .article > .main > .footer > .footerButton {
		color: var(--MI_THEME-fg);
	}

	&.showActionsOnlyHover {
		.footer {
			visibility: hidden;
			position: absolute;
			bottom: 1px;
			right: 1px;
			padding: 0 4px;
			margin-bottom: 0 !important;
			background: var(--MI_THEME-popup);
			border-radius: 8px;
			box-shadow: 0px 4px 32px var(--MI_THEME-shadow);
		}

		.footerButton {
			font-size: 90%;

			&:not(:last-child) {
				margin-right: 0;
			}
		}
	}

	&.showActionsOnlyHover:hover {
		.footer {
			visibility: visible;
		}
	}
}

.skipRender {
	content-visibility: auto;
	contain-intrinsic-size: 0 150px;
}

.tip {
	display: flex;
	align-items: center;
	padding: 16px 32px 8px 32px;
	line-height: 24px;
	font-size: 90%;
	white-space: pre;
	color: #d28a3f;
}

.tip + .article {
	padding-top: 8px;
}

.replyTo {
	opacity: 0.7;
	padding-bottom: 0;
}

.renote {
	position: relative;
	display: flex;
	align-items: center;
	padding: 16px 32px 8px 32px;
	line-height: 28px;
	white-space: pre;
	color: var(--MI_THEME-renote);

	& + .article {
		padding-top: 8px;
	}

	> .colorBar {
		height: calc(100% - 6px);
	}
}

.renoteAvatar {
	flex-shrink: 0;
	display: inline-block;
	width: 28px;
	height: 28px;
	margin: 0 8px 0 0;
}

.renoteText {
	overflow: hidden;
	flex-shrink: 1;
	text-overflow: ellipsis;
	white-space: nowrap;
}

.renoteUserName {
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

.renoteMenu {
	margin-right: 4px;
}

.collapsedRenoteTarget, .collapsedInReplyTo {
	display: flex;
	align-items: center;
	line-height: 28px;
	white-space: pre;
	padding: 0 32px 18px;
}

.collapsedInReplyTo {
	padding: 28px 32px 0;
	opacity: 0.7;
}

.collapsedRenoteTargetAvatar, .collapsedInReplyToAvatar {
	flex-shrink: 0;
	display: inline-block;
	width: 28px;
	height: 28px;
	margin: 0 8px 0 0;
}

.collapsedRenoteTargetText, .collapsedInReplyToText {
	overflow: hidden;
	flex-shrink: 1;
	text-overflow: ellipsis;
	white-space: nowrap;
	font-size: 90%;
	opacity: 0.7;
	cursor: pointer;

	&:hover {
		text-decoration: underline;
	}
}

.article {
	position: relative;
	display: flex;
	padding: 28px 32px;
}

.colorBar {
	position: absolute;
	top: 8px;
	left: 8px;
	width: 5px;
	height: calc(100% - 16px);
	border-radius: 999px;
	pointer-events: none;
}

.avatar {
	flex-shrink: 0;
	display: block !important;
	margin: 0 14px 0 0;
	width: 58px;
	height: 58px;

	&.useSticky {
		position: sticky !important;
		top: calc(22px + var(--MI-stickyTop, 0px));
	}
}

.main {
	flex: 1;
	min-width: 0;
}

.cw {
	cursor: default;
	display: block;
	margin: 0;
	padding: 0;
	overflow-wrap: break-word;
}

.showLess {
	width: 100%;
	margin-top: 14px;
	position: sticky;
	bottom: calc(var(--MI-stickyBottom, 0px) + 14px);
}

.showLessLabel {
	display: inline-block;
	background: var(--MI_THEME-popup);
	padding: 6px 10px;
	font-size: 0.8em;
	border-radius: 999px;
	box-shadow: 0 2px 6px rgb(0 0 0 / 20%);
}

.contentCollapsed {
	position: relative;
	max-height: 9em;
	overflow: clip;
}

.collapsed {
	display: block;
	position: absolute;
	bottom: 0;
	left: 0;
	z-index: 2;
	width: 100%;
	height: 64px;
	pointer-events: none;
	background: linear-gradient(0deg, var(--MI_THEME-panel), color(from var(--MI_THEME-panel) srgb r g b / 0));

	&:hover > .collapsedLabel {
		background: var(--MI_THEME-panelHighlight);
	}
}

.collapsedLabel {
	display: inline-block;
	pointer-events: auto;
	background: var(--MI_THEME-panel);
	padding: 6px 10px;
	font-size: 0.8em;
	border-radius: 999px;
	box-shadow: 0 2px 6px rgb(0 0 0 / 20%);
}

.text {
	overflow-wrap: break-word;
}

.replyIcon {
	color: var(--MI_THEME-accent);
	margin-right: 0.5em;
}

.translation {
	border: solid 0.5px var(--MI_THEME-divider);
	border-radius: var(--MI-radius);
	padding: 12px;
	margin-top: 8px;
}

.urlPreview {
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

.footer {
	margin-bottom: -14px;
}

.footerButton {
	margin: 0;
	padding: 8px;
	color: color-mix(in srgb, var(--MI_THEME-panel), var(--MI_THEME-fg) 70%);

	&:not(:last-child) {
		margin-right: 1.5em;
	}

	&:hover {
		color: var(--MI_THEME-fgHighlighted);
	}
}

.footerButtonCount {
	display: inline;
	margin: 0 0 0 8px;
}

@container (max-width: 580px) {
	.root {
		font-size: 0.95em;
	}

	.renote {
		padding: 12px 26px 0 26px;
	}

	.article {
		padding: 24px 26px;
	}

	.avatar {
		width: 50px;
		height: 50px;
	}
}

@container (max-width: 500px) {
	.root {
		font-size: 0.9em;
	}

	.renote {
		padding: 10px 22px 0 22px;
	}

	.article {
		padding: 20px 22px;
	}

	.footer {
		margin-bottom: -8px;
	}
}

@container (max-width: 480px) {
	.renote {
		padding: 8px 16px 0 16px;
	}

	.tip {
		padding: 8px 16px 0 16px;
	}

	.collapsedRenoteTarget {
		padding: 0 16px 9px;
		margin-top: 4px;
	}

	.collapsedInReplyTo {
		padding: 14px 16px 0;
	}

	.article {
		padding: 14px 16px;
	}
}

@container (max-width: 450px) {
	.avatar {
		margin: 0 10px 0 0;
		width: 46px;
		height: 46px;

		&.useSticky {
			top: calc(14px + var(--MI-stickyTop, 0px));
		}
	}
}

@container (max-width: 400px) {
	.root:not(.showActionsOnlyHover) {
		.footerButton {
			&:not(:last-child) {
				margin-right: 0.2em;
			}
		}
	}
}

@container (max-width: 350px) {
	.root:not(.showActionsOnlyHover) {
		.footerButton {
			&:not(:last-child) {
				margin-right: 0.1em;
			}
		}
	}

	.colorBar {
		top: 6px;
		left: 6px;
		width: 4px;
		height: calc(100% - 12px);
	}
}

@container (max-width: 300px) {
	.avatar {
		width: 44px;
		height: 44px;
	}

	.root:not(.showActionsOnlyHover) {
		.footerButton {
			&:not(:last-child) {
				margin-right: 0.1em;
			}
		}
	}
}

@container (max-width: 250px) {
	.quoteNote {
		padding: 12px;
	}
}

.muted {
	padding: 8px;
	text-align: center;
	opacity: 0.7;
}

.reactionOmitted {
	display: inline-block;
	margin-left: 8px;
	opacity: .8;
	font-size: 95%;
}

.noteClickToOpen {
	cursor: pointer;
	-webkit-tap-highlight-color: transparent;
}

.deleted {
	text-align: center;
	padding: 32px;
	margin: 6px 32px 28px;
	--color: light-dark(rgba(0, 0, 0, 0.05), rgba(0, 0, 0, 0.15));
	background-size: auto auto;
	background-image: repeating-linear-gradient(135deg, transparent, transparent 10px, var(--color) 4px, var(--color) 14px);
	border-radius: 8px;
}

:global(body[data-ui='pakki']) {
	.root {
		border-bottom: none;
		border-radius: var(--pakki-radius-lg);
		corner-shape: var(--pakki-corner);
		background: var(--pakki-surface);
		overflow: clip;
		-webkit-tap-highlight-color: transparent;

		&:not(.embeddedRoot) {
			--pakki-thread-px: 22px;
			--pakki-thread-edge-px: 22px;
			--pakki-thread-avatar-col: 40px;
			--pakki-thread-avatar-gap: 14px;
		}
	}

	.embeddedRoot {
		border-radius: 0;
		background: transparent;
		overflow: visible;
	}

	.muted {
		border-radius: var(--pakki-radius-lg);
		corner-shape: var(--pakki-corner);
		background: var(--pakki-surface);
		padding: 14px 18px;
	}

	.renote {
		padding: 14px 22px 4px 22px;
		color: var(--pakki-fg-muted);
		font-size: 0.88em;
		line-height: 22px;
	}

	.renoteAvatar {
		width: 22px;
		height: 22px;
	}

	.collapsedRenoteTarget,
	.collapsedInReplyTo {
		padding: 0 22px 10px;
	}

	.collapsedInReplyTo {
		padding: 14px 22px 0;
	}

	.article {
		padding: 22px 22px 19px;
	}

	.embeddedArticle {
		padding: 4px var(--pakki-thread-edge-px, 22px) 19px var(--pakki-thread-px, 22px);
	}

	.embeddedAvatarCol {
		display: flex;
		flex-direction: column;
		align-items: center;
		flex-shrink: 0;
		width: var(--pakki-thread-avatar-col, 40px);
		margin-right: var(--pakki-thread-avatar-gap, 14px);
	}

	.embeddedAvatar {
		width: var(--pakki-thread-avatar-col, 40px) !important;
		height: var(--pakki-thread-avatar-col, 40px) !important;
		margin: 0 !important;
	}

	.embeddedThreadLine {
		width: 2px;
		flex: 1 1 auto;
		min-height: 14px;
		margin-top: 6px;
		margin-bottom: -14px;
		border-radius: 999px;
		background: var(--pakki-thread-line);
		transform-origin: top center;
		will-change: transform, opacity;
	}

	.root .replyTo {
		opacity: 1;
		margin-bottom: 0;
		border-radius: 0;
		background: transparent;
		padding: 22px 22px 0 22px;
	}

	.root .replyToNested {
		padding-top: 2px;
	}

	.articleInThread {
		padding-top: 4px;
	}

	.avatar {
		width: 40px;
		height: 40px;
		margin-right: 14px;
	}

	.text {
		font-size: 15.5px;
		line-height: 1.65;
		margin-top: 4px;
	}

	.quoteNote {
		--pakki-fade-bg: var(--pakki-surface-nested);
		padding: 14px 16px;
		border: none;
		border-radius: var(--pakki-radius-md);
		corner-shape: var(--pakki-corner);
		background: var(--pakki-surface-nested);
	}

	.collapsed {
		background: linear-gradient(0deg, var(--pakki-surface), color(from var(--pakki-surface) srgb r g b / 0));

		@media (hover: hover) and (pointer: fine) {
			&:hover > .collapsedLabel {
				background: var(--pakki-surface-control-hover);
			}
		}
	}

	.collapsedLabel,
	.showLessLabel {
		background: var(--pakki-surface-control);
		color: var(--MI_THEME-fgHighlighted, var(--MI_THEME-fg));
		box-shadow: var(--pakki-shadow-floating);
		border-radius: var(--pakki-radius-pill, 999px);
		corner-shape: var(--pakki-corner, round);
	}

	.footer {
		display: flex;
		align-items: center;
		justify-content: space-between;
		width: 100%;
		max-width: none !important;
		margin-top: 8px;
		margin-bottom: -6px;
		gap: 0;
		opacity: 1;
	}

	.footerButton {
		flex: 1 1 0;
		display: inline-flex;
		align-items: center;
		justify-content: center;
		min-width: 0;
		height: 34px;
		margin-right: 0 !important;
		padding: 6px 4px;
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

	.footerButtonCount {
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

	.root[data-pakki-press-holding='true'],
	.embeddedRoot > .embeddedArticle[data-pakki-press-holding='true'] {
		transform: scale(0.992);
		transition: transform 160ms var(--pakki-ease-out);
		user-select: none !important;
		-webkit-user-select: none !important;
		-webkit-touch-callout: none !important;
	}

	.colorBar,
	.channel {
		display: none !important;
	}

	.deleted {
		margin: 8px 16px;
		padding: 20px;
		border: none;
		border-radius: var(--pakki-radius-md);
		corner-shape: var(--pakki-corner);
		background: var(--pakki-surface-nested);
	}

	@container (max-width: 450px) {
		.root:not(.embeddedRoot) {
			--pakki-thread-px: 18px;
			--pakki-thread-edge-px: 18px;
			--pakki-thread-avatar-col: 36px;
			--pakki-thread-avatar-gap: 10px;
		}

		.renote {
			padding: 12px 18px 4px 18px;
		}

		.collapsedRenoteTarget,
		.collapsedInReplyTo {
			padding: 0 18px 10px;
		}

		.collapsedInReplyTo {
			padding: 12px 18px 0;
		}

		.root .replyTo {
			padding: 18px 18px 0 18px;
		}

		.root .replyToNested {
			padding-top: 2px;
		}

		.article {
			padding: 18px 18px 15px;
		}

		.embeddedArticle {
			padding: 4px var(--pakki-thread-edge-px, 18px) 15px var(--pakki-thread-px, 18px);
		}

		.articleInThread {
			padding-top: 4px;
		}

		.avatar {
			width: 36px;
			height: 36px;
			margin-right: 10px;
		}
	}
}
</style>
