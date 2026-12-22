// 搞怪運動會 Magical Athlete — All 36 Racers (2025 CMYK Edition)
// Exposed on window.MA_RACERS

window.MA_CATEGORIES = {
  speed:  { label: '⚡衝刺', color: '#FF7043' },
  chaos:  { label: '😈害人', color: '#E53935' },
  points: { label: '💰刷分', color: '#FFB300' },
  luck:   { label: '🎲改命', color: '#8E24AA' }
};

window.MA_RACERS = [
  { id: 'legs', name: '大長腿', en: 'Legs', emoji: '🦵', color: '#FF7043', tier: 'S', cat: 'speed', tagline: '穩步如飛，無需運氣', desc: '主要移動時，可選擇不擲骰，直接前進 5 格。', timing: 'main_choice' },
  { id: 'flip_flop', name: '夾腳拖', en: 'Flip Flop', emoji: '🩴', color: '#26C6DA', tier: 'S', cat: 'chaos', tagline: '乾坤大挪移', desc: '主要移動時，可選擇不擲骰，與場上任一名選手交換位置。', timing: 'main_choice' },
  { id: 'magician', name: '魔術師', en: 'Magician', emoji: '🎩', color: '#8E24AA', tier: 'S', cat: 'luck', tagline: '再變一次魔術', desc: '主要移動擲骰後，最多可重擲 2 次。', timing: 'reroll' },
  { id: 'hypnotist', name: '催眠師', en: 'Hypnotist', emoji: '🌀', color: '#5E35B1', tier: 'S', cat: 'chaos', tagline: '你現在很想回來...', desc: '主要移動前，可選擇將任一名其他選手傳送到自己所在格。', timing: 'before_main' },
  { id: 'hare', name: '飛毛腿兔', en: 'Hare', emoji: '🐰', color: '#EC407A', tier: 'A', cat: 'speed', tagline: '領先就想睡午覺', desc: '主要移動 +2；但若回合開始時獨自領先，則跳過本回合主要移動。', timing: 'passive' },
  { id: 'blimp', name: '飛船', en: 'Blimp', emoji: '🎈', color: '#42A5F5', tier: 'A', cat: 'speed', tagline: '前期起飛，後期漏氣', desc: '在第 2 個彎道（第 20 格）前主要移動 +3，超過第 20 格後主要移動 -1。', timing: 'passive' },
  { id: 'alchemist', name: '煉金術師', en: 'Alchemist', emoji: '⚗️', color: '#26A69A', tier: 'A', cat: 'luck', tagline: '點石成金', desc: '主要移動擲出 1 或 2 時，自動改為前進 4 格。', timing: 'passive' },
  { id: 'scoocher', name: '跟屁蟲', en: 'Scoocher', emoji: '🐛', color: '#66BB6A', tier: 'A', cat: 'speed', tagline: '蹭熱度大師', desc: '每當有其他選手發動特殊能力時，自己前進 1 格。', timing: 'reactive' },
  { id: 'suckerfish', name: '吸盤魚', en: 'Suckerfish', emoji: '🐟', color: '#29B6F6', tier: 'A', cat: 'speed', tagline: '免費搭便車', desc: '每當與自己同格的其他選手向前移動時，跟著一起移動到相同位置。', timing: 'reactive' },
  { id: 'romantic', name: '浪漫主義者', en: 'Romantic', emoji: '💘', color: '#F06292', tier: 'A', cat: 'speed', tagline: '成雙成對好甜蜜', desc: '每當有選手停在「剛好有 2 名選手」的格子時，自己前進 2 格。', timing: 'reactive' },
  { id: 'mastermind', name: '幕後黑手', en: 'Mastermind', emoji: '🧠', color: '#3949AB', tier: 'A', cat: 'points', tagline: '一切盡在掌握', desc: '首回合開始時預測誰會奪冠；若猜中，該選手過線時比賽立刻結束且幕後黑手獲得第 2 名！', timing: 'before_race' },
  { id: 'rocket_scientist', name: '火箭科學家', en: 'Rocket Scientist', emoji: '🚀', color: '#EF5350', tier: 'A', cat: 'speed', tagline: '超載加速，後果自負', desc: '主要移動擲骰後，可選擇將步數加倍，但移動結束後會絆倒。', timing: 'after_roll' },
  { id: 'third_wheel', name: '電燈泡', en: 'Third Wheel', emoji: '💡', color: '#FFB300', tier: 'A', cat: 'speed', tagline: '哪裡有約會哪裡去', desc: '主要移動前，可傳送到任一個「剛好有 2 名選手」的格子。', timing: 'before_main' },
  { id: 'copycat', name: '模仿貓', en: 'Copycat', emoji: '🐱', color: '#1E88E5', tier: 'A', cat: 'luck', tagline: '誰第一我學誰', desc: '擁有目前場上領先選手的特殊能力（若自己領先則無額外能力）。', timing: 'passive' },
  { id: 'centaur', name: '半人馬', en: 'Centaur', emoji: '🐴', color: '#8D6E63', tier: 'B', cat: 'chaos', tagline: '橫衝直撞', desc: '每次移動超越其他選手時，將被超越的選手踢退 2 格。', timing: 'on_pass' },
  { id: 'banana', name: '香蕉', en: 'Banana', emoji: '🍌', color: '#FDD835', tier: 'B', cat: 'chaos', tagline: '小心腳下！', desc: '任何從後方超越香蕉的選手，移動結束後都會滑倒（絆倒）。', timing: 'reactive' },
  { id: 'coach', name: '教練', en: 'Coach', emoji: '📣', color: '#FB8C00', tier: 'B', cat: 'speed', tagline: '加油！再快一點！', desc: '與教練在同一格的所有選手（包含教練自己）主要移動 +1。', timing: 'passive' },
  { id: 'genius', name: '天才', en: 'Genius', emoji: '🤓', color: '#00ACC1', tier: 'B', cat: 'luck', tagline: '我早就算出點數了', desc: '主要移動擲骰前先預測點數（1~6）；若猜中，本回合結束後再獲得一個額外回合！', timing: 'before_main' },
  { id: 'duelist', name: '決鬥者', en: 'Duelist', emoji: '⚔️', color: '#D81B60', tier: 'B', cat: 'chaos', tagline: '狹路相逢勇者勝', desc: '主要移動前，若與其他選手同格，可發起擲骰決鬥，點數大者前進 2 格。', timing: 'before_main' },
  { id: 'cheerleader', name: '啦啦隊長', en: 'Cheerleader', emoji: '🎀', color: '#FF4081', tier: 'B', cat: 'speed', tagline: '墊底的別放棄！', desc: '主要移動前，可讓最後一名選手前進 2 格，然後自己前進 1 格。', timing: 'before_main' },
  { id: 'party_animal', name: '派對動物', en: 'Party Animal', emoji: '🎉', color: '#AB47BC', tier: 'B', cat: 'chaos', tagline: '大家都過來嗨！', desc: '主要移動前，將所有其他選手向自己拉近 1 格；同格每有 1 名其他選手，自己主要移動 +1。', timing: 'before_main' },
  { id: 'leaptoad', name: '跳跳蛙', en: 'Leaptoad', emoji: '🐸', color: '#43A047', tier: 'B', cat: 'speed', tagline: '借過一下！', desc: '移動時直接跳過有其他選手停留的格子（不消耗步數）。', timing: 'passive' },
  { id: 'heckler', name: '毒舌觀眾', en: 'Heckler', emoji: '🗣️', color: '#F4511E', tier: 'B', cat: 'speed', tagline: '哈哈你跑太慢啦', desc: '每當其他選手回合結束時，停在距離該回合起點 1 格以內，自己前進 2 格。', timing: 'reactive' },
  { id: 'lackey', name: '馬屁精', en: 'Lackey', emoji: '🙇', color: '#78909C', tier: 'B', cat: 'luck', tagline: '老大好厲害！', desc: '每當其他選手主要移動擲出 6 時，自己前進 2 格。', timing: 'reactive' },
  { id: 'inchworm', name: '尺蠖蟲', en: 'Inchworm', emoji: '🪱', color: '#9CCC65', tier: 'B', cat: 'chaos', tagline: '你的 1 歸我啦', desc: '每當其他選手主要移動擲出 1 時，取消他的移動，改由尺蠖蟲前進 1 格。', timing: 'reactive' },
  { id: 'skipper', name: '插隊王', en: 'Skipper', emoji: '🦘', color: '#FFCA28', tier: 'B', cat: 'luck', tagline: '換我了換我了！', desc: '每當場上任一名選手主要移動擲出 1 時，下一個回合立刻輪到插隊王。', timing: 'reactive' },
  { id: 'egg', name: '神秘蛋', en: 'Egg', emoji: '🥚', color: '#FFF176', tier: 'B', cat: 'luck', tagline: '會孵出什麼呢？', desc: '比賽開始時從未上場牌庫隨機抽 3 張角色，任選 1 位獲得其能力！', timing: 'before_race' },
  { id: 'twin', name: '雙胞胎', en: 'Twin', emoji: '👯', color: '#CE93D8', tier: 'B', cat: 'luck', tagline: '冠軍我也要當', desc: '比賽開始時，可複製之前場次奪冠選手的能力（第 1 場則隨機複製 1 名強力選手）。', timing: 'before_race' },
  { id: 'sisyphus', name: '西西弗斯', en: 'Sisyphus', emoji: '🪨', color: '#A1887F', tier: 'B', cat: 'points', tagline: '推石頭賺分數', desc: '比賽開始時直接獲得 4 分！但每次主要移動擲出 6 就會退回起點並扣 1 分。', timing: 'passive' },
  { id: 'lovable_loser', name: '可愛魯蛇', en: 'Lovable Loser', emoji: '🥹', color: '#90CAF9', tier: 'B', cat: 'points', tagline: '雖然墊底但很可愛', desc: '主要移動前，若自己獨自處於最後一名，直接獲得 1 分獎勵籌碼！', timing: 'passive' },
  { id: 'huge_baby', name: '巨嬰', en: 'Huge Baby', emoji: '👶', color: '#FFAB91', tier: 'C', cat: 'chaos', tagline: '這格是我的！', desc: '沒有其他選手能停在巨嬰同一格；落點相同的選手會被擠到後面 1 格。', timing: 'passive' },
  { id: 'gunk', name: '黏液怪', en: 'Gunk', emoji: '🟢', color: '#7CB342', tier: 'C', cat: 'chaos', tagline: '黏答答走不動', desc: '場上所有其他選手的主要移動 -1（最低為 0）。', timing: 'passive' },
  { id: 'dicemonger', name: '骰子販子', en: 'Dicemonger', emoji: '🎲', color: '#EC407A', tier: 'C', cat: 'luck', tagline: '要重擲嗎？我收過路費', desc: '所有選手每回合都可重擲一次骰子；每當其他選手重擲時，骰子販子前進 1 格。', timing: 'passive' },
  { id: 'baba_yaga', name: '芭芭雅嘎', en: 'Baba Yaga', emoji: '🧙‍♀️', color: '#6A1B9A', tier: 'C', cat: 'chaos', tagline: '別靠近我的小屋', desc: '任何選手停在與芭芭雅嘎同一格時，都會立刻絆倒！', timing: 'reactive' },
  { id: 'mouth', name: '大嘴怪', en: 'M.O.U.T.H.', emoji: '👄', color: '#E53935', tier: 'C', cat: 'chaos', tagline: '啊嗚一口吃掉！', desc: '停在「剛好只有 1 名其他選手」的格子時，直接把對方吃掉（淘汰出本場比賽）！', timing: 'reactive' },
  { id: 'stickler', name: '死板鬼', en: 'Stickler', emoji: '📏', color: '#546E7A', tier: 'C', cat: 'chaos', tagline: '差一格都不算過關', desc: '所有其他選手必須「剛好」停在終點格（第 30 格）才能過線，超過步數則原地不動！', timing: 'passive' }
];

