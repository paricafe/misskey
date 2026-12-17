/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { pakkiApi } from '../../../core/api-client.js';
import { useOptionalPakkiBridge } from '../../../core/host-context.js';
import { pakkiI18n } from '../../../core/runtime.js';
import { pakkiApiWithDialog } from '../../../overlays/PakkiOverlayHost.js';
import { h } from '../../../shell/h.js';
import { PakkiButton } from '../../../ui/PakkiButton.js';
import { PakkiRolePreview } from '../../../ui/PakkiDisplayPrimitives.js';
import { PakkiFolder } from '../../../ui/PakkiFolder.js';
import { PakkiInput } from '../../../ui/PakkiInput.js';
import { PakkiLoading } from '../../../ui/PakkiLoading.js';
import { PakkiPageWithHeader } from '../../../ui/PakkiPageWithHeader.js';
import { PakkiResult } from '../../shared/PakkiResult.js';
import { usePakkiPageMetadata } from '../../shared/route-url.js';
import { usePakkiInstanceMeta } from '../../shared/use-pakki-instance-meta.js';
import { PakkiFoldableSection } from '../shared/PakkiFoldableSection.js';
import { PakkiRolePolicyEditor } from './PakkiRolePolicyEditor.js';
import { createDefaultRolePolicies } from './role-policy-meta.js';
import type * as Misskey from 'misskey-js';

export type PakkiAdminRolesPageProps = {
	onNavigate?: (path: string) => void;
};

export function PakkiAdminRolesPage({
	onNavigate,
}: PakkiAdminRolesPageProps) {
	const bridge = useOptionalPakkiBridge();
	const { meta, reload: reloadMeta } = usePakkiInstanceMeta();

	const [roles, setRoles] = useState<Misskey.entities.Role[]>([]);
	const [loading, setLoading] = useState(true);
	const [error, setError] = useState(false);
	const [baseRoleQuery, setBaseRoleQuery] = useState('');
	const [policies, setPolicies] = useState<Misskey.entities.RolePolicies>(() => (
		createDefaultRolePolicies(meta?.policies)
	));
	const dirtyPoliciesRef = useRef(false);
	const [savingBase, setSavingBase] = useState(false);

	const metadata = useMemo(() => ({
		title: pakkiI18n.ts.roles,
		icon: 'ti ti-badges',
	}), []);
	usePakkiPageMetadata(metadata, [metadata.title]);

	useEffect(() => {
		if (!dirtyPoliciesRef.current && meta?.policies) {
			setPolicies(createDefaultRolePolicies(meta.policies));
		}
	}, [meta?.policies]);

	const loadRoles = useCallback(async () => {
		setLoading(true);
		setError(false);
		try {
			const res = await pakkiApi<Misskey.entities.Role[]>('admin/roles/list', {});
			setRoles(Array.isArray(res) ? res : []);
		} catch {
			setError(true);
		} finally {
			setLoading(false);
		}
	}, []);

	useEffect(() => {
		void loadRoles();
	}, [loadRoles]);

	const navigate = useCallback((path: string) => {
		if (onNavigate) {
			onNavigate(path);
		} else {
			bridge?.actions.navigate(path);
		}
	}, [bridge, onNavigate]);

	const handleSaveBaseRole = useCallback(async () => {
		if (savingBase) return;
		setSavingBase(true);
		try {
			await pakkiApiWithDialog('admin/roles/update-default-policies', { policies });
			dirtyPoliciesRef.current = false;
			await reloadMeta();
			await bridge?.actions.refreshInstanceMeta?.(true);
		} catch {
		} finally {
			setSavingBase(false);
		}
	}, [bridge, policies, reloadMeta, savingBase]);

	const manualRoles = useMemo(() => roles.filter((x) => x.target === 'manual'), [roles]);
	const conditionalRoles = useMemo(() => roles.filter((x) => x.target === 'conditional'), [roles]);

	return h(PakkiPageWithHeader, {
		metadata,
		tabs: [],
		actions: [],
	},
	h('div', {
		className: '_spacer',
		style: { ['--MI_SPACER-w' as string]: '700px' },
		'data-pakki-admin-roles': 'true',
	},
	h('div', { className: '_gaps' },
		h(PakkiFolder, {
			label: pakkiI18n.ts._role.baseRole,
			footer: h(PakkiButton, {
				primary: true,
				rounded: true,
				wait: savingBase,
				dataTestId: 'save-base-role',
				onClick: () => {
					void handleSaveBaseRole();
				},
			}, pakkiI18n.ts.save),
		},
		h('div', { className: '_gaps_s' },
			h(PakkiInput, {
				type: 'search',
				value: baseRoleQuery,
				prefix: h('i', { className: 'ti ti-search', 'aria-hidden': true }),
				onChange: (next) => setBaseRoleQuery(String(next ?? '')),
			}),
			h(PakkiRolePolicyEditor, {
				isBaseRole: true,
				rolePolicies: policies,
				roleQuery: baseRoleQuery,
				instanceMaxFileSize: meta?.maxFileSize,
				onChangeRolePolicies: (next) => {
					dirtyPoliciesRef.current = true;
					setPolicies(next);
				},
			}),
		),
		),
		h(PakkiButton, {
			primary: true,
			rounded: true,
			dataTestId: 'create-role-btn',
			onClick: () => navigate('/admin/roles/new'),
		}, h('i', { className: 'ti ti-plus', 'aria-hidden': true }), ' ', pakkiI18n.ts._role.new),
		loading
			? h(PakkiLoading)
			: error
				? h(PakkiResult, { type: 'error' },
					h(PakkiButton, {
						primary: true,
						rounded: true,
						inline: true,
						onClick: () => {
							void loadRoles();
						},
					}, pakkiI18n.ts.retry),
				)
				: h('div', { className: '_gaps_s' },
					h(PakkiFoldableSection, { title: pakkiI18n.ts._role.manualRoles },
						h('div', { className: '_gaps_s' },
							manualRoles.map((role) => h(PakkiRolePreview, {
								key: role.id,
								role,
								forModeration: true,
								onNavigate: navigate,
							})),
						),
					),
					h(PakkiFoldableSection, { title: pakkiI18n.ts._role.conditionalRoles },
						h('div', { className: '_gaps_s' },
							conditionalRoles.map((role) => h(PakkiRolePreview, {
								key: role.id,
								role,
								forModeration: true,
								onNavigate: navigate,
							})),
						),
					),
				),
	),
	),
	);
}
