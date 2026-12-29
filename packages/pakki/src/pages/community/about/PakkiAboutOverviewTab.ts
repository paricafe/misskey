/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useEffect, useState } from 'react';
import { host as configHost, version as configVersion } from '@@/js/config.js';
import { useOptionalPakkiSnapshot } from '../../../core/host-context.js';
import { pakkiApiGet } from '../../../core/api-client.js';
import { pakkiI18n } from '../../../core/runtime.js';
import { formatPakkiNumber } from '../../../note/pakki-note-actions.js';
import { cx, h } from '../../../shell/h.js';
import { PakkiFolder } from '../../../ui/PakkiFolder.js';
import {
	PakkiFormLink,
	PakkiFormSection,
	PakkiFormSplit,
	PakkiKeyValue,
} from '../../../ui/PakkiFormPrimitives.js';
import { PakkiInfo } from '../../../ui/PakkiInfo.js';
import { PakkiInstanceIcon } from '../../../ui/PakkiInstanceIcon.js';
import { PakkiLink } from '../../../mfm/PakkiMfmLeafNodes.js';
import { PakkiLoading } from '../../../ui/PakkiLoading.js';
import { usePakkiInstanceMeta } from '../../shared/use-pakki-instance-meta.js';
import { PakkiSafeHtml } from '../community-utils.js';
import styles from '../pakki-community.module.scss';

type InstanceStatsResponse = {
	originalUsersCount: number;
	originalNotesCount: number;
};

