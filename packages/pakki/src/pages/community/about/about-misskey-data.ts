/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

export type AboutMisskeyProjectMember = {
	username: string;
	url: string;
	avatarUrl: string;
};

export type AboutMisskeySponsor = {
	className: string;
	title: string;
	url: string;
	imageUrl: string;
};

export type AboutMisskeyPatronWithIcon = {
	name: string;
	icon: string;
};

export const ABOUT_MISSKEY_PROJECT_MEMBERS: readonly AboutMisskeyProjectMember[] = [
	{ username: '@syuilo', url: 'https://github.com/syuilo', avatarUrl: 'https://avatars.githubusercontent.com/u/4439005?v=4' },
	{ username: '@acid-chicken', url: 'https://github.com/acid-chicken', avatarUrl: 'https://avatars.githubusercontent.com/u/20679825?v=4' },
	{ username: '@kakkokari-gtyih', url: 'https://github.com/kakkokari-gtyih', avatarUrl: 'https://avatars.githubusercontent.com/u/67428053?v=4' },
	{ username: '@tai-cha', url: 'https://github.com/tai-cha', avatarUrl: 'https://avatars.githubusercontent.com/u/40626578?v=4' },
	{ username: '@samunohito', url: 'https://github.com/samunohito', avatarUrl: 'https://avatars.githubusercontent.com/u/46447427?v=4' },
	{ username: '@anatawa12', url: 'https://github.com/anatawa12', avatarUrl: 'https://avatars.githubusercontent.com/u/22656849?v=4' },
];

export const ABOUT_MISSKEY_SPONSORS: readonly AboutMisskeySponsor[] = [
	{ className: 'masknetwork', title: 'Mask Network', url: 'https://mask.io/', imageUrl: 'https://assets.misskey-hub.net/sponsors/masknetwork.png' },
	{ className: 'xserver', title: 'XServer', url: 'https://www.xserver.ne.jp/', imageUrl: 'https://assets.misskey-hub.net/sponsors/xserver.png' },
	{ className: 'skeb', title: 'Skeb', url: 'https://skeb.jp/', imageUrl: 'https://assets.misskey-hub.net/sponsors/skeb.svg' },
	{ className: 'pepabo', title: 'GMO Pepabo', url: 'https://pepabo.com/', imageUrl: 'https://assets.misskey-hub.net/sponsors/gmo_pepabo.svg' },
	{ className: 'purpledotdigital', title: 'Purple Dot Digital', url: 'https://purpledotdigital.com/', imageUrl: 'https://assets.misskey-hub.net/sponsors/purple-dot-digital.jpg' },
	{ className: 'sads-llc', title: '合同会社サッズ', url: 'https://sads-llc.co.jp/', imageUrl: 'https://assets.misskey-hub.net/sponsors/sads-llc.png' },
];

