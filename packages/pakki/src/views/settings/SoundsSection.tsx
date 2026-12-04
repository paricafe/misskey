/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { memo, useRef } from 'react';
import { i18n, tr } from '@/core/i18n.js';
import { pk } from '@/core/pakki-copy.js';
import type { PakkiSoundEventKey, PakkiSoundPreset } from '@/core/pref-defaults.js';
import { commitPref, usePref } from '@/core/preferences.js';
import { Button, SectionCard, Select, Slider, Switch } from '@/ui/index.js';
import { InfoBanner } from '@/views/settings/helpers.js';
import styles from '@/views/settings/settings.module.scss';

function getSoundEvents(): { key: PakkiSoundEventKey; label: string }[] {
	return [
		{ key: 'note', label: i18n.ts._sfx.note },
		{ key: 'myNote', label: i18n.ts._sfx.noteMy },
		{ key: 'reply', label: pk('新回复', 'New reply', '新しい返信') },
		{ key: 'renote', label: pk('新转帖', 'New renote', '新しいリノート') },
		{ key: 'reaction', label: pk('新回应', 'New reaction', '新しいリアクション') },
		{ key: 'chat', label: i18n.ts._sfx.chatMessage },
		{ key: 'notification', label: i18n.ts._sfx.notification },
	];
}

function getSoundPresetOptions(): { value: PakkiSoundPreset; label: string }[] {
	return [
		{ value: 'none', label: pk('静音（无）', 'Silent (None)', 'ミュート（なし）') },
		{ value: 'blip', label: pk('柔和滴声', 'Soft Blip', 'ソフトブリップ') },
		{ value: 'pop', label: pk('清脆气泡', 'Crisp Pop', 'クリスプポップ') },
		{ value: 'chime', label: pk('温暖风铃', 'Warm Chime', 'ウォームチャイム') },
		{ value: 'bell', label: pk('清透铃声', 'Glass Bell', 'グラスベル') },
		{ value: 'soft', label: pk('轻柔提示音', 'Gentle Tone', 'ジェントルトーン') },
		{ value: 'ping', label: pk('明亮叮声', 'Bright Ping', 'ブライトピング') },
	];
}

const TONE_PROFILES: Record<Exclude<PakkiSoundPreset, 'none'>, { freq: number; endFreq: number; type: OscillatorType; dur: number }> = {
	blip: { freq: 620, endFreq: 780, type: 'sine', dur: 0.11 },
	pop: { freq: 440, endFreq: 720, type: 'triangle', dur: 0.09 },
	chime: { freq: 784, endFreq: 1046, type: 'sine', dur: 0.24 },
	bell: { freq: 988, endFreq: 1318, type: 'sine', dur: 0.28 },
	soft: { freq: 523, endFreq: 587, type: 'sine', dur: 0.16 },
	ping: { freq: 880, endFreq: 1175, type: 'triangle', dur: 0.18 },
};

export const SoundsSection = memo(() => {
	const soundEnabled = usePref('pakkiSoundEnabled');
	const masterVolume = usePref('pakkiSoundMasterVolume');
	const soundEvents = usePref('pakkiSoundEvents');
	const audioCtxRef = useRef<AudioContext | null>(null);

	const previewPreset = (preset: PakkiSoundPreset) => {
		if (preset === 'none' || typeof window === 'undefined' || !window.AudioContext) return;
		const profile = TONE_PROFILES[preset];
		const ctx = audioCtxRef.current ?? new window.AudioContext();
		audioCtxRef.current = ctx;
		if (ctx.state === 'suspended') {
			void ctx.resume();
		}
		const now = ctx.currentTime;
		const osc = ctx.createOscillator();
		const gain = ctx.createGain();
		osc.type = profile.type;
		osc.frequency.setValueAtTime(profile.freq, now);
		osc.frequency.exponentialRampToValueAtTime(profile.endFreq, now + profile.dur);
		const peak = Math.max(0.02, Math.min(0.6, masterVolume * 0.35));
		gain.gain.setValueAtTime(0.001, now);
		gain.gain.exponentialRampToValueAtTime(peak, now + 0.015);
		gain.gain.exponentialRampToValueAtTime(0.0001, now + profile.dur);
		osc.connect(gain);
		gain.connect(ctx.destination);
		osc.start(now);
		osc.stop(now + profile.dur + 0.02);
	};

	const soundEventList = getSoundEvents();
	const soundPresetOptions = getSoundPresetOptions();

	return (
		<div className={styles.stack}>
			<InfoBanner icon="volume">
				{pk('Pakki 直接在浏览器中使用 WebAudio 合成轻量提示音，无需额外请求外部音频文件。', 'Pakki synthesizes lightweight WebAudio cues directly in your browser without external audio fetches.', 'Pakki は外部音声ファイルを読み込まず、ブラウザ内の WebAudio で軽量な効果音を直接生成します。')}
			</InfoBanner>

			<SectionCard title={tr(i18n.ts.sounds, 'Master Audio')} icon="volume">
				<div className={styles.stack}>
					<Switch
						label={pk('启用 Pakki 提示音效', 'Enable Pakki Sound Effects', 'Pakki の効果音を有効にする')}
						checked={soundEnabled}
						onChange={(next) => commitPref('pakkiSoundEnabled', next)}
					/>
					<Slider
						label={tr(i18n.ts.volume, 'Master Volume')}
						min={0}
						max={1}
						step={0.05}
						value={masterVolume}
						disabled={!soundEnabled}
						formatValue={(v) => `${Math.round(v * 100)}%`}
						onChange={(next) => commitPref('pakkiSoundMasterVolume', next)}
					/>
				</div>
			</SectionCard>

			<SectionCard title={pk('事件提示音', 'Event Cues', 'イベント効果音')} icon="music">
				<div className={styles.stack}>
					{soundEventList.map((ev) => {
						const preset = soundEvents[ev.key] ?? 'none';
						return (
							<div key={ev.key} className={styles.listRow}>
								<div style={{ flex: 1, minWidth: 180 }}>
									<Select
										label={ev.label}
										value={preset}
										disabled={!soundEnabled}
										options={soundPresetOptions}
										onChange={(next) => commitPref('pakkiSoundEvents', { ...soundEvents, [ev.key]: next })}
									/>
								</div>
								<Button
									size="sm"
									icon="player-play"
									disabled={!soundEnabled || preset === 'none'}
									onClick={() => previewPreset(preset)}
								>
									{tr(i18n.ts.preview, 'Test')}
								</Button>
							</div>
						);
					})}
				</div>
			</SectionCard>
		</div>
	);
});