export function PakkiAboutOverviewTab() {
	const snapshot = useOptionalPakkiSnapshot();
	const { meta } = usePakkiInstanceMeta();
	const [stats, setStats] = useState<InstanceStatsResponse | null>(null);
	const [statsLoading, setStatsLoading] = useState(true);

	useEffect(() => {
		let cancelled = false;
		setStatsLoading(true);
		void pakkiApiGet<InstanceStatsResponse>('stats')
			.then((res) => {
				if (!cancelled) {
					setStats(res);
					setStatsLoading(false);
				}
			})
			.catch(() => {
				if (!cancelled) {
					setStatsLoading(false);
				}
			});
		return () => {
			cancelled = true;
		};
	}, []);

	const instanceName = meta?.name ?? configHost;
	const sourceLink = meta?.repositoryUrl || `/tarball/misskey-${configVersion}.tar.gz`;

	return h('div', { className: '_gaps_m', 'data-pakki-about-tab': 'overview' },
		h('div', {
			className: styles.aboutBanner,
			style: meta?.bannerUrl ? { backgroundImage: `url("${meta.bannerUrl}")` } : undefined,
		},
		h('div', { style: { overflow: 'clip' } },
			h(PakkiInstanceIcon, {
				src: meta?.iconUrl || snapshot?.instanceIconUrl,
				className: styles.aboutBannerIcon,
			}),
			h('div', { className: styles.aboutBannerName },
				h('b', null, instanceName),
			),
		),
		),
		h(PakkiKeyValue, {
			keyLabel: pakkiI18n.ts.description,
			value: meta?.description
				? h(PakkiSafeHtml, { html: meta.description })
				: h('span', { className: styles.mutedNone }, `(${pakkiI18n.ts.none})`),
		}),
		h(PakkiFormSection, null,
			h('div', { className: '_gaps_m' },
				h(PakkiKeyValue, {
					keyLabel: 'Misskey',
					copy: configVersion,
					value: configVersion,
				}),
				h(PakkiSafeHtml, {
					html: pakkiI18n.tsx.poweredByMisskeyDescription({ name: instanceName }),
				}),
				h(PakkiFormLink, {
					to: '/about-misskey',
					icon: h('i', { className: 'ti ti-info-circle', 'aria-hidden': true }),
				}, pakkiI18n.ts.aboutMisskey),
				(meta?.repositoryUrl || meta?.providesTarball)
					? h(PakkiFormLink, {
						to: sourceLink,
						external: true,
						icon: h('i', { className: 'ti ti-code', 'aria-hidden': true }),
					}, pakkiI18n.ts.sourceCode)
					: h(PakkiInfo, { warn: true }, pakkiI18n.ts.sourceCodeIsNotYetProvided),
			),
		),
		h(PakkiFormSection, null,
			h('div', { className: '_gaps_m' },
				h(PakkiFormSplit, null,
					h(PakkiKeyValue, {
						keyLabel: pakkiI18n.ts.administrator,
						copy: meta?.maintainerName,
						value: meta?.maintainerName
							? meta.maintainerName
							: h('span', { className: styles.mutedNone }, `(${pakkiI18n.ts.none})`),
					}),
					h(PakkiKeyValue, {
						keyLabel: pakkiI18n.ts.contact,
						copy: meta?.maintainerEmail,
						value: meta?.maintainerEmail
							? meta.maintainerEmail
							: h('span', { className: styles.mutedNone }, `(${pakkiI18n.ts.none})`),
					}),
					h(PakkiKeyValue, {
						keyLabel: pakkiI18n.ts.inquiry,
						value: meta?.inquiryUrl
							? h(PakkiLink, { url: meta.inquiryUrl }, meta.inquiryUrl)
							: h('span', { className: styles.mutedNone }, `(${pakkiI18n.ts.none})`),
					}),
				),
				h('div', { className: '_gaps_s' },
					meta?.impressumUrl && h(PakkiFormLink, {
						to: meta.impressumUrl,
						external: true,
						icon: h('i', { className: 'ti ti-user-shield', 'aria-hidden': true }),
					}, pakkiI18n.ts.impressum),
					meta?.serverRules && meta.serverRules.length > 0 && h(PakkiFolder, {
						icon: h('i', { className: 'ti ti-checkup-list', 'aria-hidden': true }),
						label: pakkiI18n.ts.serverRules,
					},
					h('ol', { className: cx('_gaps_s', styles.rulesList) },
						meta.serverRules.map((item, idx) => h('li', { key: `${idx}:${item}`, className: styles.ruleItem },
							h(PakkiSafeHtml, { html: item, className: styles.ruleText }),
						)),
					),
					),
					meta?.tosUrl && h(PakkiFormLink, {
						to: meta.tosUrl,
						external: true,
						icon: h('i', { className: 'ti ti-license', 'aria-hidden': true }),
					}, pakkiI18n.ts.termsOfService),
					meta?.privacyPolicyUrl && h(PakkiFormLink, {
						to: meta.privacyPolicyUrl,
						external: true,
						icon: h('i', { className: 'ti ti-shield-lock', 'aria-hidden': true }),
					}, pakkiI18n.ts.privacyPolicy),
					meta?.feedbackUrl && h(PakkiFormLink, {
						to: meta.feedbackUrl,
						external: true,
						icon: h('i', { className: 'ti ti-message', 'aria-hidden': true }),
					}, pakkiI18n.ts.feedback),
				),
			),
		),
		h(PakkiFormSection, { label: pakkiI18n.ts.statistics },
			statsLoading
				? h(PakkiLoading)
				: stats && h(PakkiFormSplit, null,
					h(PakkiKeyValue, {
						keyLabel: pakkiI18n.ts.users,
						value: h('span', { className: styles.tabularStats }, formatPakkiNumber(stats.originalUsersCount)),
					}),
					h(PakkiKeyValue, {
						keyLabel: pakkiI18n.ts.notes,
						value: h('span', { className: styles.tabularStats }, formatPakkiNumber(stats.originalNotesCount)),
					}),
				),
		),
		h(PakkiFormSection, { label: pakkiI18n.ts._pakki.wellKnownResources },
			h('div', { className: '_gaps_s' },
				h(PakkiFormLink, { to: '/.well-known/host-meta', external: true }, 'host-meta'),
				h(PakkiFormLink, { to: '/.well-known/host-meta.json', external: true }, 'host-meta.json'),
				h(PakkiFormLink, { to: '/.well-known/nodeinfo', external: true }, 'nodeinfo'),
				h(PakkiFormLink, { to: '/robots.txt', external: true }, 'robots.txt'),
				h(PakkiFormLink, { to: '/manifest.json', external: true }, 'manifest.json'),
			),
		),
	);
}