export const ABOUT_MISSKEY_PATRONS_WITH_ICON: readonly AboutMisskeyPatronWithIcon[] = [
	{ name: 'カイヤン', icon: 'https://assets.misskey-hub.net/patrons/a2820716883e408cb87773e377ce7c8d.jpg' },
	{ name: 'だれかさん', icon: 'https://assets.misskey-hub.net/patrons/f7409b5e5a88477a9b9d740c408de125.jpg' },
	{ name: 'narazaka', icon: 'https://assets.misskey-hub.net/patrons/e3affff31ffb4877b1196c7360abc3e5.jpg' },
	{ name: 'ひとぅ', icon: 'https://assets.misskey-hub.net/patrons/8cc0d0a0a6d84c88bca1aedabf6ed5ab.jpg' },
	{ name: 'ぱーこ', icon: 'https://assets.misskey-hub.net/patrons/79c6602ffade489e8df2fcf2c2bc5d9d.jpg' },
	{ name: 'わっほー☆', icon: 'https://assets.misskey-hub.net/patrons/d31d5d13924443a082f3da7966318a0a.jpg' },
	{ name: 'mollinaca', icon: 'https://assets.misskey-hub.net/patrons/ceb36b8f66e549bdadb3b90d5da62314.jpg' },
	{ name: '坂本龍', icon: 'https://assets.misskey-hub.net/patrons/a631cf8b490145cf8dbbe4e7508cfbc2.jpg' },
	{ name: 'takke', icon: 'https://assets.misskey-hub.net/patrons/6c3327e626c046f2914fbcd9f7557935.jpg' },
	{ name: 'ぺんぎん', icon: 'https://assets.misskey-hub.net/patrons/6a652e0534ff4cb1836e7ce4968d76a7.jpg' },
	{ name: 'かみらえっと', icon: 'https://assets.misskey-hub.net/patrons/be1326bda7d940a482f3758ffd9ffaf6.jpg' },
	{ name: 'へてて', icon: 'https://assets.misskey-hub.net/patrons/0431eacd7c6843d09de8ea9984307e86.jpg' },
	{ name: 'spinlock', icon: 'https://assets.misskey-hub.net/patrons/6a1cebc819d540a78bf20e9e3115baa8.jpg' },
	{ name: 'じゅくま', icon: 'https://assets.misskey-hub.net/patrons/3e56bdac69dd42f7a06e0f12cf2fc895.jpg' },
	{ name: '清遊あみ', icon: 'https://assets.misskey-hub.net/patrons/de25195b88e940a388388bea2e7637d8.jpg' },
	{ name: 'Nagi8410', icon: 'https://assets.misskey-hub.net/patrons/31b102ab4fc540ed806b0461575d38be.jpg' },
	{ name: '山岡士郎', icon: 'https://assets.misskey-hub.net/patrons/84b9056341684266bb1eda3e680d094d.jpg' },
	{ name: 'よもやまたろう', icon: 'https://assets.misskey-hub.net/patrons/4273c9cce50d445f8f7d0f16113d6d7f.jpg' },
	{ name: '花咲ももか', icon: 'https://assets.misskey-hub.net/patrons/8c9b2b9128cb4fee99f04bb4f86f2efa.jpg' },
	{ name: 'カガミ', icon: 'https://assets.misskey-hub.net/patrons/226ea3a4617749548580ec2d9a263e24.jpg' },
	{ name: 'フランギ・シュウ', icon: 'https://assets.misskey-hub.net/patrons/3016d37e35f3430b90420176c912d304.jpg' },
	{ name: '百日紅', icon: 'https://assets.misskey-hub.net/patrons/302dce2898dd457ba03c3f7dc037900b.jpg' },
	{ name: 'taichan', icon: 'https://assets.misskey-hub.net/patrons/f981ab0159fb4e2c998e05f7263e1cd9.jpg' },
	{ name: '猫吉よりお', icon: 'https://assets.misskey-hub.net/patrons/a11518b3b34b4536a4bdd7178ba76a7b.jpg' },
	{ name: '有栖かずみ', icon: 'https://assets.misskey-hub.net/patrons/9240e8e0ba294a8884143e99ac7ed6a0.jpg' },
	{ name: 'イカロ(コアラ)', icon: 'https://assets.misskey-hub.net/patrons/50b9bdc03735412c80807dbdf32cecb6.jpg' },
	{ name: 'ハチノス３号', icon: 'https://assets.misskey-hub.net/patrons/030347a6f8ce4e82bc5184b5aad09a18.jpg' },
	{ name: 'Takeno', icon: 'https://assets.misskey-hub.net/patrons/6fba81536aea48fe94a30909c502dfa1.jpg' },
	{ name: 'くびすじ', icon: 'https://assets.misskey-hub.net/patrons/aa5789850b2149aeb5b89ebe2e9083db.jpg' },
	{ name: '古道京紗＠ぷらいべったー', icon: 'https://assets.misskey-hub.net/patrons/18346d0519704963a4beabe6abc170af.jpg' },
	{ name: '越貝鯛丸', icon: 'https://assets.misskey-hub.net/patrons/86c7374de37849b882d8ebbc833dc968.jpg' },
	{ name: '☔あめ🍬(灬˘╰╯˘灬)', icon: 'https://assets.misskey-hub.net/patrons/676eea72d4884d3f89aababbb62533fb.jpg' },
	{ name: '貯水よび', icon: 'https://assets.misskey-hub.net/patrons/2974506d53244bbe94a67707b27099e2.jpg' },
	{ name: 'はるかさ', icon: 'https://assets.misskey-hub.net/patrons/26ce2432739a400aa3aa0de0ef67a107.jpg' },
	{ name: '天鈴のあ', icon: 'https://assets.misskey-hub.net/patrons/995cdbb00bd6421184461a883adfe1d9.jpg' },
	{ name: 'えとゔぁす', icon: 'https://assets.misskey-hub.net/patrons/2578f441b82a44cfaa55ba83a318b26e.jpg' },
	{ name: 'Soli', icon: 'https://assets.misskey-hub.net/patrons/448070c81ebd41eda4ea2328291b2efe.jpg' },
	{ name: 'ささくれりょう', icon: 'https://assets.misskey-hub.net/patrons/cf55022cee6c41da8e70a43587aaad9a.jpg' },
	{ name: 'Macop', icon: 'https://assets.misskey-hub.net/patrons/ee052bf550014d36a643ce3dce595640.jpg' },
	{ name: 'なっかあ', icon: 'https://assets.misskey-hub.net/patrons/c2f5f3e394e74a64912284a2f4ca710e.jpg' },
	{ name: '如月ユカ', icon: 'https://assets.misskey-hub.net/patrons/f24a042076a041b6811a2f124eb620ca.jpg' },
	{ name: 'Yatoigawa', icon: 'https://assets.misskey-hub.net/patrons/505e3568885a4a488431a8f22b4553d0.jpg' },
	{ name: '秋瀬カヲル', icon: 'https://assets.misskey-hub.net/patrons/0f22aeb866484f4fa51db6721e3f9847.jpg' },
	{ name: '新井　治', icon: 'https://assets.misskey-hub.net/patrons/d160876f20394674a17963a0e609600a.jpg' },
	{ name: 'しきいし', icon: 'https://assets.misskey-hub.net/patrons/77dd5387db41427ba9cbdc8849e76402.jpg' },
	{ name: '井上千二十四', icon: 'https://assets.misskey-hub.net/patrons/193afa1f039b4c339866039c3dcd74bf.jpg' },
	{ name: 'NigN', icon: 'https://assets.misskey-hub.net/patrons/1ccaef8e73ec4a50b59ff7cd688ceb84.jpg' },
	{ name: 'しゃどかの', icon: 'https://assets.misskey-hub.net/patrons/5bec3c6b402942619e03f7a2ae76d69e.jpg' },
	{ name: '大賀愛一郎', icon: 'https://assets.misskey-hub.net/patrons/c701a797d1df4125970f25d3052250ac.jpg' },
	{ name: '西野マチ', icon: 'https://assets.misskey-hub.net/patrons/962ff1d2f3d040ed8973b62bbff84391.jpg' },
];

