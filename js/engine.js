// 搞怪運動會 Magical Athlete — Authoritative Game Engine v2
// Supports all 36 racers, Mild/Wild/Custom tracks, 2P Double-Racer Mode,
// structured event animations, MVP stats, and Host AI takeover / force-advance!

(function () {
  const MAX_CHAIN = 14;
  const MAX_TURNS_PER_PLAYER = 30;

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

  function emptyStats() {
    return { trips: 0, sixes: 0, ones: 0, powers: 0, eliminated: 0, stepsMoved: 0, lapsCompleted: 0, bossHitsTaken: 0 };
  }

  class MagicalAthleteEngine {
    constructor(onStateChange) {
      this.onStateChange = onStateChange || (() => {});
      this.state = this.createInitialState();
      this.aiTimer = null;
      this.eventSeq = 0;
    }

    createInitialState() {
      return {
        phase: 'LOBBY', // LOBBY, DRAFT, SELECT_RACER, BEFORE_RACE, RACE, RACE_OVER, GAME_OVER
        mode: 'local',  // 'local' | 'online'
        roomCode: null,
        totalRaces: 4,
        trackPreset: 'standard', // 'standard' | 'all_wild' | 'all_mild'
        doubleRacerMode: false,  // Official 2-Player Double-Racer Variant
        teamMode: 'free',        // 'free' | '2v2' | '2v2v2' | '3v3' | 'boss'
        friendlyFire: false,     // false = 🤝 友軍保護, true = 😈 六親不認
        sweepBonus: true,        // 🔥 同隊包辦 1+2 名額外 +2 團隊分
        bossPlayerId: null,      // playerId of the Boss in 3v1 Boss Mode
        bossPreset: 'elephant',  // 'elephant' | 'banana_rex' | 'mega_mouth' | 'random'
        bossState: null,         // { preset, bossLaps, bossTargetLaps:4, teamLaps, teamTargetLaps:12, enraged, activeCd, ultCharge, ultMax:3, doubleThisTurn, winner }
        teams: this.createDefaultTeams(),
        players: [],    // { id, name, color, teamId, isAI, aiTakeover, isHost, connected, score, goldCount, silverCount, bonusPts, hand: [], used: [], stats }
        deck: [],
        pastWinners: [],
        draft: null,
        raceIndex: 0,
        trackId: 'mild',
        racersPerPlayer: 1,
        selections: {}, // playerId -> [racerId, ...]
        beforeRaceQueue: [], // [{ racerKey, playerId, powerId, options }]
        racers: [],     // { key, playerId, slot, isBoss, canSwap, racerId, effectiveId, pos, tripped, eliminated, finishedRank, turnStartPos, mastermindTarget, sisyphusChips }
        turnOrder: [],  // array of racer.key
        currentTurnIdx: 0,
        nextTurnOverride: null, // racer.key
        turnStage: 'BEFORE_MAIN', // BEFORE_MAIN, CHOOSE_MAIN, AFTER_ROLL
        pendingRoll: null,
        geniusGuess: null,
        beforeMainUsed: false,
        finishOrder: [],     // array of racer.key
        eliminatedOrder: [], // array of racer.key
        lastDice: null,
        lastEvent: null,
        recentEvents: [],    // structured events with seq for animations/popups
        logs: [],
        raceSummary: null,
        mvpAwards: null,
        version: 1
      };
    }

    createDefaultTeams() {
      const names = shuffle(window.MA_FUNNY_TEAM_NAMES || ['紅隊', '藍隊', '綠隊']);
      return {
        A: { id: 'A', name: names[0] || '紅隊', badge: '🔴', color: '#E53935', soft: '#FFEBEE', bonusPts: 0 },
        B: { id: 'B', name: names[1] || '藍隊', badge: '🔵', color: '#1E88E5', soft: '#E3F2FD', bonusPts: 0 },
        C: { id: 'C', name: names[2] || '綠隊', badge: '🟢', color: '#43A047', soft: '#E8F5E9', bonusPts: 0 }
      };
    }

    emit() {
      this.state.version++;
      this.onStateChange(this.state);
      this.scheduleAI();
    }

    pushEvent(icon, text, kind = 'info', extra = {}) {
      this.eventSeq++;
      const ev = { seq: this.eventSeq, icon, text, kind, ts: Date.now(), ...extra };
      this.state.recentEvents.push(ev);
      if (this.state.recentEvents.length > 24) {
        this.state.recentEvents = this.state.recentEvents.slice(-24);
      }
      const entry = { id: this.eventSeq, icon, text };
      this.state.logs.unshift(entry);
      if (this.state.logs.length > 50) this.state.logs.pop();
      this.state.lastEvent = { icon, text, ts: ev.ts, seq: ev.seq };
    }

    addLog(text, icon = '📣', kind = 'info', extra = {}) {
      this.pushEvent(icon, text, kind, extra);
    }

    // --- TEAM & BOSS HELPERS ---
    isBossMode() {
      return this.state.teamMode === 'boss';
    }

    getActiveTeamIds() {
      if (this.state.teamMode === '2v2v2') return ['A', 'B', 'C'];
      if (this.state.teamMode === '2v2' || this.state.teamMode === '3v3') return ['A', 'B'];
      return [];
    }

    getTeamMaxSize() {
      if (this.state.teamMode === '3v3') return 3;
      if (this.state.teamMode === '2v2' || this.state.teamMode === '2v2v2') return 2;
      return 6;
    }

    areTeammates(pid1, pid2) {
      if (this.state.teamMode === 'free' || pid1 === pid2) return false;
      if (this.state.teamMode === 'boss') {
        return pid1 !== this.state.bossPlayerId && pid2 !== this.state.bossPlayerId;
      }
      const p1 = this.getPlayer(pid1);
      const p2 = this.getPlayer(pid2);
      return !!(p1 && p2 && p1.teamId && p1.teamId === p2.teamId);
    }

    shouldProtectTeammate(racerA, racerB) {
      if (!racerA || !racerB) return false;
      if (this.state.teamMode === 'free' || this.state.friendlyFire) return false;
      return this.areTeammates(racerA.playerId, racerB.playerId);
    }

    setTeamMode(mode) {
      if (this.state.phase !== 'LOBBY') return;
      const valid = ['free', '2v2', '2v2v2', '3v3', 'boss'];
      if (!valid.includes(mode)) return;
      this.state.teamMode = mode;
      if (mode === 'free') {
        this.state.bossPlayerId = null;
        this.state.players.forEach(p => { p.teamId = null; });
      } else if (mode === 'boss') {
        this.state.doubleRacerMode = false;
        this.state.friendlyFire = false;
        const pick = this.state.players.find(p => p.id === this.state.bossPlayerId) || this.state.players[this.state.players.length - 1];
        this.setBossPlayer(pick ? pick.id : null, true);
      } else {
        this.state.bossPlayerId = null;
        this.state.doubleRacerMode = false;
        this.autoAssignTeams(false);
      }
      this.emit();
    }

    setBossPlayer(playerId, silent = false) {
      if (this.state.phase !== 'LOBBY') return;
      this.state.bossPlayerId = playerId;
      this.state.players.forEach(p => {
        p.teamId = p.id === playerId ? 'BOSS' : 'A';
      });
      if (!silent) this.emit();
    }

    randomizeBoss() {
      if (this.state.phase !== 'LOBBY' || this.state.teamMode !== 'boss' || this.state.players.length === 0) return;
      const pick = this.state.players[Math.floor(Math.random() * this.state.players.length)];
      this.setBossPlayer(pick.id, false);
    }

    setBossPreset(presetId) {
      if (this.state.phase !== 'LOBBY') return;
      const valid = ['elephant', 'banana_rex', 'mega_mouth', 'random'];
      if (!valid.includes(presetId)) return;
      this.state.bossPreset = presetId;
      this.emit();
    }

    autoAssignTeams(doShuffle = false) {
      const tids = this.getActiveTeamIds();
      if (tids.length === 0) return;
      const list = doShuffle ? shuffle(this.state.players) : this.state.players;
      list.forEach((p, idx) => {
        p.teamId = tids[idx % tids.length];
      });
    }

    randomizeTeams() {
      if (this.state.phase !== 'LOBBY' || this.state.teamMode === 'free') return;
      if (this.state.teamMode === 'boss') {
        this.randomizeBoss();
        return;
      }
      this.autoAssignTeams(true);
      this.emit();
    }

    setPlayerTeam(playerId, teamId) {
      if (this.state.phase !== 'LOBBY' || this.state.teamMode === 'free') return false;
      if (this.state.teamMode === 'boss') return false;
      const tids = this.getActiveTeamIds();
      if (!tids.includes(teamId)) return false;
      const p = this.getPlayer(playerId);
      if (!p) return false;
      p.teamId = teamId;
      this.emit();
      return true;
    }

    renameTeam(teamId, newName) {
      if (this.state.phase !== 'LOBBY') return false;
      const clean = (newName || '').trim().slice(0, 12);
      if (!clean || !this.state.teams[teamId]) return false;
      this.state.teams[teamId].name = clean;
      this.emit();
      return true;
    }

    toggleFriendlyFire() {
      if (this.state.phase !== 'LOBBY') return;
      this.state.friendlyFire = !this.state.friendlyFire;
      this.emit();
    }

    toggleSweepBonus() {
      if (this.state.phase !== 'LOBBY') return;
      this.state.sweepBonus = !this.state.sweepBonus;
      this.emit();
    }

    // --- LOBBY MANAGEMENT ---
    addPlayer({ id, name, color, isAI = false, isHost = false }) {
      if (this.state.phase !== 'LOBBY') return false;
      if (this.state.players.length >= 6) return false;
      const existing = this.state.players.find(p => p.id === id);
      if (existing) {
        existing.connected = true;
        existing.aiTakeover = false;
        existing.name = name || existing.name;
        this.emit();
        return true;
      }
      const usedColors = new Set(this.state.players.map(p => p.color));
      const pickColor = color || window.MA_AVATAR_COLORS.find(c => !usedColors.has(c)) || window.MA_AVATAR_COLORS[this.state.players.length % 6];
      let assignTeam = null;
      const activeTids = this.getActiveTeamIds();
      if (activeTids.length > 0) {
        // Put in team with fewest members
        assignTeam = activeTids.slice().sort((a, b) => {
          const ca = this.state.players.filter(x => x.teamId === a).length;
          const cb = this.state.players.filter(x => x.teamId === b).length;
          return ca - cb;
        })[0];
      }
      this.state.players.push({
        id,
        name: (name || `玩家 ${this.state.players.length + 1}`).slice(0, 12),
        color: pickColor,
        teamId: assignTeam,
        isAI,
        aiTakeover: false,
        isHost,
        connected: true,
        score: 0,
        goldCount: 0,
        silverCount: 0,
        bonusPts: 0,
        hand: [],
        used: [],
        stats: emptyStats()
      });
      if (this.state.players.length > 2) {
        this.state.doubleRacerMode = false;
      }
      this.emit();
      return true;
    }

    removePlayer(playerId) {
      if (this.state.phase !== 'LOBBY') return;
      this.state.players = this.state.players.filter(p => p.id !== playerId);
      if (this.state.players.length < 4 && this.state.teamMode !== 'free') {
        this.state.teamMode = 'free';
        this.state.players.forEach(p => { p.teamId = null; });
      }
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

    togglePlayerAI(playerId) {
      const p = this.state.players.find(pl => pl.id === playerId);
      if (!p || p.isAI) return false;
      p.aiTakeover = !p.aiTakeover;
      this.addLog(
        p.aiTakeover ? `🤖 房主已啟用 AI 暫時代打 ${p.name}` : `👤 ${p.name} 已恢復手動操作`,
        p.aiTakeover ? '🤖' : '👤'
      );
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

    cycleTrackPreset() {
      if (this.state.phase !== 'LOBBY') return;
      const keys = Object.keys(window.MA_TRACK_PRESETS);
      const nextIdx = (keys.indexOf(this.state.trackPreset) + 1) % keys.length;
      this.state.trackPreset = keys[nextIdx];
      this.emit();
    }

    toggleDoubleRacerMode() {
      if (this.state.phase !== 'LOBBY') return;
      if (this.state.players.length !== 2) return;
      this.state.doubleRacerMode = !this.state.doubleRacerMode;
      this.emit();
    }

    isPlayerBotControlled(player) {
      return !!(player && (player.isAI || player.aiTakeover));
    }

    // --- START GAME -> SNAKE DRAFT ---
    startGame() {
      if (this.state.players.length < 2) return false;
      const isBoss = this.isBossMode();
      const isDouble = this.state.doubleRacerMode && this.state.players.length === 2 && this.state.teamMode === 'free';
      this.state.racersPerPlayer = isDouble ? 2 : 1;

      Object.values(this.state.teams).forEach(t => { t.bonusPts = 0; });

      this.state.players.forEach(p => {
        p.score = 0;
        p.goldCount = 0;
        p.silverCount = 0;
        p.bonusPts = 0;
        p.hand = [];
        p.used = [];
        p.stats = emptyStats();
      });
      this.state.pastWinners = [];
      this.state.raceIndex = 0;
      this.state.logs = [];
      this.state.recentEvents = [];
      this.state.mvpAwards = null;
      this.state.bossState = null;
      this.state.deck = shuffle(window.MA_RACERS.map(r => r.id));

      if (isBoss) {
        // Ensure valid bossPlayerId
        if (!this.state.players.some(p => p.id === this.state.bossPlayerId)) {
          this.state.bossPlayerId = this.state.players[this.state.players.length - 1].id;
        }
        this.state.players.forEach(p => {
          p.teamId = p.id === this.state.bossPlayerId ? 'BOSS' : 'A';
        });
        const bossKeys = Object.keys(window.MA_BOSSES);
        const chosenPreset = this.state.bossPreset === 'random'
          ? bossKeys[Math.floor(Math.random() * bossKeys.length)]
          : (window.MA_BOSSES[this.state.bossPreset] ? this.state.bossPreset : 'elephant');
        const bossDef = window.MA_BOSSES[chosenPreset];

        this.state.bossState = {
          preset: chosenPreset,
          bossLaps: 0,
          bossTargetLaps: 4,
          teamLaps: 0,
          teamTargetLaps: 12,
          enraged: false,
          activeCd: 0,
          ultCharge: 1,
          ultMax: 3,
          doubleThisTurn: false,
          winner: null
        };

        const challengers = shuffle(this.state.players.filter(p => p.id !== this.state.bossPlayerId).map(p => p.id));
        this.state.draftOrderBase = challengers;
        this.startDraftRound(1, challengers);
        this.addLog(`👹 BOSS 戰開幕！大魔王 ${bossDef.emoji}${bossDef.name} 降臨！挑戰者招募隊伍準備搶 12 圈！`, '👹');
        this.emit();
        return true;
      }

      // Build interleaved team draft order when in team mode (e.g. A1, B1, A2, B2)
      let orderIds = [];
      const activeTids = this.getActiveTeamIds();
      if (activeTids.length > 0) {
        const buckets = shuffle(activeTids).map(tid =>
          shuffle(this.state.players.filter(p => p.teamId === tid).map(p => p.id))
        );
        const maxLen = Math.max(...buckets.map(b => b.length), 0);
        for (let i = 0; i < maxLen; i++) {
          buckets.forEach(b => { if (b[i]) orderIds.push(b[i]); });
        }
        this.state.players.forEach(p => { if (!orderIds.includes(p.id)) orderIds.push(p.id); });
      } else {
        orderIds = shuffle(this.state.players.map(p => p.id));
      }

      this.state.draftOrderBase = orderIds;
      this.startDraftRound(1, orderIds);
      const modeLabel = this.state.teamMode !== 'free'
        ? `🤝 組隊模式（${this.state.teamMode.toUpperCase()}）開幕！隊伍交錯蛇形選秀開始！`
        : (isDouble ? '🏟️ 雙人雙角大亂鬥開幕！每人招募 2 倍選手，每場派 2 隻出戰！' : '🏟️ 搞怪運動會正式開幕！進入蛇形選秀階段！');
      this.addLog(modeLabel, '🏟️');
      this.emit();
      return true;
    }

    startDraftRound(roundNum, baseOrder) {
      const n = baseOrder.length;
      const isDouble = this.state.racersPerPlayer === 2;
      const picksPerPlayer = isDouble ? 4 : 2;
      const poolSize = Math.min(n * picksPerPlayer, this.state.deck.length);
      const pool = this.state.deck.splice(0, poolSize);
      const snakeOne = [...baseOrder, ...baseOrder.slice().reverse()];
      const snakeOrder = isDouble ? [...snakeOne, ...snakeOne] : snakeOne;

      this.state.phase = 'DRAFT';
      this.state.draft = {
        round: roundNum,
        totalRounds: this.isBossMode() ? 2 : (this.state.totalRaces / 2),
        baseOrder,
        pool,
        order: snakeOrder,
        pickIndex: 0
      };
    }

    // --- HOST FORCE ADVANCE (ANTI-STALL) ---
    forceAdvanceCurrent() {
      const st = this.state;
      if (st.phase === 'DRAFT') {
        const pid = st.draft.order[st.draft.pickIndex];
        this.runAIDraftPick(pid);
      } else if (st.phase === 'SELECT_RACER') {
        st.players.forEach(p => {
          if (this.isBossMode() && p.id === st.bossPlayerId) return;
          const picked = st.selections[p.id] || [];
          if (picked.length < st.racersPerPlayer) {
            const avail = p.hand.filter(id => !p.used.includes(id) && !picked.includes(id));
            while (picked.length < st.racersPerPlayer && avail.length > 0) {
              const r = avail.splice(Math.floor(Math.random() * avail.length), 1)[0];
              this.doSelectRacer(p.id, r);
            }
          }
        });
      } else if (st.phase === 'BEFORE_RACE') {
        const item = st.beforeRaceQueue[0];
        if (item) {
          const choice = item.options[Math.floor(Math.random() * item.options.length)];
          this.doBeforeRaceChoice(item.playerId, choice);
        }
      } else if (st.phase === 'RACE') {
        const key = this.getCurrentRacerKey();
        if (key) this.runAITurnStep(key);
      }
    }

    // --- PLAYER ACTIONS ---
    handleAction(playerId, action) {
      if (!action || !action.type) return;
      switch (action.type) {
        case 'SET_MY_TEAM':
          this.setPlayerTeam(playerId, action.teamId);
          break;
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
        case 'USE_BOSS_SKILL':
          this.doBossSkill(playerId, action.skillType);
          break;
        case 'SWAP_RACER':
          this.doSwapRacer(playerId, action.racerId);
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
        const needed = this.isBossMode() ? 4 : (this.state.totalRaces * this.state.racersPerPlayer);
        if (player.hand.length < needed && d.round < d.totalRounds) {
          const nextBase = d.baseOrder.slice(1).concat(d.baseOrder[0]);
          this.startDraftRound(d.round + 1, nextBase);
          this.addLog(`📋 第 ${d.round + 1} 輪蛇形選秀開始！`, '📋');
        } else {
          this.enterSelectRacerPhase();
        }
      }
      this.emit();
    }

    getTrackIdForRace(raceIdx) {
      const preset = window.MA_TRACK_PRESETS[this.state.trackPreset] || window.MA_TRACK_PRESETS.standard;
      return preset.tracks[raceIdx % preset.tracks.length];
    }

    enterSelectRacerPhase() {
      const raceCfg = window.MA_RACES[this.state.raceIndex];
      const trackId = this.getTrackIdForRace(this.state.raceIndex);
      this.state.phase = 'SELECT_RACER';
      this.state.trackId = trackId;
      this.state.selections = {};
      this.state.players.forEach(p => { this.state.selections[p.id] = []; });
      const trackName = window.MA_TRACKS[trackId].name;
      if (this.isBossMode()) {
        this.addLog(`👹 BOSS 戰（${trackName}）— 3 位挑戰者請派出首發選手！（過圈可自由換角接力）`, '👹');
      } else {
        this.addLog(`🏁 第 ${raceCfg.raceNum} 場比賽（${trackName}）— 請秘密派出 ${this.state.racersPerPlayer} 名選手！`, '🏁');
      }
    }

    doSelectRacer(playerId, racerId) {
      if (this.state.phase !== 'SELECT_RACER') return;
      if (this.isBossMode() && playerId === this.state.bossPlayerId) return;
      const player = this.getPlayer(playerId);
      if (!player) return;
      if (!player.hand.includes(racerId) || player.used.includes(racerId)) return;

      const list = this.state.selections[playerId] || [];
      if (list.includes(racerId)) return;
      if (list.length >= this.state.racersPerPlayer) return;

      list.push(racerId);
      this.state.selections[playerId] = list;

      const requiredPlayers = this.isBossMode()
        ? this.state.players.filter(p => p.id !== this.state.bossPlayerId)
        : this.state.players;
      const allReady = requiredPlayers.every(p => (this.state.selections[p.id] || []).length >= this.state.racersPerPlayer);
      if (allReady) {
        this.setupRaceFromSelections();
      }
      this.emit();
    }

    setupRaceFromSelections() {
      const racers = [];

      if (this.isBossMode()) {
        const challengers = this.state.players.filter(p => p.id !== this.state.bossPlayerId);
        challengers.forEach(p => {
          const rid = (this.state.selections[p.id] || [])[0];
          if (!rid) return;
          racers.push({
            key: p.id,
            playerId: p.id,
            slot: 1,
            isBoss: false,
            canSwap: false,
            racerId: rid,
            effectiveId: rid,
            pos: 0,
            tripped: false,
            eliminated: false,
            finishedRank: null,
            turnStartPos: 0,
            mastermindTarget: null,
            sisyphusChips: rid === 'sisyphus' ? 4 : 0
          });
        });
        const bossPlayer = this.getPlayer(this.state.bossPlayerId);
        const bossPreset = this.state.bossState.preset;
        racers.push({
          key: bossPlayer.id,
          playerId: bossPlayer.id,
          slot: 1,
          isBoss: true,
          canSwap: false,
          racerId: 'boss_' + bossPreset,
          effectiveId: 'boss_' + bossPreset,
          pos: 0,
          tripped: false,
          eliminated: false,
          finishedRank: null,
          turnStartPos: 0,
          mastermindTarget: null,
          sisyphusChips: 0
        });
      } else {
        const basePlayers = this.state.nextRacePlayerOrder || this.state.draftOrderBase || this.state.players.map(p => p.id);
        for (let slot = 0; slot < this.state.racersPerPlayer; slot++) {
          basePlayers.forEach(pid => {
            const p = this.getPlayer(pid);
            if (!p) return;
            const rid = (this.state.selections[pid] || [])[slot];
            if (!rid) return;
            p.used.push(rid);
            const key = this.state.racersPerPlayer > 1 ? `${pid}#${slot + 1}` : pid;
            racers.push({
              key,
              playerId: pid,
              slot: slot + 1,
              isBoss: false,
              canSwap: false,
              racerId: rid,
              effectiveId: rid,
              pos: 0,
              tripped: false,
              eliminated: false,
              finishedRank: null,
              turnStartPos: 0,
              mastermindTarget: null,
              sisyphusChips: rid === 'sisyphus' ? 4 : 0
            });
          });
        }
      }

      this.state.racers = racers;
      this.state.turnOrder = racers.map(r => r.key);
      this.state.finishOrder = [];
      this.state.eliminatedOrder = [];
      this.state.nextTurnOverride = null;
      this.state.beforeRaceQueue = [];
      this.state.maxTurnsPerPlayer = MAX_TURNS_PER_PLAYER;
      this.state.raceTurnsByPlayer = {};
      this.state.players.forEach(p => { this.state.raceTurnsByPlayer[p.id] = 0; });

      const revealStr = racers.map(r => {
        const p = this.getPlayer(r.playerId);
        if (r.isBoss) {
          const b = window.MA_BOSSES[this.state.bossState.preset];
          return `👹${p.name}:${b.emoji}${b.name}`;
        }
        const def = window.MA_RACER_MAP[r.racerId];
        return `${p.name}:${def.emoji}${def.name}`;
      }).join(' vs ');
      this.addLog(`🎺 參賽選手揭曉！${revealStr}`, '🎺');

      racers.forEach(r => {
        if (r.isBoss) return;
        const p = this.getPlayer(r.playerId);
        if (r.racerId === 'sisyphus') {
          p.bonusPts += 4;
          p.score += 4;
          p.stats.powers++;
          this.addLog(`🪨 西西弗斯 (${p.name}) 開局先拿 4 分獎勵籌碼！`, '🪨', 'power');
        }
        if (r.racerId === 'egg') {
          const opts = shuffle(this.state.deck.filter(id => id !== 'egg' && id !== 'twin')).slice(0, 3);
          if (opts.length > 0) {
            this.state.beforeRaceQueue.push({ racerKey: r.key, playerId: r.playerId, powerId: 'egg', options: opts });
          }
        }
        if (r.racerId === 'twin') {
          let opts = this.state.pastWinners.filter(id => id !== 'twin' && id !== 'egg');
          if (opts.length === 0) {
            opts = shuffle(['legs', 'magician', 'hare', 'blimp', 'alchemist', 'centaur']).slice(0, 3);
          }
          this.state.beforeRaceQueue.push({ racerKey: r.key, playerId: r.playerId, powerId: 'twin', options: opts });
        }
        if (r.racerId === 'mastermind' && !this.isBossMode()) {
          const targets = racers.filter(o => o.key !== r.key).map(o => o.key);
          this.state.beforeRaceQueue.push({ racerKey: r.key, playerId: r.playerId, powerId: 'mastermind', options: targets });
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

      const racer = this.getRacer(item.racerKey);
      const player = this.getPlayer(playerId);
      player.stats.powers++;

      if (item.powerId === 'egg' || item.powerId === 'twin') {
        racer.effectiveId = choice;
        const chosenDef = window.MA_RACER_MAP[choice];
        const origDef = window.MA_RACER_MAP[racer.racerId];
        this.addLog(`${origDef.emoji} ${origDef.name} (${player.name}) 獲得了 ${chosenDef.emoji} ${chosenDef.name} 的能力！`, chosenDef.emoji, 'power');
        if (choice === 'sisyphus') {
          player.bonusPts += 4;
          player.score += 4;
          racer.sisyphusChips = 4;
          this.addLog(`🪨 獲得西西弗斯能力，立刻拿 4 分！`, '🪨', 'power');
        }
      } else if (item.powerId === 'mastermind') {
        racer.mastermindTarget = choice;
        const tr = this.getRacer(choice);
        this.addLog(`🧠 幕後黑手 (${player.name}) 預測 ${this.labelOf(tr)} 會奪冠！`, '🧠', 'power');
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

    // --- HELPERS ---
    getEffectivePower(racer) {
      if (!racer || racer.eliminated || racer.finishedRank !== null) return null;
      let eff = racer.effectiveId;
      if (eff === 'copycat') {
        const active = this.getActiveRacers();
        const maxPos = Math.max(...active.map(r => r.pos));
        const leaders = active.filter(r => r.pos === maxPos && r.key !== racer.key);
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

    getRacer(key) {
      return this.state.racers.find(r => r.key === key);
    }

    getCurrentRacerKey() {
      return this.state.turnOrder[this.state.currentTurnIdx];
    }

    getCurrentRacer() {
      return this.getRacer(this.getCurrentRacerKey());
    }

    labelOf(racer) {
      const p = this.getPlayer(racer.playerId);
      if (racer.isBoss) {
        const b = window.MA_BOSSES[this.state.bossState?.preset || 'elephant'];
        return `👹${p.name}(${b.name})`;
      }
      const def = window.MA_RACER_MAP[racer.racerId];
      return this.state.racersPerPlayer > 1 ? `${p.name}(${def ? def.name : ''})` : p.name;
    }

    // --- TURN LIFECYCLE ---
    startTurn() {
      if (this.checkRaceEnd()) return;

      let guard = 0;
      const maxTurns = this.state.maxTurnsPerPlayer || MAX_TURNS_PER_PLAYER;
      const turnsMap = this.state.raceTurnsByPlayer || {};
      const enforceTurnCap = !this.isBossMode();
      while (guard < this.state.turnOrder.length + 4) {
        const r = this.getCurrentRacer();
        const underCap = !enforceTurnCap || (r && (turnsMap[r.playerId] || 0) < maxTurns);
        if (r && !r.eliminated && r.finishedRank === null && underCap) break;
        this.state.currentTurnIdx = (this.state.currentTurnIdx + 1) % this.state.turnOrder.length;
        guard++;
      }

      const racer = this.getCurrentRacer();
      if (!racer) return;
      const player = this.getPlayer(racer.playerId);
      racer.turnStartPos = racer.pos;
      this.state.beforeMainUsed = false;
      this.state.pendingRoll = null;
      this.state.geniusGuess = null;

      // BOSS TURN START: tick cooldown & charge ult
      if (racer.isBoss && this.state.bossState) {
        const bs = this.state.bossState;
        if (bs.activeCd > 0) bs.activeCd--;
        if (bs.ultCharge < bs.ultMax) bs.ultCharge++;
        bs.doubleThisTurn = false;
        this.state.turnStage = this.hasAvailableBeforeMain(racer) ? 'BEFORE_MAIN' : 'CHOOSE_MAIN';
        return;
      }

      const power = this.getEffectivePower(racer);

      if (power === 'lovable_loser') {
        const active = this.getActiveRacers();
        const minPos = Math.min(...active.map(x => x.pos));
        const lastOnes = active.filter(x => x.pos === minPos);
        if (lastOnes.length === 1 && lastOnes[0].key === racer.key && active.length > 1) {
          player.bonusPts += 1;
          player.score += 1;
          player.stats.powers++;
          this.addLog(`🥹 可愛魯蛇 (${this.labelOf(racer)}) 獨自墊底，獲得 +1 分！`, '🥹', 'power');
          this.triggerScoochers(racer.key, 1);
        }
      }

      if (power === 'hare' && !racer.tripped) {
        const active = this.getActiveRacers();
        const maxPos = Math.max(...active.map(x => x.pos));
        const leaders = active.filter(x => x.pos === maxPos);
        if (leaders.length === 1 && leaders[0].key === racer.key && active.length > 1) {
          player.stats.powers++;
          this.addLog(`🐰 飛毛腿兔 (${this.labelOf(racer)}) 獨自領先，跑去睡午覺了！`, '💤', 'power');
          this.triggerScoochers(racer.key, 1);
          this.finishTurn(racer.key);
          return;
        }
      }

      this.state.turnStage = this.hasAvailableBeforeMain(racer) ? 'BEFORE_MAIN' : 'CHOOSE_MAIN';
    }

    hasAvailableBeforeMain(racer) {
      if (racer.isBoss && this.state.bossState) {
        const bs = this.state.bossState;
        return bs.activeCd === 0 || bs.ultCharge >= bs.ultMax;
      }
      const power = this.getEffectivePower(racer);
      const others = this.getActiveRacers().filter(o => o.key !== racer.key);
      if (others.length === 0) return false;
      if (power === 'hypnotist' || power === 'cheerleader' || power === 'party_animal') return true;
      if (power === 'genius' && !racer.tripped) return true;
      if (power === 'duelist') return others.some(o => o.pos === racer.pos);
      if (power === 'third_wheel') return this.getTwoRacerSpaces(racer.key).length > 0;
      return false;
    }

    doSwapRacer(playerId, newRacerId) {
      if (this.state.phase !== 'RACE' || !this.isBossMode()) return;
      const racer = this.getCurrentRacer();
      if (!racer || racer.isBoss || racer.playerId !== playerId || !racer.canSwap) return;
      const player = this.getPlayer(playerId);
      if (!player || !player.hand.includes(newRacerId)) return;

      racer.racerId = newRacerId;
      racer.effectiveId = newRacerId;
      racer.canSwap = false;
      const def = window.MA_RACER_MAP[newRacerId];
      this.addLog(`🔄 ${player.name} 接力換上 ${def.emoji} ${def.name} 繼續衝刺！`, def.emoji, 'power');
      this.emit();
    }

    doBossSkill(playerId, skillType) {
      if (this.state.phase !== 'RACE' || !this.isBossMode() || !this.state.bossState) return;
      const racer = this.getCurrentRacer();
      if (!racer || !racer.isBoss || racer.playerId !== playerId) return;
      const bs = this.state.bossState;
      const bossDef = window.MA_BOSSES[bs.preset];
      const bossPlayer = this.getPlayer(playerId);
      const challengers = this.getActiveRacers().filter(r => !r.isBoss);

      if (skillType === 'active') {
        if (bs.activeCd > 0) return;
        bs.activeCd = bs.enraged ? 1 : 2;
        bossPlayer.stats.powers++;

        if (bs.preset === 'elephant') {
          this.addLog(`🌀 魔術大象王發動【空間黑洞】！全場挑戰者倒退 3 格！`, '🌀', 'power');
          challengers.forEach(c => {
            this.getPlayer(c.playerId).stats.bossHitsTaken++;
            this.moveRacerBy(c, -3, { isMain: false, chain: 1 });
          });
        } else if (bs.preset === 'banana_rex') {
          const leader = challengers.slice().sort((a, b) => b.pos - a.pos)[0];
          if (leader) {
            leader.tripped = true;
            const lp = this.getPlayer(leader.playerId);
            lp.stats.trips++;
            lp.stats.bossHitsTaken++;
            this.addLog(`🌋 香蕉暴龍王發動【地震震波】！震倒領先者 ${this.labelOf(leader)} 並退 2 格！`, '🌋', 'trip');
            this.moveRacerBy(leader, -2, { isMain: false, chain: 1 });
          }
        } else if (bs.preset === 'mega_mouth') {
          const leader = challengers.slice().sort((a, b) => b.pos - a.pos)[0];
          if (leader) {
            const fromPos = leader.pos;
            leader.pos = racer.pos;
            leader.tripped = true;
            const lp = this.getPlayer(leader.playerId);
            lp.stats.trips++;
            lp.stats.bossHitsTaken++;
            this.addLog(`🧲 遠古大嘴王發動【隔空吞吸】！把 ${this.labelOf(leader)} 吸回第 ${racer.pos} 格並絆倒！`, '🧲', 'trip', { racerKey: leader.key, fromPos, toPos: racer.pos });
          }
        }
      } else if (skillType === 'ult') {
        if (bs.ultCharge < bs.ultMax) return;
        bs.ultCharge = 0;
        bossPlayer.stats.powers++;

        if (bs.preset === 'elephant') {
          bs.doubleThisTurn = true;
          this.addLog(`⚡ 魔術大象王開啟大招【雙倍瞬移】！本回合步數 ×2！`, '⚡', 'power');
        } else if (bs.preset === 'banana_rex') {
          const ahead = challengers.filter(c => c.pos > racer.pos);
          this.addLog(`☄️ 香蕉暴龍王大招【香蕉流星雨】！前方挑戰者全滑倒退 2 格，魔王衝刺 +4 格！`, '☄️', 'trip');
          ahead.forEach(c => {
            c.tripped = true;
            const cp = this.getPlayer(c.playerId);
            cp.stats.trips++;
            cp.stats.bossHitsTaken++;
            this.moveRacerBy(c, -2, { isMain: false, chain: 1 });
          });
          this.moveRacerBy(racer, 4, { isMain: false, chain: 1 });
        } else if (bs.preset === 'mega_mouth') {
          const nearby = challengers.filter(c => Math.abs(c.pos - racer.pos) <= 6);
          this.addLog(`🕳️ 遠古大嘴王大招【終極吞噬】！6 格內挑戰者全吞回起點，魔王前進 +5 格！`, '🕳️', 'eliminate');
          nearby.forEach(c => {
            const fromPos = c.pos;
            c.pos = 0;
            this.getPlayer(c.playerId).stats.bossHitsTaken++;
            this.pushEvent('👄', `${this.labelOf(c)} 被吞回起點！`, 'move', { racerKey: c.key, playerId: c.playerId, fromPos, toPos: 0 });
          });
          this.moveRacerBy(racer, 5, { isMain: false, chain: 1 });
        }
      }

      if (this.state.phase !== 'RACE') { this.emit(); return; }
      this.state.turnStage = 'CHOOSE_MAIN';
      this.emit();
    }

    getTwoRacerSpaces(excludeKey) {
      const counts = {};
      this.getActiveRacers().forEach(r => { counts[r.pos] = (counts[r.pos] || 0) + 1; });
      const myPos = this.getRacer(excludeKey).pos;
      return Object.keys(counts).map(Number).filter(pos => counts[pos] === 2 && pos !== myPos);
    }

    doSkipBeforeMain(playerId) {
      if (this.state.phase !== 'RACE' || this.state.turnStage !== 'BEFORE_MAIN') return;
      const racer = this.getCurrentRacer();
      if (!racer || racer.playerId !== playerId) return;
      this.state.turnStage = 'CHOOSE_MAIN';
      this.emit();
    }

    doBeforeMainPower(playerId, payload) {
      if (this.state.phase !== 'RACE' || this.state.turnStage !== 'BEFORE_MAIN') return;
      const racer = this.getCurrentRacer();
      if (!racer || racer.playerId !== playerId) return;

      const player = this.getPlayer(playerId);
      const power = this.getEffectivePower(racer);
      this.state.beforeMainUsed = true;
      player.stats.powers++;

      if (power === 'hypnotist' && payload && payload.targetId) {
        const target = this.getRacer(payload.targetId);
        if (target && !target.eliminated && target.finishedRank === null) {
          const fromPos = target.pos;
          target.pos = racer.pos;
          this.addLog(`🌀 催眠師 (${this.labelOf(racer)}) 把 ${this.labelOf(target)} 傳送回第 ${racer.pos} 格！`, '🌀', 'power', { racerKey: target.key, fromPos, toPos: target.pos });
          this.resolveLandingEffects(target, false, 1);
          this.triggerScoochers(racer.key, 1);
        }
      } else if (power === 'third_wheel' && payload && typeof payload.targetSpace === 'number') {
        const valid = this.getTwoRacerSpaces(racer.key);
        if (valid.includes(payload.targetSpace)) {
          const fromPos = racer.pos;
          racer.pos = payload.targetSpace;
          this.addLog(`💡 電燈泡 (${this.labelOf(racer)}) 傳送到第 ${racer.pos} 格！`, '💡', 'power', { racerKey: racer.key, fromPos, toPos: racer.pos });
          this.resolveLandingEffects(racer, false, 1);
          this.triggerScoochers(racer.key, 1);
        }
      } else if (power === 'cheerleader') {
        const active = this.getActiveRacers();
        const minPos = Math.min(...active.map(x => x.pos));
        const lastRacers = active.filter(x => x.pos === minPos);
        this.addLog(`🎀 啦啦隊長 (${this.labelOf(racer)}) 為最後一名加油！`, '🎀', 'power');
        lastRacers.forEach(lr => this.moveRacerBy(lr, 2, { isMain: false, chain: 1 }));
        if (!this.checkRaceEnd()) this.moveRacerBy(racer, 1, { isMain: false, chain: 1 });
        this.triggerScoochers(racer.key, 1);
      } else if (power === 'party_animal') {
        const others = this.getActiveRacers().filter(o => o.key !== racer.key);
        this.addLog(`🎉 派對動物 (${this.labelOf(racer)}) 開趴！拉近所有人 1 格！`, '🎉', 'power');
        others.forEach(o => {
          if (o.pos < racer.pos) this.moveRacerBy(o, 1, { isMain: false, chain: 1 });
          else if (o.pos > racer.pos) this.moveRacerBy(o, -1, { isMain: false, chain: 1 });
        });
        this.triggerScoochers(racer.key, 1);
      } else if (power === 'duelist' && payload && payload.targetId) {
        const target = this.getRacer(payload.targetId);
        if (target && target.pos === racer.pos && !target.eliminated && target.finishedRank === null) {
          const r1 = rollD6();
          const r2 = rollD6();
          if (r1 >= r2) {
            this.addLog(`⚔️ 決鬥！${this.labelOf(racer)}(${r1}) 擊敗 ${this.labelOf(target)}(${r2})，前進 2 格！`, '⚔️', 'power');
            this.moveRacerBy(racer, 2, { isMain: false, chain: 1 });
          } else {
            this.addLog(`⚔️ 決鬥！${this.labelOf(target)}(${r2}) 反殺 ${this.labelOf(racer)}(${r1})，前進 2 格！`, '⚔️', 'power');
            this.moveRacerBy(target, 2, { isMain: false, chain: 1 });
          }
          this.triggerScoochers(racer.key, 1);
        }
      } else if (power === 'genius' && payload && payload.guess >= 1 && payload.guess <= 6) {
        this.state.geniusGuess = payload.guess;
        this.addLog(`🤓 天才 (${this.labelOf(racer)}) 預測這把會擲出【${payload.guess}】！`, '🤓', 'power');
      }

      if (this.checkRaceEnd()) {
        this.emit();
        return;
      }
      this.state.turnStage = 'CHOOSE_MAIN';
      this.emit();
    }

    doStandUp(playerId) {
      if (this.state.phase !== 'RACE' || this.state.turnStage !== 'CHOOSE_MAIN') return;
      const racer = this.getCurrentRacer();
      if (!racer || racer.playerId !== playerId || !racer.tripped) return;

      racer.tripped = false;
      this.addLog(`🩹 ${this.labelOf(racer)} 拍拍灰塵站起來了（跳過主要移動）。`, '🩹');
      this.finishTurn(racer.key);
      this.emit();
    }

    doMainAlt(playerId, payload) {
      if (this.state.phase !== 'RACE' || this.state.turnStage !== 'CHOOSE_MAIN') return;
      const racer = this.getCurrentRacer();
      if (!racer || racer.playerId !== playerId || racer.tripped) return;

      const player = this.getPlayer(playerId);
      const power = this.getEffectivePower(racer);

      if (power === 'legs') {
        player.stats.powers++;
        this.addLog(`🦵 大長腿 (${this.labelOf(racer)}) 不擲骰，穩穩前進 5 格！`, '🦵', 'power');
        this.triggerScoochers(racer.key, 1);
        this.moveRacerBy(racer, 5, { isMain: true, chain: 1 });
        this.finishTurn(racer.key);
        this.emit();
      } else if (power === 'flip_flop' && payload && payload.targetId) {
        const target = this.getRacer(payload.targetId);
        if (target && !target.eliminated && target.finishedRank === null && target.key !== racer.key) {
          player.stats.powers++;
          const tmp = racer.pos;
          racer.pos = target.pos;
          target.pos = tmp;
          this.addLog(`🩴 夾腳拖 (${this.labelOf(racer)}) 與 ${this.labelOf(target)} 交換位置！（前往第 ${racer.pos} 格）`, '🩴', 'power', { racerKey: racer.key, fromPos: tmp, toPos: racer.pos });
          this.triggerScoochers(racer.key, 1);
          this.resolveLandingEffects(racer, false, 1);
          this.resolveLandingEffects(target, false, 1);
          this.finishTurn(racer.key);
          this.emit();
        }
      }
    }

    doRollDice(playerId) {
      if (this.state.phase !== 'RACE' || this.state.turnStage !== 'CHOOSE_MAIN') return;
      const racer = this.getCurrentRacer();
      if (!racer || racer.playerId !== playerId || racer.tripped) return;

      const die = rollD6();
      const player = this.getPlayer(playerId);
      if (die === 6) player.stats.sixes++;
      if (die === 1) player.stats.ones++;

      this.state.lastDice = { value: die, playerId, racerKey: racer.key, ts: Date.now() };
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

      this.addLog(`🎲 ${this.labelOf(racer)} 擲出了【${die}】！`, '🎲', 'dice', { die, racerKey: racer.key });

      if (rerollsLeft > 0 || canRocket) {
        this.state.turnStage = 'AFTER_ROLL';
        this.emit();
      } else {
        this.resolveFinalRoll(racer.key, die, false);
        this.emit();
      }
    }

    doAfterRollDecision(playerId, decision) {
      if (this.state.phase !== 'RACE' || this.state.turnStage !== 'AFTER_ROLL') return;
      const racer = this.getCurrentRacer();
      if (!racer || racer.playerId !== playerId) return;
      const pr = this.state.pendingRoll;
      if (!pr) return;

      const player = this.getPlayer(playerId);

      if (decision === 'REROLL' && pr.rerollsLeft > 0) {
        const newDie = rollD6();
        if (newDie === 6) player.stats.sixes++;
        if (newDie === 1) player.stats.ones++;
        this.state.lastDice = { value: newDie, playerId, racerKey: racer.key, ts: Date.now() };
        pr.die = newDie;
        pr.rerollsLeft--;

        if (pr.magicianRerolls > 0) {
          pr.magicianRerolls--;
          player.stats.powers++;
          this.addLog(`🎩 魔術師 (${this.labelOf(racer)}) 重擲出【${newDie}】！`, '🎩', 'dice', { die: newDie });
          this.triggerScoochers(racer.key, 1);
        } else if (pr.hasDicemonger && !pr.dicemongerUsed) {
          pr.dicemongerUsed = true;
          this.addLog(`🎲 ${this.labelOf(racer)} 使用骰子販子重擲出【${newDie}】！`, '🎲', 'dice', { die: newDie });
          this.getActiveRacers().forEach(r => {
            if (this.getEffectivePower(r) === 'dicemonger' && r.key !== racer.key) {
              this.getPlayer(r.playerId).stats.powers++;
              this.addLog(`🎲 骰子販子 (${this.labelOf(r)}) 收過路費前進 1 格！`, '🎲', 'power');
              this.moveRacerBy(r, 1, { isMain: false, chain: 1 });
              this.triggerScoochers(r.key, 1);
            }
          });
        }

        if (this.checkRaceEnd()) { this.emit(); return; }
        if (pr.rerollsLeft === 0 && !pr.canRocket) {
          this.resolveFinalRoll(racer.key, pr.die, false);
        }
        this.emit();
      } else if (decision === 'ROCKET_DOUBLE' && pr.canRocket) {
        player.stats.powers++;
        this.addLog(`🚀 火箭科學家 (${this.labelOf(racer)}) 加倍推進（×2，之後絆倒）！`, '🚀', 'power');
        this.triggerScoochers(racer.key, 1);
        this.resolveFinalRoll(racer.key, pr.die, true);
        this.emit();
      } else if (decision === 'KEEP') {
        this.resolveFinalRoll(racer.key, pr.die, false);
        this.emit();
      }
    }

    resolveFinalRoll(racerKey, die, rocketDoubled) {
      const racer = this.getRacer(racerKey);
      const player = this.getPlayer(racer.playerId);
      const power = this.getEffectivePower(racer);
      this.state.pendingRoll = null;

      if (power === 'genius' && this.state.geniusGuess === die) {
        player.stats.powers++;
        this.addLog(`🤓 天才 (${this.labelOf(racer)}) 神準猜中【${die}】！獲得額外一回合！`, '✨', 'power');
        this.state.nextTurnOverride = racer.key;
        this.triggerScoochers(racer.key, 1);
      }

      if (die === 1) {
        const skipper = this.getActiveRacers().find(r => this.getEffectivePower(r) === 'skipper' && r.key !== racer.key);
        if (skipper) {
          this.getPlayer(skipper.playerId).stats.powers++;
          this.state.nextTurnOverride = skipper.key;
          this.addLog(`🦘 插隊王 (${this.labelOf(skipper)}) 看到 1，下回合直接插隊！`, '🦘', 'power');
          this.triggerScoochers(skipper.key, 1);
        }
      }

      if (die === 1) {
        const inchworm = this.getActiveRacers().find(r => this.getEffectivePower(r) === 'inchworm' && r.key !== racer.key);
        if (inchworm) {
          this.getPlayer(inchworm.playerId).stats.powers++;
          this.addLog(`🪱 尺蠖蟲 (${this.labelOf(inchworm)}) 偷走 ${this.labelOf(racer)} 的 1！自己前進 1 格！`, '🪱', 'power');
          this.moveRacerBy(inchworm, 1, { isMain: false, chain: 1 });
          this.triggerScoochers(inchworm.key, 1);
          this.finishTurn(racer.key);
          return;
        }
      }

      if (die === 6) {
        this.getActiveRacers().forEach(r => {
          if (this.getEffectivePower(r) === 'lackey' && r.key !== racer.key) {
            this.getPlayer(r.playerId).stats.powers++;
            this.addLog(`🙇 馬屁精 (${this.labelOf(r)}) 拍手叫好，跟著前進 2 格！`, '🙇', 'power');
            this.moveRacerBy(r, 2, { isMain: false, chain: 1 });
            this.triggerScoochers(r.key, 1);
          }
        });
        if (this.checkRaceEnd()) return;
      }

      if (power === 'sisyphus' && die === 6) {
        const fromPos = racer.pos;
        racer.pos = 0;
        if (racer.sisyphusChips > 0) {
          racer.sisyphusChips--;
          player.bonusPts = Math.max(0, player.bonusPts - 1);
          player.score = Math.max(0, player.score - 1);
        }
        this.addLog(`🪨 西西弗斯 (${this.labelOf(racer)}) 擲出 6！滾回起點並扣 1 分！`, '💥', 'trip', { racerKey: racer.key, fromPos, toPos: 0 });
        this.finishTurn(racer.key);
        return;
      }

      let steps = die;

      // BOSS PASSIVES & ULT DOUBLE
      if (this.isBossMode() && this.state.bossState) {
        const bs = this.state.bossState;
        if (racer.isBoss) {
          if (bs.preset === 'elephant' && (die === 1 || die === 2)) {
            steps = 5;
            this.addLog(`🎩 魔術金骰發動！${die} 自動變成 5 格！`, '🎩', 'power');
          }
          if (bs.preset === 'banana_rex') {
            steps += 1;
          }
          if (bs.doubleThisTurn) {
            steps *= 2;
            bs.doubleThisTurn = false;
          }
        } else if (bs.preset === 'mega_mouth') {
          steps = Math.max(1, steps - 1);
        }
      }

      if (power === 'alchemist' && (die === 1 || die === 2)) {
        steps = 4;
        player.stats.powers++;
        this.addLog(`⚗️ 煉金術師 (${this.labelOf(racer)}) 點石成金！${die} 變成前進 4 格！`, '⚗️', 'power');
        this.triggerScoochers(racer.key, 1);
      }
      if (rocketDoubled) steps *= 2;
      if (power === 'hare') steps += 2;
      if (power === 'blimp') {
        const track = window.MA_TRACKS[this.state.trackId];
        steps += racer.pos < track.secondCorner ? 3 : -1;
      }

      const coaches = this.getActiveRacers().filter(r => this.getEffectivePower(r) === 'coach' && r.pos === racer.pos);
      if (coaches.length > 0) {
        steps += coaches.length;
        this.addLog(`📣 教練加油！${this.labelOf(racer)} 額外 +${coaches.length} 步！`, '📣', 'power');
      }

      if (power === 'party_animal') {
        const same = this.getActiveRacers().filter(o => o.key !== racer.key && o.pos === racer.pos).length;
        if (same > 0) {
          steps += same;
          this.addLog(`🎉 派對動物人多勢眾，額外 +${same} 步！`, '🎉', 'power');
        }
      }

      const gunks = this.getActiveRacers().filter(
        r => this.getEffectivePower(r) === 'gunk' && r.key !== racer.key && !this.shouldProtectTeammate(r, racer)
      );
      if (gunks.length > 0 && !(racer.isBoss && this.state.bossState?.preset === 'mega_mouth')) {
        steps = Math.max(0, steps - gunks.length);
      }

      steps = Math.max(0, steps);
      this.moveRacerBy(racer, steps, { isMain: true, chain: 1 });

      if (rocketDoubled && !racer.eliminated && racer.finishedRank === null) {
        racer.tripped = true;
        player.stats.trips++;
        this.addLog(`💥 火箭科學家 (${this.labelOf(racer)}) 過熱絆倒了！`, '💥', 'trip');
      }

      this.finishTurn(racer.key);
    }

    // --- CORE MOVEMENT ENGINE ---
    moveRacerBy(racer, delta, opts = {}) {
      if (!racer || racer.eliminated || racer.finishedRank !== null) return;
      const chain = opts.chain || 1;
      if (chain > MAX_CHAIN || delta === 0) return;

      const track = window.MA_TRACKS[this.state.trackId];
      const player = this.getPlayer(racer.playerId);
      const power = this.getEffectivePower(racer);
      const startPos = racer.pos;

      const suckerfishRiders = delta > 0
        ? this.getActiveRacers().filter(o => o.key !== racer.key && o.pos === startPos && this.getEffectivePower(o) === 'suckerfish')
        : [];

      let targetPos = startPos;
      if (delta > 0 && power === 'leaptoad') {
        let rem = delta;
        let cur = startPos;
        while (rem > 0 && cur < track.length) {
          cur++;
          const occ = this.getActiveRacers().some(o => o.key !== racer.key && o.pos === cur);
          if (!occ || cur >= track.length) rem--;
        }
        targetPos = cur;
      } else {
        targetPos = startPos + delta;
      }

      const stickler = this.getActiveRacers().some(
        o => o.key !== racer.key && this.getEffectivePower(o) === 'stickler' && !this.shouldProtectTeammate(o, racer)
      );
      if (stickler && targetPos > track.length) {
        this.addLog(`📏 死板鬼發威！${this.labelOf(racer)} 超過終點格，原地不動！`, '📏', 'power');
        this.triggerScoochers(racer.key, chain + 1);
        return;
      }

      targetPos = Math.max(0, Math.min(track.length, targetPos));

      if (targetPos < track.length) {
        const hugeBaby = this.getActiveRacers().find(o => o.key !== racer.key && this.getEffectivePower(o) === 'huge_baby' && o.pos === targetPos);
        if (hugeBaby) {
          targetPos = Math.max(0, targetPos - 1);
          this.addLog(`👶 巨嬰佔滿這格，${this.labelOf(racer)} 被擠到第 ${targetPos} 格！`, '👶', 'power');
        }
      }

      racer.pos = targetPos;
      player.stats.stepsMoved += Math.abs(targetPos - startPos);
      this.pushEvent('🏃', `${this.labelOf(racer)} 移動至第 ${targetPos} 格`, 'move', {
        racerKey: racer.key,
        playerId: racer.playerId,
        fromPos: startPos,
        toPos: targetPos
      });

      if (racer.pos >= track.length) {
        this.handleFinish(racer);
        if (this.checkRaceEnd() || this.state.phase !== 'RACE') return;
        if (this.isBossMode()) return; // Reset to Start 0 for next lap!
      }

      if (targetPos > startPos) {
        const passed = this.getActiveRacers().filter(o => o.key !== racer.key && o.pos > startPos && o.pos < targetPos);

        if (power === 'centaur' && passed.length > 0) {
          const victims = passed.filter(pr => !this.shouldProtectTeammate(racer, pr));
          if (victims.length > 0) {
            player.stats.powers++;
            victims.forEach(pr => {
              this.addLog(`🐴 半人馬 (${this.labelOf(racer)}) 把 ${this.labelOf(pr)} 踢退 2 格！`, '🐴', 'power');
              this.moveRacerBy(pr, -2, { isMain: false, chain: chain + 1 });
            });
            this.triggerScoochers(racer.key, chain + 1);
          }
        }

        passed.forEach(pr => {
          const isBananaBoss = pr.isBoss && this.state.bossState?.preset === 'banana_rex';
          if ((this.getEffectivePower(pr) === 'banana' || isBananaBoss) && !racer.eliminated && racer.finishedRank === null && !this.shouldProtectTeammate(pr, racer)) {
            racer.tripped = true;
            player.stats.trips++;
            if (isBananaBoss) player.stats.bossHitsTaken++;
            this.getPlayer(pr.playerId).stats.powers++;
            this.addLog(`🍌 ${this.labelOf(racer)} 踩到 ${this.labelOf(pr)} 的香蕉皮滑倒了！`, '🍌', 'trip');
            this.triggerScoochers(pr.key, chain + 1);
          }
        });
      }

      if (suckerfishRiders.length > 0 && targetPos > startPos && chain < MAX_CHAIN) {
        const dist = targetPos - startPos;
        suckerfishRiders.forEach(sf => {
          if (!sf.eliminated && sf.finishedRank === null) {
            this.getPlayer(sf.playerId).stats.powers++;
            this.addLog(`🐟 吸盤魚 (${this.labelOf(sf)}) 搭便車前進 ${dist} 格！`, '🐟', 'power');
            this.moveRacerBy(sf, dist, { isMain: false, chain: chain + 1 });
            this.triggerScoochers(sf.key, chain + 1);
          }
        });
      }

      if (this.checkRaceEnd() || this.state.phase !== 'RACE') return;
      if (!racer.eliminated && racer.finishedRank === null) {
        this.resolveLandingEffects(racer, opts.isMain, chain);
      }
    }

    resolveLandingEffects(racer, isMain, chain) {
      if (chain > MAX_CHAIN || racer.eliminated || racer.finishedRank !== null) return;
      const track = window.MA_TRACKS[this.state.trackId];
      const player = this.getPlayer(racer.playerId);

      const space = track.spaces[racer.pos];
      if (space) {
        if (space.type === 'move') {
          this.addLog(`${space.icon} ${this.labelOf(racer)} 踩到賽道機關（${space.label}）！`, space.icon, 'power');
          this.moveRacerBy(racer, space.delta, { isMain: false, chain: chain + 1 });
          return;
        } else if (space.type === 'trip') {
          racer.tripped = true;
          player.stats.trips++;
          this.addLog(`🪨 ${this.labelOf(racer)} 踩到絆腳石跌倒了！`, '🪨', 'trip');
        } else if (space.type === 'star') {
          player.bonusPts += space.points;
          player.score += space.points;
          this.addLog(`${space.icon} ${this.labelOf(racer)} 踩到分數星 +${space.points} 分！`, space.icon, 'power');
        }
      }

      if (this.checkRaceEnd() || this.state.phase !== 'RACE') return;

      const onSpace = this.getActiveRacers().filter(o => o.pos === racer.pos);

      if (onSpace.length > 1) {
        const babas = onSpace.filter(o => this.getEffectivePower(o) === 'baba_yaga');
        if (babas.length > 0) {
          onSpace.forEach(o => {
            if (this.getEffectivePower(o) !== 'baba_yaga' && !o.tripped) {
              const harmfulBaba = babas.some(b => !this.shouldProtectTeammate(b, o));
              if (harmfulBaba) {
                o.tripped = true;
                this.getPlayer(o.playerId).stats.trips++;
                this.addLog(`🧙‍♀️ 芭芭雅嘎詛咒！${this.labelOf(o)} 立刻絆倒！`, '🧙‍♀️', 'trip');
              }
            }
          });
        }
      }

      if (this.getEffectivePower(racer) === 'mouth' && onSpace.length === 2 && racer.pos > 0) {
        const victim = onSpace.find(o => o.key !== racer.key);
        if (victim && !this.shouldProtectTeammate(racer, victim)) {
          player.stats.powers++;
          if (this.isBossMode()) {
            // Boss Mode elimination protection!
            if (victim.isBoss) {
              victim.tripped = true;
              this.getPlayer(victim.playerId).stats.trips++;
              this.addLog(`👄 大嘴怪狠咬魔王一口！${this.labelOf(victim)} 倒退 6 格並跌倒！`, '👄', 'trip');
              this.moveRacerBy(victim, -6, { isMain: false, chain: chain + 1 });
            } else {
              victim.pos = 0;
              victim.tripped = true;
              this.getPlayer(victim.playerId).stats.trips++;
              this.addLog(`👄 大嘴怪把 ${this.labelOf(victim)} 送回起點並絆倒！`, '👄', 'trip');
            }
          } else {
            victim.eliminated = true;
            this.getPlayer(victim.playerId).stats.eliminated++;
            this.state.eliminatedOrder.push(victim.key);
            this.addLog(`👄 大嘴怪 (${this.labelOf(racer)}) 一口吃掉了 ${this.labelOf(victim)}！`, '👄', 'eliminate');
          }
          this.triggerScoochers(racer.key, chain + 1);
          if (this.checkRaceEnd() || this.state.phase !== 'RACE') return;
        }
      }

      const updated = this.getActiveRacers().filter(o => o.pos === racer.pos);
      if (updated.length === 2 && racer.pos > 0) {
        this.getActiveRacers().forEach(rom => {
          if (this.getEffectivePower(rom) === 'romantic') {
            this.getPlayer(rom.playerId).stats.powers++;
            this.addLog(`💘 浪漫主義者 (${this.labelOf(rom)}) 心動前進 2 格！`, '💘', 'power');
            this.moveRacerBy(rom, 2, { isMain: false, chain: chain + 1 });
            this.triggerScoochers(rom.key, chain + 1);
          }
        });
      }
    }

    triggerScoochers(sourceKey, chain) {
      if (chain > MAX_CHAIN) return;
      this.getActiveRacers().forEach(r => {
        if (this.getEffectivePower(r) === 'scoocher' && r.key !== sourceKey) {
          this.getPlayer(r.playerId).stats.powers++;
          this.addLog(`🐛 跟屁蟲 (${this.labelOf(r)}) 蹭熱度前進 1 格！`, '🐛', 'power');
          this.moveRacerBy(r, 1, { isMain: false, chain: chain + 1 });
        }
      });
    }

    triggerBossEnrage() {
      const bs = this.state.bossState;
      if (!bs || bs.enraged) return;
      bs.enraged = true;
      bs.ultCharge = bs.ultMax;
      this.state.trackId = 'wild';
      this.addLog(`🔥 魔王狂暴覺醒（Phase 2）！賽道強制切換為瘋狂模式，魔王大招瞬間蓄滿！`, '🔥', 'eliminate');
    }

    concludeBossBattle(winnerSide) {
      const bs = this.state.bossState;
      bs.winner = winnerSide;
      this.state.phase = 'GAME_OVER';
      this.state.mvpAwards = this.computeMvpAwards();
      if (winnerSide === 'challengers') {
        this.addLog(`⚔️ 屠龍成功！挑戰者聯軍跑滿 12 圈擊敗大魔王！`, '👑', 'finish');
      } else {
        this.addLog(`👹 魔王降臨！BOSS 搶先跑完 4 圈統治搞怪運動會！`, '👹', 'finish');
      }
    }

    handleFinish(racer) {
      // BOSS MODE (3v1): 12 Laps vs 4 Laps Loop!
      if (this.isBossMode() && this.state.bossState) {
        const bs = this.state.bossState;
        const player = this.getPlayer(racer.playerId);
        racer.pos = 0;
        racer.tripped = false;
        player.stats.lapsCompleted++;

        if (racer.isBoss) {
          bs.bossLaps++;
          bs.ultCharge = bs.ultMax;
          this.addLog(`👹 ${this.labelOf(racer)} 完成第 ${bs.bossLaps} / ${bs.bossTargetLaps} 圈！怒氣全滿！`, '👹', 'finish');
          if (bs.bossLaps >= bs.bossTargetLaps) {
            this.concludeBossBattle('boss');
            return;
          }
          if (!bs.enraged && bs.bossLaps >= 3) {
            this.triggerBossEnrage();
          }
        } else {
          bs.teamLaps++;
          racer.canSwap = true;
          this.addLog(`🏁 ${this.labelOf(racer)} 衝線過圈！（挑戰者 ${bs.teamLaps} / ${bs.teamTargetLaps} 圈）全隊獲得💨順風 +1 格！`, '🏁', 'finish');
          if (bs.teamLaps >= bs.teamTargetLaps) {
            this.concludeBossBattle('challengers');
            return;
          }
          if (!bs.enraged && bs.teamLaps >= 6) {
            this.triggerBossEnrage();
          }
          // Tailwind +1 for teammates!
          this.getActiveRacers().forEach(mate => {
            if (!mate.isBoss && mate.key !== racer.key) {
              this.moveRacerBy(mate, 1, { isMain: false, chain: 1 });
            }
          });
        }
        return;
      }

      if (racer.finishedRank !== null) return;
      const rank = this.state.finishOrder.length + 1;
      racer.finishedRank = rank;
      this.state.finishOrder.push(racer.key);
      const medal = rank === 1 ? '🥇 第 1 名' : '🥈 第 2 名';
      this.addLog(`🎉 ${this.labelOf(racer)} 衝過終點奪得 ${medal}！`, rank === 1 ? '🥇' : '🥈', 'finish');

      if (rank === 1) {
        const mm = this.getActiveRacers().find(r => this.getEffectivePower(r) === 'mastermind' && r.mastermindTarget === racer.key);
        if (mm) {
          mm.finishedRank = 2;
          this.state.finishOrder.push(mm.key);
          this.getPlayer(mm.playerId).stats.powers++;
          this.addLog(`🧠 幕後黑手 (${this.labelOf(mm)}) 神準猜中冠軍，直接拿下 🥈 第 2 名！`, '🧠', 'finish');
        }
      }
    }

    finishTurn(racerKey) {
      const racer = this.getRacer(racerKey);
      if (!this.isBossMode() && racer) {
        if (!this.state.raceTurnsByPlayer) this.state.raceTurnsByPlayer = {};
        this.state.raceTurnsByPlayer[racer.playerId] = (this.state.raceTurnsByPlayer[racer.playerId] || 0) + 1;
      }

      if (this.checkRaceEnd() || this.state.phase !== 'RACE') return;

      if (racer && !racer.eliminated && racer.finishedRank === null) {
        if (Math.abs(racer.pos - racer.turnStartPos) <= 1) {
          this.getActiveRacers().forEach(h => {
            if (this.getEffectivePower(h) === 'heckler' && h.key !== racerKey) {
              this.getPlayer(h.playerId).stats.powers++;
              this.addLog(`🗣️ 毒舌觀眾 (${this.labelOf(h)}) 嘲笑太慢，前進 2 格！`, '🗣️', 'power');
              this.moveRacerBy(h, 2, { isMain: false, chain: 1 });
              this.triggerScoochers(h.key, 1);
            }
          });
        }
      }

      if (this.checkRaceEnd() || this.state.phase !== 'RACE') return;

      if (this.state.nextTurnOverride) {
        const overrideKey = this.state.nextTurnOverride;
        const idx = this.state.turnOrder.indexOf(overrideKey);
        this.state.nextTurnOverride = null;
        const ovRacer = this.getRacer(overrideKey);
        const maxTurns = this.state.maxTurnsPerPlayer || MAX_TURNS_PER_PLAYER;
        const ovTurns = (this.state.raceTurnsByPlayer && ovRacer) ? (this.state.raceTurnsByPlayer[ovRacer.playerId] || 0) : 0;
        if (idx !== -1 && (this.isBossMode() || ovTurns < maxTurns)) {
          this.state.currentTurnIdx = idx;
          this.startTurn();
          return;
        }
      }

      this.state.currentTurnIdx = (this.state.currentTurnIdx + 1) % this.state.turnOrder.length;
      this.startTurn();
    }

    checkRaceEnd() {
      if (this.state.phase !== 'RACE') return false;
      if (this.isBossMode()) return false; // Boss mode ends via concludeBossBattle!
      const active = this.getActiveRacers();
      const finishedCount = this.state.finishOrder.length;

      if (finishedCount >= 2 || active.length === 0) {
        this.concludeRace();
        return true;
      }
      if (finishedCount === 0 && active.length === 1 && this.state.racers.length > 1) {
        this.handleFinish(active[0]);
        this.concludeRace();
        return true;
      }

      // Anti-stall: max 30 turns per player per race (rank remaining by space position)
      const maxTurns = this.state.maxTurnsPerPlayer || MAX_TURNS_PER_PLAYER;
      const turnsMap = this.state.raceTurnsByPlayer || {};
      const anyRemainingTurns = active.some(r => (turnsMap[r.playerId] || 0) < maxTurns);
      if (!anyRemainingTurns && active.length > 0) {
        this.concludeRaceByPosition();
        return true;
      }
      return false;
    }

    concludeRaceByPosition() {
      const maxTurns = this.state.maxTurnsPerPlayer || MAX_TURNS_PER_PLAYER;
      this.addLog(`⏱️ 本場已達每人 ${maxTurns} 回合上限！依目前所在格數判定名次！`, '⏱️', 'finish');
      const remaining = this.getActiveRacers().slice().sort((a, b) => {
        if (b.pos !== a.pos) return b.pos - a.pos;
        return this.state.turnOrder.indexOf(a.key) - this.state.turnOrder.indexOf(b.key);
      });

      for (const r of remaining) {
        if (this.state.finishOrder.length >= 2) break;
        const rank = this.state.finishOrder.length + 1;
        r.finishedRank = rank;
        this.state.finishOrder.push(r.key);
        const medal = rank === 1 ? '🥇 第 1 名' : '🥈 第 2 名';
        this.addLog(`📏 ${this.labelOf(r)} 位於第 ${r.pos} 格，獲判 ${medal}！`, rank === 1 ? '🥇' : '🥈', 'finish');

        if (rank === 1) {
          const mm = remaining.find(x => x.finishedRank === null && this.getEffectivePower(x) === 'mastermind' && x.mastermindTarget === r.key);
          if (mm && this.state.finishOrder.length < 2) {
            mm.finishedRank = 2;
            this.state.finishOrder.push(mm.key);
            this.getPlayer(mm.playerId).stats.powers++;
            this.addLog(`🧠 幕後黑手 (${this.labelOf(mm)}) 神準猜中冠軍，直接拿下 🥈 第 2 名！`, '🧠', 'finish');
          }
        }
      }

      this.concludeRace({ timedOut: true });
    }

    concludeRace(opts = {}) {
      const raceCfg = window.MA_RACES[this.state.raceIndex];
      const firstKey = this.state.finishOrder[0] || null;
      const secondKey = this.state.finishOrder[1] || null;
      const r1 = firstKey ? this.getRacer(firstKey) : null;
      const r2 = secondKey ? this.getRacer(secondKey) : null;

      if (r1) {
        const p1 = this.getPlayer(r1.playerId);
        p1.score += raceCfg.gold;
        p1.goldCount += 1;
        if (!this.state.pastWinners.includes(r1.racerId)) {
          this.state.pastWinners.push(r1.racerId);
        }
      }
      if (r2) {
        const p2 = this.getPlayer(r2.playerId);
        p2.score += raceCfg.silver;
        p2.silverCount += 1;
      }

      // Team Sweep Bonus (+2 team bonus if 1st & 2nd belong to same team!)
      let sweepTeamId = null;
      if (this.state.teamMode !== 'free' && this.state.sweepBonus && r1 && r2) {
        const p1 = this.getPlayer(r1.playerId);
        const p2 = this.getPlayer(r2.playerId);
        if (p1 && p2 && p1.teamId && p1.teamId === p2.teamId && this.state.teams[p1.teamId]) {
          sweepTeamId = p1.teamId;
          this.state.teams[sweepTeamId].bonusPts += 2;
          const t = this.state.teams[sweepTeamId];
          this.addLog(`🔥 ${t.badge} ${t.name} 完美包辦金銀牌！獲得 +2 團隊紅利分！`, '🔥', 'finish');
        }
      }

      this.state.raceSummary = {
        raceNum: raceCfg.raceNum,
        trackId: this.state.trackId,
        firstKey,
        secondKey,
        firstPlayerId: r1 ? r1.playerId : null,
        secondPlayerId: r2 ? r2.playerId : null,
        goldPts: raceCfg.gold,
        silverPts: raceCfg.silver,
        sweepTeamId,
        timedOut: !!opts.timedOut
      };

      // Next race starter = player of farthest behind or first eliminated racer
      let nextStarterPid = null;
      if (this.state.eliminatedOrder.length > 0) {
        const er = this.getRacer(this.state.eliminatedOrder[0]);
        if (er) nextStarterPid = er.playerId;
      }
      if (!nextStarterPid) {
        const unfinished = this.state.racers.filter(r => r.finishedRank === null && !r.eliminated);
        if (unfinished.length > 0) {
          unfinished.sort((a, b) => a.pos - b.pos);
          nextStarterPid = unfinished[0].playerId;
        }
      }
      const basePids = this.state.players.map(p => p.id);
      if (nextStarterPid) {
        const idx = basePids.indexOf(nextStarterPid);
        this.state.nextRacePlayerOrder = idx > 0 ? basePids.slice(idx).concat(basePids.slice(0, idx)) : basePids;
      }

      this.state.phase = 'RACE_OVER';
      this.addLog(`🏆 第 ${raceCfg.raceNum} 場比賽結束！`, '🏆', 'finish');
    }

    computeMvpAwards() {
      const ps = this.state.players;
      const awards = [];

      const pickTop = (fn) => {
        let best = null;
        let max = 0;
        ps.forEach(p => {
          const v = fn(p);
          if (v > max) { max = v; best = p; }
        });
        return best && max > 0 ? { player: best, value: max } : null;
      };

      // Boss Mode MVP awards
      if (this.isBossMode() && this.state.bossState) {
        const challengers = ps.filter(p => p.id !== this.state.bossPlayerId);
        const bossP = this.getPlayer(this.state.bossPlayerId);
        const topSlayer = challengers.slice().sort((a, b) => b.stats.lapsCompleted - a.stats.lapsCompleted)[0];
        if (topSlayer && topSlayer.stats.lapsCompleted > 0) {
          awards.push({ icon: '⚔️', title: '屠龍 MVP', winner: topSlayer.name, detail: `個人貢獻 ${topSlayer.stats.lapsCompleted} 圈` });
        }
        const tank = challengers.slice().sort((a, b) => b.stats.bossHitsTaken - a.stats.bossHitsTaken)[0];
        if (tank && tank.stats.bossHitsTaken > 0) {
          awards.push({ icon: '🛡️', title: '最強扛傷王', winner: tank.name, detail: `硬扛魔王技能 ${tank.stats.bossHitsTaken} 次` });
        }
        if (bossP) {
          awards.push({
            icon: '👹',
            title: this.state.bossState.winner === 'boss' ? '不敗大魔王' : '悲情大魔王',
            winner: bossP.name,
            detail: `共跑 ${this.state.bossState.bossLaps} 圈・放招 ${bossP.stats.powers} 次`
          });
        }
      } else if (this.state.teamMode !== 'free') {
        const tids = this.getActiveTeamIds();
        const teamStats = tids.map(tid => {
          const members = ps.filter(p => p.teamId === tid);
          const total = members.reduce((s, p) => s + p.score, 0) + (this.state.teams[tid]?.bonusPts || 0);
          return { tid, team: this.state.teams[tid], members, total };
        }).sort((a, b) => b.total - a.total);
        if (teamStats[0] && teamStats[0].members.length > 0) {
          awards.push({
            icon: '🤝',
            title: '最強黃金拍檔',
            winner: teamStats[0].members.map(m => m.name).join(' & '),
            detail: `${teamStats[0].team.badge} ${teamStats[0].team.name} 狂拿 ${teamStats[0].total} 分`
          });
        }
        const mole = pickTop(p => p.stats.trips + p.stats.ones + p.stats.eliminated * 2);
        if (mole) {
          awards.push({
            icon: '💣',
            title: '隊內臥底獎',
            winner: mole.player.name,
            detail: `跌倒 ${mole.player.stats.trips} 次 / 擲出 ${mole.player.stats.ones} 個 1`
          });
        }
      }

      const tripKing = pickTop(p => p.stats.trips);
      if (tripKing) awards.push({ icon: '🍌', title: '跌倒王', winner: tripKing.player.name, detail: `全場跌倒 ${tripKing.value} 次` });

      const lucky6 = pickTop(p => p.stats.sixes);
      if (lucky6) awards.push({ icon: '🎲', title: '歐皇附體', winner: lucky6.player.name, detail: `擲出 ${lucky6.value} 次 6 點` });

      const unlucky1 = pickTop(p => p.stats.ones);
      if (unlucky1) awards.push({ icon: '😭', title: '非洲酋長', winner: unlucky1.player.name, detail: `擲出 ${unlucky1.value} 次 1 點` });

      const chaosKing = pickTop(p => p.stats.powers);
      if (chaosKing) awards.push({ icon: '⚡', title: '搞事之王', winner: chaosKing.player.name, detail: `發動能力 ${chaosKing.value} 次` });

      const eaten = pickTop(p => p.stats.eliminated);
      if (eaten) awards.push({ icon: '💀', title: '最慘苦主', winner: eaten.player.name, detail: `慘遭淘汰 ${eaten.value} 次` });

      const runner = pickTop(p => p.stats.stepsMoved);
      if (runner) awards.push({ icon: '🏃', title: '鐵人跑者', winner: runner.player.name, detail: `累計狂奔 ${runner.value} 格` });

      return awards.slice(0, 4);
    }

    doNextRace() {
      if (this.state.phase !== 'RACE_OVER') return;
      if (this.state.raceIndex + 1 >= this.state.totalRaces) {
        this.state.phase = 'GAME_OVER';
        this.state.mvpAwards = this.computeMvpAwards();
        if (this.state.teamMode !== 'free') {
          const tids = this.getActiveTeamIds();
          const ranked = tids.map(tid => {
            const members = this.state.players.filter(p => p.teamId === tid);
            const score = members.reduce((s, p) => s + p.score, 0) + (this.state.teams[tid]?.bonusPts || 0);
            return { team: this.state.teams[tid], score };
          }).sort((a, b) => b.score - a.score);
          if (ranked[0]) {
            this.addLog(`👑 冠軍隊伍：${ranked[0].team.badge} ${ranked[0].team.name}（${ranked[0].score} 分）！`, '👑', 'finish');
          }
        } else {
          const sorted = this.state.players.slice().sort((a, b) => b.score - a.score);
          this.addLog(`👑 全場總冠軍：${sorted[0].name}（${sorted[0].score} 分）！`, '👑', 'finish');
        }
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
      this.state.bossState = null;
      this.state.mvpAwards = null;
      this.state.logs = [];
      this.state.recentEvents = [];
      this.emit();
    }

    getStateForPlayer(viewerId) {
      const copy = JSON.parse(JSON.stringify(this.state));
      if (copy.phase === 'SELECT_RACER') {
        const viewer = copy.players.find(p => p.id === viewerId);
        const viewerTeam = (copy.teamMode !== 'free' && viewer) ? viewer.teamId : null;
        const masked = {};
        for (const pid of Object.keys(copy.selections)) {
          const arr = copy.selections[pid] || [];
          const p = copy.players.find(x => x.id === pid);
          const sameTeam = !!(viewerTeam && p && p.teamId === viewerTeam);
          masked[pid] = (pid === viewerId || sameTeam) ? arr : arr.map(() => 'LOCKED');
        }
        copy.selections = masked;
      }
      return copy;
    }

    // --- AI BOT CONTROLLER ---
    runAIDraftPick(pid) {
      const d = this.state.draft;
      if (!d || d.pool.length === 0) return;
      const tierScore = { S: 4, A: 3, B: 2, C: 1 };
      const sorted = d.pool.slice().sort((a, b) => {
        return (tierScore[window.MA_RACER_MAP[b].tier] || 1) - (tierScore[window.MA_RACER_MAP[a].tier] || 1) + (Math.random() - 0.5);
      });
      this.doDraftPick(pid, sorted[0]);
    }

    scheduleAI() {
      if (this.aiTimer) {
        clearTimeout(this.aiTimer);
        this.aiTimer = null;
      }
      const st = this.state;

      if (st.phase === 'DRAFT') {
        const pid = st.draft.order[st.draft.pickIndex];
        const p = this.getPlayer(pid);
        if (this.isPlayerBotControlled(p)) {
          this.aiTimer = setTimeout(() => this.runAIDraftPick(pid), 600);
        }
      } else if (st.phase === 'SELECT_RACER') {
        const pendingAI = st.players.find(p => {
          if (this.isBossMode() && p.id === st.bossPlayerId) return false;
          return this.isPlayerBotControlled(p) && (st.selections[p.id] || []).length < st.racersPerPlayer;
        });
        if (pendingAI) {
          this.aiTimer = setTimeout(() => {
            const picked = st.selections[pendingAI.id] || [];
            const avail = pendingAI.hand.filter(id => !pendingAI.used.includes(id) && !picked.includes(id));
            if (avail.length > 0) {
              const pick = avail[Math.floor(Math.random() * avail.length)];
              this.doSelectRacer(pendingAI.id, pick);
            }
          }, 450);
        }
      } else if (st.phase === 'BEFORE_RACE') {
        const item = st.beforeRaceQueue[0];
        if (item) {
          const p = this.getPlayer(item.playerId);
          if (this.isPlayerBotControlled(p)) {
            this.aiTimer = setTimeout(() => {
              const choice = item.options[Math.floor(Math.random() * item.options.length)];
              this.doBeforeRaceChoice(item.playerId, choice);
            }, 550);
          }
        }
      } else if (st.phase === 'RACE') {
        const r = this.getCurrentRacer();
        if (r && this.isPlayerBotControlled(this.getPlayer(r.playerId))) {
          this.aiTimer = setTimeout(() => this.runAITurnStep(r.key), 850);
        }
      }
    }

    runAITurnStep(racerKey) {
      if (this.state.phase !== 'RACE' || this.getCurrentRacerKey() !== racerKey) return;
      const racer = this.getRacer(racerKey);
      const pid = racer.playerId;

      // AI BOSS DECISION
      if (racer.isBoss && this.state.bossState) {
        const bs = this.state.bossState;
        if (this.state.turnStage === 'BEFORE_MAIN') {
          if (bs.ultCharge >= bs.ultMax) {
            this.doBossSkill(pid, 'ult');
            return;
          }
          if (bs.activeCd === 0) {
            this.doBossSkill(pid, 'active');
            return;
          }
          this.doSkipBeforeMain(pid);
          return;
        }
        if (this.state.turnStage === 'CHOOSE_MAIN') {
          if (racer.tripped) { this.doStandUp(pid); return; }
          this.doRollDice(pid);
          return;
        }
        if (this.state.turnStage === 'AFTER_ROLL') {
          this.doAfterRollDecision(pid, 'KEEP');
          return;
        }
        return;
      }

      const power = this.getEffectivePower(racer);

      if (this.state.turnStage === 'BEFORE_MAIN') {
        const others = this.getActiveRacers().filter(o => o.key !== racerKey);
        if (power === 'hypnotist') {
          const leader = others.slice().sort((a, b) => b.pos - a.pos)[0];
          if (leader && leader.pos > racer.pos) {
            this.doBeforeMainPower(pid, { targetId: leader.key });
            return;
          }
        } else if (power === 'third_wheel') {
          const spaces = this.getTwoRacerSpaces(racerKey).filter(s => s > racer.pos);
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
            this.doBeforeMainPower(pid, { targetId: foe.key });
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
        if (racer.tripped) { this.doStandUp(pid); return; }
        if (power === 'legs') { this.doMainAlt(pid, {}); return; }
        if (power === 'flip_flop') {
          const leader = this.getActiveRacers().filter(o => o.key !== racerKey).sort((a, b) => b.pos - a.pos)[0];
          if (leader && leader.pos >= racer.pos + 5) {
            this.doMainAlt(pid, { targetId: leader.key });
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
