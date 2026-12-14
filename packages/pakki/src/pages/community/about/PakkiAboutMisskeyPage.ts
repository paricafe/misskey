/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { host as configHost, version as configVersion } from '@@/js/config.js';
import { DEFAULT_EMOJIS } from '@@/js/const.js';
import { useOptionalPakkiBridge, useOptionalPakkiSnapshot } from '../../../core/host-context.js';
import { pakkiI18n } from '../../../core/runtime.js';
import { usePakkiAccountDetails, usePakkiPref } from '../../../core/settings-context.js';
import { PakkiMfm } from '../../../mfm/PakkiMfm.js';
import { PakkiCustomEmoji, PakkiEmoji } from '../../../mfm/PakkiMfmEmojiNodes.js';
import { cx, h } from '../../../shell/h.js';
import { PakkiButton } from '../../../ui/PakkiButton.js';
import { PakkiFormLink, PakkiFormSection } from '../../../ui/PakkiFormPrimitives.js';
import { PakkiInfo } from '../../../ui/PakkiInfo.js';
import { PakkiPageWithHeader } from '../../../ui/PakkiPageWithHeader.js';
import { usePakkiInstanceMeta } from '../../shared/use-pakki-instance-meta.js';
import { usePakkiPageMetadata } from '../../shared/route-url.js';
import styles from '../pakki-community.module.scss';
import {
	ABOUT_MISSKEY_PATRONS,
	ABOUT_MISSKEY_PATRONS_WITH_ICON,
	ABOUT_MISSKEY_PROJECT_MEMBERS,
	ABOUT_MISSKEY_SPONSORS,
} from './about-misskey-data.js';

type FallingEmoji = {
	id: string;
	emoji: string;
	x: number;
	y: number;
	vx: number;
	vy: number;
	rot: number;
	vrot: number;
};

const ICON_FALL_GRAVITY = 1400;
const ICON_RESTITUTION = 0.52;
const EMPTY_EMOJI_PALETTES: Array<{ emojis?: string[] }> = [];