window.MA_RACER_MAP = {};
window.MA_RACERS.forEach(r => { window.MA_RACER_MAP[r.id] = r; });

// Track Definitions (0 = Start, 30 = Finish)
window.MA_TRACKS = {
  mild: {
    id: 'mild',
    name: '溫和賽道 Mild Mile',
    subtitle: '純粹競速・全靠角色能力互搞',
    length: 30,
    secondCorner: 20,
    spaces: {}
  },
  wild: {
    id: 'wild',
    name: '瘋狂賽道 Wild Wilds',
    subtitle: '陷阱、加速帶與分數星齊飛！',
    length: 30,
    secondCorner: 20,
    spaces: {
      4:  { type: 'move', delta: 2,  label: '+2', icon: '⚡', info: '加速帶：停在此格立刻額外前進 2 格！' },
      6:  { type: 'trip',            label: '絆倒', icon: '🪨', info: '絆腳石：停在此格會跌倒，下回合跳過主要移動來起身。' },
      8:  { type: 'move', delta: -2, label: '-2', icon: '↩️', info: '倒退機關：停在此格立刻倒退 2 格！' },
      10: { type: 'star', points: 1, label: '+1分', icon: '⭐', info: '分數星：停在此格直接獲得 +1 獎勵積分！' },
      12: { type: 'move', delta: 3,  label: '+3', icon: '🚀', info: '超級火箭帶：停在此格立刻衝刺前進 3 格！' },
      15: { type: 'trip',            label: '絆倒', icon: '🪨', info: '絆腳石：停在此格會跌倒，下回合跳過主要移動來起身。' },
      17: { type: 'move', delta: -3, label: '-3', icon: '🌀', info: '漩渦陷阱：停在此格立刻倒退 3 格！' },
      19: { type: 'star', points: 1, label: '+1分', icon: '⭐', info: '分數星：停在此格直接獲得 +1 獎勵積分！' },
      21: { type: 'move', delta: 2,  label: '+2', icon: '⚡', info: '加速帶：停在此格立刻額外前進 2 格！' },
      23: { type: 'trip',            label: '絆倒', icon: '🪨', info: '絆腳石：停在此格會跌倒，下回合跳過主要移動來起身。' },
      25: { type: 'star', points: 2, label: '+2分', icon: '🌟', info: '大金星：停在此格直接獲得 +2 獎勵積分！' },
      27: { type: 'move', delta: -2, label: '-2', icon: '↩️', info: '倒退機關：停在此格立刻倒退 2 格！' },
      28: { type: 'trip',            label: '絆倒', icon: '🪨', info: '終點前絆腳石：小心在終點前跌倒！' }
    }
  }
};

