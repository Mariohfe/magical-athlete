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

  function renderEmoteDock() {
    if (mode === 'home' || !viewState) {
      emoteDock.classList.add('hidden');
      return;
    }
    emoteDock.classList.remove('hidden');
    emoteDock.innerHTML = `
      ${emoteTrayOpen ? `
        <div class="emote-tray">
          ${EMOTE_LIST.map(em => `<button class="emote-btn" data-send-emote="${em}">${em}</button>`).join('')}
        </div>
      ` : ''}
      <button class="btn btn-yellow btn-sm" id="btn-toggle-emote" style="border-radius:999px;padding:7px 12px;">
        ${emoteTrayOpen ? '✕' : '😄 表情'}
      </button>
    `;
    $('#btn-toggle-emote').onclick = () => {
      emoteTrayOpen = !emoteTrayOpen;
      renderEmoteDock();
    };
    emoteDock.querySelectorAll('[data-send-emote]').forEach(btn => {
      btn.onclick = () => {
        const emoji = btn.dataset.sendEmote;
        const me = viewState.players.find(p => p.id === myPlayerId);
        const senderName = me ? me.name : (savedName || '玩家');
        if (net && (mode === 'host' || mode === 'client')) {
          net.sendEmote(emoji, senderName);
        } else {
          spawnFloatingEmote({ emoji, senderName });
        }
        emoteTrayOpen = false;
        renderEmoteDock();
      };
    });
  }

  function spawnFloatingEmote({ emoji, senderName }) {
    window.MA_SFX.emote();
    const el = document.createElement('div');
    el.className = 'emote-float';
    el.style.left = (12 + Math.random() * 68) + '%';
    el.innerHTML = `<span style="font-size:1.45rem;">${emoji}</span><span>${escapeHtml(senderName || '')}</span>`;
    emoteLayer.appendChild(el);
    setTimeout(() => el.remove(), 2700);
  }

  // --- COMIC POPUP BANNERS & HOP ANIMATIONS (#2) ---
  function processNewEvents(st) {
    hoppedRacerKeys = new Set();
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
        const td = window.MA_RACER_MAP[tr.racerId];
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
      openModal('🏁 第 30 格 — 終點線', '<p style="font-weight:700;">第 1 名衝線獲得金牌獎盃，第 2 名衝線獲得銀牌並立刻結束本場比賽！（若有死板鬼在場，其他選手必須剛好停在第 30 格）</p>');
    } else if (sp) {
      openModal(`${sp.icon} 第 ${spaceNum} 格 — ${sp.label}`, `<p style="font-weight:700;">${sp.info}</p>`);
    } else if (spaceNum === 20) {
      openModal('🎈 第 20 格 — 第 2 個彎道', '<p style="font-weight:700;">飛船 (Blimp) 的分界點！到達第 20 格前主要移動 +3，到達/超過第 20 格後主要移動 -1。</p>');
    }
  }

  // --- RENDER DISPATCHER ---
  function render() {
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
  // 2. LOBBY (QR Code + Bot Rename + Custom Tracks + 2P Double Mode)
  // =========================================================
  function renderLobby() {
    const st = viewState;
    const isHost = isHostUser();
    const joinUrl = net ? net.getJoinUrl() : '';
    const presetInfo = window.MA_TRACK_PRESETS[st.trackPreset] || window.MA_TRACK_PRESETS.standard;

    const playersHtml = st.players.map(p => {
      const canRename = isHost && (p.isAI || mode === 'local');
      return `
      <div class="player-row">
        <div class="player-left">
          <span class="avatar-circle" style="background:${p.color};">${escapeHtml(p.name[0])}</span>
          <span>${escapeHtml(p.name)}</span>
          ${p.isHost ? '<span class="badge badge-host">房主</span>' : ''}
          ${p.id === myPlayerId ? '<span class="badge badge-me">你</span>' : ''}
          ${p.isAI ? '<span class="badge badge-ai">AI 電腦</span>' : ''}
          ${!p.connected && !p.isAI ? '<span class="badge" style="background:#FFCDD2;">離線</span>' : ''}
        </div>
        <div style="display:flex;gap:6px;align-items:center;">
          ${canRename ? `<button class="btn btn-yellow btn-sm" data-rename="${p.id}" title="改名">✏️</button>` : ''}
          ${isHost && !p.isHost ? `<button class="btn btn-sm" data-kick="${p.id}" title="移除">✕</button>` : ''}
        </div>
      </div>
    `;
    }).join('');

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
        <div class="player-list">${playersHtml}</div>

        ${isHost ? `
          <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:12px;">
            <button class="btn btn-yellow btn-sm" id="btn-add-bot" ${st.players.length >= 6 ? 'disabled' : ''}>➕ 加入 AI 電腦</button>
            ${mode === 'local' ? `<button class="btn btn-blue btn-sm" id="btn-add-human" ${st.players.length >= 6 ? 'disabled' : ''}>➕ 加入本機玩家</button>` : ''}
            <button class="btn btn-sm" id="btn-toggle-races">🏁 賽制：${st.totalRaces === 4 ? '標準 4 場' : '快速 2 場'}</button>
            <button class="btn btn-sm" id="btn-cycle-track">🛣️ 賽道：${presetInfo.label}</button>
            ${st.players.length === 2 ? `
              <button class="btn btn-sm ${st.doubleRacerMode ? 'btn-purple' : ''}" id="btn-toggle-double">
                👥 2人變體：${st.doubleRacerMode ? '雙角大亂鬥 (每場4隻)' : '1對1 單角'}
              </button>
            ` : ''}
          </div>
          <button class="btn btn-red btn-lg mt-3" id="btn-start-game" ${st.players.length < 2 ? 'disabled' : ''}>
            🚀 開始蛇形選秀！（需至少 2 人）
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

    if (isHost) {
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
          inp.focus();
          inp.select();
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
      $('#btn-toggle-races').onclick = () => engine.setTotalRaces(st.totalRaces === 4 ? 2 : 4);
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
  // 3. SNAKE DRAFT (Two-Step Tap Preview & Sticky Confirm #6)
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
          return `<span class="badge" style="background:${r.color};color:#fff;font-size:0.82rem;padding:4px 10px;">${r.emoji} ${r.name}</span>`;
        }).join(' ')
      : '<span class="text-muted">尚未招募選手</span>';

    appEl.innerHTML = `
      <div class="panel" style="background:var(--yellow-soft);">
        <div class="panel-title">
          📋 蛇形選秀 — 第 ${d.round} / ${d.totalRounds} 輪
          ${isHostUser() ? `<button class="btn btn-sm" id="btn-host-ctrl" style="margin-left:auto;">⚙️ 管理</button>` : ''}
        </div>
        <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;font-weight:900;">
          <span class="avatar-circle" style="background:${currentPlayer.color};">${escapeHtml(currentPlayer.name[0])}</span>
          <span>輪到 <span style="color:var(--red);">${escapeHtml(currentPlayer.name)}</span> 招募選手！</span>
          ${isMyTurn ? '<span class="badge badge-host">👉 撳卡片預覽再確認！</span>' : '<span class="badge">等待對方選擇...</span>'}
        </div>
        <div class="mt-2" style="font-size:0.84rem;font-weight:800;">
          ${escapeHtml(me ? me.name : '你')} 的隊伍：${myHandHtml}
        </div>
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
  // 4. SECRET RACER SELECTION (Supports 2P Double-Racer + Two-Step Confirm)
  // =========================================================
  function renderSelectRacer() {
    const st = viewState;
    const raceCfg = window.MA_RACES[st.raceIndex];
    const track = window.MA_TRACKS[st.trackId];

    let actingPlayer = st.players.find(p => p.id === myPlayerId);
    if (mode === 'local') {
      const pendingHuman = st.players.find(p => !p.isAI && !p.aiTakeover && (st.selections[p.id] || []).length < st.racersPerPlayer);
      if (pendingHuman) actingPlayer = pendingHuman;
    }

    const myPicks = actingPlayer ? (st.selections[actingPlayer.id] || []) : [];
    const needMore = actingPlayer && myPicks.length < st.racersPerPlayer && canControl(actingPlayer.id);

    if (previewRacerId && (!actingPlayer || myPicks.includes(previewRacerId) || actingPlayer.used.includes(previewRacerId))) {
      previewRacerId = null;
    }

    const statusHtml = st.players.map(p => {
      const count = (st.selections[p.id] || []).length;
      const done = count >= st.racersPerPlayer;
      return `
        <div class="score-pill" style="background:${done ? '#C8E6C9' : '#fff'};">
          <span class="avatar-circle" style="width:22px;height:22px;font-size:0.7rem;background:${p.color};">${escapeHtml(p.name[0])}</span>
          <span>${escapeHtml(p.name)}</span>
          <span>${done ? '✅ 已鎖定' : `⏳ ${count}/${st.racersPerPlayer}`}</span>
        </div>
      `;
    }).join('');

    const handHtml = actingPlayer ? actingPlayer.hand.map(rid => {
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
      <div class="panel" style="background:${st.trackId === 'wild' ? '#FFF3E0' : '#E8F5E9'};">
        <div class="panel-title">
          🏁 第 ${raceCfg.raceNum} / ${st.totalRaces} 場 — 秘密派兵！
          ${isHostUser() ? `<button class="btn btn-sm" id="btn-host-ctrl" style="margin-left:auto;">⚙️ 管理</button>` : ''}
        </div>
        <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;font-weight:800;">
          <span class="track-badge ${st.trackId === 'wild' ? 'track-wild' : 'track-mild'}">${track.name}</span>
          <span class="badge">🥇 冠軍 +${raceCfg.gold}分</span>
          <span class="badge" style="background:#E0E0E0;">🥈 亞軍 +${raceCfg.silver}分</span>
        </div>
        <p class="text-muted mt-2" style="margin-bottom:0;">${track.subtitle}（本場需派出 ${st.racersPerPlayer} 名選手）</p>
      </div>

      <div class="score-strip">${statusHtml}</div>

      <div class="panel">
        <div class="panel-title">
          ${!needMore ? '✅ 已鎖定出賽選手！等待其他玩家...' : `👉 ${escapeHtml(actingPlayer.name)}，請派出第 ${myPicks.length + 1} / ${st.racersPerPlayer} 名選手：`}
        </div>
        <div class="racer-grid">${handHtml}</div>
      </div>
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
        const def = window.MA_RACER_MAP[r.racerId];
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
  // 6. LIVE RACE BOARD & STICKY THUMB CONTROLS
  // =========================================================
  function renderRace() {
    const st = viewState;
    const raceCfg = window.MA_RACES[st.raceIndex];
    const track = window.MA_TRACKS[st.trackId];
    const currentRacer = getCurrentRacerFromState(st);
    const currentPlayer = st.players.find(p => p.id === currentRacer.playerId);
    const isMyTurn = canControl(currentRacer.playerId);

    const scoreStripHtml = st.players.map(p => {
      const myRacers = st.racers.filter(x => x.playerId === p.id);
      const emojis = myRacers.map(r => window.MA_RACER_MAP[r.racerId].emoji).join('');
      return `
        <div class="score-pill ${p.id === currentPlayer.id ? 'active-turn' : ''}">
          <span class="avatar-circle" style="width:22px;height:22px;font-size:0.72rem;background:${p.color};">${escapeHtml(p.name[0])}</span>
          <span>${escapeHtml(p.name)}</span>
          ${p.aiTakeover ? '<span>🤖</span>' : ''}
          <span>${emojis}</span>
          <span class="badge" style="background:#fff;">${p.score}分</span>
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

    const startTokens = renderTokensAtSpace(0, currentRacer.key);

    const orderedSpaces = [];
    for (let row = 0; row < 5; row++) {
      const start = row * 6 + 1;
      const rowArr = [];
      for (let c = 0; c < 6; c++) rowArr.push(start + c);
      if (row % 2 === 1) rowArr.reverse();
      orderedSpaces.push(...rowArr);
    }

    const cellsHtml = orderedSpaces.map(num => {
      const sp = track.spaces[num];
      let cls = 'track-cell';
      const clickableSpace = (num === 30 || num === 20 || !!sp);
      if (clickableSpace) cls += ' clickable-space';
      if (num === 30) cls += ' space-finish';
      else if (sp) {
        if (sp.type === 'move') cls += sp.delta > 0 ? ' space-move-plus' : ' space-move-minus';
        else if (sp.type === 'trip') cls += ' space-trip';
        else if (sp.type === 'star') cls += ' space-star';
      }
      if (num === 20) cls += ' space-corner2';

      const row = Math.floor((num - 1) / 6);
      const isRowEnd = (num % 6 === 0);
      let arrow = isRowEnd ? '↓' : (row % 2 === 0 ? '→' : '←');
      if (num === 30) arrow = '🏁';

      let specialHtml = '';
      if (num === 30) specialHtml = `<div class="cell-special" style="background:#fff;border-radius:4px;padding:0 2px;">終點</div>`;
      else if (sp) specialHtml = `<div class="cell-special">${sp.icon}${sp.label}</div>`;
      else if (num === 20) specialHtml = `<div class="cell-special" style="color:var(--blue);font-size:0.62rem;">彎道2</div>`;

      return `
        <div class="${cls}" ${clickableSpace ? `data-inspect-space="${num}"` : ''}>
          <div class="cell-top"><span>${num}</span><span>${arrow}</span></div>
          ${specialHtml}
          <div class="cell-tokens">${renderTokensAtSpace(num, currentRacer.key)}</div>
        </div>
      `;
    }).join('');

    const waitingPanelHtml = !isMyTurn ? `
      <div class="action-panel">
        <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;">
          <div>
            <div style="font-weight:900;font-size:1rem;">
              ⏳ 輪到 <span style="color:${currentPlayer.color};">${escapeHtml(currentPlayer.name)}</span>（${window.MA_RACER_MAP[currentRacer.racerId].emoji} ${window.MA_RACER_MAP[currentRacer.racerId].name}）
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
      const def = window.MA_RACER_MAP[r.racerId];
      const effId = getClientEffectivePower(st, r);
      const effDef = window.MA_RACER_MAP[effId];
      const status = r.eliminated ? '💀 淘汰' : r.finishedRank === 1 ? '🥇 冠軍' : r.finishedRank === 2 ? '🥈 亞軍' : r.tripped ? '💫 絆倒' : `第 ${r.pos} 格`;
      return `
        <div class="roster-item ${r.key === currentRacer.key ? 'turn-now' : ''} ${r.eliminated ? 'eliminated' : ''}" data-inspect-racer="${r.key}" style="cursor:pointer;">
          <div style="display:flex;justify-content:space-between;align-items:center;font-weight:900;">
            <span>${def.emoji} ${def.name}</span>
            <span style="color:${p.color};">${escapeHtml(p.name)}</span>
          </div>
          <div style="font-size:0.72rem;color:#444;margin:3px 0;">
            ${effId !== r.racerId ? `<b>[能力：${effDef.emoji}${effDef.name}]</b> ` : ''}${effDef.desc}
          </div>
          <div style="font-weight:800;font-size:0.74rem;color:var(--blue);">${status}</div>
        </div>
      `;
    }).join('');

    const logsHtml = st.logs.slice(0, 15).map(l => `<div class="log-entry">${l.icon} ${escapeHtml(l.text)}</div>`).join('');

    appEl.innerHTML = `
      <div class="score-strip">${scoreStripHtml}</div>
      ${commentaryHtml}

      <div class="panel ${shouldShakeBoard ? 'shake-hit' : ''}" id="race-panel" style="padding:12px;">
        <div class="track-header">
          <span class="track-badge ${st.trackId === 'wild' ? 'track-wild' : 'track-mild'}">
            第 ${raceCfg.raceNum}/${st.totalRaces} 場・${track.name}
          </span>
          <div style="display:flex;align-items:center;gap:6px;">
            <span style="font-weight:900;font-size:0.84rem;">🥇+${raceCfg.gold} 🥈+${raceCfg.silver}</span>
            ${isHostUser() ? `<button class="btn btn-sm" id="btn-host-ctrl" style="padding:4px 8px;font-size:0.75rem;">⚙️ 管理</button>` : ''}
          </div>
        </div>

        <div class="start-bar">
          <div style="font-weight:900;font-size:0.88rem;">🚦 起跑線 (0)</div>
          <div class="cell-tokens">${startTokens || '<span class="text-muted" style="font-size:0.75rem;">全員已出發</span>'}</div>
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

    // Bind inspect clicks (#7)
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

    // Render Sticky Bottom Thumb Action Bar when it's YOUR turn (#1)
    if (isMyTurn) {
      setThumbBar(buildThumbControlsHtml(st, currentPlayer, currentRacer));
      bindRaceButtons(st, currentPlayer.id);
    } else {
      setThumbBar('');
    }
  }

  function renderTokensAtSpace(spaceNum, currentRacerKey) {
    const list = viewState.racers.filter(r => !r.eliminated && r.pos === spaceNum);
    return list.map(r => {
      const p = viewState.players.find(x => x.id === r.playerId);
      const def = window.MA_RACER_MAP[r.racerId];
      const isCur = r.key === currentRacerKey && r.finishedRank === null;
      const didHop = hoppedRacerKeys.has(r.key);
      const tag = r.finishedRank === 1 ? '🥇' : r.finishedRank === 2 ? '🥈' : (r.tripped ? '💫' : '');
      return `
        <div class="token clickable ${isCur ? 'is-current' : ''} ${r.tripped ? 'is-tripped' : ''} ${didHop ? 'token-hop' : ''}"
             style="background:${p.color};"
             data-inspect-racer="${r.key}"
             title="${escapeHtml(p.name)} - ${def.name}">
          ${def.emoji}
          ${tag ? `<span class="token-tag">${tag}</span>` : ''}
        </div>
      `;
    }).join('');
  }

  function getClientEffectivePower(st, racer) {
    let eff = racer.effectiveId;
    if (eff === 'copycat') {
      const active = st.racers.filter(r => !r.eliminated && r.finishedRank === null);
      const maxPos = Math.max(...active.map(r => r.pos));
      const leaders = active.filter(r => r.pos === maxPos && r.key !== racer.key);
      if (leaders.length > 0) {
        const le = leaders[0].effectiveId;
        if (le !== 'copycat' && le !== 'egg' && le !== 'twin' && le !== 'mastermind') eff = le;
      }
    }
    return eff;
  }

  function buildThumbControlsHtml(st, currentPlayer, currentRacer) {
    const def = window.MA_RACER_MAP[currentRacer.racerId];
    const effPower = getClientEffectivePower(st, currentRacer);
    const effDef = window.MA_RACER_MAP[effPower];
    const diceVal = st.pendingRoll ? st.pendingRoll.die : (st.lastDice ? st.lastDice.value : '🎲');
    const activeOthers = st.racers.filter(r => !r.eliminated && r.finishedRank === null && r.key !== currentRacer.key);

    let controlsHtml = '';
    if (st.turnStage === 'BEFORE_MAIN') {
      if (effPower === 'hypnotist') {
        controlsHtml = `
          <div style="font-weight:800;font-size:0.84rem;">🌀 催眠傳送對手到第 ${currentRacer.pos} 格：</div>
          <div class="action-buttons" style="margin-top:6px;">
            ${activeOthers.map(o => {
              const op = st.players.find(x => x.id === o.playerId);
              const od = window.MA_RACER_MAP[o.racerId];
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
              const od = window.MA_RACER_MAP[o.racerId];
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
          altHtml = `<button class="btn btn-orange btn-sm" id="btn-legs-move" style="width:100%;margin-top:6px;">🦵 大長腿：不擲骰直接 +5 格</button>`;
        } else if (effPower === 'flip_flop' && activeOthers.length > 0) {
          altHtml = `<div class="action-buttons" style="margin-top:6px;">` + activeOthers.map(o => {
            const op = st.players.find(x => x.id === o.playerId);
            const od = window.MA_RACER_MAP[o.racerId];
            return `<button class="btn btn-blue btn-sm" data-swap-target="${o.key}">🩴 換位 ${od.emoji}${escapeHtml(op.name)}(${o.pos}格)</button>`;
          }).join('') + `</div>`;
        }
        controlsHtml = `<button class="btn btn-red btn-lg" id="btn-roll-dice">🎲 擲骰子前進！</button>${altHtml}`;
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
          <span style="color:var(--red);">👉 輪到你！</span>
          <span>${escapeHtml(currentPlayer.name)}（${def.emoji} ${def.name}）</span>
          ${effPower !== currentRacer.racerId ? `<span class="badge" style="margin-left:4px;">模仿:${effDef.emoji}</span>` : ''}
        </div>
        <div class="dice-3d ${st.lastDice && Date.now() - st.lastDice.ts < 800 ? 'rolling' : ''}" style="width:40px;height:40px;font-size:1.35rem;">${diceVal}</div>
      </div>
      ${controlsHtml}
    `;
  }

  function bindRaceButtons(st, actingPid) {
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
  // 7. RACE OVER & GAME OVER (with MVP Awards + PNG Share Card #8)
  // =========================================================
  function renderRaceOver() {
    const st = viewState;
    const sum = st.raceSummary;
    const r1 = sum.firstKey ? st.racers.find(r => r.key === sum.firstKey) : null;
    const r2 = sum.secondKey ? st.racers.find(r => r.key === sum.secondKey) : null;
    const p1 = r1 ? st.players.find(p => p.id === r1.playerId) : null;
    const p2 = r2 ? st.players.find(p => p.id === r2.playerId) : null;
    const sorted = st.players.slice().sort((a, b) => b.score - a.score);

    appEl.innerHTML = `
      <div class="hero" style="background:linear-gradient(135deg,#FFB300,#FF6F00);">
        <div class="hero-emojis">🏆🥇🥈🎉</div>
        <h1>第 ${sum.raceNum} 場比賽結束！</h1>
        <p>${p1 ? `🥇 ${escapeHtml(p1.name)} (${window.MA_RACER_MAP[r1.racerId].name}) +${sum.goldPts}分` : ''}
           ${p2 ? ` ｜ 🥈 ${escapeHtml(p2.name)} (${window.MA_RACER_MAP[r2.racerId].name}) +${sum.silverPts}分` : ''}</p>
      </div>

      <div class="panel">
        <div class="panel-title">📊 目前積分排行榜</div>
        <div class="player-list">
          ${sorted.map((p, i) => `
            <div class="player-row">
              <div class="player-left">
                <span style="font-weight:900;width:24px;">#${i + 1}</span>
                <span class="avatar-circle" style="background:${p.color};">${escapeHtml(p.name[0])}</span>
                <span>${escapeHtml(p.name)}</span>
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
    const sorted = st.players.slice().sort((a, b) => b.score - a.score);
    const topScore = sorted[0].score;
    const winners = sorted.filter(p => p.score === topScore).map(p => p.name).join(' & ');
    const awards = st.mvpAwards || [];

    appEl.innerHTML = `
      <div class="hero" style="background:linear-gradient(135deg,#8E24AA,#E53935);">
        <div class="hero-emojis">👑🏆🎊🔥</div>
        <h1>總冠軍：${escapeHtml(winners)}！</h1>
        <p>最高分 ${topScore} 分 — 搞怪運動會圓滿落幕！</p>
      </div>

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
        <div class="panel-title">🏅 最終成績單</div>
        <div class="player-list">
          ${sorted.map((p, i) => `
            <div class="player-row" style="${p.score === topScore ? 'background:var(--yellow-soft);' : ''}">
              <div class="player-left">
                <span style="font-size:1.2rem;">${i === 0 ? '👑' : `#${i + 1}`}</span>
                <span class="avatar-circle" style="background:${p.color};">${escapeHtml(p.name[0])}</span>
                <span>${escapeHtml(p.name)}</span>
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
        `👑 總冠軍：${winners} (${topScore}分)`,
        ...sorted.map((p, i) => `${i === 0 ? '🥇' : i === 1 ? '🥈' : `#${i + 1}`} ${p.name}: ${p.score}分`),
        ...(awards.length ? ['', '🎖️ 搞笑稱號：', ...awards.map(a => `${a.icon} ${a.title}：${a.winner} (${a.detail})`)] : [])
      ];
      copyLink(lines.join('\n'));
    };

    $('#btn-download-card').onclick = () => downloadSummaryPng(winners, topScore, sorted, awards);

    const againBtn = $('#btn-play-again');
    if (againBtn) againBtn.onclick = () => dispatchAction({ type: 'PLAY_AGAIN' });
  }

  function downloadSummaryPng(winners, topScore, sorted, awards) {
    const canvas = document.createElement('canvas');
    canvas.width = 760;
    canvas.height = 920;
    const ctx = canvas.getContext('2d');

    ctx.fillStyle = '#FFF5E4';
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    // Header
    ctx.fillStyle = '#E53935';
    ctx.fillRect(0, 0, canvas.width, 190);
    ctx.strokeStyle = '#1A1A2E';
    ctx.lineWidth = 8;
    ctx.strokeRect(4, 4, canvas.width - 8, canvas.height - 8);

    ctx.fillStyle = '#FFFFFF';
    ctx.font = '900 44px "Noto Sans TC", sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('🏆 搞怪運動會 戰績頒獎', canvas.width / 2, 82);
    ctx.fillStyle = '#FFD600';
    ctx.font = '900 32px "Noto Sans TC", sans-serif';
    ctx.fillText(`👑 總冠軍：${winners} (${topScore} 分)`, canvas.width / 2, 145);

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
      ctx.fillText(`${p.score} 分`, 690, y + 4);
      ctx.textAlign = 'left';
      y += 70;
    });

    // MVP Awards
    if (awards.length > 0) {
      y += 18;
      ctx.fillStyle = '#1A1A2E';
      ctx.font = '900 28px "Noto Sans TC", sans-serif';
      ctx.fillText('🎖️ 搞笑特別稱號', 46, y);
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
        <p><b>4. 混亂開跑：</b>輪流擲骰發動超破壞平衡的角色能力！只要第 2 名衝過第 30 格，該場立刻結束。</p>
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
