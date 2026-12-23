// 搞怪運動會 Magical Athlete — UI & Multiplayer Controller v2
// All 10 Party UI/UX upgrades: Sticky Thumb Bar + Vibrate, Step Hop & Comic Banners,
// Host AI Takeover/Anti-Stall & Auto-Reconnect, Floating Party Emotes, TV Mode,
// Category Tags + Two-Step Confirm, Tap-to-Inspect Tokens/Spaces, MVP Awards + PNG Card,
// Custom Track Presets + 2P Double-Racer Mode, Connection Latency Pill + Fullscreen!

(function () {
  const $ = (sel) => document.querySelector(sel);
  const appEl = $('#app');
  const modalRoot = $('#modal-root');
  const toastRoot = $('#toast-root');
  const thumbBar = $('#thumb-bar');
  const emoteDock = $('#emote-dock');
  const emoteLayer = $('#emote-layer');
  const comicLayer = $('#comic-banner-layer');
  const btnShowQr = $('#btn-show-qr');
  const btnTvMode = $('#btn-tv-mode');
  const connBadge = $('#conn-badge');
  const connDot = $('#conn-dot');
  const connText = $('#conn-text');

  const urlParams = new URLSearchParams(window.location.search);
  const inviteRoomCode = (urlParams.get('room') || '').trim().toUpperCase();
  const inviteBrokerIdx = parseInt(urlParams.get('b') || '0', 10) || 0;

  let engine = null;
  let net = null;
  let viewState = null;
  let mode = 'home'; // 'home' | 'local' | 'host' | 'client'
  let myPlayerId = null;
  let localHumanIds = new Set();

  // UX state
  let previewRacerId = null;
  let tvMode = false;
  let emoteTrayOpen = false;
  let lastDiceTs = 0;
  let lastSeenEventSeq = 0;
  let lastNotifiedTurnKey = null;
  let hoppedRacerKeys = new Set();
  let shouldShakeBoard = false;

  let savedName = localStorage.getItem('ma_name') || '';
  let savedColor = localStorage.getItem('ma_color') || window.MA_AVATAR_COLORS[0];

  // --- TOAST ---
  let toastTimer = null;
  function showToast(msg) {
    toastRoot.textContent = msg;
    toastRoot.classList.remove('hidden');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toastRoot.classList.add('hidden'), 2600);
  }

  // --- MODAL ---
  function openModal(title, bodyHtml) {
    modalRoot.innerHTML = `
      <div class="modal-card">
        <div class="modal-head">
          <h3 style="margin:0;font-weight:900;">${title}</h3>
          <button class="icon-btn" id="btn-close-modal">✕ 關閉</button>
        </div>
        <div>${bodyHtml}</div>
      </div>
    `;
    modalRoot.classList.remove('hidden');
    $('#btn-close-modal').onclick = closeModal;
    modalRoot.onclick = (e) => { if (e.target === modalRoot) closeModal(); };
  }

  function closeModal() {
    modalRoot.classList.add('hidden');
    modalRoot.innerHTML = '';
  }

  // --- CONNECTION PILL (#10) ---
  function updateConnBadge({ state, latencyMs, brokerName }) {
    if (mode === 'home' || mode === 'local') {
      connBadge.classList.add('hidden');
      return;
    }
    connBadge.classList.remove('hidden');
    connDot.className = 'conn-dot ' + state;
    if (state === 'online') {
      connText.textContent = latencyMs ? `${latencyMs}ms` : (brokerName || '已連線');
    } else if (state === 'reconnecting') {
      connText.textContent = '重連中...';
    } else {
      connText.textContent = '離線';
    }
  }

  // --- FLOATING EMOTES (#4) ---
  const EMOTE_LIST = ['😂', '🍌', '💀', '🔥', '😱', '👏'];

  let lastTrailMap = new Map();

  function getActiveTeamIdsFromState(st) {
    if (!st || st.teamMode === 'free') return [];
    return st.teamMode === '2v2v2' ? ['A', 'B', 'C'] : ['A', 'B'];
  }

  function getTeamStandings(st) {
    const tids = getActiveTeamIdsFromState(st);
    return tids.map(tid => {
      const team = st.teams[tid];
      const members = st.players.filter(p => p.teamId === tid);
      const memberScore = members.reduce((s, p) => s + p.score, 0);
      const bonus = team ? (team.bonusPts || 0) : 0;
      return { tid, team, members, total: memberScore + bonus, bonus };
    }).sort((a, b) => b.total - a.total);
  }

  function renderBossHudHtml(st) {
    if (!st || st.teamMode !== 'boss' || !st.bossState) return '';
    const bs = st.bossState;
    const bossDef = window.MA_BOSSES[bs.preset] || window.MA_BOSSES.elephant;
    const bossPlayer = st.players.find(p => p.id === st.bossPlayerId);
    const teamPct = Math.min(100, Math.round((bs.teamLaps / bs.teamTargetLaps) * 100));
    const bossPct = Math.min(100, Math.round((bs.bossLaps / bs.bossTargetLaps) * 100));
    const activeReady = bs.activeCd === 0;
    const ultReady = bs.ultCharge >= bs.ultMax;

    return `
      <div class="boss-hud">
        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px;flex-wrap:wrap;gap:6px;">
          <div style="font-weight:900;font-size:0.96rem;">
            👹 BOSS 戰：${bossDef.emoji} ${bossDef.name} (${escapeHtml(bossPlayer ? bossPlayer.name : 'BOSS')})
          </div>
          ${bs.enraged ? '<span class="enrage-pill">🔥 Phase 2 魔王狂暴中！</span>' : '<span style="font-size:0.74rem;color:#FFD600;font-weight:800;">目標：聯軍 12 圈 vs BOSS 4 圈</span>'}
        </div>
        <div class="boss-bars">
          <div class="boss-bar-box">
            <div class="boss-bar-label">
              <span>👥 挑戰者聯軍</span>
              <span style="color:#00E676;">${bs.teamLaps} / ${bs.teamTargetLaps} 圈</span>
            </div>
            <div class="boss-progress-bg"><div class="boss-progress-fill-team" style="width:${teamPct}%;"></div></div>
          </div>
          <div class="boss-bar-box">
            <div class="boss-bar-label">
              <span>${bossDef.emoji} 大魔王</span>
              <span style="color:#FF80AB;">${bs.bossLaps} / ${bs.bossTargetLaps} 圈</span>
            </div>
            <div class="boss-progress-bg"><div class="boss-progress-fill-boss" style="width:${bossPct}%;"></div></div>
          </div>
        </div>
        <div class="boss-skill-strip">
          <span class="boss-skill-chip">${bossDef.skills[0].icon} ${bossDef.skills[0].name}(常駐)</span>
          <span class="boss-skill-chip ${activeReady ? 'ready' : ''}">${bossDef.skills[1].icon} ${bossDef.skills[1].name}${activeReady ? '(就緒!)' : `(CD:${bs.activeCd})`}</span>
          <span class="boss-skill-chip ${ultReady ? 'ready' : ''}">${bossDef.skills[2].icon} ${bossDef.skills[2].name}(怒氣 ${bs.ultCharge}/${bs.ultMax})</span>
        </div>
      </div>
    `;
  }

  function renderTeamVsBarHtml(st) {
    if (!st || st.teamMode === 'free') return '';
    if (st.teamMode === 'boss') return renderBossHudHtml(st);
    const standings = getTeamStandings(st);
    return `
      <div class="team-vs-bar">
        ${standings.map(s => `
          <div class="team-vs-card" style="background:${s.team.soft};border-color:${s.team.color};">
            <div class="team-vs-top">
              <span>${s.team.badge} ${escapeHtml(s.team.name)}</span>
              <span class="team-vs-score" style="color:${s.team.color};">${s.total}分</span>
            </div>
            <div style="font-size:0.74rem;font-weight:700;color:#444;">
              ${s.members.map(m => `${escapeHtml(m.name)}(${m.score})`).join(' · ')}
              ${s.bonus > 0 ? ` <span style="color:var(--red);">🔥+${s.bonus}</span>` : ''}
            </div>
          </div>
        `).join('')}
      </div>
    `;
  }

  function renderEmoteDock() {
    if (mode === 'home' || !viewState) {
      emoteDock.classList.add('hidden');
      return;
    }
    const me = viewState.players.find(p => p.id === myPlayerId);
    const isBossUser = viewState.teamMode === 'boss' && me && me.id === viewState.bossPlayerId;
    const inTeam = viewState.teamMode !== 'free' && me && me.teamId && !isBossUser;
    const emotesToShow = isBossUser ? window.MA_BOSS_TAUNTS : EMOTE_LIST;

    emoteDock.classList.remove('hidden');
    emoteDock.innerHTML = `
      ${emoteTrayOpen ? `
        <div class="emote-tray">
          ${emotesToShow.map(em => `<button class="emote-btn" data-send-emote="${em}">${em}</button>`).join('')}
        </div>
        ${inTeam ? `
          <div class="emote-tray" style="flex-wrap:wrap;max-width:260px;border-radius:14px;justify-content:center;">
            <div style="width:100%;font-size:0.68rem;font-weight:900;text-align:center;color:var(--blue);">📡 隊內私密暗號（僅隊友可見）</div>
            ${window.MA_TEAM_SIGNALS.map(sig => `<button class="btn btn-sm" style="padding:3px 7px;font-size:0.72rem;" data-team-sig="${escapeHtml(sig)}">${sig}</button>`).join('')}
          </div>
        ` : ''}
      ` : ''}
      <button class="btn btn-yellow btn-sm" id="btn-toggle-emote" style="border-radius:999px;padding:7px 12px;">
        ${emoteTrayOpen ? '✕' : (isBossUser ? '👹 魔王嘲諷' : (inTeam ? '😄 表情/暗號' : '😄 表情'))}
      </button>
    `;
    $('#btn-toggle-emote').onclick = () => {
      emoteTrayOpen = !emoteTrayOpen;
      renderEmoteDock();
    };
    emoteDock.querySelectorAll('[data-send-emote]').forEach(btn => {
      btn.onclick = () => {
        const emoji = btn.dataset.sendEmote;
        const senderName = me ? me.name : (savedName || '玩家');
        if (net && (mode === 'host' || mode === 'client')) {
          net.sendEmote(emoji, senderName);
        } else {
          spawnFloatingEmote({ kind: 'emote', emoji, senderName });
        }
        emoteTrayOpen = false;
        renderEmoteDock();
      };
    });
    emoteDock.querySelectorAll('[data-team-sig]').forEach(btn => {
      btn.onclick = () => {
        const text = btn.dataset.teamSig;
        const senderName = me ? me.name : (savedName || '玩家');
        if (net && (mode === 'host' || mode === 'client')) {
          net.sendTeamSignal(me.teamId, senderName, text);
        } else {
          spawnFloatingEmote({ kind: 'team_signal', teamId: me.teamId, senderName, text });
        }
        emoteTrayOpen = false;
        renderEmoteDock();
      };
    });
  }

  function spawnFloatingEmote(msg) {
    if (msg.kind === 'team_signal') {
      const me = viewState && viewState.players.find(p => p.id === myPlayerId);
      if (!me || me.teamId !== msg.teamId) return; // Private to teammates!
      window.MA_SFX.emote();
      const b = document.createElement('div');
      b.className = 'comic-banner kind-team';
      b.textContent = `📡 [隊友 ${msg.senderName}] ${msg.text}`;
      comicLayer.appendChild(b);
      setTimeout(() => b.remove(), 2400);
      return;
    }
    window.MA_SFX.emote();
    const el = document.createElement('div');
    el.className = 'emote-float';
    el.style.left = (12 + Math.random() * 68) + '%';
    el.innerHTML = `<span style="font-size:1.45rem;">${msg.emoji}</span><span>${escapeHtml(msg.senderName || '')}</span>`;
    emoteLayer.appendChild(el);
    setTimeout(() => el.remove(), 2700);
  }

  // --- COMIC POPUP BANNERS, HOP & TRAIL ANIMATIONS (#1.6, #2) ---
  function processNewEvents(st) {
    hoppedRacerKeys = new Set();
    lastTrailMap = new Map();
    shouldShakeBoard = false;
    if (!st || !Array.isArray(st.recentEvents)) return;

    const fresh = st.recentEvents.filter(ev => ev.seq > lastSeenEventSeq);
    if (fresh.length === 0) return;
    lastSeenEventSeq = fresh[fresh.length - 1].seq;

    if (st.lastDice && st.lastDice.ts !== lastDiceTs) {
      lastDiceTs = st.lastDice.ts;
      window.MA_SFX.dice();
    }

    let bannerDelay = 0;
    fresh.forEach(ev => {
      if (ev.kind === 'move' && ev.racerKey) {
        hoppedRacerKeys.add(ev.racerKey);
        if (typeof ev.fromPos === 'number' && typeof ev.toPos === 'number' && ev.fromPos !== ev.toPos) {
          const pl = st.players.find(p => p.id === ev.playerId);
          const col = pl ? pl.color : '#FFD600';
          const lo = Math.min(ev.fromPos, ev.toPos);
          const hi = Math.max(ev.fromPos, ev.toPos);
          for (let s = lo; s <= hi; s++) {
            if (s > 0) lastTrailMap.set(s, col);
          }
        }
      }
      if (ev.kind === 'trip' || ev.kind === 'eliminate') {
        shouldShakeBoard = true;
        window.MA_SFX.trip();
      } else if (ev.kind === 'finish') {
        window.MA_SFX.win();
      } else if (ev.kind === 'power') {
        window.MA_SFX.power();
      }

      if (ev.kind === 'power' || ev.kind === 'trip' || ev.kind === 'eliminate' || ev.kind === 'finish') {
        const d = bannerDelay;
        bannerDelay += 420;
        setTimeout(() => {
          const b = document.createElement('div');
          b.className = `comic-banner kind-${ev.kind}`;
          b.textContent = ev.text;
          comicLayer.appendChild(b);
          setTimeout(() => b.remove(), 1900);
        }, d);
      }
    });
  }

  // --- YOUR TURN VIBRATION & CHIME (#1) ---
  function checkYourTurnNotification(st) {
    if (!st || tvMode) return;
    let turnKey = null;
    if (st.phase === 'DRAFT' && st.draft) {
      const pid = st.draft.order[st.draft.pickIndex];
      if (canControl(pid)) turnKey = `DRAFT:${st.draft.round}:${st.draft.pickIndex}`;
    } else if (st.phase === 'RACE') {
      const r = getCurrentRacerFromState(st);
      if (r && canControl(r.playerId)) {
        turnKey = `RACE:${st.raceIndex}:${st.version}:${r.key}:${st.turnStage}`;
      }
    }
    if (turnKey && turnKey !== lastNotifiedTurnKey) {
      // Only chime/vibrate on fresh turn start (not on every preview click)
      const baseKey = turnKey.split(':').slice(0, 4).join(':');
      if (baseKey !== lastNotifiedTurnKey) {
        lastNotifiedTurnKey = baseKey;
        window.MA_SFX.yourTurn();
        if (navigator.vibrate) {
          try { navigator.vibrate([70, 35, 70]); } catch (_) {}
        }
      }
    } else if (!turnKey) {
      lastNotifiedTurnKey = null;
    }
  }

  // --- QR CODE HELPER ---
  function renderQRCodeInto(containerEl, url, size = 196) {
    if (!containerEl) return;
    containerEl.innerHTML = '';
    if (typeof QRCode !== 'undefined') {
      new QRCode(containerEl, {
        text: url,
        width: size,
        height: size,
        colorDark: '#1A1A2E',
        colorLight: '#FFFFFF',
        correctLevel: QRCode.CorrectLevel.M
      });
    } else {
      containerEl.innerHTML = `<div style="padding:12px;font-weight:800;">請複製連結：<br><small>${url}</small></div>`;
    }
  }

  function showQRModal() {
    if (!net || !net.roomCode) return;
    const url = net.getJoinUrl();
    openModal('📱 掃描 QR Code 加入房間', `
      <div class="qr-box" style="margin:0;">
        <div class="text-muted">大家用手機相機掃描即可打開網頁秒連加入！</div>
        <div id="modal-qr-wrap" style="background:#fff;padding:12px;border:3px solid #1A1A2E;border-radius:12px;margin:10px 0;"></div>
        <div class="room-code-badge">${net.roomCode}</div>
        <div style="word-break:break-all;font-size:0.76rem;color:#555;margin-bottom:8px;">${url}</div>
        <button class="btn btn-blue btn-sm" id="btn-copy-modal-url">📋 複製邀請連結</button>
      </div>
    `);
    renderQRCodeInto($('#modal-qr-wrap'), url);
    $('#btn-copy-modal-url').onclick = () => copyLink(url);
  }

  function copyLink(url) {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(url).then(() => showToast('✅ 已複製到剪貼簿！')).catch(() => showToast(url));
    } else {
      showToast(url);
    }
  }

  // --- DISPATCH ACTION ---
  function dispatchAction(action, actingPlayerId) {
    window.MA_SFX.click();
    previewRacerId = null;
    const pid = actingPlayerId || myPlayerId;
    if (mode === 'client') {
      net.sendAction(action);
    } else if (engine) {
      engine.handleAction(pid, action);
    }
  }

  // --- NETWORK & ENGINE SETUP ---
  function setupHostEngine() {
    engine = new window.MagicalAthleteEngine((state) => {
      if (mode === 'host' && net) {
        net.broadcastState((pid) => engine.getStateForPlayer(pid));
      }
      viewState = mode === 'local' ? state : engine.getStateForPlayer(myPlayerId);
      processNewEvents(viewState);
      checkYourTurnNotification(viewState);
      render();
    });
  }

  async function startOnlineHost(name, color) {
    saveProfile(name, color);
    net = new window.NetworkManager({
      onClientJoin: ({ id, name: cname, color: ccolor }) => {
        if (!engine) return;
        const ok = engine.addPlayer({ id, name: cname, color: ccolor, isAI: false, isHost: false });
        if (ok) {
          showToast(`🎉 ${cname} 加入了房間！`);
        } else {
          engine.setPlayerConnection(id, true);
          net.broadcastState((pid) => engine.getStateForPlayer(pid));
          showToast(`🔄 ${cname} 已重新連線！`);
        }
      },
      onClientLeave: (id) => { if (engine) engine.setPlayerConnection(id, false); },
      onClientAction: (id, action) => { if (engine) engine.handleAction(id, action); },
      onEmote: (em) => spawnFloatingEmote(em),
      onConnState: (cs) => updateConnBadge(cs),
      onStatus: (msg) => showToast(msg),
      onError: (msg) => showToast(msg)
    });

    try {
      showToast('正在建立多人房間...');
      const code = await net.createHostRoom();
      mode = 'host';
      myPlayerId = net.myId;
      lastSeenEventSeq = 0;
      setupHostEngine();
      net.lastGetStateFn = (pid) => engine.getStateForPlayer(pid);
      engine.state.mode = 'online';
      engine.state.roomCode = code;
      engine.addPlayer({ id: myPlayerId, name, color, isAI: false, isHost: true });
      btnShowQr.classList.remove('hidden');
      btnTvMode.classList.remove('hidden');
    } catch (err) {
      showToast('❌ ' + err.message);
      net.destroy();
      net = null;
    }
  }

  async function joinOnlineRoom(roomCode, name, color, brokerIdx = 0) {
    saveProfile(name, color);
    net = new window.NetworkManager({
      onState: (state) => {
        viewState = state;
        processNewEvents(viewState);
        checkYourTurnNotification(viewState);
        render();
      },
      onEmote: (em) => spawnFloatingEmote(em),
      onConnState: (cs) => updateConnBadge(cs),
      onStatus: (msg) => showToast(msg),
      onError: (msg) => showToast(msg)
    });

    try {
      mode = 'client';
      myPlayerId = net.myId;
      lastSeenEventSeq = 0;
      showToast(`正在連線至房間 ${roomCode}...`);
      await net.joinRoom(roomCode, name, color, brokerIdx);
      btnShowQr.classList.remove('hidden');
      btnTvMode.classList.add('hidden');
      render();
    } catch (err) {
      mode = 'home';
      showToast('❌ ' + err.message);
      net.destroy();
      net = null;
      render();
    }
  }

  function startLocalGame(name, color) {
    saveProfile(name, color);
    if (net) { net.destroy(); net = null; }
    mode = 'local';
    myPlayerId = 'local_p1';
    localHumanIds = new Set([myPlayerId]);
    lastSeenEventSeq = 0;
    btnShowQr.classList.add('hidden');
    btnTvMode.classList.remove('hidden');
    connBadge.classList.add('hidden');
    setupHostEngine();
    engine.state.mode = 'local';
    engine.addPlayer({ id: myPlayerId, name, color, isAI: false, isHost: true });
    engine.addBot();
    engine.addBot();
    engine.addBot();
  }

  function saveProfile(name, color) {
    savedName = name.trim() || '魔法選手';
    savedColor = color || window.MA_AVATAR_COLORS[0];
    localStorage.setItem('ma_name', savedName);
    localStorage.setItem('ma_color', savedColor);
  }

  function goHome() {
    if (engine && engine.aiTimer) clearTimeout(engine.aiTimer);
    if (net) { net.destroy(); net = null; }
    engine = null;
    viewState = null;
    mode = 'home';
    tvMode = false;
    previewRacerId = null;
    document.body.classList.remove('tv-mode', 'has-thumb-bar');
    btnShowQr.classList.add('hidden');
    btnTvMode.classList.add('hidden');
    connBadge.classList.add('hidden');
    thumbBar.classList.add('hidden');
    emoteDock.classList.add('hidden');
    render();
  }

  // --- HELPERS ---
  function canControl(playerId) {
    if (!viewState || tvMode) return false;
    const p = viewState.players.find(x => x.id === playerId);
    if (!p || p.isAI || p.aiTakeover) return false;
    if (mode === 'local') return true;
    return playerId === myPlayerId;
  }

  function isHostUser() {
    return mode === 'host' || mode === 'local';
  }

  function getCurrentRacerFromState(st) {
    if (!st || !st.turnOrder || !st.racers) return null;
    const key = st.turnOrder[st.currentTurnIdx];
    return st.racers.find(r => r.key === key) || null;
  }

  function setThumbBar(html) {
    if (!html || tvMode) {
      thumbBar.classList.add('hidden');
      thumbBar.innerHTML = '';
      document.body.classList.remove('has-thumb-bar');
      return;
    }
    thumbBar.innerHTML = `<div class="thumb-bar-inner">${html}</div>`;
    thumbBar.classList.remove('hidden');
    document.body.classList.add('has-thumb-bar');
  }

  // --- HOST ANTI-STALL / AI TAKEOVER MODAL (#3) ---
  function openHostControlModal() {
    if (!isHostUser() || !viewState) return;
    const st = viewState;
    const rows = st.players.filter(p => !p.isAI).map(p => `
      <div class="player-row">
        <div class="player-left">
          <span class="avatar-circle" style="background:${p.color};">${escapeHtml(p.name[0])}</span>
          <span>${escapeHtml(p.name)}</span>
          ${p.aiTakeover ? '<span class="badge badge-ai">🤖 AI代打中</span>' : ''}
        </div>
        <button class="btn btn-sm ${p.aiTakeover ? 'btn-green' : 'btn-orange'}" data-toggle-ai="${p.id}">
          ${p.aiTakeover ? '👤 恢復手動' : '🤖 轉AI代打'}
        </button>
      </div>
    `).join('');

    openModal('⚙️ 房主防卡關管理', `
      <p class="text-muted" style="margin-top:0;">如果有朋友斷線或暫離，可以幫佢代操作或者暫時交俾 AI 代打：</p>
      <button class="btn btn-red btn-lg" id="btn-force-advance">⏭️ 幫當前等待嘅玩家代操作 / 代擲骰</button>
      <div class="player-list mt-3">${rows}</div>
    `);

    $('#btn-force-advance').onclick = () => {
      engine.forceAdvanceCurrent();
      closeModal();
      showToast('⏭️ 已代為執行當前步驟！');
    };
    modalRoot.querySelectorAll('[data-toggle-ai]').forEach(btn => {
      btn.onclick = () => {
        engine.togglePlayerAI(btn.dataset.toggleAi);
        openHostControlModal();
      };
    });
  }

  // --- INSPECT TOKEN / SPACE MODALS (#7) ---
  function openInspectRacerModal(racerKey) {
    const st = viewState;
    const r = st.racers.find(x => x.key === racerKey);
    if (!r) return;
    const p = st.players.find(x => x.id === r.playerId);

    if (r.isBoss && st.bossState) {
      const b = window.MA_BOSSES[st.bossState.preset] || window.MA_BOSSES.elephant;
      openModal(`👹 ${b.emoji} ${b.name} (${escapeHtml(p.name)})`, `
        <p style="font-weight:800;margin-top:0;color:#7B1FA2;">${b.tagline}</p>
        <div style="display:flex;flex-direction:column;gap:8px;font-weight:700;">
          ${b.skills.map(sk => `
            <div style="padding:8px 10px;border:2px solid var(--ink);border-radius:10px;background:#F3E5F5;">
              <div><b>${sk.icon} ${sk.name}</b></div>
              <div style="font-size:0.84rem;color:#333;">${sk.desc}</div>
            </div>
          `).join('')}
        </div>
      `);
      return;
    }

    const def = window.MA_RACER_MAP[r.racerId];
    const effId = getClientEffectivePower(st, r);
    const effDef = window.MA_RACER_MAP[effId];
    const cat = window.MA_CATEGORIES[def.cat];

    let extra = '';
    if (effId !== r.racerId) {
      extra += `<p><b>🔄 目前生效能力：</b>${effDef.emoji} ${effDef.name} — ${effDef.desc}</p>`;
    }
    if (r.mastermindTarget) {
      const tr = st.racers.find(x => x.key === r.mastermindTarget);
      if (tr) {
        const tp = st.players.find(x => x.id === tr.playerId);
        const td = getRacerDisplay(st, tr);
        extra += `<p><b>🧠 預測冠軍：</b>${td.emoji} ${escapeHtml(tp.name)} (${td.name})</p>`;
      }
    }

    openModal(`${def.emoji} ${def.name} (${def.en})`, `
      <div style="display:flex;gap:8px;align-items:center;margin-bottom:10px;flex-wrap:wrap;">
        <span class="avatar-circle" style="background:${p.color};">${escapeHtml(p.name[0])}</span>
        <b>${escapeHtml(p.name)}</b>
        <span class="badge badge-tier-${def.tier}">Tier ${def.tier}</span>
        ${cat ? `<span class="cat-badge">${cat.label}</span>` : ''}
        <span class="badge">${r.tripped ? '💫 絆倒中' : `第 ${r.pos} 格`}</span>
      </div>
      <div style="font-weight:700;line-height:1.6;">
        <p style="margin-top:0;"><b>原生能力：</b>${def.desc}</p>
        ${extra}
      </div>
    `);
  }

  function openInspectSpaceModal(spaceNum) {
    const track = window.MA_TRACKS[viewState.trackId];
    const sp = track.spaces[spaceNum];
    if (spaceNum === 30) {
      openModal('🏁 第 30 格 — 終點線', viewState.teamMode === 'boss'
        ? '<p style="font-weight:700;">BOSS 戰規則：衝過第 30 格即完成 1 圈並傳送回起點繼續跑！挑戰者聯軍合計滿 12 圈勝，BOSS 滿 4 圈勝！</p>'
        : '<p style="font-weight:700;">第 1 名衝線獲得金牌獎盃，第 2 名衝線獲得銀牌並立刻結束本場比賽！（若有死板鬼在場，其他選手必須剛好停在第 30 格）</p>');
    } else if (sp) {
      openModal(`${sp.icon} 第 ${spaceNum} 格 — ${sp.label}`, `<p style="font-weight:700;">${sp.info}</p>`);
    } else if (spaceNum === 20) {
      openModal('🎈 第 20 格 — 第 2 個彎道', '<p style="font-weight:700;">飛船 (Blimp) 的分界點！到達第 20 格前主要移動 +3，到達/超過第 20 格後主要移動 -1。</p>');
    }
  }

  // --- RENDER DISPATCHER ---
  function render() {
    document.body.classList.toggle('boss-enraged', !!(viewState && viewState.bossState && viewState.bossState.enraged));
    renderEmoteDock();
    if (mode === 'home' || !viewState) {
      setThumbBar('');
      renderHome();
      return;
    }
    switch (viewState.phase) {
      case 'LOBBY': setThumbBar(''); renderLobby(); break;
      case 'DRAFT': renderDraft(); break;
      case 'SELECT_RACER': renderSelectRacer(); break;
      case 'BEFORE_RACE': renderBeforeRace(); break;
      case 'RACE': renderRace(); break;
      case 'RACE_OVER': setThumbBar(''); renderRaceOver(); break;
      case 'GAME_OVER': setThumbBar(''); renderGameOver(); break;
    }
  }

  // =========================================================
  // 1. HOME SCREEN (with Auto-Reconnect Banner #3)
  // =========================================================
  function renderHome() {
    const colorDotsHtml = window.MA_AVATAR_COLORS.map(c => `
      <div class="color-dot ${c === savedColor ? 'selected' : ''}" data-color="${c}" style="background:${c};"></div>
    `).join('');

    if (inviteRoomCode && mode === 'home') {
      appEl.innerHTML = `
        <div class="hero">
          <div class="hero-emojis">🍌🐘🐰🚀👄</div>
          <h1>搞怪運動會</h1>
          <p>你正受邀加入多人房間！</p>
        </div>
        <div class="panel">
          <div class="panel-title">📱 加入房間：<span class="room-code-badge" style="font-size:1.25rem;padding:2px 12px;">${inviteRoomCode}</span></div>
          <label style="font-weight:800;font-size:0.9rem;">輸入你的暱稱</label>
          <input class="input mt-2" id="inp-name" placeholder="例如：阿明、跑得快" value="${escapeHtml(savedName)}" maxlength="12" />
          <div class="mt-3" style="font-weight:800;font-size:0.9rem;">選擇代表顏色</div>
          <div class="color-dots" id="color-picker">${colorDotsHtml}</div>
          <button class="btn btn-green btn-lg mt-3" id="btn-direct-join">🚀 立即加入房間</button>
          <button class="btn btn-sm mt-3" id="btn-cancel-invite" style="width:100%;">返回主選單</button>
        </div>
      `;
      bindProfilePickers();
      $('#btn-direct-join').onclick = () => {
        const name = $('#inp-name').value.trim() || '挑戰者';
        joinOnlineRoom(inviteRoomCode, name, savedColor, inviteBrokerIdx);
      };
      $('#btn-cancel-invite').onclick = () => {
        window.history.replaceState({}, '', window.location.pathname);
        window.location.reload();
      };
      return;
    }

    const lastSession = window.NetworkManager.loadSession();
    const reconnectHtml = lastSession ? `
      <div class="reconnect-banner">
        <div>
          <div style="font-weight:900;">🔄 偵測到剛才的房間：${escapeHtml(lastSession.roomCode)}</div>
          <div class="text-muted">以「${escapeHtml(lastSession.name)}」一鍵斷線重連</div>
        </div>
        <div style="display:flex;gap:6px;">
          <button class="btn btn-blue btn-sm" id="btn-rejoin-last">🚀 重返房間</button>
          <button class="btn btn-sm" id="btn-clear-session">✕</button>
        </div>
      </div>
    ` : '';

    appEl.innerHTML = `
      <div class="hero">
        <div class="hero-emojis">🍌🎩🐰🚀👶👄</div>
        <h1>搞怪運動會</h1>
        <p>MAGICAL ATHLETE — 36 位奇葩選手 × 手機掃 QR Code 多人即時聯機</p>
      </div>

      ${reconnectHtml}

      <div class="panel">
        <div class="panel-title">👤 你的選手檔案</div>
        <input class="input" id="inp-name" placeholder="輸入你的暱稱（例如：阿明）" value="${escapeHtml(savedName)}" maxlength="12" />
        <div class="color-dots" id="color-picker">${colorDotsHtml}</div>
      </div>

      <div class="mode-grid">
        <div class="panel" style="margin-bottom:0;background:var(--yellow-soft);">
          <div class="panel-title">📱 多人聯機（QR Code）</div>
          <p class="text-muted" style="margin:0 0 12px;">
            房主建立房間生成 QR Code，朋友用手機掃描開 HTML 即時同步一齊玩！支援 2–6 人及電視大螢幕模式。
          </p>
          <button class="btn btn-red btn-lg" id="btn-create-room">✨ 建立房間（生成 QR Code）</button>
          <div style="display:flex;gap:8px;margin-top:10px;">
            <input class="input" id="inp-room-code" placeholder="輸入 4 位房號" maxlength="6" style="text-transform:uppercase;text-align:center;letter-spacing:3px;" />
            <button class="btn btn-blue" id="btn-join-room" style="white-space:nowrap;">加入</button>
          </div>
        </div>

        <div class="panel" style="margin-bottom:0;">
          <div class="panel-title">🎮 單機 / 本機試玩</div>
          <p class="text-muted" style="margin:0 0 12px;">
            無需連線！直接與 AI 電腦選手開跑，或在同一部裝置輪流操作體驗 36 位奇葩角色！
          </p>
          <button class="btn btn-green btn-lg" id="btn-local-play">🏁 馬上開跑（對戰 AI）</button>
        </div>
      </div>
    `;

    bindProfilePickers();

    if (lastSession) {
      $('#btn-rejoin-last').onclick = () => {
        joinOnlineRoom(lastSession.roomCode, lastSession.name || savedName || '玩家', lastSession.color || savedColor, lastSession.brokerIdx || 0);
      };
      $('#btn-clear-session').onclick = () => {
        window.NetworkManager.clearSession();
        renderHome();
      };
    }

    $('#btn-create-room').onclick = () => {
      const name = $('#inp-name').value.trim() || '房主';
      startOnlineHost(name, savedColor);
    };

    $('#btn-join-room').onclick = () => {
      const code = $('#inp-room-code').value.trim().toUpperCase();
      const name = $('#inp-name').value.trim() || '挑戰者';
      if (!code) { showToast('請輸入 4 位房號！'); return; }
      joinOnlineRoom(code, name, savedColor, 0);
    };

    $('#btn-local-play').onclick = () => {
      const name = $('#inp-name').value.trim() || '玩家1';
      startLocalGame(name, savedColor);
    };
  }

  function bindProfilePickers() {
    document.querySelectorAll('#color-picker .color-dot').forEach(dot => {
      dot.onclick = () => {
        savedColor = dot.dataset.color;
        document.querySelectorAll('#color-picker .color-dot').forEach(d => d.classList.remove('selected'));
        dot.classList.add('selected');
      };
    });
  }

  // =========================================================
  // 2. LOBBY (QR Code + Team Modes 2v2/2v2v2/3v3 + Randomize + Rename)
  // =========================================================
  function renderLobby() {
    const st = viewState;
    const isHost = isHostUser();
    const joinUrl = net ? net.getJoinUrl() : '';
    const presetInfo = window.MA_TRACK_PRESETS[st.trackPreset] || window.MA_TRACK_PRESETS.standard;
    const activeTids = getActiveTeamIdsFromState(st);
    const isBossMode = st.teamMode === 'boss';

    const playersHtml = st.players.map(p => {
      const canRename = isHost && (p.isAI || mode === 'local');
      const canPickTeam = activeTids.length > 0 && (isHost || p.id === myPlayerId);
      const isThisBoss = isBossMode && p.id === st.bossPlayerId;

      let teamChipsHtml = '';
      if (isBossMode) {
        if (isThisBoss) {
          teamChipsHtml = `<span class="badge" style="background:#7B1FA2;color:#fff;">👹 大魔王</span>`;
        } else if (isHost) {
          teamChipsHtml = `<button class="team-chip-btn" data-set-boss="${p.id}">設為👹BOSS</button>`;
        } else {
          teamChipsHtml = `<span class="badge" style="background:#E3F2FD;">⚔️ 挑戰者</span>`;
        }
      } else if (canPickTeam) {
        teamChipsHtml = activeTids.map(tid => {
          const t = st.teams[tid];
          const active = p.teamId === tid;
          return `<button class="team-chip-btn ${active ? 'active' : ''}"
                    style="${active ? `background:${t.color};` : ''}"
                    data-set-team="${p.id}|${tid}">${t.badge}</button>`;
        }).join('');
      } else if (p.teamId && st.teams[p.teamId]) {
        teamChipsHtml = `<span class="badge" style="background:${st.teams[p.teamId].color};color:#fff;">${st.teams[p.teamId].badge} ${escapeHtml(st.teams[p.teamId].name)}</span>`;
      }

      const borderCol = isThisBoss ? '#7B1FA2' : (p.teamId && st.teams[p.teamId] ? st.teams[p.teamId].color : '');

      return `
      <div class="player-row" style="${borderCol ? `border-left:8px solid ${borderCol};` : ''}">
        <div class="player-left">
          <span class="avatar-circle" style="background:${p.color};">${escapeHtml(p.name[0])}</span>
          <span>${escapeHtml(p.name)}</span>
          ${p.isHost ? '<span class="badge badge-host">房主</span>' : ''}
          ${p.id === myPlayerId ? '<span class="badge badge-me">你</span>' : ''}
          ${p.isAI ? '<span class="badge badge-ai">AI 電腦</span>' : ''}
          ${!p.connected && !p.isAI ? '<span class="badge" style="background:#FFCDD2;">離線</span>' : ''}
        </div>
        <div style="display:flex;gap:5px;align-items:center;flex-wrap:wrap;justify-content:flex-end;">
          ${teamChipsHtml}
          ${canRename ? `<button class="btn btn-yellow btn-sm" data-rename="${p.id}" title="改名">✏️</button>` : ''}
          ${isHost && !p.isHost ? `<button class="btn btn-sm" data-kick="${p.id}" title="移除">✕</button>` : ''}
        </div>
      </div>
    `;
    }).join('');

    const bossPanelHtml = isBossMode ? `
      <div class="panel" style="background:#F3E5F5;border-color:#7B1FA2;padding:12px;margin:8px 0;">
        <div style="font-weight:900;font-size:0.94rem;color:#4A148C;">👹 選擇大魔王（3人合計跑 12 圈 vs BOSS 跑 4 圈）</div>
        <div class="boss-select-grid">
          ${Object.values(window.MA_BOSSES).map(b => `
            <div class="boss-preset-card ${st.bossPreset === b.id ? 'active' : ''}" ${isHost ? `data-boss-preset="${b.id}"` : ''}>
              <div style="font-weight:900;font-size:0.9rem;">${b.emoji} ${b.name}</div>
              <div style="font-size:0.7rem;color:#444;margin-top:3px;">
                ${b.skills.map(sk => `<div>${sk.icon} <b>${sk.name}</b></div>`).join('')}
              </div>
            </div>
          `).join('')}
          <div class="boss-preset-card ${st.bossPreset === 'random' ? 'active' : ''}" ${isHost ? 'data-boss-preset="random"' : ''}>
            <div style="font-weight:900;font-size:0.9rem;">🎲 隨機大魔王</div>
            <div style="font-size:0.72rem;color:#444;margin-top:4px;">開局隨機降臨一位神秘大魔王！</div>
          </div>
        </div>
      </div>
    ` : '';

    const teamPanelHtml = activeTids.length > 0 ? `
      <div class="team-vs-bar mt-2">
        ${activeTids.map(tid => {
          const t = st.teams[tid];
          const members = st.players.filter(p => p.teamId === tid);
          return `
            <div class="team-vs-card" style="background:${t.soft};border-color:${t.color};">
              <div class="team-vs-top">
                <span>${t.badge} ${escapeHtml(t.name)} (${members.length}人)</span>
                ${isHost ? `<button class="btn btn-sm" style="padding:2px 6px;font-size:0.72rem;" data-rename-team="${tid}" title="改隊名">✏️</button>` : ''}
              </div>
              <div style="font-size:0.76rem;font-weight:700;color:#444;">
                ${members.length > 0 ? members.map(m => escapeHtml(m.name)).join('、') : '（未有隊員）'}
              </div>
            </div>
          `;
        }).join('')}
      </div>
    ` : '';

    appEl.innerHTML = `
      ${mode === 'host' ? `
        <div class="qr-box">
          <div style="font-weight:900;font-size:1.05rem;">📱 朋友用手機掃描 QR Code 立即加入！</div>
          <div id="qr-canvas-wrap"></div>
          <div class="room-code-badge">${st.roomCode}</div>
          <div class="share-row">
            <button class="btn btn-blue btn-sm" id="btn-copy-link">📋 複製邀請連結</button>
            ${navigator.share ? `<button class="btn btn-yellow btn-sm" id="btn-native-share">📤 分享給朋友</button>` : ''}
          </div>
        </div>
      ` : ''}

      <div class="panel">
        <div class="panel-title">
          👥 參賽玩家 (${st.players.length} / 6)
          ${mode === 'client' ? `<span class="badge" style="margin-left:auto;">房號 ${st.roomCode}</span>` : ''}
        </div>

        ${isHost ? `
          <div style="display:flex;gap:6px;flex-wrap:wrap;margin-bottom:10px;align-items:center;">
            <span style="font-weight:900;font-size:0.84rem;">🤝 模式：</span>
            <button class="btn btn-sm ${st.teamMode === 'free' ? 'btn-red' : ''}" data-team-mode="free">個人混戰</button>
            <button class="btn btn-sm ${st.teamMode === 'boss' ? 'btn-purple' : ''}" data-team-mode="boss" ${st.players.length < 4 ? 'disabled' : ''}>👹 BOSS戰(3v1)</button>
            <button class="btn btn-sm ${st.teamMode === '2v2' ? 'btn-red' : ''}" data-team-mode="2v2" ${st.players.length < 4 ? 'disabled' : ''}>2v2</button>
            <button class="btn btn-sm ${st.teamMode === '2v2v2' ? 'btn-red' : ''}" data-team-mode="2v2v2" ${st.players.length < 6 ? 'disabled' : ''}>2v2v2</button>
            <button class="btn btn-sm ${st.teamMode === '3v3' ? 'btn-red' : ''}" data-team-mode="3v3" ${st.players.length < 6 ? 'disabled' : ''}>3v3</button>
            ${st.teamMode !== 'free' ? `<button class="btn btn-yellow btn-sm" id="btn-random-teams">${isBossMode ? '🎲 隨機抽魔王' : '🎲 隨機分隊'}</button>` : ''}
          </div>
        ` : (st.teamMode !== 'free' ? `<div style="font-weight:800;font-size:0.84rem;margin-bottom:8px;color:var(--blue);">${isBossMode ? '👹 BOSS 戰模式（3v1）：聯軍 12 圈 vs BOSS 4 圈！' : `🤝 組隊模式（${st.teamMode.toUpperCase()}）— 點擊自己右邊隊徽可自由換隊！`}</div>` : '')}

        ${bossPanelHtml}
        ${teamPanelHtml}
        <div class="player-list mt-2">${playersHtml}</div>

        ${isHost ? `
          <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:12px;">
            <button class="btn btn-yellow btn-sm" id="btn-add-bot" ${st.players.length >= 6 ? 'disabled' : ''}>➕ 加入 AI 電腦</button>
            ${mode === 'local' ? `<button class="btn btn-blue btn-sm" id="btn-add-human" ${st.players.length >= 6 ? 'disabled' : ''}>➕ 加入本機玩家</button>` : ''}
            ${!isBossMode ? `<button class="btn btn-sm" id="btn-toggle-races">🏁 賽制：${st.totalRaces === 4 ? '標準 4 場' : '快速 2 場'}</button>` : ''}
            <button class="btn btn-sm" id="btn-cycle-track">🛣️ 賽道：${presetInfo.label}</button>
            ${st.teamMode !== 'free' && !isBossMode ? `
              <button class="btn btn-sm ${st.friendlyFire ? 'btn-orange' : 'btn-green'}" id="btn-toggle-ff">
                ${st.friendlyFire ? '😈 六親不認(可坑隊友)' : '🤝 友軍保護(免傷隊友)'}
              </button>
              <button class="btn btn-sm ${st.sweepBonus ? 'btn-yellow' : ''}" id="btn-toggle-sweep">
                🔥 包辦金銀 +2分：${st.sweepBonus ? '開' : '關'}
              </button>
            ` : ''}
            ${st.players.length === 2 && st.teamMode === 'free' ? `
              <button class="btn btn-sm ${st.doubleRacerMode ? 'btn-purple' : ''}" id="btn-toggle-double">
                👥 2人變體：${st.doubleRacerMode ? '雙角大亂鬥 (每場4隻)' : '1對1 單角'}
              </button>
            ` : ''}
          </div>
          <button class="btn btn-red btn-lg mt-3" id="btn-start-game" ${st.players.length < 2 ? 'disabled' : ''}>
            ${isBossMode ? '👹 開啟 3v1 大魔王討伐戰！' : '🚀 開始蛇形選秀！（需至少 2 人）'}
          </button>
        ` : `
          <div class="text-center mt-3" style="font-weight:800;color:var(--blue);">
            ⏳ 等待房主開始遊戲...（賽道：${presetInfo.label}）
          </div>
        `}
      </div>
    `;

    if (mode === 'host') {
      renderQRCodeInto($('#qr-canvas-wrap'), joinUrl);
      $('#btn-copy-link').onclick = () => copyLink(joinUrl);
      const shareBtn = $('#btn-native-share');
      if (shareBtn) {
        shareBtn.onclick = () => {
          navigator.share({ title: '搞怪運動會 Magical Athlete', text: `來玩搞怪運動會！房號：${st.roomCode}`, url: joinUrl }).catch(() => {});
        };
      }
    }

    document.querySelectorAll('[data-set-team]').forEach(btn => {
      btn.onclick = () => {
        const [pid, tid] = btn.dataset.setTeam.split('|');
        if (isHost) engine.setPlayerTeam(pid, tid);
        else if (pid === myPlayerId) dispatchAction({ type: 'SET_MY_TEAM', teamId: tid }, myPlayerId);
      };
    });

    if (isHost) {
      document.querySelectorAll('[data-team-mode]').forEach(btn => {
        btn.onclick = () => engine.setTeamMode(btn.dataset.teamMode);
      });
      document.querySelectorAll('[data-set-boss]').forEach(btn => {
        btn.onclick = () => engine.setBossPlayer(btn.dataset.setBoss);
      });
      document.querySelectorAll('[data-boss-preset]').forEach(el => {
        el.onclick = () => engine.setBossPreset(el.dataset.bossPreset);
      });
      const randBtn = $('#btn-random-teams');
      if (randBtn) {
        randBtn.onclick = () => {
          window.MA_SFX.dice();
          engine.randomizeTeams();
          showToast(isBossMode ? '👹 已隨機抽出新大魔王！' : '🎲 已隨機重新分隊！');
        };
      }
      const ffBtn = $('#btn-toggle-ff');
      if (ffBtn) ffBtn.onclick = () => engine.toggleFriendlyFire();
      const sweepBtn = $('#btn-toggle-sweep');
      if (sweepBtn) sweepBtn.onclick = () => engine.toggleSweepBonus();

      document.querySelectorAll('[data-rename-team]').forEach(btn => {
        btn.onclick = () => {
          const tid = btn.dataset.renameTeam;
          const t = st.teams[tid];
          if (!t) return;
          openModal(`✏️ 修改 ${t.badge} 隊名`, `
            <input class="input" id="inp-rename-team" value="${escapeHtml(t.name)}" maxlength="12" placeholder="輸入新隊名（最多 12 字）" />
            <div style="display:flex;gap:8px;margin-top:12px;">
              <button class="btn btn-green" id="btn-confirm-rename-team" style="flex:1;">✅ 確認改隊名</button>
              <button class="btn" id="btn-cancel-rename-team">取消</button>
            </div>
          `);
          const inp = $('#inp-rename-team');
          inp.focus(); inp.select();
          const submit = () => {
            const val = inp.value.trim();
            if (!val) { showToast('隊名不能為空！'); return; }
            engine.renameTeam(tid, val);
            closeModal();
            showToast(`✅ 已改為「${val}」！`);
          };
          $('#btn-confirm-rename-team').onclick = submit;
          $('#btn-cancel-rename-team').onclick = closeModal;
          inp.onkeydown = (e) => { if (e.key === 'Enter') submit(); };
        };
      });

      document.querySelectorAll('[data-rename]').forEach(btn => {
        btn.onclick = () => {
          const target = st.players.find(pl => pl.id === btn.dataset.rename);
          if (!target) return;
          openModal(`✏️ 修改「${escapeHtml(target.name)}」的名字`, `
            <input class="input" id="inp-rename" value="${escapeHtml(target.name)}" maxlength="12" placeholder="輸入新名字（最多 12 字）" />
            <div style="display:flex;gap:8px;margin-top:12px;">
              <button class="btn btn-green" id="btn-confirm-rename" style="flex:1;">✅ 確認改名</button>
              <button class="btn" id="btn-cancel-rename">取消</button>
            </div>
          `);
          const inp = $('#inp-rename');
          inp.focus(); inp.select();
          const submit = () => {
            const val = inp.value.trim();
            if (!val) { showToast('名字不能為空！'); return; }
            engine.renamePlayer(target.id, val);
            closeModal();
            showToast(`✅ 已改名為「${val}」！`);
          };
          $('#btn-confirm-rename').onclick = submit;
          $('#btn-cancel-rename').onclick = closeModal;
          inp.onkeydown = (e) => { if (e.key === 'Enter') submit(); };
        };
      });
      document.querySelectorAll('[data-kick]').forEach(btn => {
        btn.onclick = () => engine.removePlayer(btn.dataset.kick);
      });
      const addBotBtn = $('#btn-add-bot');
      if (addBotBtn) addBotBtn.onclick = () => engine.addBot();
      const addHumanBtn = $('#btn-add-human');
      if (addHumanBtn) {
        addHumanBtn.onclick = () => {
          const num = st.players.filter(p => !p.isAI).length + 1;
          const id = 'local_p' + Date.now().toString(36);
          localHumanIds.add(id);
          engine.addPlayer({ id, name: `玩家 ${num}`, isAI: false, isHost: false });
        };
      }
      const racesBtn = $('#btn-toggle-races');
      if (racesBtn) racesBtn.onclick = () => engine.setTotalRaces(st.totalRaces === 4 ? 2 : 4);
      $('#btn-cycle-track').onclick = () => engine.cycleTrackPreset();
      const dblBtn = $('#btn-toggle-double');
      if (dblBtn) dblBtn.onclick = () => engine.toggleDoubleRacerMode();
      $('#btn-start-game').onclick = () => {
        window.MA_SFX.power();
        engine.startGame();
      };
    }
  }

  // =========================================================
  // 3. SNAKE DRAFT (Interleaved Team Draft + Teammate Roster Preview)
  // =========================================================
  function renderDraft() {
    const st = viewState;
    const d = st.draft;
    const currentPid = d.order[d.pickIndex];
    const currentPlayer = st.players.find(p => p.id === currentPid);
    const isMyTurn = canControl(currentPid);

    if (previewRacerId && !d.pool.includes(previewRacerId)) previewRacerId = null;

    const poolHtml = d.pool.map(rid => {
      const r = window.MA_RACER_MAP[rid];
      return renderRacerCard(r, { clickable: isMyTurn, previewed: isMyTurn && previewRacerId === rid });
    }).join('');

    const me = mode === 'local' ? currentPlayer : st.players.find(p => p.id === myPlayerId);
    const myHandHtml = (me && me.hand.length > 0)
      ? me.hand.map(rid => {
          const r = window.MA_RACER_MAP[rid];
          return `<span class="badge" style="background:${r.color};color:#fff;font-size:0.8rem;padding:3px 9px;">${r.emoji} ${r.name}</span>`;
        }).join(' ')
      : '<span class="text-muted">尚未招募</span>';

    let teammateHtml = '';
    if (st.teamMode !== 'free' && me && me.teamId && me.teamId !== 'BOSS') {
      const mates = st.players.filter(p => p.teamId === me.teamId && p.id !== me.id);
      if (mates.length > 0) {
        const mateStr = mates.map(m => {
          const cards = m.hand.map(rid => `${window.MA_RACER_MAP[rid].emoji}${window.MA_RACER_MAP[rid].name}`).join('、') || '未選';
          return `${escapeHtml(m.name)}(${cards})`;
        }).join(' ｜ ');
        teammateHtml = `<div class="mt-2" style="font-size:0.8rem;font-weight:800;color:var(--blue);">🤝 隊友陣容：${mateStr}</div>`;
      }
    }

    const curTeam = currentPlayer.teamId && st.teams[currentPlayer.teamId];

    appEl.innerHTML = `
      ${st.teamMode === 'boss' ? renderBossHudHtml(st) : ''}
      <div class="panel" style="background:var(--yellow-soft);">
        <div class="panel-title">
          📋 ${st.teamMode === 'boss' ? '挑戰者聯軍選秀' : '蛇形選秀'} — 第 ${d.round} / ${d.totalRounds} 輪
          ${isHostUser() ? `<button class="btn btn-sm" id="btn-host-ctrl" style="margin-left:auto;">⚙️ 管理</button>` : ''}
        </div>
        <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;font-weight:900;">
          <span class="avatar-circle" style="background:${currentPlayer.color};">${escapeHtml(currentPlayer.name[0])}</span>
          <span>輪到 ${curTeam ? curTeam.badge : ''}<span style="color:var(--red);">${escapeHtml(currentPlayer.name)}</span> 招募選手！</span>
          ${isMyTurn ? '<span class="badge badge-host">👉 撳卡片預覽再確認！</span>' : '<span class="badge">等待對方選擇...</span>'}
        </div>
        <div class="mt-2" style="font-size:0.84rem;font-weight:800;">
          ${escapeHtml(me ? me.name : '你')} 的隊伍：${myHandHtml}
        </div>
        ${teammateHtml}
      </div>

      <div class="racer-grid">${poolHtml}</div>
    `;

    const hcBtn = $('#btn-host-ctrl');
    if (hcBtn) hcBtn.onclick = openHostControlModal;

    if (isMyTurn) {
      document.querySelectorAll('.racer-card[data-racer]').forEach(card => {
        card.onclick = () => {
          window.MA_SFX.click();
          previewRacerId = card.dataset.racer;
          renderDraft();
        };
      });

      if (previewRacerId) {
        const pr = window.MA_RACER_MAP[previewRacerId];
        setThumbBar(`
          <div class="thumb-bar-head">
            <span>已選中：${pr.emoji} ${pr.name}</span>
            <span class="cat-badge">${window.MA_CATEGORIES[pr.cat].label}</span>
          </div>
          <button class="btn btn-green btn-lg" id="btn-confirm-draft">✅ 確認招募 ${pr.emoji} ${pr.name}</button>
        `);
        $('#btn-confirm-draft').onclick = () => {
          dispatchAction({ type: 'DRAFT_PICK', racerId: previewRacerId }, currentPid);
        };
      } else {
        setThumbBar(`<div class="text-center" style="font-weight:900;">👉 請先點選上方任一張選手卡預覽</div>`);
      }
    } else {
      setThumbBar('');
    }
  }

  // =========================================================
  // 4. SECRET RACER SELECTION (Teammate Visibility + Boss Support)
  // =========================================================
  function renderSelectRacer() {
    const st = viewState;
    const isBossMode = st.teamMode === 'boss';
    const raceCfg = window.MA_RACES[st.raceIndex];
    const track = window.MA_TRACKS[st.trackId];

    let actingPlayer = st.players.find(p => p.id === myPlayerId);
    if (mode === 'local') {
      const pendingHuman = st.players.find(p => {
        if (isBossMode && p.id === st.bossPlayerId) return false;
        return !p.isAI && !p.aiTakeover && (st.selections[p.id] || []).length < st.racersPerPlayer;
      });
      if (pendingHuman) actingPlayer = pendingHuman;
    }

    const isViewerBoss = isBossMode && actingPlayer && actingPlayer.id === st.bossPlayerId;
    const myPicks = actingPlayer ? (st.selections[actingPlayer.id] || []) : [];
    const needMore = !isViewerBoss && actingPlayer && myPicks.length < st.racersPerPlayer && canControl(actingPlayer.id);

    if (previewRacerId && (!actingPlayer || myPicks.includes(previewRacerId) || actingPlayer.used.includes(previewRacerId))) {
      previewRacerId = null;
    }

    const listPlayers = isBossMode ? st.players.filter(p => p.id !== st.bossPlayerId) : st.players;
    const statusHtml = listPlayers.map(p => {
      const picks = st.selections[p.id] || [];
      const count = picks.length;
      const done = count >= st.racersPerPlayer;
      const isMate = actingPlayer && st.teamMode !== 'free' && p.teamId && p.teamId === actingPlayer.teamId && p.id !== actingPlayer.id;
      let statusLabel = done ? '✅ 已鎖定' : `⏳ ${count}/${st.racersPerPlayer}`;
      if (isMate && count > 0 && picks[0] !== 'LOCKED') {
        const mateRacer = window.MA_RACER_MAP[picks[0]];
        if (mateRacer) statusLabel = `🤝 ${mateRacer.emoji}${mateRacer.name}`;
      }
      const tBadge = p.teamId && st.teams[p.teamId] ? st.teams[p.teamId].badge : '';
      return `
        <div class="score-pill" style="background:${done ? '#C8E6C9' : '#fff'};">
          <span class="avatar-circle" style="width:22px;height:22px;font-size:0.7rem;background:${p.color};">${escapeHtml(p.name[0])}</span>
          <span>${tBadge}${escapeHtml(p.name)}</span>
          <span>${statusLabel}</span>
        </div>
      `;
    }).join('');

    const bossDef = isBossMode && st.bossState ? (window.MA_BOSSES[st.bossState.preset] || window.MA_BOSSES.elephant) : null;
    const handHtml = (!isViewerBoss && actingPlayer) ? actingPlayer.hand.map(rid => {
      const r = window.MA_RACER_MAP[rid];
      const used = actingPlayer.used.includes(rid);
      const isSelected = myPicks.includes(rid);
      return renderRacerCard(r, {
        clickable: needMore && !used && !isSelected,
        disabled: used,
        selected: isSelected,
        previewed: needMore && previewRacerId === rid,
        extraTag: used ? '已上場' : (isSelected ? '已派出 ✅' : '')
      });
    }).join('') : '';

    appEl.innerHTML = `
      ${renderTeamVsBarHtml(st)}
      <div class="panel" style="background:${isBossMode ? '#FCE4EC' : (st.trackId === 'wild' ? '#FFF3E0' : '#E8F5E9')};">
        <div class="panel-title">
          ${isBossMode ? '👹 BOSS 討伐戰 — 挑戰者派出首發選手！' : `🏁 第 ${raceCfg.raceNum} / ${st.totalRaces} 場 — 秘密派兵！`}
          ${isHostUser() ? `<button class="btn btn-sm" id="btn-host-ctrl" style="margin-left:auto;">⚙️ 管理</button>` : ''}
        </div>
        <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;font-weight:800;">
          <span class="track-badge ${st.trackId === 'wild' ? 'track-wild' : 'track-mild'}">${track.name}</span>
          ${isBossMode ? `
            <span class="badge" style="background:#BBDEFB;">⚔️ 聯軍目標 ${st.bossState.teamTargetLaps} 圈</span>
            <span class="badge" style="background:#FFCDD2;">👹 BOSS 目標 ${st.bossState.bossTargetLaps} 圈</span>
          ` : `
            <span class="badge">🥇 冠軍 +${raceCfg.gold}分</span>
            <span class="badge" style="background:#E0E0E0;">🥈 亞軍 +${raceCfg.silver}分</span>
          `}
        </div>
        <p class="text-muted mt-2" style="margin-bottom:0;">
          ${isBossMode
            ? `大魔王 ${bossDef.emoji}${bossDef.name} 已在起跑線就位！挑戰者每跑完一圈可免費接力換角，並為隊友帶來順風 +1 格！`
            : `${track.subtitle}${st.teamMode !== 'free' ? '（🤝 同隊隊友可互相看到已派選手，方便夾 Combo！）' : ''}`}
        </p>
      </div>

      <div class="score-strip">${statusHtml}</div>

      ${isViewerBoss ? `
        <div class="panel" style="background:#FFF8E1;border-color:#B71C1C;">
          <div class="panel-title">👹 你是大魔王：${bossDef.emoji} ${bossDef.name}！</div>
          <p style="font-weight:800;margin-top:0;">⏳ 等待 3 位挑戰者派出首發選手即可開戰！先複習你的 3 大魔王技能：</p>
          <div style="display:flex;flex-direction:column;gap:8px;">
            <div class="player-row"><div><b>${bossDef.skills[0].icon} 被動：${bossDef.skills[0].name}</b><div class="text-muted">${bossDef.skills[0].desc}</div></div></div>
            <div class="player-row"><div><b>${bossDef.skills[1].icon} 主動：${bossDef.skills[1].name}</b><div class="text-muted">${bossDef.skills[1].desc}</div></div></div>
            <div class="player-row" style="background:#FFEBEE;"><div><b>${bossDef.skills[2].icon} 大招：${bossDef.skills[2].name}</b><div class="text-muted">${bossDef.skills[2].desc}</div></div></div>
          </div>
        </div>
      ` : `
        <div class="panel">
          <div class="panel-title">
            ${!needMore ? '✅ 已鎖定出賽選手！等待其他玩家...' : `👉 ${escapeHtml(actingPlayer.name)}，請派出第 ${myPicks.length + 1} / ${st.racersPerPlayer} 名選手：`}
          </div>
          <div class="racer-grid">${handHtml}</div>
        </div>
      `}
    `;

    const hcBtn = $('#btn-host-ctrl');
    if (hcBtn) hcBtn.onclick = openHostControlModal;

    if (needMore) {
      document.querySelectorAll('.racer-card[data-racer]:not(.disabled)').forEach(card => {
        card.onclick = () => {
          window.MA_SFX.click();
          previewRacerId = card.dataset.racer;
          renderSelectRacer();
        };
      });

      if (previewRacerId) {
        const pr = window.MA_RACER_MAP[previewRacerId];
        setThumbBar(`
          <div class="thumb-bar-head"><span>準備派出：${pr.emoji} ${pr.name}</span></div>
          <button class="btn btn-red btn-lg" id="btn-confirm-select">🚀 確認派出 ${pr.emoji} ${pr.name}</button>
        `);
        $('#btn-confirm-select').onclick = () => {
          dispatchAction({ type: 'SELECT_RACER', racerId: previewRacerId }, actingPlayer.id);
        };
      } else {
        setThumbBar(`<div class="text-center" style="font-weight:900;">👉 請點選一位未上場的選手</div>`);
      }
    } else {
      setThumbBar('');
    }
  }

  function getRacerDisplay(st, r) {
    if (r && r.isBoss) {
      const b = (st && st.bossState && window.MA_BOSSES[st.bossState.preset]) || window.MA_BOSSES.elephant;
      return {
        emoji: b.emoji,
        name: b.name,
        desc: b.skills[0].desc,
        color: b.color,
        isBoss: true,
        bossDef: b,
        passive: b.skills[0],
        active: b.skills[1],
        ult: b.skills[2]
      };
    }
    const def = r && window.MA_RACER_MAP[r.racerId];
    return def || { emoji: '🏃', name: '選手', desc: '', color: '#999', isBoss: false };
  }

  // =========================================================
  // 5. BEFORE RACE SETUP (Egg / Twin / Mastermind)
  // =========================================================
  function renderBeforeRace() {
    const st = viewState;
    const item = st.beforeRaceQueue[0];
    if (!item) return;
    const actor = st.players.find(p => p.id === item.playerId);
    const mine = canControl(item.playerId);
    setThumbBar('');

    let title = '';
    let optionsHtml = '';

    if (item.powerId === 'egg' || item.powerId === 'twin') {
      title = item.powerId === 'egg'
        ? `🥚 神秘蛋 (${actor.name}) 孵化！請選擇 1 個能力：`
        : `👯 雙胞胎 (${actor.name}) 複製！請選擇 1 個能力：`;
      optionsHtml = `<div class="racer-grid">` + item.options.map(rid => {
        return renderRacerCard(window.MA_RACER_MAP[rid], { clickable: mine });
      }).join('') + `</div>`;
    } else if (item.powerId === 'mastermind') {
      title = `🧠 幕後黑手 (${actor.name}) 預測誰會奪得本場冠軍！`;
      optionsHtml = `<div class="action-buttons">` + item.options.map(rkey => {
        const r = st.racers.find(x => x.key === rkey);
        const p = st.players.find(x => x.id === r.playerId);
        const def = getRacerDisplay(st, r);
        return `<button class="btn btn-yellow" data-choice="${rkey}" ${mine ? '' : 'disabled'}>
          ${def.emoji} ${escapeHtml(p.name)} (${def.name})
        </button>`;
      }).join('') + `</div>`;
    }

    appEl.innerHTML = `
      <div class="panel" style="background:var(--yellow-soft);">
        <div class="panel-title">
          ⚡ 賽前能力發動
          ${isHostUser() ? `<button class="btn btn-sm" id="btn-host-ctrl" style="margin-left:auto;">⚙️ 管理</button>` : ''}
        </div>
        <div style="font-weight:900;margin-bottom:12px;">${title}</div>
        ${!mine ? `<div class="text-muted">⏳ 等待 ${escapeHtml(actor.name)} 做出選擇...</div>` : optionsHtml}
      </div>
    `;

    const hcBtn = $('#btn-host-ctrl');
    if (hcBtn) hcBtn.onclick = openHostControlModal;

    if (mine) {
      document.querySelectorAll('.racer-card[data-racer]').forEach(el => {
        el.onclick = () => dispatchAction({ type: 'BEFORE_RACE_CHOICE', choice: el.dataset.racer }, item.playerId);
      });
      document.querySelectorAll('[data-choice]').forEach(el => {
        el.onclick = () => dispatchAction({ type: 'BEFORE_RACE_CHOICE', choice: el.dataset.choice }, item.playerId);
      });
    }
  }

  // =========================================================
  // 6. LIVE RACE BOARD (Serpentine Walled Track + Mini-Track + Team VS)
  // =========================================================
  function computePreviewSpaces(st, currentRacer, isMyTurn) {
    const set = new Set();
    if (!isMyTurn || !currentRacer || currentRacer.tripped) return set;
    const eff = getClientEffectivePower(st, currentRacer);
    if (st.turnStage === 'BEFORE_MAIN' && eff === 'third_wheel') {
      const counts = {};
      st.racers.filter(r => !r.eliminated && r.finishedRank === null).forEach(r => counts[r.pos] = (counts[r.pos] || 0) + 1);
      Object.keys(counts).map(Number).forEach(pos => { if (counts[pos] === 2 && pos !== currentRacer.pos) set.add(pos); });
    } else if (st.turnStage === 'CHOOSE_MAIN' && eff === 'legs') {
      set.add(Math.min(30, currentRacer.pos + 5));
    } else if (st.turnStage === 'AFTER_ROLL' && st.pendingRoll) {
      set.add(Math.min(30, currentRacer.pos + st.pendingRoll.die));
      if (st.pendingRoll.canRocket) set.add(Math.min(30, currentRacer.pos + st.pendingRoll.die * 2));
    }
    return set;
  }

  function renderRace() {
    const st = viewState;
    const isBossMode = st.teamMode === 'boss' && !!st.bossState;
    const raceCfg = window.MA_RACES[st.raceIndex];
    const track = window.MA_TRACKS[st.trackId];
    const currentRacer = getCurrentRacerFromState(st);
    const currentPlayer = st.players.find(p => p.id === currentRacer.playerId);
    const currentDef = getRacerDisplay(st, currentRacer);
    const isMyTurn = canControl(currentRacer.playerId);
    const previewSpaces = computePreviewSpaces(st, currentRacer, isMyTurn);

    const scoreStripHtml = st.players.map(p => {
      const myRacers = st.racers.filter(x => x.playerId === p.id);
      const emojis = myRacers.map(r => getRacerDisplay(st, r).emoji).join('');
      const isBossP = isBossMode && p.id === st.bossPlayerId;
      const tBadge = isBossP ? '👹' : (p.teamId && st.teams[p.teamId] ? st.teams[p.teamId].badge : '');
      const metricText = isBossMode ? `${p.stats?.lapsCompleted || 0}圈` : `${p.score}分`;
      return `
        <div class="score-pill ${p.id === currentPlayer.id ? 'active-turn' : ''}" ${isBossP ? 'style="border-color:#B71C1C;background:#FFEBEE;"' : ''}>
          <span class="avatar-circle" style="width:22px;height:22px;font-size:0.72rem;background:${p.color};">${escapeHtml(p.name[0])}</span>
          <span>${tBadge}${escapeHtml(p.name)}</span>
          ${p.aiTakeover ? '<span>🤖</span>' : ''}
          <span>${emojis}</span>
          <span class="badge" style="background:#fff;">${metricText}</span>
        </div>
      `;
    }).join('');

    const lastLog = st.logs[0];
    const commentaryHtml = `
      <div class="commentary-bar">
        <span style="font-size:1.25rem;">${lastLog ? lastLog.icon : '🏁'}</span>
        <span>${lastLog ? escapeHtml(lastLog.text) : '比賽開始！'}</span>
      </div>
    `;

    // Mini-Track Progress Bar (0 -> 30) (#1.8)
    const miniDotsHtml = st.racers.filter(r => !r.eliminated).map(r => {
      const p = st.players.find(x => x.id === r.playerId);
      const def = getRacerDisplay(st, r);
      const pct = Math.max(0, Math.min(100, (r.pos / 30) * 100));
      const tCol = r.isBoss ? '#B71C1C' : ((st.teamMode !== 'free' && p.teamId && st.teams[p.teamId]) ? st.teams[p.teamId].color : p.color);
      const bossStyle = r.isBoss ? 'transform:translate(-50%,-50%) scale(1.22);border-color:#FFD600;z-index:5;' : '';
      return `<div class="mini-track-dot" style="left:${pct}%;background:${tCol};${bossStyle}" title="${escapeHtml(p.name)}: 第${r.pos}格">${def.emoji}</div>`;
    }).join('');

    const startList = st.racers.filter(r => !r.eliminated && r.pos === 0);
    const startTokens = renderTokensAtSpace(0, currentRacer.key);

    // Serpentine 5x6 grid with visual corridor walls (#1.1 - #1.10)
    const orderedSpaces = [];
    for (let row = 0; row < 5; row++) {
      const start = row * 6 + 1;
      const rowArr = [];
      for (let c = 0; c < 6; c++) rowArr.push(start + c);
      if (row % 2 === 1) rowArr.reverse();
      rowArr.forEach((num, colIdx) => orderedSpaces.push({ num, row, colIdx }));
    }

    const cellsHtml = orderedSpaces.map(({ num, row, colIdx }) => {
      const sp = track.spaces[num];
      let cls = 'track-cell';

      // 3-Zone Track Shading (#1.4)
      if (num <= 10) cls += ' zone-1';
      else if (num <= 20) cls += ' zone-2';
      else cls += ' zone-3';

      const clickableSpace = (num === 30 || num === 20 || !!sp);
      if (clickableSpace) cls += ' clickable-space';
      if (num === 30) cls += ' space-finish';
      else if (sp) {
        if (sp.type === 'move') cls += sp.delta > 0 ? ' space-move-plus' : ' space-move-minus';
        else if (sp.type === 'trip') cls += ' space-trip';
        else if (sp.type === 'star') cls += ' space-star';
      }
      if (num === 20) cls += ' space-corner2';

      // Serpentine Corridor Walls (#1.2):
      // Same-row neighbors -> dashed open-right; adjacent rows -> thick wall-bottom EXCEPT turn openings (6, 12, 18, 24)
      if (colIdx < 5) cls += ' open-right';
      if (row < 4) {
        const isTurnDown = (num === 6 || num === 12 || num === 18 || num === 24);
        cls += isTurnDown ? ' open-bottom' : ' wall-bottom';
      }

      // Preview Highlight (#1.5) & Trail Glow (#1.6)
      if (previewSpaces.has(num)) cls += ' cell-preview';
      const trailCol = lastTrailMap.get(num);
      const trailStyle = trailCol ? `style="--trail-color:${trailCol};"` : '';
      if (trailCol) cls += ' cell-trail';

      // Direction / Turn Arrow (#1.3)
      const isTurnEnd = (num === 6 || num === 12 || num === 18 || num === 24);
      let arrow = row % 2 === 0 ? '→' : '←';
      if (num === 6 || num === 18) arrow = '⤵';
      if (num === 12 || num === 24) arrow = '↙';
      if (num === 30) arrow = isBossMode ? '🔄' : '🏁';

      // Bottom Hazard Pill (#1.9)
      let hazardHtml = '';
      if (num === 30) {
        if (isBossMode) {
          hazardHtml = `<div class="cell-hazard-pill" style="background:#FFD600;">🔄過圈+1</div>`;
        } else {
          const fin1 = st.finishOrder[0] ? '🥇' : '';
          const fin2 = st.finishOrder[1] ? '🥈' : '';
          hazardHtml = `<div class="cell-hazard-pill" style="background:#FFD600;">🏁終點${fin1}${fin2}</div>`;
        }
      } else if (sp) {
        hazardHtml = `<div class="cell-hazard-pill">${sp.icon}${sp.label}</div>`;
      } else if (num === 20) {
        hazardHtml = `<div class="cell-hazard-pill" style="color:#1E88E5;">🎈彎道2</div>`;
      }

      const tokenCount = st.racers.filter(r => !r.eliminated && r.pos === num).length;
      return `
        <div class="${cls}" ${trailStyle} ${clickableSpace ? `data-inspect-space="${num}"` : ''}>
          <div class="cell-watermark">${num}</div>
          <div class="cell-flow-arrow ${isTurnEnd ? 'is-turn' : ''}">${arrow}</div>
          <div class="cell-tokens ${tokenCount >= 3 ? 'crowded' : ''}">${renderTokensAtSpace(num, currentRacer.key)}</div>
          ${hazardHtml}
        </div>
      `;
    }).join('');

    const waitingPanelHtml = !isMyTurn ? `
      <div class="action-panel">
        <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;">
          <div>
            <div style="font-weight:900;font-size:1rem;">
              ⏳ 輪到 <span style="color:${currentPlayer.color};">${escapeHtml(currentPlayer.name)}</span>（${currentDef.emoji} ${currentDef.name}）
            </div>
            <div class="text-muted">點擊賽道上任何棋子或機關格可查看詳細說明</div>
          </div>
          <div class="dice-3d ${st.lastDice && Date.now() - st.lastDice.ts < 800 ? 'rolling' : ''}">
            ${st.pendingRoll ? st.pendingRoll.die : (st.lastDice ? st.lastDice.value : '🎲')}
          </div>
        </div>
      </div>
    ` : '';

    const rosterHtml = st.racers.map(r => {
      const p = st.players.find(x => x.id === r.playerId);
      const def = getRacerDisplay(st, r);
      const tBadge = r.isBoss ? '👹' : (p.teamId && st.teams[p.teamId] ? st.teams[p.teamId].badge : '');
      let descHtml = '';
      if (r.isBoss) {
        const bs = st.bossState;
        descHtml = `<b>[被動]</b> ${def.passive.name}｜<b>[主動]</b> ${def.active.name} (${bs.activeCd > 0 ? `CD ${bs.activeCd}` : '就緒'})｜<b>[大招]</b> ${def.ult.name} (${bs.ultCharge}/${bs.ultMax})`;
      } else {
        const effId = getClientEffectivePower(st, r);
        const effDef = window.MA_RACER_MAP[effId] || def;
        descHtml = `${effId !== r.racerId ? `<b>[能力：${effDef.emoji}${effDef.name}]</b> ` : ''}${effDef.desc}`;
      }
      const status = r.eliminated ? '💀 淘汰'
        : r.finishedRank === 1 ? '🥇 冠軍'
        : r.finishedRank === 2 ? '🥈 亞軍'
        : (r.tripped ? '💫 絆倒' : `第 ${r.pos} 格`) + (isBossMode ? `・已完成 ${p.stats?.lapsCompleted || 0} 圈${r.canSwap ? '・🔄可換角' : ''}` : '');
      return `
        <div class="roster-item ${r.key === currentRacer.key ? 'turn-now' : ''} ${r.eliminated ? 'eliminated' : ''}" data-inspect-racer="${r.key}" style="cursor:pointer;${r.isBoss ? 'border-color:#B71C1C;background:#FFF5F5;' : ''}">
          <div style="display:flex;justify-content:space-between;align-items:center;font-weight:900;">
            <span>${def.emoji} ${def.name}</span>
            <span style="color:${p.color};">${tBadge}${escapeHtml(p.name)}</span>
          </div>
          <div style="font-size:0.72rem;color:#444;margin:3px 0;">
            ${descHtml}
          </div>
          <div style="font-weight:800;font-size:0.74rem;color:var(--blue);">${status}</div>
        </div>
      `;
    }).join('');

    const logsHtml = st.logs.slice(0, 15).map(l => `<div class="log-entry">${l.icon} ${escapeHtml(l.text)}</div>`).join('');

    appEl.innerHTML = `
      ${renderTeamVsBarHtml(st)}
      <div class="score-strip">${scoreStripHtml}</div>
      ${commentaryHtml}

      <div class="panel ${shouldShakeBoard ? 'shake-hit' : ''}" id="race-panel" style="padding:12px;">
        <div class="track-header">
          <span class="track-badge ${st.trackId === 'wild' ? 'track-wild' : 'track-mild'}">
            ${isBossMode ? `👹 BOSS 討伐戰・${track.name}` : `第 ${raceCfg.raceNum}/${st.totalRaces} 場・${track.name}`}
          </span>
          <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;justify-content:flex-end;">
            ${isBossMode
              ? `<span style="font-weight:900;font-size:0.82rem;color:#B71C1C;">⚔️${st.bossState.teamLaps}/${st.bossState.teamTargetLaps}圈 vs 👹${st.bossState.bossLaps}/${st.bossState.bossTargetLaps}圈</span>`
              : (() => {
                  const maxT = st.maxTurnsPerPlayer || 30;
                  const curT = Math.min(maxT, ((st.raceTurnsByPlayer && st.raceTurnsByPlayer[currentPlayer.id]) || 0) + 1);
                  const warn = curT >= 25;
                  return `
                    <span class="badge" style="background:${warn ? '#FFCDD2' : '#FFF8E1'};color:${warn ? '#B71C1C' : '#333'};font-size:0.74rem;" title="防卡關機制：每人每場最多 ${maxT} 回合，超時依格數排位">⏱️ 回合 ${curT}/${maxT}</span>
                    <span style="font-weight:900;font-size:0.84rem;">🥇+${raceCfg.gold} 🥈+${raceCfg.silver}</span>
                  `;
                })()}
            ${isHostUser() ? `<button class="btn btn-sm" id="btn-host-ctrl" style="padding:4px 8px;font-size:0.75rem;">⚙️ 管理</button>` : ''}
          </div>
        </div>

        <div class="mini-track-wrap" title="領先榜進度條 (0 → 30)">
          <div class="mini-track-line">${miniDotsHtml}</div>
        </div>

        <div class="start-bar">
          <div style="font-weight:900;font-size:0.88rem;">🚦 起跑線 START (0)</div>
          <div class="cell-tokens ${startList.length >= 3 ? 'crowded' : ''}" style="margin-top:0;">${startTokens || '<span class="text-muted" style="font-size:0.75rem;">全員已出發</span>'}</div>
        </div>

        <div class="track-grid">${cellsHtml}</div>
        ${waitingPanelHtml}
      </div>

      <div class="panel">
        <div class="panel-title">🃏 本場選手能力一覽（點擊查看詳情）</div>
        <div class="roster-list">${rosterHtml}</div>
      </div>

      <div class="panel">
        <div class="panel-title">📜 賽事即時戰報</div>
        <div class="log-box">${logsHtml}</div>
      </div>
    `;

    appEl.querySelectorAll('[data-inspect-racer]').forEach(el => {
      el.onclick = (e) => {
        e.stopPropagation();
        openInspectRacerModal(el.dataset.inspectRacer);
      };
    });
    appEl.querySelectorAll('[data-inspect-space]').forEach(el => {
      el.onclick = () => openInspectSpaceModal(Number(el.dataset.inspectSpace));
    });
    const hcBtn = $('#btn-host-ctrl');
    if (hcBtn) hcBtn.onclick = openHostControlModal;

    if (isMyTurn) {
      setThumbBar(buildThumbControlsHtml(st, currentPlayer, currentRacer));
      bindRaceButtons(st, currentPlayer.id);
    } else {
      setThumbBar('');
    }
  }

  function renderTokensAtSpace(spaceNum, currentRacerKey) {
    const st = viewState;
    const list = st.racers.filter(r => !r.eliminated && r.pos === spaceNum);
    return list.map(r => {
      const p = st.players.find(x => x.id === r.playerId);
      const def = getRacerDisplay(st, r);
      const isCur = r.key === currentRacerKey && r.finishedRank === null;
      const didHop = hoppedRacerKeys.has(r.key);
      const team = (!r.isBoss && st.teamMode !== 'free' && p.teamId) ? st.teams[p.teamId] : null;
      const tag = r.isBoss
        ? (r.tripped ? '💫' : '👹')
        : (r.finishedRank === 1 ? '🥇' : r.finishedRank === 2 ? '🥈' : (r.tripped ? '💫' : (team ? team.badge : '')));
      return `
        <div class="token clickable ${r.isBoss ? 'is-boss' : ''} ${isCur ? 'is-current' : ''} ${r.tripped ? 'is-tripped' : ''} ${didHop ? 'token-hop' : ''} ${team ? 'has-team' : ''}"
             style="background:${r.isBoss ? '#B71C1C' : p.color};${team ? `--team-color:${team.color};` : ''}"
             data-inspect-racer="${r.key}"
             title="${escapeHtml(p.name)} - ${def.name}">
          ${def.emoji}
          ${tag ? `<span class="token-tag">${tag}</span>` : ''}
        </div>
      `;
    }).join('');
  }

  function getClientEffectivePower(st, racer) {
    if (racer && racer.isBoss) return racer.racerId;
    let eff = racer.effectiveId;
    if (eff === 'copycat') {
      const active = st.racers.filter(r => !r.eliminated && r.finishedRank === null && !r.isBoss);
      if (active.length > 0) {
        const maxPos = Math.max(...active.map(r => r.pos));
        const leaders = active.filter(r => r.pos === maxPos && r.key !== racer.key);
        if (leaders.length > 0) {
          const le = leaders[0].effectiveId;
          if (le !== 'copycat' && le !== 'egg' && le !== 'twin' && le !== 'mastermind') eff = le;
        }
      }
    }
    return eff;
  }

  function buildThumbControlsHtml(st, currentPlayer, currentRacer) {
    const def = getRacerDisplay(st, currentRacer);
    const effPower = getClientEffectivePower(st, currentRacer);
    const effDef = currentRacer.isBoss ? def : (window.MA_RACER_MAP[effPower] || def);
    const diceVal = st.pendingRoll ? st.pendingRoll.die : (st.lastDice ? st.lastDice.value : '🎲');
    const activeOthers = st.racers.filter(r => !r.eliminated && r.finishedRank === null && r.key !== currentRacer.key);

    // Challenger post-lap free swap strip
    let swapStripHtml = '';
    if (st.teamMode === 'boss' && !currentRacer.isBoss && currentRacer.canSwap && currentPlayer && currentPlayer.hand.length > 1) {
      const otherHand = currentPlayer.hand.filter(rid => rid !== currentRacer.racerId);
      if (otherHand.length > 0) {
        swapStripHtml = `
          <div style="margin-bottom:6px;padding:6px 8px;background:#E3F2FD;border:2px solid #1E88E5;border-radius:10px;">
            <div style="font-size:0.76rem;font-weight:900;color:#1565C0;margin-bottom:4px;">🔄 過圈獎勵！可免費接力切換手牌選手：</div>
            <div class="action-buttons" style="margin-top:0;">
              ${otherHand.map(rid => {
                const hd = window.MA_RACER_MAP[rid];
                return `<button class="btn btn-blue btn-sm" data-swap-racer="${rid}" style="padding:4px 8px;font-size:0.78rem;">${hd.emoji} ${hd.name}</button>`;
              }).join('')}
            </div>
          </div>
        `;
      }
    }

    let controlsHtml = '';
    if (st.turnStage === 'BEFORE_MAIN') {
      if (currentRacer.isBoss && st.bossState) {
        const bs = st.bossState;
        const canActive = bs.activeCd <= 0;
        const canUlt = bs.ultCharge >= bs.ultMax;
        controlsHtml = `
          <div style="font-weight:800;font-size:0.82rem;color:#B71C1C;margin-bottom:4px;">👹 魔王技能階段（可發動技能後再擲骰）：</div>
          <div class="action-buttons" style="margin-top:2px;">
            <button class="btn btn-orange btn-sm" data-boss-skill="active" ${canActive ? '' : 'disabled'} style="flex:1;">
              ${def.active.icon} ${def.active.name} ${canActive ? '(就緒)' : `(CD:${bs.activeCd})`}
            </button>
            <button class="btn btn-red btn-sm" data-boss-skill="ult" ${canUlt ? '' : 'disabled'} style="flex:1;">
              ${def.ult.icon} ${def.ult.name} (${bs.ultCharge}/${bs.ultMax})
            </button>
            <button class="btn btn-sm" id="btn-skip-before">跳過</button>
          </div>
        `;
      } else if (effPower === 'hypnotist') {
        controlsHtml = `
          <div style="font-weight:800;font-size:0.84rem;">🌀 催眠傳送對手到第 ${currentRacer.pos} 格：</div>
          <div class="action-buttons" style="margin-top:6px;">
            ${activeOthers.map(o => {
              const op = st.players.find(x => x.id === o.playerId);
              const od = getRacerDisplay(st, o);
              return `<button class="btn btn-purple btn-sm" data-before-target="${o.key}">${od.emoji}${escapeHtml(op.name)}(${o.pos}格)</button>`;
            }).join('')}
            <button class="btn btn-sm" id="btn-skip-before">跳過</button>
          </div>
        `;
      } else if (effPower === 'third_wheel') {
        const counts = {};
        st.racers.filter(r => !r.eliminated && r.finishedRank === null).forEach(r => counts[r.pos] = (counts[r.pos] || 0) + 1);
        const spaces = Object.keys(counts).map(Number).filter(pos => counts[pos] === 2 && pos !== currentRacer.pos);
        controlsHtml = `
          <div class="action-buttons" style="margin-top:4px;">
            ${spaces.map(s => `<button class="btn btn-yellow btn-sm" data-before-space="${s}">💡 傳送至第 ${s} 格</button>`).join('')}
            <button class="btn btn-sm" id="btn-skip-before">跳過</button>
          </div>
        `;
      } else if (effPower === 'cheerleader') {
        controlsHtml = `
          <div class="action-buttons" style="margin-top:4px;">
            <button class="btn btn-orange btn-sm" id="btn-before-simple" style="flex:1;">🎀 幫最後一名 +2，自己 +1</button>
            <button class="btn btn-sm" id="btn-skip-before">跳過</button>
          </div>
        `;
      } else if (effPower === 'party_animal') {
        controlsHtml = `
          <div class="action-buttons" style="margin-top:4px;">
            <button class="btn btn-purple btn-sm" id="btn-before-simple" style="flex:1;">🎉 開趴！拉近所有對手 1 格</button>
            <button class="btn btn-sm" id="btn-skip-before">跳過</button>
          </div>
        `;
      } else if (effPower === 'duelist') {
        const sameSpace = activeOthers.filter(o => o.pos === currentRacer.pos);
        controlsHtml = `
          <div class="action-buttons" style="margin-top:4px;">
            ${sameSpace.map(o => {
              const op = st.players.find(x => x.id === o.playerId);
              const od = getRacerDisplay(st, o);
              return `<button class="btn btn-red btn-sm" data-before-target="${o.key}">⚔️ 決鬥 ${od.emoji}${escapeHtml(op.name)}</button>`;
            }).join('')}
            <button class="btn btn-sm" id="btn-skip-before">跳過</button>
          </div>
        `;
      } else if (effPower === 'genius') {
        controlsHtml = `
          <div style="font-weight:800;font-size:0.84rem;">🤓 猜骰子點數（猜中多一回合！）：</div>
          <div class="action-buttons" style="margin-top:6px;">
            ${[1, 2, 3, 4, 5, 6].map(n => `<button class="btn btn-blue btn-sm" data-genius="${n}">${n}</button>`).join('')}
          </div>
        `;
      }
    } else if (st.turnStage === 'CHOOSE_MAIN') {
      if (currentRacer.tripped) {
        controlsHtml = `<button class="btn btn-orange btn-lg" id="btn-stand-up">🩹 絆倒了！點擊起身恢復</button>`;
      } else {
        let altHtml = '';
        if (effPower === 'legs') {
          altHtml = `<button class="btn btn-orange btn-sm" id="btn-legs-move" style="width:100%;margin-top:6px;">🦵 大長腿：不擲骰直接 +5 格（綠框預覽）</button>`;
        } else if (effPower === 'flip_flop' && activeOthers.length > 0) {
          altHtml = `<div class="action-buttons" style="margin-top:6px;">` + activeOthers.map(o => {
            const op = st.players.find(x => x.id === o.playerId);
            const od = getRacerDisplay(st, o);
            return `<button class="btn btn-blue btn-sm" data-swap-target="${o.key}">🩴 換位 ${od.emoji}${escapeHtml(op.name)}(${o.pos}格)</button>`;
          }).join('') + `</div>`;
        }
        controlsHtml = `<button class="btn btn-red btn-lg" id="btn-roll-dice">${currentRacer.isBoss ? '👹 魔王擲骰前進！' : '🎲 擲骰子前進！'}</button>${altHtml}`;
      }
    } else if (st.turnStage === 'AFTER_ROLL' && st.pendingRoll) {
      const pr = st.pendingRoll;
      controlsHtml = `
        <div class="action-buttons" style="margin-top:2px;">
          <button class="btn btn-green" id="btn-keep-roll" style="flex:1;">✅ 確認走 ${pr.die} 格</button>
          ${pr.rerollsLeft > 0 ? `<button class="btn btn-purple" id="btn-reroll">🔄 重擲(${pr.rerollsLeft})</button>` : ''}
          ${pr.canRocket ? `<button class="btn btn-red" id="btn-rocket-double">🚀 ×2 (${pr.die * 2}格)</button>` : ''}
        </div>
      `;
    }

    return `
      <div class="thumb-bar-head">
        <div>
          <span style="color:var(--red);">👉 ${currentRacer.isBoss ? '魔王回合！' : '輪到你！'}</span>
          <span>${escapeHtml(currentPlayer.name)}（${def.emoji} ${def.name}）</span>
          ${!currentRacer.isBoss && effPower !== currentRacer.racerId ? `<span class="badge" style="margin-left:4px;">模仿:${effDef.emoji}</span>` : ''}
        </div>
        <div class="dice-3d ${st.lastDice && Date.now() - st.lastDice.ts < 800 ? 'rolling' : ''}" style="width:40px;height:40px;font-size:1.35rem;">${diceVal}</div>
      </div>
      ${swapStripHtml}
      ${controlsHtml}
    `;
  }

  function bindRaceButtons(st, actingPid) {
    thumbBar.querySelectorAll('[data-boss-skill]').forEach(btn => {
      btn.onclick = () => dispatchAction({ type: 'USE_BOSS_SKILL', skillType: btn.dataset.bossSkill }, actingPid);
    });
    thumbBar.querySelectorAll('[data-swap-racer]').forEach(btn => {
      btn.onclick = () => dispatchAction({ type: 'SWAP_RACER', racerId: btn.dataset.swapRacer }, actingPid);
    });

    const skipBtn = $('#btn-skip-before');
    if (skipBtn) skipBtn.onclick = () => dispatchAction({ type: 'SKIP_BEFORE_MAIN' }, actingPid);

    const simpleBtn = $('#btn-before-simple');
    if (simpleBtn) simpleBtn.onclick = () => dispatchAction({ type: 'USE_BEFORE_MAIN', payload: {} }, actingPid);

    thumbBar.querySelectorAll('[data-before-target]').forEach(btn => {
      btn.onclick = () => dispatchAction({ type: 'USE_BEFORE_MAIN', payload: { targetId: btn.dataset.beforeTarget } }, actingPid);
    });
    thumbBar.querySelectorAll('[data-before-space]').forEach(btn => {
      btn.onclick = () => dispatchAction({ type: 'USE_BEFORE_MAIN', payload: { targetSpace: Number(btn.dataset.beforeSpace) } }, actingPid);
    });
    thumbBar.querySelectorAll('[data-genius]').forEach(btn => {
      btn.onclick = () => dispatchAction({ type: 'USE_BEFORE_MAIN', payload: { guess: Number(btn.dataset.genius) } }, actingPid);
    });

    const standBtn = $('#btn-stand-up');
    if (standBtn) standBtn.onclick = () => dispatchAction({ type: 'STAND_UP' }, actingPid);

    const rollBtn = $('#btn-roll-dice');
    if (rollBtn) rollBtn.onclick = () => dispatchAction({ type: 'ROLL_DICE' }, actingPid);

    const legsBtn = $('#btn-legs-move');
    if (legsBtn) legsBtn.onclick = () => dispatchAction({ type: 'USE_MAIN_ALT', payload: {} }, actingPid);

    thumbBar.querySelectorAll('[data-swap-target]').forEach(btn => {
      btn.onclick = () => dispatchAction({ type: 'USE_MAIN_ALT', payload: { targetId: btn.dataset.swapTarget } }, actingPid);
    });

    const keepBtn = $('#btn-keep-roll');
    if (keepBtn) keepBtn.onclick = () => dispatchAction({ type: 'AFTER_ROLL_DECISION', decision: 'KEEP' }, actingPid);

    const rerollBtn = $('#btn-reroll');
    if (rerollBtn) rerollBtn.onclick = () => dispatchAction({ type: 'AFTER_ROLL_DECISION', decision: 'REROLL' }, actingPid);

    const rocketBtn = $('#btn-rocket-double');
    if (rocketBtn) rocketBtn.onclick = () => dispatchAction({ type: 'AFTER_ROLL_DECISION', decision: 'ROCKET_DOUBLE' }, actingPid);
  }

  // =========================================================
  // 7. RACE OVER & GAME OVER (Team Champion + Sweep Bonus + MVP Cards)
  // =========================================================
  function renderRaceOver() {
    const st = viewState;
    const sum = st.raceSummary;
    const r1 = sum.firstKey ? st.racers.find(r => r.key === sum.firstKey) : null;
    const r2 = sum.secondKey ? st.racers.find(r => r.key === sum.secondKey) : null;
    const p1 = r1 ? st.players.find(p => p.id === r1.playerId) : null;
    const p2 = r2 ? st.players.find(p => p.id === r2.playerId) : null;
    const sorted = st.players.slice().sort((a, b) => b.score - a.score);
    const sweepTeam = sum.sweepTeamId ? st.teams[sum.sweepTeamId] : null;

    appEl.innerHTML = `
      <div class="hero" style="background:linear-gradient(135deg,#FFB300,#FF6F00);">
        <div class="hero-emojis">🏆🥇🥈🎉</div>
        <h1>第 ${sum.raceNum} 場比賽結束！</h1>
        <p>${p1 ? `🥇 ${escapeHtml(p1.name)} (${window.MA_RACER_MAP[r1.racerId].name}) +${sum.goldPts}分` : ''}
           ${p2 ? ` ｜ 🥈 ${escapeHtml(p2.name)} (${window.MA_RACER_MAP[r2.racerId].name}) +${sum.silverPts}分` : ''}</p>
        ${sum.timedOut ? `<div class="badge mt-2" style="background:#FFF3E0;color:#E65100;font-size:0.86rem;">⏱️ 已達每人 30 回合上限 — 依目前所在格數判定名次！</div>` : ''}
        ${sweepTeam ? `<div class="badge mt-2" style="font-size:0.9rem;">🔥 ${sweepTeam.badge} ${escapeHtml(sweepTeam.name)} 完美包辦金銀！額外 +2 團隊分！</div>` : ''}
      </div>

      ${renderTeamVsBarHtml(st)}

      <div class="panel">
        <div class="panel-title">📊 目前個人積分榜</div>
        <div class="player-list">
          ${sorted.map((p, i) => `
            <div class="player-row">
              <div class="player-left">
                <span style="font-weight:900;width:24px;">#${i + 1}</span>
                <span class="avatar-circle" style="background:${p.color};">${escapeHtml(p.name[0])}</span>
                <span>${p.teamId && st.teams[p.teamId] ? st.teams[p.teamId].badge : ''}${escapeHtml(p.name)}</span>
              </div>
              <div style="font-weight:900;">
                🥇${p.goldCount} 🥈${p.silverCount} ⭐${p.bonusPts} →
                <span style="color:var(--red);font-size:1.1rem;">${p.score} 分</span>
              </div>
            </div>
          `).join('')}
        </div>

        ${isHostUser() ? `
          <button class="btn btn-red btn-lg mt-3" id="btn-next-race">
            ${st.raceIndex + 1 >= st.totalRaces ? '👑 查看最終冠軍頒獎！' : `🏁 進入第 ${st.raceIndex + 2} 場比賽 ➡️`}
          </button>
        ` : `
          <div class="text-center mt-3" style="font-weight:800;color:var(--blue);">⏳ 等待房主進入下一場...</div>
        `}
      </div>
    `;

    const nextBtn = $('#btn-next-race');
    if (nextBtn) nextBtn.onclick = () => dispatchAction({ type: 'NEXT_RACE' });
  }

  function renderGameOver() {
    const st = viewState;
    const isBossMode = st.teamMode === 'boss' && !!st.bossState;
    const isTeam = !isBossMode && st.teamMode !== 'free';
    const awards = st.mvpAwards || [];

    if (isBossMode) {
      const bs = st.bossState;
      const bossDef = window.MA_BOSSES[bs.preset] || window.MA_BOSSES.elephant;
      const teamWon = bs.winner === 'challengers' || bs.winner === 'team';
      const sorted = st.players.slice().sort((a, b) => (b.stats?.lapsCompleted || 0) - (a.stats?.lapsCompleted || 0));
      const heroBg = teamWon
        ? 'linear-gradient(135deg,#1565C0,#2E7D32)'
        : 'linear-gradient(135deg,#B71C1C,#4A148C)';
      const heroTitle = teamWon ? '⚔️ 屠龍成功！挑戰者聯軍獲勝！' : `👹 魔王降臨！${bossDef.emoji}${bossDef.name} 統治運動會！`;
      const heroSub = `聯軍 ${bs.teamLaps} / ${bs.teamTargetLaps} 圈 vs ${bossDef.emoji}${bossDef.name} ${bs.bossLaps} / ${bs.bossTargetLaps} 圈${bs.enraged ? '（🔥 已進入暴走階段）' : ''}`;

      appEl.innerHTML = `
        <div class="hero" style="background:${heroBg};">
          <div class="hero-emojis">${teamWon ? '⚔️🏆🎉🔥' : '👹🔥👑💀'}</div>
          <h1>${escapeHtml(heroTitle)}</h1>
          <p>${escapeHtml(heroSub)}</p>
        </div>

        ${renderTeamVsBarHtml(st)}

        ${awards.length > 0 ? `
          <div class="panel">
            <div class="panel-title">🎖️ BOSS 戰特別頒獎（MVP 稱號）</div>
            <div class="mvp-grid">
              ${awards.map(a => `
                <div class="mvp-card">
                  <div class="mvp-icon">${a.icon}</div>
                  <div class="mvp-title">${a.title}</div>
                  <div class="mvp-winner">${escapeHtml(a.winner)}</div>
                  <div class="mvp-detail">${a.detail}</div>
                </div>
              `).join('')}
            </div>
          </div>
        ` : ''}

        <div class="panel">
          <div class="panel-title">🏅 BOSS 討伐戰圈數成績單</div>
          <div class="player-list">
            ${sorted.map((p, i) => {
              const isB = p.id === st.bossPlayerId;
              const laps = p.stats?.lapsCompleted || 0;
              const hits = p.stats?.bossHitsTaken || 0;
              return `
                <div class="player-row" style="${isB ? 'background:#FFEBEE;border-color:#B71C1C;' : (teamWon ? 'background:#E8F5E9;' : '')}">
                  <div class="player-left">
                    <span style="font-size:1.2rem;">${isB ? '👹' : `#${i + 1}`}</span>
                    <span class="avatar-circle" style="background:${p.color};">${escapeHtml(p.name[0])}</span>
                    <span>${isB ? `${bossDef.emoji} ` : '⚔️ '}${escapeHtml(p.name)}</span>
                  </div>
                  <div style="font-weight:900;">
                    ${!isB && hits > 0 ? `<span class="text-muted" style="font-size:0.78rem;margin-right:6px;">🛡️扛傷${hits}次</span>` : ''}
                    <span style="color:${isB ? '#B71C1C' : '#1565C0'};font-size:1.15rem;">${laps} 圈</span>
                  </div>
                </div>
              `;
            }).join('')}
          </div>

          <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:12px;">
            <button class="btn btn-blue btn-sm" id="btn-copy-summary" style="flex:1;">📋 複製戰報分享</button>
            <button class="btn btn-yellow btn-sm" id="btn-download-card" style="flex:1;">📸 儲存戰績圖卡</button>
          </div>

          ${isHostUser() ? `
            <button class="btn btn-green btn-lg mt-3" id="btn-play-again">🔄 回到房間再戰一局！</button>
          ` : `
            <div class="text-center mt-3" style="font-weight:800;color:var(--blue);">⏳ 等待房主開啟下一局...</div>
          `}
        </div>
      `;

      $('#btn-copy-summary').onclick = () => {
        const lines = [
          `👹 《搞怪運動會》BOSS 討伐戰 (3v1) 戰報！`,
          heroTitle,
          heroSub,
          ...sorted.map(p => `${p.id === st.bossPlayerId ? '👹 BOSS' : '⚔️ 聯軍'} ${p.name}: ${p.stats?.lapsCompleted || 0} 圈`),
          ...(awards.length ? ['', '🎖️ 特別稱號：', ...awards.map(a => `${a.icon} ${a.title}：${a.winner} (${a.detail})`)] : [])
        ];
        copyLink(lines.join('\n'));
      };

      $('#btn-download-card').onclick = () => {
        downloadSummaryPng(
          teamWon ? '⚔️ 挑戰者聯軍' : `👹 ${bossDef.name}`,
          teamWon ? `${bs.teamLaps}/${bs.teamTargetLaps}` : `${bs.bossLaps}/${bs.bossTargetLaps}`,
          sorted.map(p => ({ name: `${p.id === st.bossPlayerId ? '👹' : '⚔️'} ${p.name}`, score: p.stats?.lapsCompleted || 0 })),
          awards,
          { title: '👹 搞怪運動會 BOSS 討伐戰', unit: '圈', headerColor: teamWon ? '#1565C0' : '#B71C1C' }
        );
      };

      const againBtn = $('#btn-play-again');
      if (againBtn) againBtn.onclick = () => dispatchAction({ type: 'PLAY_AGAIN' });
      return;
    }

    const sorted = st.players.slice().sort((a, b) => b.score - a.score);
    const teamStandings = isTeam ? getTeamStandings(st) : [];
    const topScore = isTeam ? teamStandings[0].total : sorted[0].score;
    const winners = isTeam
      ? teamStandings.filter(t => t.total === topScore).map(t => `${t.team.badge} ${t.team.name}`).join(' & ')
      : sorted.filter(p => p.score === topScore).map(p => p.name).join(' & ');

    appEl.innerHTML = `
      <div class="hero" style="background:linear-gradient(135deg,#8E24AA,#E53935);">
        <div class="hero-emojis">👑🏆🎊🔥</div>
        <h1>${isTeam ? '冠軍隊伍' : '總冠軍'}：${escapeHtml(winners)}！</h1>
        <p>最高分 ${topScore} 分 — 搞怪運動會圓滿落幕！</p>
      </div>

      ${renderTeamVsBarHtml(st)}

      ${awards.length > 0 ? `
        <div class="panel">
          <div class="panel-title">🎖️ 搞笑特別頒獎（MVP 稱號）</div>
          <div class="mvp-grid">
            ${awards.map(a => `
              <div class="mvp-card">
                <div class="mvp-icon">${a.icon}</div>
                <div class="mvp-title">${a.title}</div>
                <div class="mvp-winner">${escapeHtml(a.winner)}</div>
                <div class="mvp-detail">${a.detail}</div>
              </div>
            `).join('')}
          </div>
        </div>
      ` : ''}

      <div class="panel">
        <div class="panel-title">🏅 最終個人成績單</div>
        <div class="player-list">
          ${sorted.map((p, i) => `
            <div class="player-row" style="${!isTeam && p.score === topScore ? 'background:var(--yellow-soft);' : ''}">
              <div class="player-left">
                <span style="font-size:1.2rem;">${i === 0 ? '👑' : `#${i + 1}`}</span>
                <span class="avatar-circle" style="background:${p.color};">${escapeHtml(p.name[0])}</span>
                <span>${p.teamId && st.teams[p.teamId] ? st.teams[p.teamId].badge : ''}${escapeHtml(p.name)}</span>
              </div>
              <div style="font-weight:900;">
                🥇${p.goldCount} 🥈${p.silverCount} ⭐${p.bonusPts} →
                <span style="color:var(--red);font-size:1.15rem;">${p.score} 分</span>
              </div>
            </div>
          `).join('')}
        </div>

        <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:12px;">
          <button class="btn btn-blue btn-sm" id="btn-copy-summary" style="flex:1;">📋 複製戰報分享</button>
          <button class="btn btn-yellow btn-sm" id="btn-download-card" style="flex:1;">📸 儲存戰績圖卡</button>
        </div>

        ${isHostUser() ? `
          <button class="btn btn-green btn-lg mt-3" id="btn-play-again">🔄 回到房間再玩一局！</button>
        ` : `
          <div class="text-center mt-3" style="font-weight:800;color:var(--blue);">⏳ 等待房主開啟下一局...</div>
        `}
      </div>
    `;

    $('#btn-copy-summary').onclick = () => {
      const lines = [
        `🏆 《搞怪運動會 Magical Athlete》戰報！`,
        `👑 ${isTeam ? '冠軍隊伍' : '總冠軍'}：${winners} (${topScore}分)`,
        ...(isTeam
          ? teamStandings.map((t, i) => `${i === 0 ? '🥇' : i === 1 ? '🥈' : `#${i + 1}`} ${t.team.badge} ${t.team.name}: ${t.total}分 (${t.members.map(m => m.name).join('、')})`)
          : sorted.map((p, i) => `${i === 0 ? '🥇' : i === 1 ? '🥈' : `#${i + 1}`} ${p.name}: ${p.score}分`)),
        ...(awards.length ? ['', '🎖️ 搞笑稱號：', ...awards.map(a => `${a.icon} ${a.title}：${a.winner} (${a.detail})`)] : [])
      ];
      copyLink(lines.join('\n'));
    };

    $('#btn-download-card').onclick = () => downloadSummaryPng(winners, topScore, isTeam ? teamStandings.map(t => ({ name: `${t.team.badge} ${t.team.name} (${t.members.map(m => m.name).join('、')})`, score: t.total })) : sorted, awards);

    const againBtn = $('#btn-play-again');
    if (againBtn) againBtn.onclick = () => dispatchAction({ type: 'PLAY_AGAIN' });
  }

  function downloadSummaryPng(winners, topScore, sorted, awards, opts = {}) {
    const unit = opts.unit || '分';
    const title = opts.title || '🏆 搞怪運動會 戰績頒獎';
    const headerColor = opts.headerColor || '#E53935';
    const canvas = document.createElement('canvas');
    canvas.width = 760;
    canvas.height = 920;
    const ctx = canvas.getContext('2d');

    ctx.fillStyle = '#FFF5E4';
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    // Header
    ctx.fillStyle = headerColor;
    ctx.fillRect(0, 0, canvas.width, 190);
    ctx.strokeStyle = '#1A1A2E';
    ctx.lineWidth = 8;
    ctx.strokeRect(4, 4, canvas.width - 8, canvas.height - 8);

    ctx.fillStyle = '#FFFFFF';
    ctx.font = '900 44px "Noto Sans TC", sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(title, canvas.width / 2, 82);
    ctx.fillStyle = '#FFD600';
    ctx.font = '900 32px "Noto Sans TC", sans-serif';
    ctx.fillText(`👑 勝方：${winners} (${topScore} ${unit})`, canvas.width / 2, 145);

    // Standings
    let y = 250;
    ctx.textAlign = 'left';
    sorted.forEach((p, i) => {
      ctx.fillStyle = i === 0 ? '#FFF8DC' : '#FFFFFF';
      ctx.fillRect(46, y - 34, 668, 56);
      ctx.strokeStyle = '#1A1A2E';
      ctx.lineWidth = 3;
      ctx.strokeRect(46, y - 34, 668, 56);

      ctx.fillStyle = '#1A1A2E';
      ctx.font = '900 26px "Noto Sans TC", sans-serif';
      ctx.fillText(`${i === 0 ? '👑' : `#${i + 1}`} ${p.name}`, 70, y + 4);
      ctx.textAlign = 'right';
      ctx.fillStyle = '#E53935';
      ctx.fillText(`${p.score} ${unit}`, 690, y + 4);
      ctx.textAlign = 'left';
      y += 70;
    });

    // MVP Awards
    if (awards.length > 0) {
      y += 18;
      ctx.fillStyle = '#1A1A2E';
      ctx.font = '900 28px "Noto Sans TC", sans-serif';
      ctx.fillText('🎖️ 特別稱號', 46, y);
      y += 38;
      awards.forEach(a => {
        ctx.fillStyle = '#1A1A2E';
        ctx.font = '700 24px "Noto Sans TC", sans-serif';
        ctx.fillText(`${a.icon} ${a.title}：${a.winner}（${a.detail}）`, 56, y);
        y += 42;
      });
    }

    const link = document.createElement('a');
    link.download = `magical-athlete-result-${Date.now()}.png`;
    link.href = canvas.toDataURL('image/png');
    link.click();
    showToast('📸 已下載戰績圖卡 PNG！');
  }

  // --- SHARED RACER CARD RENDERER (with Category Tag #6) ---
  function renderRacerCard(r, opts = {}) {
    const cat = window.MA_CATEGORIES[r.cat];
    const cls = `racer-card ${opts.disabled ? 'disabled' : ''} ${opts.selected ? 'selected' : ''} ${opts.previewed ? 'previewed' : ''}`;
    return `
      <div class="${cls}" ${opts.clickable ? `data-racer="${r.id}"` : ''}>
        <div class="racer-card-head">
          <div style="display:flex;align-items:center;gap:8px;">
            <div class="racer-emoji-box" style="background:${r.color}33;">${r.emoji}</div>
            <div>
              <div class="racer-name">${r.name}</div>
              <div class="racer-en">${r.en}</div>
            </div>
          </div>
          <div style="display:flex;flex-direction:column;align-items:flex-end;gap:3px;">
            <span class="badge badge-tier-${r.tier}">${r.tier}</span>
            ${cat ? `<span class="cat-badge">${cat.label}</span>` : ''}
          </div>
        </div>
        <div class="racer-desc">${r.desc}</div>
        ${opts.extraTag ? `<div style="font-size:0.75rem;font-weight:900;color:var(--red);">${opts.extraTag}</div>` : ''}
      </div>
    `;
  }

  function escapeHtml(str) {
    return String(str || '').replace(/[&<>"']/g, s => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[s]));
  }

  // --- TOPBAR BUTTONS ---
  $('#btn-home-brand').onclick = () => {
    if (mode !== 'home' && !confirm('確定要離開目前房間回到主選單嗎？')) return;
    goHome();
  };

  btnShowQr.onclick = showQRModal;

  btnTvMode.onclick = () => {
    tvMode = !tvMode;
    document.body.classList.toggle('tv-mode', tvMode);
    btnTvMode.style.background = tvMode ? '#43A047' : '';
    btnTvMode.style.color = tvMode ? '#fff' : '';
    showToast(tvMode ? '📺 已開啟大螢幕觀戰模式！' : '📱 已返回一般操作模式');
    render();
  };

  $('#btn-fullscreen').onclick = () => {
    if (!document.fullscreenElement) {
      document.documentElement.requestFullscreen().catch(() => showToast('此瀏覽器不支援全螢幕（可透過「加入主畫面」獲得全螢幕體驗）'));
    } else {
      document.exitFullscreen().catch(() => {});
    }
  };

  $('#btn-codex').onclick = () => {
    const html = `<div class="racer-grid">${window.MA_RACERS.map(r => renderRacerCard(r)).join('')}</div>`;
    openModal('📖 36 位搞怪運動員圖鑑', html);
  };

  $('#btn-rules').onclick = () => {
    openModal('❓ 搞怪運動會快速規則', `
      <div style="font-weight:700;line-height:1.65;font-size:0.92rem;">
        <p><b>1. 蛇形選秀：</b>每位玩家輪流招募 4 名奇葩運動員（2 人雙角模式則招募 8 名）。</p>
        <p><b>2. 四場比賽：</b>依序在 <b>溫和賽道</b> 與 <b>瘋狂賽道</b> 交替進行（亦可在大廳自訂全瘋狂賽道），越後面分數越高（🥇 3/4/5/6分，🥈 1/2/3/4分）。</p>
        <p><b>3. 秘密派兵：</b>每場開始前同時秘密派出選手，每位選手整局只能出賽一次！</p>
        <p><b>4. 混亂開跑：</b>輪流擲骰發動超破壞平衡的角色能力！只要第 2 名衝過第 30 格即結束；為防卡關，一般／組隊模式<b>每場每人最多 30 回合</b>，滿回合依所在格數排位（BOSS 模式除外）。</p>
        <p><b>5. 貼心聚會功能：</b>右下角可發送飄屏表情、點賽道棋子/機關格可看說明、房主可開 <b>📺 大螢幕模式</b> 或按 <b>⚙️ 管理</b> 防止朋友斷線卡關！</p>
      </div>
    `);
  };

  $('#btn-mute').onclick = () => {
    const m = window.MA_SFX.toggleMute();
    $('#btn-mute').textContent = m ? '🔇' : '🔊';
  };

  render();
})();