// 4 Races schedule & Trophy points
window.MA_RACES = [
  { raceNum: 1, track: 'mild', gold: 3, silver: 1 },
  { raceNum: 2, track: 'wild', gold: 4, silver: 2 },
  { raceNum: 3, track: 'mild', gold: 5, silver: 3 },
  { raceNum: 4, track: 'wild', gold: 6, silver: 4 }
];

window.MA_TRACK_PRESETS = {
  standard: { label: '溫和/瘋狂交替', tracks: ['mild', 'wild', 'mild', 'wild'] },
  all_wild: { label: '全瘋狂 Wild×4', tracks: ['wild', 'wild', 'wild', 'wild'] },
  all_mild: { label: '全溫和 Mild×4', tracks: ['mild', 'mild', 'mild', 'mild'] }
};

window.MA_AVATAR_COLORS = [
  '#E53935', '#1E88E5', '#43A047', '#FB8C00', '#8E24AA', '#00ACC1'
];

window.MA_TEAMS = {
  A: { id: 'A', defaultName: '紅隊', badge: '🔴', color: '#E53935', soft: '#FFEBEE' },
  B: { id: 'B', defaultName: '藍隊', badge: '🔵', color: '#1E88E5', soft: '#E3F2FD' },
  C: { id: 'C', defaultName: '綠隊', badge: '🟢', color: '#43A047', soft: '#E8F5E9' }
};