export function PakkiAboutMisskeyPage() {
	const bridge = useOptionalPakkiBridge();
	const snapshot = useOptionalPakkiSnapshot();
	const account = usePakkiAccountDetails();
	const { meta } = usePakkiInstanceMeta();
	const [emojiPalettes] = usePakkiPref<Array<{ emojis?: string[] }>>('emojiPalettes', EMPTY_EMOJI_PALETTES);

	const [claimedLocally, setClaimedLocally] = useState(false);
	const [playing, setPlaying] = useState(false);
	const [emojis, setEmojis] = useState<FallingEmoji[]>([]);
	const [iconDrop, setIconDrop] = useState<{ y: number; rot: number }>({ y: 0, rot: 0 });
	const containerRef = useRef<HTMLDivElement | null>(null);
	const rafRef = useRef<number | null>(null);
	const particlesRef = useRef<FallingEmoji[]>([]);

	const metadata = useMemo(() => ({
		title: pakkiI18n.ts.aboutMisskey,
		icon: null,
	}), []);
	usePakkiPageMetadata(metadata);

	const isSignedIn = Boolean(account || snapshot?.user);
	const hasFoundTreasure = claimedLocally || Boolean(
		account?.achievements?.some((a) => a.name === 'foundTreasure'),
	);
	const thereIsTreasure = isSignedIn && !hasFoundTreasure;

	useEffect(() => () => {
		if (rafRef.current != null) {
			window.cancelAnimationFrame(rafRef.current);
			rafRef.current = null;
		}
	}, []);

	const startPhysics = useCallback(() => {
		if (playing) return;
		const containerW = Math.max(240, containerRef.current?.offsetWidth || 480);
		const containerH = Math.max(180, containerRef.current?.offsetHeight || 220);

		const paletteSource = [...(emojiPalettes[0]?.emojis ?? [])];
		if (paletteSource.length < DEFAULT_EMOJIS.length) {
			paletteSource.push(...DEFAULT_EMOJIS.slice(0, DEFAULT_EMOJIS.length - paletteSource.length));
		}

		const spawned: FallingEmoji[] = Array.from({ length: 32 }, (_, idx) => ({
			id: String(idx),
			emoji: paletteSource[Math.floor(Math.random() * paletteSource.length)] ?? '🍮',
			x: Math.random() * Math.max(40, containerW - 24),
			y: -(64 + (Math.random() * 220)),
			vx: (Math.random() - 0.5) * 140,
			vy: Math.random() * 80,
			rot: (Math.random() - 0.5) * 0.6,
			vrot: (Math.random() - 0.5) * 4,
		}));

		particlesRef.current = spawned;
		setEmojis(spawned);
		setPlaying(true);

		let iconY = 0;
		let iconVy = 0;
		let iconRot = 0;
		let lastTs = window.performance.now();
		const floorEmojiY = containerH - 28;
		const floorIconY = Math.max(68, containerH - 104);

		const step = (now: number) => {
			const dt = Math.min(0.05, Math.max(0.004, (now - lastTs) / 1000));
			lastTs = now;

			iconVy += ICON_FALL_GRAVITY * dt;
			iconY += iconVy * dt;
			if (iconY >= floorIconY) {
				iconY = floorIconY;
				iconVy = Math.abs(iconVy) > 30 ? -iconVy * ICON_RESTITUTION : 0;
			}
			if (iconY > 0 && iconVy !== 0) {
				iconRot += 0.8 * dt;
			}
			setIconDrop({ y: iconY, rot: iconRot });

			const next = particlesRef.current.map((item) => {
				let vx = item.vx;
				let vy = item.vy + (ICON_FALL_GRAVITY * dt);
				let x = item.x + (vx * dt);
				let y = item.y + (vy * dt);
				const rot = item.rot + (item.vrot * dt);
				if (x < 0) {
					x = 0;
					vx = Math.abs(vx) * 0.7;
				} else if (x > containerW - 24) {
					x = containerW - 24;
					vx = -Math.abs(vx) * 0.7;
				}
				if (y > floorEmojiY) {
					y = floorEmojiY;
					vy = Math.abs(vy) > 30 ? -vy * ICON_RESTITUTION : 0;
					vx *= 0.86;
				}
				return { ...item, x, y, vx, vy, rot };
			});
			particlesRef.current = next;
			setEmojis(next);
			rafRef.current = window.requestAnimationFrame(step);
		};

		rafRef.current = window.requestAnimationFrame(step);
	}, [emojiPalettes, playing]);

	const handleGetTreasure = useCallback(() => {
		setClaimedLocally(true);
		bridge?.actions.claimAchievement?.('foundTreasure');
	}, [bridge]);

	const handleILoveMisskey = useCallback(() => {
		void bridge?.actions.openCompose({
			initialText: 'I $[jelly ❤] #Misskey',
			instant: true,
		});
	}, [bridge]);

	const instanceName = meta?.name ?? configHost;
	const showModifiedSection = meta != null && meta.repositoryUrl !== 'https://github.com/misskey-dev/misskey';

	return h(PakkiPageWithHeader, {
		metadata,
		actions: [],
		tabs: [],
	},
	h('div', { style: { overflow: 'clip' } },
		h('div', {
			className: '_spacer',
			style: {
				['--MI_SPACER-w' as string]: '600px',
				['--MI_SPACER-min' as string]: '20px',
			},
			'data-pakki-about-misskey': 'true',
		},
		h('div', { className: '_gaps_m' },
			h('div', { className: cx('_panel', styles.aboutMisskeyCard) },
				h('div', {
					ref: containerRef,
					className: cx(styles.aboutMisskeyContainer, playing && styles.aboutMisskeyPlaying),
				},
				h('img', {
					src: '/client-assets/about-icon.png',
					alt: 'Misskey',
					draggable: false,
					className: styles.aboutMisskeyIcon,
					'data-pakki-about-icon': 'true',
					style: playing
						? { transform: `translateY(${iconDrop.y.toFixed(1)}px) rotate(${iconDrop.rot.toFixed(2)}rad)` }
						: undefined,
					onClick: startPhysics,
				}),
				h('div', { className: styles.aboutMisskeyTitle }, 'Misskey'),
				h('div', { className: styles.aboutMisskeyVersion }, `v${configVersion}`),
				...emojis.map((item) => h('span', {
					key: item.id,
					className: styles.aboutMisskeyFallingEmoji,
					'data-pakki-falling-emoji': item.id,
					style: {
						transform: `translate(${item.x.toFixed(1)}px, ${item.y.toFixed(1)}px) rotate(${item.rot.toFixed(2)}rad)`,
					},
				},
				item.emoji.startsWith(':')
					? h(PakkiCustomEmoji, { name: item.emoji, normal: true, noStyle: true, fallbackToImage: true })
					: h(PakkiEmoji, { emoji: item.emoji, noStyle: true }),
				)),
				),
				thereIsTreasure && h('button', {
					type: 'button',
					className: cx('_button', styles.aboutMisskeyTreasureBtn),
					'data-pakki-treasure-btn': 'true',
					'aria-label': pakkiI18n.ts._pakki.treasure,
					onClick: handleGetTreasure,
				}, h('img', {
					src: '/fluent-emoji/1f3c6.png',
					alt: '',
					className: styles.aboutMisskeyTreasureImg,
				})),
			),
			h('div', { style: { textAlign: 'center' } },
				pakkiI18n.ts._aboutMisskey.about,
				h('br'),
				pakkiI18n.ts.pariMisskeyAbout,
				h('br'),
				h('a', {
					href: 'https://misskey-hub.net/docs/misskey.html',
					target: '_blank',
					rel: 'noopener noreferrer',
					className: '_link',
				}, pakkiI18n.ts.learnMore),
			),
			isSignedIn && h('div', { style: { textAlign: 'center' } },
				h(PakkiButton, {
					primary: true,
					rounded: true,
					inline: true,
					onClick: handleILoveMisskey,
				}, 'I ', h(PakkiMfm, { text: '$[jelly ❤]' }), ' #Misskey'),
			),
			h(PakkiFormSection, null,
				h('div', { className: '_gaps_s' },
					h(PakkiFormLink, {
						to: 'https://github.com/misskey-dev/misskey',
						external: true,
						icon: h('i', { className: 'ti ti-code', 'aria-hidden': true }),
						suffix: 'GitHub',
					}, `${pakkiI18n.ts._aboutMisskey.source} (${pakkiI18n.ts._aboutMisskey.original})`),
					h(PakkiFormLink, {
						to: 'https://crowdin.com/project/misskey',
						external: true,
						icon: h('i', { className: 'ti ti-language-hiragana', 'aria-hidden': true }),
						suffix: 'Crowdin',
					}, pakkiI18n.ts._aboutMisskey.translation),
					h(PakkiFormLink, {
						to: 'https://www.patreon.com/syuilo',
						external: true,
						icon: h('i', { className: 'ti ti-pig-money', 'aria-hidden': true }),
						suffix: 'Patreon',
					}, pakkiI18n.ts._aboutMisskey.donate),
				),
			),
			showModifiedSection && h(PakkiFormSection, null,
				h('div', { className: '_gaps_s' },
					h(PakkiInfo, null, pakkiI18n.tsx._aboutMisskey.thisIsModifiedVersion({ name: instanceName })),
					meta.repositoryUrl && h(PakkiFormLink, {
						to: meta.repositoryUrl,
						external: true,
						icon: h('i', { className: 'ti ti-code', 'aria-hidden': true }),
					}, pakkiI18n.ts._aboutMisskey.source),
					meta.providesTarball && h(PakkiFormLink, {
						to: `/tarball/misskey-${configVersion}.tar.gz`,
						external: true,
						icon: h('i', { className: 'ti ti-download', 'aria-hidden': true }),
						suffix: 'Tarball',
					}, pakkiI18n.ts._aboutMisskey.source),
					!meta.repositoryUrl && !meta.providesTarball && h(PakkiInfo, { warn: true },
						pakkiI18n.ts.sourceCodeIsNotYetProvided,
					),
				),
			),
			h(PakkiFormSection, { label: pakkiI18n.ts._aboutMisskey.projectMembers },
				h('div', { className: styles.contributorsGrid },
					ABOUT_MISSKEY_PROJECT_MEMBERS.map((member) => h('a', {
						key: member.username,
						href: member.url,
						target: '_blank',
						rel: 'noopener noreferrer',
						className: styles.contributorCard,
					},
					h('img', { src: member.avatarUrl, alt: '', className: styles.contributorAvatar }),
					h('span', { className: styles.contributorName }, member.username),
					)),
				),
			),
			h(PakkiFormSection, { label: pakkiI18n.ts._pakki.specialThanks },
				h('div', { className: styles.sponsorsGrid },
					ABOUT_MISSKEY_SPONSORS.map((sponsor) => h('div', { key: sponsor.title },
						h('a', {
							className: styles.sponsorLink,
							title: sponsor.title,
							href: sponsor.url,
							target: '_blank',
							rel: 'noopener noreferrer',
						}, h('img', {
							src: sponsor.imageUrl,
							alt: sponsor.title,
							className: styles.sponsorImg,
						})),
					)),
				),
			),
			h(PakkiFormSection, {
				label: h('span', null, h(PakkiMfm, { text: '$[jelly ❤]' }), ' ', pakkiI18n.ts._aboutMisskey.patrons),
			},
			h('div', { className: styles.contributorsGrid },
				ABOUT_MISSKEY_PATRONS_WITH_ICON.map((patron) => h('div', { key: patron.name, className: styles.patronCard },
					h('img', { src: patron.icon, alt: '', className: styles.patronAvatar }),
					h('span', { className: styles.patronName }, patron.name),
				)),
			),
			h('div', { className: styles.patronsTextGrid },
				ABOUT_MISSKEY_PATRONS.map((patron, idx) => h('div', { key: `${idx}:${patron}` }, patron)),
			),
			h('p', null, pakkiI18n.ts._aboutMisskey.morePatrons),
			),
		),
		),
	),
	);
}
