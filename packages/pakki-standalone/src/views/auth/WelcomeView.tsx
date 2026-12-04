/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useEffect, useState, type ReactElement } from 'react';
import { tKey } from './auth-helpers.js';
import s from './auth.module.scss';
import type * as Misskey from 'misskey-js';
import { pakkiApi } from '@/core/api.js';
import { navigateTo, updateDocumentTitle } from '@/core/router.js';
import { useSession } from '@/core/session.js';
import { MfmRenderer } from '@/mfm/MfmRenderer.js';
import { NoteCard } from '@/note/NoteCard.js';
import { Button, SectionCard, Spinner } from '@/ui/index.js';

type StatsState = {
	notesCount: number;
	originalNotesCount: number;
	usersCount: number;
	originalUsersCount: number;
	instances: number;
};

export function WelcomeView(): ReactElement {
	const { instance, account } = useSession();
	const [stats, setStats] = useState<StatsState | null>(null);
	const [notes, setNotes] = useState<Misskey.entities.Note[]>([]);
	const [loadingNotes, setLoadingNotes] = useState(true);

	useEffect(() => {
		updateDocumentTitle(instance.name || window.location.host);
	}, [instance.name]);

	useEffect(() => {
		let cancelled = false;
		pakkiApi<StatsState>('stats', {}, null)
			.then((data) => {
				if (!cancelled) setStats(data);
			})
			.catch(() => {});
		pakkiApi<Misskey.entities.Note[]>('notes/local-timeline', { limit: 6, withReplies: false }, null)
			.then((items) => {
				if (!cancelled) {
					setNotes(items);
					setLoadingNotes(false);
				}
			})
			.catch(() => {
				if (!cancelled) setLoadingNotes(false);
			});
		return () => {
			cancelled = true;
		};
	}, []);

	const serverTitle = instance.name || window.location.host;
	const registrationOpen = !instance.disableRegistration;

	return (
		<div className={s.page}>
			<div className={s.hero}>
				{instance.bannerUrl ? (
					<img className={s.heroBanner} src={instance.bannerUrl} alt={serverTitle} />
				) : (
					<div className={s.heroBannerPlaceholder} />
				)}
				<div className={s.heroBody}>
					<div className={s.heroHeader}>
						{instance.iconUrl ? (
							<img className={s.instanceIcon} src={instance.iconUrl} alt={serverTitle} />
						) : (
							<div className={s.instanceIcon} />
						)}
						<div className={s.instanceTitleWrap}>
							<h1 className={s.instanceTitle}>{serverTitle}</h1>
							<div className={s.instanceHost}>{window.location.host}</div>
						</div>
					</div>
					{instance.description ? (
						<div>
							<MfmRenderer text={instance.description} />
						</div>
					) : null}
					<div className={s.ctaRow}>
						{account ? (
							<Button variant="primary" pill icon="home" onClick={() => navigateTo('/')}>
								{tKey('timeline', 'Open Home')}
							</Button>
						) : (
							<>
								<Button variant="primary" pill icon="login" onClick={() => navigateTo('/signin')}>
									{tKey('login', 'Sign in')}
								</Button>
								<Button variant="tonal" pill icon="user-plus" onClick={() => navigateTo('/signup')}>
									{registrationOpen ? tKey('signup', 'Create account') : tKey('inviteCode', 'Sign up with invite')}
								</Button>
							</>
						)}
						<Button variant="default" pill icon="compass" onClick={() => navigateTo('/explore')}>
							{tKey('explore', 'Explore')}
						</Button>
						<Button variant="ghost" pill icon="info-circle" onClick={() => navigateTo('/about')}>
							{tKey('about', 'About')}
						</Button>
					</div>
				</div>
			</div>

			<div className={s.statsGrid}>
				<div className={s.statCard}>
					<div className={s.statValue}>{stats ? stats.originalUsersCount.toLocaleString() : '—'}</div>
					<div className={s.statLabel}>{tKey('users', 'Local Users')}</div>
				</div>
				<div className={s.statCard}>
					<div className={s.statValue}>{stats ? stats.originalNotesCount.toLocaleString() : '—'}</div>
					<div className={s.statLabel}>{tKey('notes', 'Local Notes')}</div>
				</div>
				<div className={s.statCard}>
					<div className={s.statValue}>{stats ? stats.instances.toLocaleString() : '—'}</div>
					<div className={s.statLabel}>{tKey('federation', 'Known Instances')}</div>
				</div>
				<div className={s.statCard}>
					<div className={s.statValue}>{registrationOpen ? tKey('open', 'Open') : tKey('inviteOnly', 'Invite only')}</div>
					<div className={s.statLabel}>{tKey('registration', 'Registration')}</div>
				</div>
			</div>

			{Array.isArray(instance.serverRules) && instance.serverRules.length > 0 ? (
				<SectionCard title={tKey('serverRules', 'Server Rules')} icon="shield-check">
					<ol className={s.rulesList}>
						{instance.serverRules.map((rule, idx) => (
							<li key={`${idx}-${rule.slice(0, 16)}`}>{rule}</li>
						))}
					</ol>
				</SectionCard>
			) : null}

			<SectionCard title={tKey('localTimeline', 'Recent Local Notes')} icon="world">
				{loadingNotes ? (
					<div className={s.statusCenter}>
						<Spinner />
					</div>
				) : notes.length === 0 ? (
					<div className={s.cardSubtitle}>{tKey('noNotes', 'No public local notes yet.')}</div>
				) : (
					<div className={s.notesList}>
						{notes.map((note) => (
							<div key={note.id} className={s.noteShell}>
								<NoteCard note={note} />
							</div>
						))}
					</div>
				)}
			</SectionCard>
		</div>
	);
}