export const ABOUT_MISSKEY_PATRONS: readonly string[] = [
	'まっちゃとーにゅ', 'mametsuko', 'noellabo', 'AureoleArk', 'Gargron', 'Nokotaro Takeda',
	'Suji Yan', 'oi_yekssim', 'regtan', 'Hekovic', 'nenohi', 'Gitmo Life Services',
	'naga_rus', 'Efertone', 'Melilot', 'motcha', 'nanami kan', 'sevvie Rose',
	'Hayato Ishikawa', 'Puniko', 'skehmatics', 'Quinton Macejkovic', 'YUKIMOCHI', 'dansup',
	'mewl hayabusa', 'Emilis', 'Fristi', 'makokunsan', 'chidori ninokura', 'Peter G.',
	'見当かなみ', 'natalie', 'Maronu', 'Steffen K9', 'takimura', 'sikyosyounin',
	'Nesakko', 'YuzuRyo61', 'blackskye', 'sheeta.s', 'osapon', 'public_yusuke',
	'CG', '吴浥', 't_w', 'Jerry', 'nafuchoco', 'Takumi Sugita',
	'GLaTAN', 'mkatze', 'kabo2468y', 'mydarkstar', 'Roujo', 'DignifiedSilence',
	'uroco @99', 'totokoro', 'うし', 'kiritan', 'weepjp', 'Liaizon Wakest',
	'Duponin', 'Blue', 'Naoki Hirayama', 'wara', 'Wataru Manji (manji0)', 'みなしま',
	'kanoy', 'xianon', 'Denshi', 'Osushimaru', 'にょんへら', 'おのだい',
	'Leni', 'oss', 'Weeble', '蝉暮せせせ', 'ThatOneCalculator', 'pixeldesu',
	'あめ玉', '氷月氷華里', 'Ebise Lutica', '巣黒るい@リスケモ男の娘VTuber!', 'ふぇいぽむ', '依古田イコ',
	'戸塚こだま', 'すー。', '秋雨/Slime-hatena.jp', 'けそ', 'ずも', 'binvinyl',
	'渡志郎', 'ぷーざ', '越貝鯛丸', 'Nick / pprmint.', 'kino3277', '美少女JKぐーちゃん',
	'てば', 'たっくん', 'SHO SEKIGUCHI', '塩キャベツ', 'はとぽぷさん', '100の人 (エスパー・イーシア)',
	'ケモナーのケシン', 'こまつぶり', 'まゆつな空高', 'asata', 'ruru', 'みりめい',
	'東雲 琥珀', 'ほとラズ', 'スズカケン', '蒼井よみこ', '忍猫',
];
