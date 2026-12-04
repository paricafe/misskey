/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { memo, useMemo } from 'react';
import { i18n, tr } from '@/core/i18n.js';
import { confirmDialog, showToast } from '@/core/overlay.js';
import { getPakkiCopy, pk } from '@/core/pakki-copy.js';
import { commitPref, usePref } from '@/core/preferences.js';
import { useSession } from '@/core/session.js';
import {
	addItemToPrimaryNav,
	buildNavItems,
	removeItemFromPrimaryNav,
	reorderPrimaryNav,
} from '@/shell/nav-model.js';
import { Button, Icon, SectionCard, Switch } from '@/ui/index.js';
import styles from '@/views/settings/settings.module.scss';

function iconSlugFromNav(raw: string): string {
	for (const part of raw.split(/\s+/)) {
		if (part.startsWith('ti-') && part !== 'ti-fw' && part !== 'ti-lg') {
			return part.slice(3);
		}
	}
	return 'apps';
}

export const NavbarSection = memo(() => {
	const { account: me } = useSession();
	const primaryIds = usePref('pakkiNavPrimaryIds');
	const mobileDrawerIds = usePref('pakkiMobileDrawerIds');
	const showSubButtons = usePref('showNavbarSubButtons');

	const nav = useMemo(
		() => buildNavItems(me, primaryIds, mobileDrawerIds),
		[me, primaryIds, mobileDrawerIds],
	);

	const currentPrimaryIds = useMemo(() => nav.primary.map((item) => item.id), [nav.primary]);
	const currentDrawerIds = useMemo(() => nav.mobileDrawer.map((item) => item.id), [nav.mobileDrawer]);

	const movePrimary = (id: string, delta: -1 | 1) => {
		const idx = currentPrimaryIds.indexOf(id);
		const targetIdx = idx + delta;
		if (idx < 0 || targetIdx < 0 || targetIdx >= currentPrimaryIds.length) return;
		const next = reorderPrimaryNav(
			currentPrimaryIds,
			id,
			currentPrimaryIds[targetIdx],
			delta > 0 ? 'after' : 'before',
		);
		commitPref('pakkiNavPrimaryIds', next);
	};

	const moveDrawer = (id: string, delta: -1 | 1) => {
		const idx = currentDrawerIds.indexOf(id);
		const targetIdx = idx + delta;
		if (idx < 0 || targetIdx < 0 || targetIdx >= currentDrawerIds.length) return;
		const next = [...currentDrawerIds];
		[next[idx], next[targetIdx]] = [next[targetIdx], next[idx]];
		commitPref('pakkiMobileDrawerIds', next);
	};

	const resetDefaults = async () => {
		const ok = await confirmDialog(
			pk('确定恢复默认的导航栏和移动端抽屉布局吗？', 'Restore default navigation bar and mobile drawer layout?', 'ナビゲーションバーとモバイルドロワーのレイアウトを初期状態に戻しますか？'),
			tr(i18n.ts.reset, 'Reset Navigation'),
		);
		if (!ok) return;
		commitPref('pakkiNavPrimaryIds', null);
		commitPref('pakkiMobileDrawerIds', null);
		showToast(pk('已恢复默认导航栏设置', 'Navigation bar reset to defaults', 'ナビゲーションバーを初期設定に戻しました'), 'success');
	};

	return (
		<div className={styles.stack}>
			<SectionCard
				title={tr(i18n.ts.navbar, 'Navigation Bar')}
				icon="layout-sidebar"
				actions={(
					<Button size="sm" icon="rotate-clockwise" onClick={() => void resetDefaults()}>
						{tr(i18n.ts.reset, 'Reset')}
					</Button>
				)}
			>
				<div className={styles.stackSm}>
					<Switch
						label={i18n.ts._settings.showNavbarSubButtons}
						checked={showSubButtons}
						onChange={(next) => commitPref('showNavbarSubButtons', next)}
					/>
				</div>
			</SectionCard>

			<SectionCard title={pk(`已固定的侧边栏项目 (${nav.primary.length})`, `Pinned Sidebar Items (${nav.primary.length})`, `固定済みのサイドバー項目 (${nav.primary.length})`)} icon="pin">
				<div className={styles.stackSm}>
					{nav.primary.map((item, idx) => (
						<div key={item.id} className={styles.listCard}>
							<div className={styles.listRow}>
								<Icon name={iconSlugFromNav(item.icon)} size={18} />
								<div className={styles.listRowMeta}>
									<span className={styles.listRowTitle}>{item.label}</span>
									<span className={styles.listRowSub}>{item.id}</span>
								</div>
								<div className={styles.row}>
									<Button
										size="sm"
										icon="arrow-up"
										iconOnly
										aria-label={`${getPakkiCopy('moveUp')}: ${item.label}`}
										disabled={idx === 0}
										onClick={() => movePrimary(item.id, -1)}
									/>
									<Button
										size="sm"
										icon="arrow-down"
										iconOnly
										aria-label={`${getPakkiCopy('moveDown')}: ${item.label}`}
										disabled={idx === nav.primary.length - 1}
										onClick={() => movePrimary(item.id, 1)}
									/>
									<Button
										size="sm"
										variant="danger"
										icon="x"
										iconOnly
										aria-label={`${tr(i18n.ts.remove, 'Remove')}: ${item.label}`}
										disabled={item.id === 'timeline'}
										onClick={() => commitPref('pakkiNavPrimaryIds', removeItemFromPrimaryNav(currentPrimaryIds, item.id))}
									/>
								</div>
							</div>
						</div>
					))}
				</div>
			</SectionCard>

			{nav.secondary.length > 0 && (
				<SectionCard title={pk(`可添加的次要项目 (${nav.secondary.length})`, `Available Secondary Items (${nav.secondary.length})`, `追加可能なその他の項目 (${nav.secondary.length})`)} icon="plus">
					<div className={styles.stackSm}>
						{nav.secondary.map((item) => (
							<div key={item.id} className={styles.listCard}>
								<div className={styles.listRow}>
									<Icon name={iconSlugFromNav(item.icon)} size={18} />
									<div className={styles.listRowMeta}>
										<span className={styles.listRowTitle}>{item.label}</span>
									</div>
									<Button
										size="sm"
										variant="tonal"
										icon="plus"
										onClick={() => commitPref('pakkiNavPrimaryIds', addItemToPrimaryNav(currentPrimaryIds, item.id))}
									>
										{tr(i18n.ts.add, 'Pin')}
									</Button>
								</div>
							</div>
						))}
					</div>
				</SectionCard>
			)}

			<SectionCard title={pk(`移动端抽屉排序 (${nav.mobileDrawer.length})`, `Mobile Drawer Order (${nav.mobileDrawer.length})`, `モバイルドロワーの並び順 (${nav.mobileDrawer.length})`)} icon="device-mobile">
				<div className={styles.stackSm}>
					{nav.mobileDrawer.map((item, idx) => (
						<div key={item.id} className={styles.listCard}>
							<div className={styles.listRow}>
								<Icon name={iconSlugFromNav(item.icon)} size={18} />
								<div className={styles.listRowMeta}>
									<span className={styles.listRowTitle}>{item.label}</span>
								</div>
								<div className={styles.row}>
									<Button
										size="sm"
										icon="arrow-up"
										iconOnly
										aria-label={`${getPakkiCopy('moveUp')}: ${item.label}`}
										disabled={idx === 0}
										onClick={() => moveDrawer(item.id, -1)}
									/>
									<Button
										size="sm"
										icon="arrow-down"
										iconOnly
										aria-label={`${getPakkiCopy('moveDown')}: ${item.label}`}
										disabled={idx === nav.mobileDrawer.length - 1}
										onClick={() => moveDrawer(item.id, 1)}
									/>
								</div>
							</div>
						</div>
					))}
				</div>
			</SectionCard>
		</div>
	);
});