window.MA_FUNNY_TEAM_NAMES = [
  '🍌 香蕉滑倒隊', '🚀 火箭爆衝團', '👶 巨嬰護衛隊',
  '👄 大嘴吃貨團', '🐰 午睡兔聯盟', '🎩 魔術改命隊',
  '🐴 半人馬飛踢團', '🐛 跟屁蹭分隊', '🪨 推石頭聯盟'
];

window.MA_TEAM_SIGNALS = [
  '🚀 我衝第一！',
  '🍌 我負責搞對手！',
  '🐟 等我搭便車！',
  '🛡️ 幫我擋住領先者！'
];

// 👹 BOSS MODE (3v1) — 3 Iconic Bosses, each with 3 skills (Passive + Active CD + Ultimate)
window.MA_BOSSES = {
  elephant: {
    id: 'elephant',
    name: '魔術大象王',
    en: 'Grand Elephant',
    emoji: '🐘',
    color: '#7B1FA2',
    tagline: '操控骰子與空間的紫色魔術暴君！',
    skills: [
      { id: 'passive', type: 'passive', icon: '🎩', name: '魔術金骰', desc: '常駐：擲出 1 或 2 時自動變為 5！' },
      { id: 'active',  type: 'active',  icon: '🌀', name: '空間黑洞', desc: '主動(CD2)：將全場所有挑戰者拉回 3 格！' },
      { id: 'ult',     type: 'ult',     icon: '⚡', name: '雙倍瞬移', desc: '大招(滿怒)：本回合步數 ×2 且不會絆倒！' }
    ]
  },
  banana_rex: {
    id: 'banana_rex',
    name: '香蕉暴龍王',
    en: 'Banana Rex',
    emoji: '🦖',
    color: '#F57C00',
    tagline: '遍地香蕉皮與地震震波的賽道霸主！',
    skills: [
      { id: 'passive', type: 'passive', icon: '🍌', name: '滑溜鎧甲', desc: '常駐：主要移動 +1，且超越暴龍王的挑戰者立刻滑倒！' },
      { id: 'active',  type: 'active',  icon: '🌋', name: '地震震波', desc: '主動(CD2)：震倒最領先的挑戰者並使其退 2 格！' },
      { id: 'ult',     type: 'ult',     icon: '☄️', name: '香蕉流星雨', desc: '大招(滿怒)：所有領先自己的挑戰者絆倒退 2 格，自己衝刺 +4 格！' }
    ]
  },
  mega_mouth: {
    id: 'mega_mouth',
    name: '遠古大嘴王',
    en: 'Mega M.O.U.T.H.',
    emoji: '👄',
    color: '#C62828',
    tagline: '吞噬一切速度與希望的巨型深淵！',
    skills: [
      { id: 'passive', type: 'passive', icon: '🟢', name: '吞噬威壓', desc: '常駐：所有挑戰者主要移動 -1（最低 1 格）！' },
      { id: 'active',  type: 'active',  icon: '🧲', name: '隔空吞吸', desc: '主動(CD2)：將最前面的挑戰者吸回自己所在格並絆倒！' },
      { id: 'ult',     type: 'ult',     icon: '🕳️', name: '終極吞噬', desc: '大招(滿怒)：將距離自己 6 格內的挑戰者全吞回起點，自己前進 +5 格！' }
    ]
  }
};

window.MA_BOSS_TAUNTS = ['😈', '⚡', '👑', '💀', '🔥', '🤣'];
