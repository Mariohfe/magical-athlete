// 搞怪運動會 Magical Athlete — Authoritative Game Engine
// Pure JS, serializable state, supports Host-Authoritative WebRTC & Local/AI modes

(function () {
  const MAX_CHAIN = 14;

  function shuffle(arr) {
    const a = arr.slice();
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
  }

  function rollD6() {
    return Math.floor(Math.random() * 6) + 1;
  }

  class MagicalAthleteEngine {
    constructor(onStateChange) {
      this.onStateChange = onStateChange || (() => {});
      this.state = this.createInitialState();
      this.aiTimer = null;
    }

    createInitialState() {
      return {
        phase: 'LOBBY', // LOBBY, DRAFT, SELECT_RACER, BEFORE_RACE, RACE, RACE_OVER, GAME_OVER
        mode: 'local',  // 'local' | 'online'
        roomCode: null,
        totalRaces: 4,
        players: [],    // { id, name, color, isAI, isHost, connected, score, goldCount, silverCount, bonusPts, hand: [], used: [] }
        deck: [],       // remaining racer IDs not drafted
        pastWinners: [], // racer IDs that won 1st place in previous races
        // Draft state
        draft: null,    // { round: 1|2, pool: [], order: [], pickIndex: 0 }
        // Race state
        raceIndex: 0,   // 0..3
        trackId: 'mild',
        selections: {}, // playerId -> racerId
        beforeRaceQueue: [], // [{ playerId, powerId, options }]
        racers: [],     // { playerId, racerId, effectiveId, pos, tripped, eliminated, finishedRank, turnStartPos, mastermindTarget, bonusEarned }
        turnOrder: [],  // array of playerIds
        currentTurnIdx: 0,
        nextTurnOverride: null, // playerId (for Skipper or Genius extra turn)
        turnStage: 'BEFORE_MAIN', // BEFORE_MAIN, CHOOSE_MAIN, AFTER_ROLL
        pendingRoll: null, // { die, rerollsLeft, usedDicemonger, rocketDoubled }
        geniusGuess: null,
        beforeMainUsed: false,
        finishOrder: [], // playerIds in 1st, 2nd order
        eliminatedOrder: [], // playerIds eliminated (for next race first-player rule)
        lastDice: null,  // { value, playerId, ts }
        lastEvent: null, // { icon, text, ts }
        logs: [],        // newest first, max 40
        raceSummary: null,
        version: 1
      };
    }

    emit() {
      this.state.version++;
      this.onStateChange(this.state);
      this.scheduleAI();
    }

    addLog(text, icon = '📣') {
      const entry = { id: Date.now() + Math.random(), icon, text };
      this.state.logs.unshift(entry);
      if (this.state.logs.length > 40) this.state.logs.pop();
      this.state.lastEvent = { icon, text, ts: Date.now() };
    }

    // --- LOBBY MANAGEMENT ---
    addPlayer({ id, name, color, isAI = false, isHost = false }) {
      if (this.state.phase !== 'LOBBY') return false;
      if (this.state.players.length >= 6) return false;
      const existing = this.state.players.find(p => p.id === id);
      if (existing) {
        existing.connected = true;
        existing.name = name || existing.name;
        this.emit();
        return true;
      }
      const usedColors = new Set(this.state.players.map(p => p.color));
      const pickColor = color || window.MA_AVATAR_COLORS.find(c => !usedColors.has(c)) || window.MA_AVATAR_COLORS[this.state.players.length % 6];
      this.state.players.push({
        id,
        name: (name || `玩家 ${this.state.players.length + 1}`).slice(0, 12),
        color: pickColor,
        isAI,
        isHost,
        connected: true,
        score: 0,
        goldCount: 0,
        silverCount: 0,
        bonusPts: 0,
        hand: [],
        used: []
      });
      this.emit();
      return true;
    }

    removePlayer(playerId) {
      if (this.state.phase !== 'LOBBY') return;
      this.state.players = this.state.players.filter(p => p.id !== playerId);
      this.emit();
    }

    renamePlayer(playerId, newName) {
      if (this.state.phase !== 'LOBBY') return false;
      const clean = (newName || '').trim().slice(0, 12);
      if (!clean) return false;
      const p = this.state.players.find(pl => pl.id === playerId);
      if (!p) return false;
      p.name = clean;
      this.emit();
      return true;
    }

    setPlayerConnection(playerId, connected) {
      const p = this.state.players.find(pl => pl.id === playerId);
      if (p) {
        p.connected = connected;
        this.emit();
      }
    }

    addBot() {
      const botNames = ['閃電喵🤖', '搞怪鴨🤖', '暴走熊🤖', '幸運蛙🤖', '起司鼠🤖'];
      const used = new Set(this.state.players.map(p => p.name));
      const name = botNames.find(n => !used.has(n)) || `電腦 ${this.state.players.length + 1}🤖`;
      return this.addPlayer({
        id: 'ai_' + Math.random().toString(36).slice(2, 8),
        name,
        isAI: true,
        isHost: false
      });
    }

    setTotalRaces(n) {
      if (this.state.phase !== 'LOBBY') return;
      this.state.totalRaces = n === 2 ? 2 : 4;
      this.emit();
    }

    // --- START GAME -> SNAKE DRAFT ---
    startGame() {
      if (this.state.players.length < 2) return false;
      this.state.players.forEach(p => {
        p.score = 0;
        p.goldCount = 0;
        p.silverCount = 0;
        p.bonusPts = 0;
        p.hand = [];
        p.used = [];
      });
      this.state.pastWinners = [];
      this.state.raceIndex = 0;
      this.state.logs = [];
      this.state.deck = shuffle(window.MA_RACERS.map(r => r.id));

      // Randomize initial draft order
      const orderIds = shuffle(this.state.players.map(p => p.id));
      this.state.turnOrder = orderIds;
      this.startDraftRound(1, orderIds);
      this.addLog('🏟️ 搞怪運動會正式開幕！進入蛇形選秀階段！', '🏟️');
      this.emit();
      return true;
    }

    startDraftRound(roundNum, baseOrder) {
      const n = baseOrder.length;
      const poolSize = Math.min(n * 2, this.state.deck.length);
      const pool = this.state.deck.splice(0, poolSize);
      // Snake order: A, B, C, C, B, A
      const snakeOrder = [...baseOrder, ...baseOrder.slice().reverse()];
      this.state.phase = 'DRAFT';
      this.state.draft = {
        round: roundNum,
        baseOrder,
        pool,
        order: snakeOrder,
        pickIndex: 0
      };
    }

    // --- PLAYER ACTIONS ---
    handleAction(playerId, action) {
      if (!action || !action.type) return;
      switch (action.type) {
        case 'DRAFT_PICK':
          this.doDraftPick(playerId, action.racerId);
          break;
        case 'SELECT_RACER':
          this.doSelectRacer(playerId, action.racerId);
          break;
        case 'BEFORE_RACE_CHOICE':
          this.doBeforeRaceChoice(playerId, action.choice);
          break;
        case 'USE_BEFORE_MAIN':
          this.doBeforeMainPower(playerId, action.payload);
          break;
        case 'SKIP_BEFORE_MAIN':
          this.doSkipBeforeMain(playerId);
          break;
        case 'ROLL_DICE':
          this.doRollDice(playerId);
          break;
        case 'USE_MAIN_ALT':
          this.doMainAlt(playerId, action.payload);
          break;
        case 'STAND_UP':
          this.doStandUp(playerId);
          break;
        case 'AFTER_ROLL_DECISION':
          this.doAfterRollDecision(playerId, action.decision);
          break;
        case 'NEXT_RACE':
          this.doNextRace();
          break;
        case 'PLAY_AGAIN':
          this.resetToLobby();
          break;
      }
    }

    doDraftPick(playerId, racerId) {
      if (this.state.phase !== 'DRAFT') return;
      const d = this.state.draft;
      const expectedId = d.order[d.pickIndex];
      if (playerId !== expectedId) return;
      const idx = d.pool.indexOf(racerId);
      if (idx === -1) return;

      d.pool.splice(idx, 1);
      const player = this.getPlayer(playerId);
      player.hand.push(racerId);
      const racer = window.MA_RACER_MAP[racerId];
      this.addLog(`${player.name} 選秀招募了 ${racer.emoji} ${racer.name}！`, racer.emoji);

      d.pickIndex++;
      if (d.pickIndex >= d.order.length) {
        const needed = this.state.totalRaces;
        if (player.hand.length < needed && d.round < (needed / 2)) {
          // Shift starting player for next draft round
          const nextBase = d.baseOrder.slice(1).concat(d.baseOrder[0]);
          this.startDraftRound(d.round + 1, nextBase);
          this.addLog(`📋 第 ${d.round + 1} 輪蛇形選秀開始！`, '📋');
        } else {
          this.enterSelectRacerPhase();
        }
      }
      this.emit();
    }

    enterSelectRacerPhase() {
      const raceCfg = window.MA_RACES[this.state.raceIndex];
      this.state.phase = 'SELECT_RACER';
      this.state.trackId = raceCfg.track;
      this.state.selections = {};
      const trackName = window.MA_TRACKS[raceCfg.track].name;
      this.addLog(`🏁 第 ${raceCfg.raceNum} 場比賽（${trackName}）— 請秘密派出選手！`, '🏁');
    }

    doSelectRacer(playerId, racerId) {
      if (this.state.phase !== 'SELECT_RACER') return;
      const player = this.getPlayer(playerId);
      if (!player) return;
      if (!player.hand.includes(racerId) || player.used.includes(racerId)) return;

      this.state.selections[playerId] = racerId;

      // Check if all players have selected
      const allReady = this.state.players.every(p => !!this.state.selections[p.id]);
      if (allReady) {
        this.setupRaceFromSelections();
      }
      this.emit();
    }

    setupRaceFromSelections() {
      this.state.racers = this.state.turnOrder.map(pid => {
        const p = this.getPlayer(pid);
        const rid = this.state.selections[pid];
        p.used.push(rid);
        return {
          playerId: pid,
          racerId: rid,
          effectiveId: rid,
          pos: 0,
          tripped: false,
          eliminated: false,
          finishedRank: null,
          turnStartPos: 0,
          mastermindTarget: null,
          sisyphusChips: rid === 'sisyphus' ? 4 : 0
        };
      });

      this.state.finishOrder = [];
      this.state.eliminatedOrder = [];
      this.state.nextTurnOverride = null;
      this.state.beforeRaceQueue = [];

      // Reveal log
      const revealStr = this.state.racers.map(r => {
        const p = this.getPlayer(r.playerId);
        const def = window.MA_RACER_MAP[r.racerId];
        return `${p.name}:${def.emoji}${def.name}`;
      }).join(' vs ');
      this.addLog(`🎺 參賽選手揭曉！${revealStr}`, '🎺');

      // Check Sisyphus & before-race choices (Egg, Twin, Mastermind)
      this.state.racers.forEach(r => {
        const p = this.getPlayer(r.playerId);
        if (r.racerId === 'sisyphus') {
          p.bonusPts += 4;
          p.score += 4;
          this.addLog(`🪨 西西弗斯 (${p.name}) 開局先拿 4 分獎勵籌碼！`, '🪨');
        }
        if (r.racerId === 'egg') {
          const opts = shuffle(this.state.deck.filter(id => id !== 'egg' && id !== 'twin')).slice(0, 3);
          if (opts.length > 0) {
            this.state.beforeRaceQueue.push({ playerId: r.playerId, powerId: 'egg', options: opts });
          }
        }
        if (r.racerId === 'twin') {
          let opts = this.state.pastWinners.filter(id => id !== 'twin' && id !== 'egg');
          if (opts.length === 0) {
            // Race 1 fallback: pick from 3 random S/A racers
            opts = shuffle(['legs', 'magician', 'hare', 'blimp', 'alchemist', 'centaur']).slice(0, 3);
          }
          this.state.beforeRaceQueue.push({ playerId: r.playerId, powerId: 'twin', options: opts });
        }
        if (r.racerId === 'mastermind') {
          const targets = this.state.racers.filter(o => o.playerId !== r.playerId).map(o => o.playerId);
          this.state.beforeRaceQueue.push({ playerId: r.playerId, powerId: 'mastermind', options: targets });
        }
      });

      if (this.state.beforeRaceQueue.length > 0) {
        this.state.phase = 'BEFORE_RACE';
      } else {
        this.beginRaceTurns();
      }
    }

    doBeforeRaceChoice(playerId, choice) {
      if (this.state.phase !== 'BEFORE_RACE') return;
      const item = this.state.beforeRaceQueue[0];
      if (!item || item.playerId !== playerId) return;
      if (!item.options.includes(choice)) return;

      const racer = this.getRacer(playerId);
      const player = this.getPlayer(playerId);

      if (item.powerId === 'egg' || item.powerId === 'twin') {
        racer.effectiveId = choice;
        const chosenDef = window.MA_RACER_MAP[choice];
        const origDef = window.MA_RACER_MAP[racer.racerId];
        this.addLog(`${origDef.emoji} ${origDef.name} (${player.name}) 獲得了 ${chosenDef.emoji} ${chosenDef.name} 的能力！`, chosenDef.emoji);
        if (choice === 'sisyphus') {
          player.bonusPts += 4;
          player.score += 4;
          racer.sisyphusChips = 4;
          this.addLog(`🪨 獲得西西弗斯能力，立刻拿 4 分！`, '🪨');
        }
      } else if (item.powerId === 'mastermind') {
        racer.mastermindTarget = choice;
        const targetPlayer = this.getPlayer(choice);
        const targetDef = window.MA_RACER_MAP[this.getRacer(choice).racerId];
        this.addLog(`🧠 幕後黑手 (${player.name}) 預測 ${targetDef.emoji} ${targetPlayer.name} 會奪冠！`, '🧠');
      }

      this.state.beforeRaceQueue.shift();
      if (this.state.beforeRaceQueue.length === 0) {
        this.beginRaceTurns();
      }
      this.emit();
    }

    beginRaceTurns() {
      this.state.phase = 'RACE';
      this.state.currentTurnIdx = 0;
      this.startTurn();
    }

    // --- EFFECTIVE POWER HELPER (Handles Copycat, Egg, Twin) ---
    getEffectivePower(racer) {
      if (!racer || racer.eliminated || racer.finishedRank !== null) return null;
      let eff = racer.effectiveId;
      if (eff === 'copycat') {
        // Find single leader or first leader
        const active = this.getActiveRacers();
        const maxPos = Math.max(...active.map(r => r.pos));
        const leaders = active.filter(r => r.pos === maxPos && r.playerId !== racer.playerId);
        if (leaders.length > 0) {
          const leadEff = leaders[0].effectiveId;
          if (leadEff !== 'copycat' && leadEff !== 'egg' && leadEff !== 'twin' && leadEff !== 'mastermind') {
            eff = leadEff;
          }
        }
      }
      return eff;
    }

    getActiveRacers() {
      return this.state.racers.filter(r => !r.eliminated && r.finishedRank === null);
    }

    getPlayer(pid) {
      return this.state.players.find(p => p.id === pid);
    }

    getRacer(pid) {
      return this.state.racers.find(r => r.playerId === pid);
    }

    getCurrentPlayerId() {
      return this.state.turnOrder[this.state.currentTurnIdx];
    }

    // --- TURN LIFECYCLE ---
    startTurn() {
      if (this.checkRaceEnd()) return;

      // Ensure current player is active
      let guard = 0;
      while (guard < 10) {
        const pid = this.getCurrentPlayerId();
        const r = this.getRacer(pid);
        if (r && !r.eliminated && r.finishedRank === null) break;
        this.state.currentTurnIdx = (this.state.currentTurnIdx + 1) % this.state.turnOrder.length;
        guard++;
      }

      const pid = this.getCurrentPlayerId();
      const racer = this.getRacer(pid);
      const player = this.getPlayer(pid);
      racer.turnStartPos = racer.pos;
      this.state.beforeMainUsed = false;
      this.state.pendingRoll = null;
      this.state.geniusGuess = null;

      const power = this.getEffectivePower(racer);

      // Passive start-of-turn: Lovable Loser
      if (power === 'lovable_loser') {
        const active = this.getActiveRacers();
        const minPos = Math.min(...active.map(x => x.pos));
        const lastOnes = active.filter(x => x.pos === minPos);
        if (lastOnes.length === 1 && lastOnes[0].playerId === pid && active.length > 1) {
          player.bonusPts += 1;
          player.score += 1;
          this.addLog(`🥹 可愛魯蛇 (${player.name}) 獨自墊底，獲得 +1 分獎勵！`, '🥹');
          this.triggerScoochers(pid, 1);
        }
      }

      // Passive start-of-turn: Hare (alone in front skips main move)
      if (power === 'hare' && !racer.tripped) {
        const active = this.getActiveRacers();
        const maxPos = Math.max(...active.map(x => x.pos));
        const leaders = active.filter(x => x.pos === maxPos);
        if (leaders.length === 1 && leaders[0].playerId === pid && active.length > 1) {
          this.addLog(`🐰 飛毛腿兔 (${player.name}) 獨自領先，跑去睡午覺了（跳過主要移動）！`, '💤');
          this.triggerScoochers(pid, 1);
          this.finishTurn(pid);
          return;
        }
      }

      // Check if player has an optional before_main power
      if (this.hasAvailableBeforeMain(racer)) {
        this.state.turnStage = 'BEFORE_MAIN';
      } else {
        this.state.turnStage = 'CHOOSE_MAIN';
      }
    }

    hasAvailableBeforeMain(racer) {
      const power = this.getEffectivePower(racer);
      const active = this.getActiveRacers();
      const others = active.filter(o => o.playerId !== racer.playerId);
      if (others.length === 0) return false;

      if (power === 'hypnotist') return true;
      if (power === 'cheerleader') return true;
      if (power === 'party_animal') return true;
      if (power === 'genius' && !racer.tripped) return true;
      if (power === 'duelist') {
        return others.some(o => o.pos === racer.pos);
      }
      if (power === 'third_wheel') {
        return this.getTwoRacerSpaces(racer.playerId).length > 0;
      }
      return false;
    }

    getTwoRacerSpaces(excludePid) {
      const counts = {};
      this.getActiveRacers().forEach(r => {
        counts[r.pos] = (counts[r.pos] || 0) + 1;
      });
      const myPos = this.getRacer(excludePid).pos;
      return Object.keys(counts)
        .map(Number)
        .filter(pos => counts[pos] === 2 && pos !== myPos);
    }

    doSkipBeforeMain(playerId) {
      if (this.state.phase !== 'RACE' || this.state.turnStage !== 'BEFORE_MAIN') return;
      if (playerId !== this.getCurrentPlayerId()) return;
      this.state.turnStage = 'CHOOSE_MAIN';
      this.emit();
    }

    doBeforeMainPower(playerId, payload) {
      if (this.state.phase !== 'RACE' || this.state.turnStage !== 'BEFORE_MAIN') return;
      if (playerId !== this.getCurrentPlayerId()) return;

      const racer = this.getRacer(playerId);
      const player = this.getPlayer(playerId);
      const power = this.getEffectivePower(racer);
      this.state.beforeMainUsed = true;

      if (power === 'hypnotist' && payload && payload.targetId) {
        const target = this.getRacer(payload.targetId);
        if (target && !target.eliminated && target.finishedRank === null) {
          const tp = this.getPlayer(target.playerId);
          target.pos = racer.pos;
          this.addLog(`🌀 催眠師 (${player.name}) 把 ${tp.name} 催眠傳送回第 ${racer.pos} 格！`, '🌀');
          this.resolveLandingEffects(target, false, 1);
          this.triggerScoochers(playerId, 1);
        }
      } else if (power === 'third_wheel' && payload && typeof payload.targetSpace === 'number') {
        const valid = this.getTwoRacerSpaces(playerId);
        if (valid.includes(payload.targetSpace)) {
          racer.pos = payload.targetSpace;
          this.addLog(`💡 電燈泡 (${player.name}) 傳送到第 ${racer.pos} 格去當電燈泡！`, '💡');
          this.resolveLandingEffects(racer, false, 1);
          this.triggerScoochers(playerId, 1);
        }
      } else if (power === 'cheerleader') {
        const active = this.getActiveRacers();
        const minPos = Math.min(...active.map(x => x.pos));
        const lastRacers = active.filter(x => x.pos === minPos);
        this.addLog(`📣 啦啦隊長 (${player.name}) 為最後一名加油！`, '📣');
        lastRacers.forEach(lr => {
          this.moveRacerBy(lr, 2, { isMain: false, chain: 1, reason: '啦啦隊加油' });
        });
        if (!this.checkRaceEnd()) {
          this.moveRacerBy(racer, 1, { isMain: false, chain: 1, reason: '啦啦隊自嗨' });
        }
        this.triggerScoochers(playerId, 1);
      } else if (power === 'party_animal') {
        const others = this.getActiveRacers().filter(o => o.playerId !== playerId);
        this.addLog(`🎉 派對動物 (${player.name}) 開趴！把所有人拉近 1 格！`, '🎉');
        others.forEach(o => {
          if (o.pos < racer.pos) {
            this.moveRacerBy(o, 1, { isMain: false, chain: 1, reason: '派對引力' });
          } else if (o.pos > racer.pos) {
            this.moveRacerBy(o, -1, { isMain: false, chain: 1, reason: '派對引力' });
          }
        });
        this.triggerScoochers(playerId, 1);
      } else if (power === 'duelist' && payload && payload.targetId) {
        const target = this.getRacer(payload.targetId);
        if (target && target.pos === racer.pos && !target.eliminated && target.finishedRank === null) {
          const r1 = rollD6();
          const r2 = rollD6();
          const tp = this.getPlayer(target.playerId);
          if (r1 >= r2) {
            this.addLog(`⚔️ 決鬥！${player.name} (${r1}) 擊敗 ${tp.name} (${r2})，前進 2 格！`, '⚔️');
            this.moveRacerBy(racer, 2, { isMain: false, chain: 1, reason: '決鬥勝利' });
          } else {
            this.addLog(`⚔️ 決鬥！${tp.name} (${r2}) 反殺 ${player.name} (${r1})，${tp.name} 前進 2 格！`, '⚔️');
            this.moveRacerBy(target, 2, { isMain: false, chain: 1, reason: '決鬥勝利' });
          }
          this.triggerScoochers(playerId, 1);
        }
      } else if (power === 'genius' && payload && payload.guess >= 1 && payload.guess <= 6) {
        this.state.geniusGuess = payload.guess;
        this.addLog(`🤓 天才 (${player.name}) 預測這把會擲出【${payload.guess}】！`, '🤓');
      }

      if (this.checkRaceEnd()) {
        this.emit();
        return;
      }

      this.state.turnStage = 'CHOOSE_MAIN';
      this.emit();
    }

    // --- STAND UP FROM TRIP ---
    doStandUp(playerId) {
      if (this.state.phase !== 'RACE' || this.state.turnStage !== 'CHOOSE_MAIN') return;
      if (playerId !== this.getCurrentPlayerId()) return;
      const racer = this.getRacer(playerId);
      if (!racer.tripped) return;

      const player = this.getPlayer(playerId);
      racer.tripped = false;
      this.addLog(`🩹 ${player.name} 拍拍灰塵站起來了（跳過本次主要移動）。`, '🩹');
      this.finishTurn(playerId);
      this.emit();
    }

    // --- ALTERNATIVE MAIN MOVE (Legs / Flip Flop) ---
    doMainAlt(playerId, payload) {
      if (this.state.phase !== 'RACE' || this.state.turnStage !== 'CHOOSE_MAIN') return;
      if (playerId !== this.getCurrentPlayerId()) return;
      const racer = this.getRacer(playerId);
      if (racer.tripped) return;

      const player = this.getPlayer(playerId);
      const power = this.getEffectivePower(racer);

      if (power === 'legs') {
        this.addLog(`🦵 大長腿 (${player.name}) 不擲骰，穩穩前進 5 格！`, '🦵');
        this.triggerScoochers(playerId, 1);
        this.moveRacerBy(racer, 5, { isMain: true, chain: 1, reason: '大長腿' });
        this.finishTurn(playerId);
        this.emit();
      } else if (power === 'flip_flop' && payload && payload.targetId) {
        const target = this.getRacer(payload.targetId);
        if (target && !target.eliminated && target.finishedRank === null && target.playerId !== playerId) {
          const tp = this.getPlayer(target.playerId);
          const tmp = racer.pos;
          racer.pos = target.pos;
          target.pos = tmp;
          this.addLog(`🩴 夾腳拖 (${player.name}) 與 ${tp.name} 交換位置！（前往第 ${racer.pos} 格）`, '🩴');
          this.triggerScoochers(playerId, 1);
          this.resolveLandingEffects(racer, false, 1);
          this.resolveLandingEffects(target, false, 1);
          this.finishTurn(playerId);
          this.emit();
        }
      }
    }

    // --- ROLL DICE ---
    doRollDice(playerId) {
      if (this.state.phase !== 'RACE' || this.state.turnStage !== 'CHOOSE_MAIN') return;
      if (playerId !== this.getCurrentPlayerId()) return;
      const racer = this.getRacer(playerId);
      if (racer.tripped) return;

      const die = rollD6();
      this.state.lastDice = { value: die, playerId, ts: Date.now() };
      const power = this.getEffectivePower(racer);

      const hasDicemonger = this.getActiveRacers().some(r => this.getEffectivePower(r) === 'dicemonger');
      let rerollsLeft = 0;
      if (power === 'magician') rerollsLeft += 2;
      if (hasDicemonger) rerollsLeft += 1;

      const canRocket = (power === 'rocket_scientist');

      this.state.pendingRoll = {
        die,
        rerollsLeft,
        hasDicemonger,
        magicianRerolls: power === 'magician' ? 2 : 0,
        dicemongerUsed: false,
        canRocket
      };

      const player = this.getPlayer(playerId);
      this.addLog(`🎲 ${player.name} 擲出了【${die}】！`, '🎲');

      if (rerollsLeft > 0 || canRocket) {
        this.state.turnStage = 'AFTER_ROLL';
        this.emit();
      } else {
        this.resolveFinalRoll(playerId, die, false);
        this.emit();
      }
    }

    doAfterRollDecision(playerId, decision) {
      if (this.state.phase !== 'RACE' || this.state.turnStage !== 'AFTER_ROLL') return;
      if (playerId !== this.getCurrentPlayerId()) return;
      const pr = this.state.pendingRoll;
      if (!pr) return;

      const player = this.getPlayer(playerId);

      if (decision === 'REROLL' && pr.rerollsLeft > 0) {
        const newDie = rollD6();
        this.state.lastDice = { value: newDie, playerId, ts: Date.now() };
        pr.die = newDie;
        pr.rerollsLeft--;

        if (pr.magicianRerolls > 0) {
          pr.magicianRerolls--;
          this.addLog(`🎩 魔術師 (${player.name}) 重擲出【${newDie}】！`, '🎩');
          this.triggerScoochers(playerId, 1);
        } else if (pr.hasDicemonger && !pr.dicemongerUsed) {
          pr.dicemongerUsed = true;
          this.addLog(`🎲 ${player.name} 使用骰子販子重擲出【${newDie}】！`, '🎲');
          // Dicemonger moves 1 when another racer rerolls
          this.getActiveRacers().forEach(r => {
            if (this.getEffectivePower(r) === 'dicemonger' && r.playerId !== playerId) {
              const dp = this.getPlayer(r.playerId);
              this.addLog(`🎲 骰子販子 (${dp.name}) 收到重擲費，前進 1 格！`, '🎲');
              this.moveRacerBy(r, 1, { isMain: false, chain: 1, reason: '骰子販子' });
              this.triggerScoochers(r.playerId, 1);
            }
          });
        }

        if (this.checkRaceEnd()) {
          this.emit();
          return;
        }
        if (pr.rerollsLeft === 0 && !pr.canRocket) {
          this.resolveFinalRoll(playerId, pr.die, false);
        }
        this.emit();
      } else if (decision === 'ROCKET_DOUBLE' && pr.canRocket) {
        this.addLog(`🚀 火箭科學家 (${player.name}) 啟動加倍推進（步數 ×2，之後絆倒）！`, '🚀');
        this.triggerScoochers(playerId, 1);
        this.resolveFinalRoll(playerId, pr.die, true);
        this.emit();
      } else if (decision === 'KEEP') {
        this.resolveFinalRoll(playerId, pr.die, false);
        this.emit();
      }
    }

    resolveFinalRoll(playerId, die, rocketDoubled) {
      const racer = this.getRacer(playerId);
      const player = this.getPlayer(playerId);
      const power = this.getEffectivePower(racer);
      this.state.pendingRoll = null;

      // Check Genius prediction
      if (power === 'genius' && this.state.geniusGuess === die) {
        this.addLog(`🤓 天才 (${player.name}) 神準猜中【${die}】！獲得額外一回合！`, '✨');
        this.state.nextTurnOverride = playerId;
        this.triggerScoochers(playerId, 1);
      }

      // Check Skipper (on any 1)
      if (die === 1) {
        const skipper = this.getActiveRacers().find(r => this.getEffectivePower(r) === 'skipper' && r.playerId !== playerId);
        if (skipper) {
          const sp = this.getPlayer(skipper.playerId);
          this.state.nextTurnOverride = skipper.playerId;
          this.addLog(`🦘 插隊王 (${sp.name}) 看到 1，下回合直接插隊！`, '🦘');
          this.triggerScoochers(skipper.playerId, 1);
        }
      }

      // Check Inchworm (cancels another racer's 1)
      if (die === 1) {
        const inchworm = this.getActiveRacers().find(r => this.getEffectivePower(r) === 'inchworm' && r.playerId !== playerId);
        if (inchworm) {
          const ip = this.getPlayer(inchworm.playerId);
          this.addLog(`🪱 尺蠖蟲 (${ip.name}) 偷走了 ${player.name} 的 1！自己前進 1 格！`, '🪱');
          this.moveRacerBy(inchworm, 1, { isMain: false, chain: 1, reason: '尺蠖蟲偷步' });
          this.triggerScoochers(inchworm.playerId, 1);
          this.finishTurn(playerId);
          return;
        }
      }

      // Check Lackey (moves 2 when another racer rolls 6)
      if (die === 6) {
        this.getActiveRacers().forEach(r => {
          if (this.getEffectivePower(r) === 'lackey' && r.playerId !== playerId) {
            const lp = this.getPlayer(r.playerId);
            this.addLog(`🙇 馬屁精 (${lp.name}) 拍手叫好，跟著前進 2 格！`, '🙇');
            this.moveRacerBy(r, 2, { isMain: false, chain: 1, reason: '馬屁精' });
            this.triggerScoochers(r.playerId, 1);
          }
        });
        if (this.checkRaceEnd()) return;
      }

      // Check Sisyphus rolling 6
      if (power === 'sisyphus' && die === 6) {
        racer.pos = 0;
        if (racer.sisyphusChips > 0) {
          racer.sisyphusChips--;
          player.bonusPts = Math.max(0, player.bonusPts - 1);
          player.score = Math.max(0, player.score - 1);
        }
        this.addLog(`🪨 西西弗斯 (${player.name}) 擲出 6！石頭滾回起點，扣除 1 分！`, '💥');
        this.finishTurn(playerId);
        return;
      }

      // Calculate final movement steps
      let steps = die;

      // Alchemist: 1 or 2 becomes 4
      if (power === 'alchemist' && (die === 1 || die === 2)) {
        steps = 4;
        this.addLog(`⚗️ 煉金術師 (${player.name}) 點石成金！${die} 變成前進 4 格！`, '⚗️');
        this.triggerScoochers(playerId, 1);
      }

      // Rocket Scientist double
      if (rocketDoubled) {
        steps *= 2;
      }

      // Hare: +2
      if (power === 'hare') {
        steps += 2;
      }

      // Blimp: +3 before secondCorner (20), -1 at/after 20
      if (power === 'blimp') {
        const track = window.MA_TRACKS[this.state.trackId];
        if (racer.pos < track.secondCorner) {
          steps += 3;
        } else {
          steps -= 1;
        }
      }

      // Coach: +1 for everyone on Coach's space
      const coachesOnSpace = this.getActiveRacers().filter(
        r => this.getEffectivePower(r) === 'coach' && r.pos === racer.pos
      );
      if (coachesOnSpace.length > 0) {
        steps += coachesOnSpace.length;
        this.addLog(`📣 教練加油！${player.name} 額外 +${coachesOnSpace.length} 步！`, '📣');
      }

      // Party Animal: +1 for each other racer on its space
      if (power === 'party_animal') {
        const sameSpace = this.getActiveRacers().filter(o => o.playerId !== playerId && o.pos === racer.pos).length;
        if (sameSpace > 0) {
          steps += sameSpace;
          this.addLog(`🎉 派對動物人多勢眾，額外 +${sameSpace} 步！`, '🎉');
        }
      }

      // Gunk: all OTHER racers get -1 to main move
      const gunks = this.getActiveRacers().filter(
        r => this.getEffectivePower(r) === 'gunk' && r.playerId !== playerId
      );
      if (gunks.length > 0) {
        steps = Math.max(0, steps - gunks.length);
      }

      steps = Math.max(0, steps);
      this.moveRacerBy(racer, steps, { isMain: true, chain: 1, reason: '主要移動' });

      if (rocketDoubled && !racer.eliminated && racer.finishedRank === null) {
        racer.tripped = true;
        this.addLog(`💥 火箭科學家 (${player.name}) 過熱絆倒了！`, '💥');
      }

      this.finishTurn(playerId);
    }

    // --- CORE MOVEMENT ENGINE ---
    moveRacerBy(racer, delta, opts = {}) {
      if (!racer || racer.eliminated || racer.finishedRank !== null) return;
      const chain = opts.chain || 1;
      if (chain > MAX_CHAIN) return;
      if (delta === 0) return;

      const track = window.MA_TRACKS[this.state.trackId];
      const player = this.getPlayer(racer.playerId);
      const power = this.getEffectivePower(racer);
      const startPos = racer.pos;

      // Remember Suckerfish riders on startPos (if moving forward)
      const suckerfishRiders = delta > 0
        ? this.getActiveRacers().filter(
            o => o.playerId !== racer.playerId &&
                 o.pos === startPos &&
                 this.getEffectivePower(o) === 'suckerfish'
          )
        : [];

      // Compute target position
      let targetPos = startPos;
      if (delta > 0 && power === 'leaptoad') {
        // Leaptoad skips spaces occupied by other racers
        let remaining = delta;
        let cursor = startPos;
        while (remaining > 0 && cursor < track.length) {
          cursor++;
          const occupied = this.getActiveRacers().some(o => o.playerId !== racer.playerId && o.pos === cursor);
          if (!occupied || cursor >= track.length) {
            remaining--;
          }
        }
        targetPos = cursor;
      } else {
        targetPos = startPos + delta;
      }

      // Stickler check: other racers must land EXACTLY on finish line (30)
      const sticklerInRace = this.getActiveRacers().some(
        o => o.playerId !== racer.playerId && this.getEffectivePower(o) === 'stickler'
      );
      if (sticklerInRace && targetPos > track.length) {
        this.addLog(`📏 死板鬼發威！${player.name} 超過終點格，原地不動！`, '📏');
        this.triggerScoochers(racer.playerId, chain + 1);
        return;
      }

      // Clamp between 0 and track.length
      targetPos = Math.max(0, Math.min(track.length, targetPos));

      // Huge Baby check: no other racer can share Huge Baby's space; land 1 behind
      if (targetPos < track.length) {
        const hugeBaby = this.getActiveRacers().find(
          o => o.playerId !== racer.playerId &&
               this.getEffectivePower(o) === 'huge_baby' &&
               o.pos === targetPos
        );
        if (hugeBaby) {
          targetPos = Math.max(0, targetPos - 1);
          this.addLog(`👶 巨嬰佔滿了這格，${player.name} 被擠到第 ${targetPos} 格！`, '👶');
        }
      }

      racer.pos = targetPos;

      // Check finish line!
      if (racer.pos >= track.length) {
        this.handleFinish(racer);
        if (this.checkRaceEnd()) return;
      }

      // Check passing effects (only when moving forward: startPos < o.pos < targetPos)
      if (targetPos > startPos) {
        const passedRacers = this.getActiveRacers().filter(
          o => o.playerId !== racer.playerId && o.pos > startPos && o.pos < targetPos
        );

        // Centaur: kicks passed racers back 2
        if (power === 'centaur' && passedRacers.length > 0) {
          passedRacers.forEach(pr => {
            const pp = this.getPlayer(pr.playerId);
            this.addLog(`🐴 半人馬 (${player.name}) 把 ${pp.name} 踢退 2 格！`, '🐴');
            this.moveRacerBy(pr, -2, { isMain: false, chain: chain + 1, reason: '半人馬飛踢' });
          });
          this.triggerScoochers(racer.playerId, chain + 1);
        }

        // Banana: trips anyone who passes it
        passedRacers.forEach(pr => {
          if (this.getEffectivePower(pr) === 'banana' && !racer.eliminated && racer.finishedRank === null) {
            racer.tripped = true;
            const bp = this.getPlayer(pr.playerId);
            this.addLog(`🍌 ${player.name} 踩到 ${bp.name} 的香蕉皮滑倒了！`, '🍌');
            this.triggerScoochers(pr.playerId, chain + 1);
          }
        });
      }

      // Suckerfish ride along
      if (suckerfishRiders.length > 0 && targetPos > startPos && chain < MAX_CHAIN) {
        const movedDist = targetPos - startPos;
        suckerfishRiders.forEach(sf => {
          if (!sf.eliminated && sf.finishedRank === null) {
            const sp = this.getPlayer(sf.playerId);
            this.addLog(`🐟 吸盤魚 (${sp.name}) 搭便車跟著前進 ${movedDist} 格！`, '🐟');
            this.moveRacerBy(sf, movedDist, { isMain: false, chain: chain + 1, reason: '吸盤魚搭便車' });
            this.triggerScoochers(sf.playerId, chain + 1);
          }
        });
      }

      if (this.checkRaceEnd()) return;

      // Landing effects (Track Space -> Active -> Others)
      if (!racer.eliminated && racer.finishedRank === null) {
        this.resolveLandingEffects(racer, opts.isMain, chain);
      }
    }

    resolveLandingEffects(racer, isMain, chain) {
      if (chain > MAX_CHAIN || racer.eliminated || racer.finishedRank !== null) return;
      const track = window.MA_TRACKS[this.state.trackId];
      const player = this.getPlayer(racer.playerId);

      // 1. Track Space Effects (Wild Wilds)
      const space = track.spaces[racer.pos];
      if (space) {
        if (space.type === 'move') {
          this.addLog(`${space.icon} ${player.name} 踩到賽道機關（${space.label}）！`, space.icon);
          this.moveRacerBy(racer, space.delta, { isMain: false, chain: chain + 1, reason: '賽道機關' });
          return; // New landing will resolve after move
        } else if (space.type === 'trip') {
          racer.tripped = true;
          this.addLog(`🪨 ${player.name} 踩到絆腳石跌倒了！`, '🪨');
        } else if (space.type === 'star') {
          player.bonusPts += space.points;
          player.score += space.points;
          this.addLog(`${space.icon} ${player.name} 踩到分數星，獲得 +${space.points} 分！`, space.icon);
        }
      }

      if (this.checkRaceEnd()) return;

      // 2. Check racers sharing this space
      const onSpace = this.getActiveRacers().filter(o => o.pos === racer.pos);

      // Baba Yaga: trips any other racer sharing its space
      if (onSpace.length > 1) {
        const hasBaba = onSpace.some(o => this.getEffectivePower(o) === 'baba_yaga');
        if (hasBaba) {
          onSpace.forEach(o => {
            if (this.getEffectivePower(o) !== 'baba_yaga' && !o.tripped) {
              o.tripped = true;
              const op = this.getPlayer(o.playerId);
              this.addLog(`🧙‍♀️ 芭芭雅嘎詛咒！${op.name} 立刻絆倒！`, '🧙‍♀️');
            }
          });
        }
      }

      // M.O.U.T.H.: when M.O.U.T.H. stops on a space with exactly 1 other racer, eliminate that racer!
      if (this.getEffectivePower(racer) === 'mouth' && onSpace.length === 2 && racer.pos > 0) {
        const victim = onSpace.find(o => o.playerId !== racer.playerId);
        if (victim) {
          victim.eliminated = true;
          this.state.eliminatedOrder.push(victim.playerId);
          const vp = this.getPlayer(victim.playerId);
          this.addLog(`👄 大嘴怪 (${player.name}) 一口吃掉了 ${vp.name}！淘汰出局！`, '👄');
          this.triggerScoochers(racer.playerId, chain + 1);
          if (this.checkRaceEnd()) return;
        }
      }

      // Romantic: moves 2 when any racer stops on a space with exactly 2 racers
      const updatedOnSpace = this.getActiveRacers().filter(o => o.pos === racer.pos);
      if (updatedOnSpace.length === 2 && racer.pos > 0) {
        this.getActiveRacers().forEach(rom => {
          if (this.getEffectivePower(rom) === 'romantic') {
            const rp = this.getPlayer(rom.playerId);
            this.addLog(`💘 浪漫主義者 (${rp.name}) 看到成雙成對，開心前進 2 格！`, '💘');
            this.moveRacerBy(rom, 2, { isMain: false, chain: chain + 1, reason: '浪漫心動' });
            this.triggerScoochers(rom.playerId, chain + 1);
          }
        });
      }
    }

    triggerScoochers(sourcePlayerId, chain) {
      if (chain > MAX_CHAIN) return;
      this.getActiveRacers().forEach(r => {
        if (this.getEffectivePower(r) === 'scoocher' && r.playerId !== sourcePlayerId) {
          const sp = this.getPlayer(r.playerId);
          this.addLog(`🐛 跟屁蟲 (${sp.name}) 蹭熱度前進 1 格！`, '🐛');
          this.moveRacerBy(r, 1, { isMain: false, chain: chain + 1, reason: '跟屁蟲' });
        }
      });
    }

    handleFinish(racer) {
      if (racer.finishedRank !== null) return;
      const rank = this.state.finishOrder.length + 1;
      racer.finishedRank = rank;
      this.state.finishOrder.push(racer.playerId);
      const player = this.getPlayer(racer.playerId);
      const medal = rank === 1 ? '🥇 第 1 名' : '🥈 第 2 名';
      this.addLog(`🎉 ${player.name} 衝過終點線，奪得 ${medal}！`, rank === 1 ? '🥇' : '🥈');

      // Check Mastermind prediction if this is 1st place!
      if (rank === 1) {
        const mastermind = this.getActiveRacers().find(
          r => this.getEffectivePower(r) === 'mastermind' && r.mastermindTarget === racer.playerId
        );
        if (mastermind) {
          mastermind.finishedRank = 2;
          this.state.finishOrder.push(mastermind.playerId);
          const mp = this.getPlayer(mastermind.playerId);
          this.addLog(`🧠 幕後黑手 (${mp.name}) 神準預測奪冠者！比賽立刻結束並直接獲得 🥈 第 2 名！`, '🧠');
        }
      }
    }

    finishTurn(playerId) {
      if (this.checkRaceEnd()) return;

      // Heckler: moves 2 when a racer ends turn within 1 space of its turnStartPos
      const racer = this.getRacer(playerId);
      if (racer && !racer.eliminated && racer.finishedRank === null) {
        if (Math.abs(racer.pos - racer.turnStartPos) <= 1) {
          this.getActiveRacers().forEach(h => {
            if (this.getEffectivePower(h) === 'heckler' && h.playerId !== playerId) {
              const hp = this.getPlayer(h.playerId);
              this.addLog(`🗣️ 毒舌觀眾 (${hp.name}) 嘲笑跑太慢，自己前進 2 格！`, '🗣️');
              this.moveRacerBy(h, 2, { isMain: false, chain: 1, reason: '毒舌嘲笑' });
              this.triggerScoochers(h.playerId, 1);
            }
          });
        }
      }

      if (this.checkRaceEnd()) return;

      // Advance turn
      if (this.state.nextTurnOverride) {
        const targetIdx = this.state.turnOrder.indexOf(this.state.nextTurnOverride);
        this.state.nextTurnOverride = null;
        if (targetIdx !== -1) {
          this.state.currentTurnIdx = targetIdx;
          this.startTurn();
          return;
        }
      }

      this.state.currentTurnIdx = (this.state.currentTurnIdx + 1) % this.state.turnOrder.length;
      this.startTurn();
    }

    checkRaceEnd() {
      if (this.state.phase !== 'RACE') return false;
      const active = this.getActiveRacers();
      const finishedCount = this.state.finishOrder.length;

      // Race ends when 2 racers finish, or <= 0 active racers remain, or only 1 active left and 1 already finished
      if (finishedCount >= 2 || active.length === 0 || (finishedCount === 1 && active.length === 0)) {
        this.concludeRace();
        return true;
      }
      // If only 1 racer remains active (everyone else eliminated) and nobody finished yet, that racer wins 1st!
      if (finishedCount === 0 && active.length === 1 && this.state.racers.length > 1) {
        this.handleFinish(active[0]);
        this.concludeRace();
        return true;
      }
      return false;
    }

    concludeRace() {
      const raceCfg = window.MA_RACES[this.state.raceIndex];
      const firstId = this.state.finishOrder[0] || null;
      const secondId = this.state.finishOrder[1] || null;

      if (firstId) {
        const p1 = this.getPlayer(firstId);
        p1.score += raceCfg.gold;
        p1.goldCount += 1;
        const r1 = this.getRacer(firstId);
        if (r1 && !this.state.pastWinners.includes(r1.racerId)) {
          this.state.pastWinners.push(r1.racerId);
        }
      }
      if (secondId) {
        const p2 = this.getPlayer(secondId);
        p2.score += raceCfg.silver;
        p2.silverCount += 1;
      }

      this.state.raceSummary = {
        raceNum: raceCfg.raceNum,
        trackId: raceCfg.track,
        firstId,
        secondId,
        goldPts: raceCfg.gold,
        silverPts: raceCfg.silver
      };

      // Determine next race's starting player (farthest behind or first eliminated)
      let nextStarter = this.state.eliminatedOrder[0];
      if (!nextStarter) {
        const unfinished = this.state.racers.filter(r => r.finishedRank === null && !r.eliminated);
        if (unfinished.length > 0) {
          unfinished.sort((a, b) => a.pos - b.pos);
          nextStarter = unfinished[0].playerId;
        }
      }
      if (nextStarter) {
        const idx = this.state.turnOrder.indexOf(nextStarter);
        if (idx > 0) {
          this.state.turnOrder = this.state.turnOrder.slice(idx).concat(this.state.turnOrder.slice(0, idx));
        }
      }

      this.state.phase = 'RACE_OVER';
      this.addLog(`🏆 第 ${raceCfg.raceNum} 場比賽結束！`, '🏆');
    }

    doNextRace() {
      if (this.state.phase !== 'RACE_OVER') return;
      if (this.state.raceIndex + 1 >= this.state.totalRaces) {
        this.state.phase = 'GAME_OVER';
        const sorted = this.state.players.slice().sort((a, b) => b.score - a.score);
        this.addLog(`👑 全場總冠軍：${sorted[0].name}（${sorted[0].score} 分）！`, '👑');
        this.emit();
        return;
      }
      this.state.raceIndex++;
      this.enterSelectRacerPhase();
      this.emit();
    }

    resetToLobby() {
      this.state.phase = 'LOBBY';
      this.state.raceIndex = 0;
      this.state.racers = [];
      this.state.draft = null;
      this.state.raceSummary = null;
      this.state.logs = [];
      this.emit();
    }

    // --- SANITIZE STATE FOR CLIENT ---
    getStateForPlayer(viewerId) {
      const copy = JSON.parse(JSON.stringify(this.state));
      if (copy.phase === 'SELECT_RACER') {
        const masked = {};
        for (const pid of Object.keys(copy.selections)) {
          masked[pid] = pid === viewerId ? copy.selections[pid] : 'LOCKED';
        }
        copy.selections = masked;
      }
      return copy;
    }

    // --- AI BOT CONTROLLER ---
    scheduleAI() {
      if (this.aiTimer) {
        clearTimeout(this.aiTimer);
        this.aiTimer = null;
      }

      const st = this.state;

      if (st.phase === 'DRAFT') {
        const pid = st.draft.order[st.draft.pickIndex];
        const p = this.getPlayer(pid);
        if (p && p.isAI) {
          this.aiTimer = setTimeout(() => {
            const tierScore = { S: 4, A: 3, B: 2, C: 1 };
            const sorted = st.draft.pool.slice().sort((a, b) => {
              return (tierScore[window.MA_RACER_MAP[b].tier] || 1) - (tierScore[window.MA_RACER_MAP[a].tier] || 1) + (Math.random() - 0.5);
            });
            this.doDraftPick(pid, sorted[0]);
          }, 650);
        }
      } else if (st.phase === 'SELECT_RACER') {
        const pendingAI = st.players.find(p => p.isAI && !st.selections[p.id]);
        if (pendingAI) {
          this.aiTimer = setTimeout(() => {
            const avail = pendingAI.hand.filter(id => !pendingAI.used.includes(id));
            const pick = avail[Math.floor(Math.random() * avail.length)];
            this.doSelectRacer(pendingAI.id, pick);
          }, 500);
        }
      } else if (st.phase === 'BEFORE_RACE') {
        const item = st.beforeRaceQueue[0];
        if (item) {
          const p = this.getPlayer(item.playerId);
          if (p && p.isAI) {
            this.aiTimer = setTimeout(() => {
              const choice = item.options[Math.floor(Math.random() * item.options.length)];
              this.doBeforeRaceChoice(item.playerId, choice);
            }, 600);
          }
        }
      } else if (st.phase === 'RACE') {
        const pid = this.getCurrentPlayerId();
        const p = this.getPlayer(pid);
        if (p && p.isAI) {
          this.aiTimer = setTimeout(() => this.runAITurnStep(pid), 750);
        }
      }
    }

    runAITurnStep(pid) {
      if (this.state.phase !== 'RACE' || this.getCurrentPlayerId() !== pid) return;
      const racer = this.getRacer(pid);
      const power = this.getEffectivePower(racer);

      if (this.state.turnStage === 'BEFORE_MAIN') {
        const others = this.getActiveRacers().filter(o => o.playerId !== pid);
        if (power === 'hypnotist') {
          const leader = others.slice().sort((a, b) => b.pos - a.pos)[0];
          if (leader && leader.pos > racer.pos) {
            this.doBeforeMainPower(pid, { targetId: leader.playerId });
            return;
          }
        } else if (power === 'third_wheel') {
          const spaces = this.getTwoRacerSpaces(pid).filter(s => s > racer.pos);
          if (spaces.length > 0) {
            this.doBeforeMainPower(pid, { targetSpace: Math.max(...spaces) });
            return;
          }
        } else if (power === 'cheerleader' || power === 'party_animal') {
          this.doBeforeMainPower(pid, {});
          return;
        } else if (power === 'duelist') {
          const foe = others.find(o => o.pos === racer.pos);
          if (foe) {
            this.doBeforeMainPower(pid, { targetId: foe.playerId });
            return;
          }
        } else if (power === 'genius') {
          this.doBeforeMainPower(pid, { guess: rollD6() });
          return;
        }
        this.doSkipBeforeMain(pid);
        return;
      }

      if (this.state.turnStage === 'CHOOSE_MAIN') {
        if (racer.tripped) {
          this.doStandUp(pid);
          return;
        }
        if (power === 'legs') {
          this.doMainAlt(pid, {});
          return;
        }
        if (power === 'flip_flop') {
          const leader = this.getActiveRacers().filter(o => o.playerId !== pid).sort((a, b) => b.pos - a.pos)[0];
          if (leader && leader.pos >= racer.pos + 5) {
            this.doMainAlt(pid, { targetId: leader.playerId });
            return;
          }
        }
        this.doRollDice(pid);
        return;
      }

      if (this.state.turnStage === 'AFTER_ROLL') {
        const pr = this.state.pendingRoll;
        if (pr.canRocket && racer.pos + pr.die * 2 >= 30) {
          this.doAfterRollDecision(pid, 'ROCKET_DOUBLE');
          return;
        }
        if (pr.rerollsLeft > 0 && pr.die <= 3) {
          this.doAfterRollDecision(pid, 'REROLL');
          return;
        }
        if (pr.canRocket && pr.die >= 5 && racer.pos < 22) {
          this.doAfterRollDecision(pid, 'ROCKET_DOUBLE');
          return;
        }
        this.doAfterRollDecision(pid, 'KEEP');
      }
    }
  }

  window.MagicalAthleteEngine = MagicalAthleteEngine;
})();
