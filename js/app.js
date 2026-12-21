// 搞怪運動會 Magical Athlete — UI & Multiplayer Controller

(function () {
  const $ = (sel) => document.querySelector(sel);
  const appEl = $('#app');
  const modalRoot = $('#modal-root');
  const toastRoot = $('#toast-root');
  const btnShowQr = $('#btn-show-qr');

  const urlParams = new URLSearchParams(window.location.search);
  const inviteRoomCode = (urlParams.get('room') || '').trim().toUpperCase();
  const inviteBrokerIdx = parseInt(urlParams.get('b') || '0', 10) || 0;

  let engine = null;
  let net = null;
  let viewState = null;       // Current state snapshot being rendered
  let mode = 'home';          // 'home' | 'local' | 'host' | 'client'
  let myPlayerId = null;
  let localHumanIds = new Set();
  let lastDiceTs = 0;
  let lastEventTs = 0;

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
    modalRoot.onclick = (e) => {
      if (e.target === modalRoot) closeModal();
    };
  }

  function closeModal() {
    modalRoot.classList.add('hidden');
    modalRoot.innerHTML = '';
  }

  // --- QR CODE HELPER ---
  function renderQRCodeInto(containerEl, url) {
    if (!containerEl) return;
    containerEl.innerHTML = '';
    if (typeof QRCode !== 'undefined') {
      new QRCode(containerEl, {
        text: url,
        width: 196,
        height: 196,
        colorDark: '#1A1A2E',
        colorLight: '#FFFFFF',
        correctLevel: QRCode.CorrectLevel.M
      });
    } else {
      containerEl.innerHTML = `<div style="padding:16px;font-weight:800;">請複製連結分享：<br><small>${url}</small></div>`;
    }
  }

  function showQRModal() {
    if (!net || !net.roomCode) return;
    const url = net.getJoinUrl();
    openModal('📱 掃描 QR Code 加入房間', `
      <div class="qr-box" style="margin:0;">
        <div class="text-muted">大家用手機相機掃描即可打開網頁加入！</div>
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
      navigator.clipboard.writeText(url).then(() => showToast('✅ 已複製邀請連結！')).catch(() => showToast('連結：' + url));
    } else {
      showToast('連結：' + url);
    }
  }

  // --- SOUND REACTIONS ---
  function playAudioForState(st) {
    if (!st) return;
    if (st.lastDice && st.lastDice.ts !== lastDiceTs) {
      lastDiceTs = st.lastDice.ts;
      window.MA_SFX.dice();
    }
    if (st.lastEvent && st.lastEvent.ts !== lastEventTs) {
      lastEventTs = st.lastEvent.ts;
      const ic = st.lastEvent.icon;
      if (ic === '🥇' || ic === '👑' || ic === '🏆') window.MA_SFX.win();
      else if (ic === '🍌' || ic === '🪨' || ic === '💥' || ic === '👄') window.MA_SFX.trip();
    }
  }

  // --- DISPATCH ACTION ---
  function dispatchAction(action, actingPlayerId) {
    window.MA_SFX.click();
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
      playAudioForState(viewState);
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
          // Reconnect mid-game
          engine.setPlayerConnection(id, true);
          net.broadcastState((pid) => engine.getStateForPlayer(pid));
        }
      },
      onClientLeave: (id) => {
        if (engine) engine.setPlayerConnection(id, false);
      },
      onClientAction: (id, action) => {
        if (engine) engine.handleAction(id, action);
      },
      onStatus: (msg) => showToast(msg),
      onError: (msg) => showToast(msg)
    });

    try {
      showToast('正在建立多人房間...');
      const code = await net.createHostRoom();
      mode = 'host';
      myPlayerId = net.myId;
      setupHostEngine();
      net.lastGetStateFn = (pid) => engine.getStateForPlayer(pid);
      engine.state.mode = 'online';
      engine.state.roomCode = code;
      engine.addPlayer({ id: myPlayerId, name, color, isAI: false, isHost: true });
      btnShowQr.style.display = 'inline-block';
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
        playAudioForState(viewState);
        render();
      },
      onStatus: (msg) => showToast(msg),
      onError: (msg) => showToast(msg)
    });

    try {
      mode = 'client';
      myPlayerId = net.myId;
      showToast(`正在連線至房間 ${roomCode}...`);
      await net.joinRoom(roomCode, name, color, brokerIdx);
      btnShowQr.style.display = 'inline-block';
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
    btnShowQr.style.display = 'none';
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
    btnShowQr.style.display = 'none';
    render();
  }

  // --- HELPER: WHO CAN I CONTROL? ---
  function canControl(playerId) {
    if (!viewState) return false;
    if (mode === 'local') {
      const p = viewState.players.find(x => x.id === playerId);
      return p && !p.isAI;
    }
    return playerId === myPlayerId;
  }

  function isHostUser() {
    return mode === 'host' || mode === 'local';
  }

  // --- RENDER DISPATCHER ---
  function render() {
    if (mode === 'home' || !viewState) {
      renderHome();
      return;
    }
    switch (viewState.phase) {
      case 'LOBBY': renderLobby(); break;
      case 'DRAFT': renderDraft(); break;
      case 'SELECT_RACER': renderSelectRacer(); break;
      case 'BEFORE_RACE': renderBeforeRace(); break;
      case 'RACE': renderRace(); break;
      case 'RACE_OVER': renderRaceOver(); break;
      case 'GAME_OVER': renderGameOver(); break;
    }
  }

  // =========================================================
  // 1. HOME SCREEN (and Direct QR Join Screen)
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

    appEl.innerHTML = `
      <div class="hero">
        <div class="hero-emojis">🍌🎩🐰🚀👶👄</div>
        <h1>搞怪運動會</h1>
        <p>MAGICAL ATHLETE — 36 位奇葩選手 × 手機掃 QR Code 多人即時聯機</p>
      </div>

      <div class="panel">
        <div class="panel-title">👤 你的選手檔案</div>
        <input class="input" id="inp-name" placeholder="輸入你的暱稱（例如：阿明）" value="${escapeHtml(savedName)}" maxlength="12" />
        <div class="color-dots" id="color-picker">${colorDotsHtml}</div>
      </div>

      <div class="mode-grid">
        <div class="panel" style="margin-bottom:0;background:var(--yellow-soft);">
          <div class="panel-title">📱 多人聯機（QR Code）</div>
          <p class="text-muted" style="margin:0 0 12px;">
            房主建立房間生成 QR Code，朋友用手機掃描開 HTML 即時一起玩！支援 2–6 人（可補 AI 電腦）。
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

    $('#btn-create-room').onclick = () => {
      const name = $('#inp-name').value.trim() || '房主';
      startOnlineHost(name, savedColor);
    };

    $('#btn-join-room').onclick = () => {
      const code = $('#inp-room-code').value.trim().toUpperCase();
      const name = $('#inp-name').value.trim() || '挑戰者';
      if (!code) {
        showToast('請輸入 4 位房號！');
        return;
      }
      joinOnlineRoom(code, name, savedColor);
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
  // 2. LOBBY (with Live QR Code)
  // =========================================================
  function renderLobby() {
    const st = viewState;
    const isHost = isHostUser();
    const joinUrl = net ? net.getJoinUrl() : '';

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
          </div>
          <button class="btn btn-red btn-lg mt-3" id="btn-start-game" ${st.players.length < 2 ? 'disabled' : ''}>
            🚀 開始蛇形選秀！（需至少 2 人）
          </button>
        ` : `
          <div class="text-center mt-3" style="font-weight:800;color:var(--blue);">
            ⏳ 等待房主開始遊戲...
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
            if (!val) {
              showToast('名字不能為空！');
              return;
            }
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
      $('#btn-start-game').onclick = () => {
        window.MA_SFX.power();
        engine.startGame();
      };
    }
  }

  // =========================================================
  // 3. SNAKE DRAFT
  // =========================================================
  function renderDraft() {
    const st = viewState;
    const d = st.draft;
    const currentPid = d.order[d.pickIndex];
    const currentPlayer = st.players.find(p => p.id === currentPid);
    const isMyTurn = canControl(currentPid);

    const poolHtml = d.pool.map(rid => {
      const r = window.MA_RACER_MAP[rid];
      return renderRacerCard(r, { clickable: isMyTurn });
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
        <div class="panel-title">📋 蛇形選秀 — 第 ${d.round} / ${st.totalRaces / 2} 輪</div>
        <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;font-weight:900;">
          <span class="avatar-circle" style="background:${currentPlayer.color};">${escapeHtml(currentPlayer.name[0])}</span>
          <span>輪到 <span style="color:var(--red);">${escapeHtml(currentPlayer.name)}</span> 招募選手！</span>
          ${isMyTurn ? '<span class="badge badge-host">👉 輪到你選！</span>' : '<span class="badge">等待對方選擇...</span>'}
        </div>
        <div class="mt-2" style="font-size:0.84rem;font-weight:800;">
          ${escapeHtml(me ? me.name : '你')} 的隊伍：${myHandHtml}
        </div>
      </div>

      <div class="racer-grid">${poolHtml}</div>
    `;

    if (isMyTurn) {
      document.querySelectorAll('.racer-card[data-racer]').forEach(card => {
        card.onclick = () => {
          dispatchAction({ type: 'DRAFT_PICK', racerId: card.dataset.racer }, currentPid);
        };
      });
    }
  }

  // =========================================================
  // 4. SECRET RACER SELECTION
  // =========================================================
  function renderSelectRacer() {
    const st = viewState;
    const raceCfg = window.MA_RACES[st.raceIndex];
    const track = window.MA_TRACKS[raceCfg.track];

    // In local mode with multiple humans, pick the first human who hasn't selected yet
    let actingPlayer = st.players.find(p => p.id === myPlayerId);
    if (mode === 'local') {
      const pendingHuman = st.players.find(p => !p.isAI && !st.selections[p.id]);
      if (pendingHuman) actingPlayer = pendingHuman;
    }

    const mySelection = actingPlayer ? st.selections[actingPlayer.id] : null;
    const statusHtml = st.players.map(p => {
      const done = !!st.selections[p.id];
      return `
        <div class="score-pill" style="background:${done ? '#C8E6C9' : '#fff'};">
          <span class="avatar-circle" style="width:22px;height:22px;font-size:0.7rem;background:${p.color};">${escapeHtml(p.name[0])}</span>
          <span>${escapeHtml(p.name)}</span>
          <span>${done ? '✅ 已鎖定' : '⏳ 思考中'}</span>
        </div>
      `;
    }).join('');

    const handHtml = actingPlayer ? actingPlayer.hand.map(rid => {
      const r = window.MA_RACER_MAP[rid];
      const used = actingPlayer.used.includes(rid);
      const isSelected = mySelection === rid;
      return renderRacerCard(r, {
        clickable: !used && !mySelection,
        disabled: used,
        selected: isSelected,
        extraTag: used ? '已上場' : (isSelected ? '已派出 ✅' : '')
      });
    }).join('') : '';

    appEl.innerHTML = `
      <div class="panel" style="background:${raceCfg.track === 'wild' ? '#FFF3E0' : '#E8F5E9'};">
        <div class="panel-title">🏁 第 ${raceCfg.raceNum} / ${st.totalRaces} 場比賽 — 秘密派兵！</div>
        <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;font-weight:800;">
          <span class="track-badge ${raceCfg.track === 'wild' ? 'track-wild' : 'track-mild'}">${track.name}</span>
          <span class="badge">🥇 冠軍 +${raceCfg.gold}分</span>
          <span class="badge" style="background:#E0E0E0;">🥈 亞軍 +${raceCfg.silver}分</span>
        </div>
        <p class="text-muted mt-2" style="margin-bottom:0;">${track.subtitle}（每位選手整局只能出賽一次！）</p>
      </div>

      <div class="score-strip">${statusHtml}</div>

      <div class="panel">
        <div class="panel-title">
          ${mySelection ? '✅ 已鎖定出賽選手！等待其他玩家...' : `👉 ${escapeHtml(actingPlayer.name)}，請選擇本場出賽選手：`}
        </div>
        <div class="racer-grid">${handHtml}</div>
      </div>
    `;

    if (actingPlayer && !mySelection) {
      document.querySelectorAll('.racer-card[data-racer]:not(.disabled)').forEach(card => {
        card.onclick = () => {
          dispatchAction({ type: 'SELECT_RACER', racerId: card.dataset.racer }, actingPlayer.id);
        };
      });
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
      optionsHtml = `<div class="action-buttons">` + item.options.map(pid => {
        const p = st.players.find(x => x.id === pid);
        const r = st.racers.find(x => x.playerId === pid);
        const def = window.MA_RACER_MAP[r.racerId];
        return `<button class="btn btn-yellow" data-choice="${pid}" ${mine ? '' : 'disabled'}>
          ${def.emoji} ${escapeHtml(p.name)} (${def.name})
        </button>`;
      }).join('') + `</div>`;
    }

    appEl.innerHTML = `
      <div class="panel" style="background:var(--yellow-soft);">
        <div class="panel-title">⚡ 賽前能力發動</div>
        <div style="font-weight:900;margin-bottom:12px;">${title}</div>
        ${!mine ? `<div class="text-muted">⏳ 等待 ${escapeHtml(actor.name)} 做出選擇...</div>` : optionsHtml}
      </div>
    `;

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
  // 6. LIVE RACE BOARD & CONTROLS
  // =========================================================
  function renderRace() {
    const st = viewState;
    const raceCfg = window.MA_RACES[st.raceIndex];
    const track = window.MA_TRACKS[st.trackId];
    const currentPid = st.turnOrder[st.currentTurnIdx];
    const currentPlayer = st.players.find(p => p.id === currentPid);
    const currentRacer = st.racers.find(r => r.playerId === currentPid);
    const isMyTurn = canControl(currentPid);

    // 1. Scoreboard Strip
    const scoreStripHtml = st.players.map(p => {
      const r = st.racers.find(x => x.playerId === p.id);
      const def = r ? window.MA_RACER_MAP[r.racerId] : null;
      return `
        <div class="score-pill ${p.id === currentPid ? 'active-turn' : ''}">
          <span class="avatar-circle" style="width:22px;height:22px;font-size:0.72rem;background:${p.color};">${escapeHtml(p.name[0])}</span>
          <span>${escapeHtml(p.name)}</span>
          ${def ? `<span>${def.emoji}</span>` : ''}
          <span class="badge" style="background:#fff;">${p.score}分</span>
        </div>
      `;
    }).join('');

    // 2. Live Commentary Ticker
    const lastLog = st.logs[0];
    const commentaryHtml = `
      <div class="commentary-bar">
        <span style="font-size:1.25rem;">${lastLog ? lastLog.icon : '🏁'}</span>
        <span>${lastLog ? escapeHtml(lastLog.text) : '比賽開始！'}</span>
      </div>
    `;

    // 3. Start Bar (Space 0)
    const startTokens = renderTokensAtSpace(0, currentPid);

    // 4. Serpentine 5x6 Track Grid (Spaces 1..30)
    // Row 0: 1..6 (L->R)
    // Row 1: 12..7 (R->L)
    // Row 2: 13..18 (L->R)
    // Row 3: 24..19 (R->L)
    // Row 4: 25..30 (L->R)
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
      if (num === 30) cls += ' space-finish';
      else if (sp) {
        if (sp.type === 'move') cls += sp.delta > 0 ? ' space-move-plus' : ' space-move-minus';
        else if (sp.type === 'trip') cls += ' space-trip';
        else if (sp.type === 'star') cls += ' space-star';
      }
      if (num === 20) cls += ' space-corner2';

      // Direction hint arrow
      const row = Math.floor((num - 1) / 6);
      const isRowEnd = (num % 6 === 0);
      let arrow = isRowEnd ? '↓' : (row % 2 === 0 ? '→' : '←');
      if (num === 30) arrow = '🏁';

      let specialHtml = '';
      if (num === 30) {
        specialHtml = `<div class="cell-special" style="background:#fff;border-radius:4px;padding:0 2px;">終點</div>`;
      } else if (sp) {
        specialHtml = `<div class="cell-special">${sp.icon}${sp.label}</div>`;
      } else if (num === 20) {
        specialHtml = `<div class="cell-special" style="color:var(--blue);font-size:0.62rem;">彎道2</div>`;
      }

      return `
        <div class="${cls}">
          <div class="cell-top"><span>${num}</span><span>${arrow}</span></div>
          ${specialHtml}
          <div class="cell-tokens">${renderTokensAtSpace(num, currentPid)}</div>
        </div>
      `;
    }).join('');

    // 5. Turn Action Panel
    const actionHtml = buildTurnActionPanel(st, currentPlayer, currentRacer, isMyTurn);

    // 6. Active Racers Roster
    const rosterHtml = st.racers.map(r => {
      const p = st.players.find(x => x.id === r.playerId);
      const def = window.MA_RACER_MAP[r.racerId];
      const effDef = window.MA_RACER_MAP[r.effectiveId];
      const status = r.eliminated
        ? '💀 淘汰'
        : r.finishedRank === 1
          ? '🥇 冠軍'
          : r.finishedRank === 2
            ? '🥈 亞軍'
            : r.tripped
              ? '💫 絆倒'
              : `第 ${r.pos} 格`;
      return `
        <div class="roster-item ${r.playerId === currentPid ? 'turn-now' : ''} ${r.eliminated ? 'eliminated' : ''}">
          <div style="display:flex;justify-content:space-between;align-items:center;font-weight:900;">
            <span>${def.emoji} ${def.name}</span>
            <span style="color:${p.color};">${escapeHtml(p.name)}</span>
          </div>
          <div style="font-size:0.72rem;color:#444;margin:3px 0;">
            ${r.effectiveId !== r.racerId ? `<b>[能力：${effDef.emoji}${effDef.name}]</b> ` : ''}${effDef.desc}
          </div>
          <div style="font-weight:800;font-size:0.74rem;color:var(--blue);">${status}</div>
        </div>
      `;
    }).join('');

    // 7. Logs
    const logsHtml = st.logs.slice(0, 15).map(l => `
      <div class="log-entry">${l.icon} ${escapeHtml(l.text)}</div>
    `).join('');

    appEl.innerHTML = `
      <div class="score-strip">${scoreStripHtml}</div>
      ${commentaryHtml}

      <div class="panel" style="padding:12px;">
        <div class="track-header">
          <span class="track-badge ${st.trackId === 'wild' ? 'track-wild' : 'track-mild'}">
            第 ${raceCfg.raceNum}/${st.totalRaces} 場・${track.name}
          </span>
          <span style="font-weight:900;font-size:0.84rem;">
            🥇 +${raceCfg.gold}分 ｜ 🥈 +${raceCfg.silver}分
          </span>
        </div>

        <div class="start-bar">
          <div style="font-weight:900;font-size:0.88rem;">🚦 起跑線 (0)</div>
          <div class="cell-tokens">${startTokens || '<span class="text-muted" style="font-size:0.75rem;">全員已出發</span>'}</div>
        </div>

        <div class="track-grid">${cellsHtml}</div>
        ${actionHtml}
      </div>

      <div class="panel">
        <div class="panel-title">🃏 本場選手能力一覽</div>
        <div class="roster-list">${rosterHtml}</div>
      </div>

      <div class="panel">
        <div class="panel-title">📜 賽事即時戰報</div>
        <div class="log-box">${logsHtml}</div>
      </div>
    `;

    bindRaceButtons(st, currentPid);
  }

  function renderTokensAtSpace(spaceNum, currentPid) {
    const list = viewState.racers.filter(r => !r.eliminated && r.pos === spaceNum);
    return list.map(r => {
      const p = viewState.players.find(x => x.id === r.playerId);
      const def = window.MA_RACER_MAP[r.racerId];
      const isCur = r.playerId === currentPid && r.finishedRank === null;
      const tag = r.finishedRank === 1 ? '🥇' : r.finishedRank === 2 ? '🥈' : (r.tripped ? '💫' : '');
      return `
        <div class="token ${isCur ? 'is-current' : ''} ${r.tripped ? 'is-tripped' : ''}"
             style="background:${p.color};"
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
      const leaders = active.filter(r => r.pos === maxPos && r.playerId !== racer.playerId);
      if (leaders.length > 0) {
        const le = leaders[0].effectiveId;
        if (le !== 'copycat' && le !== 'egg' && le !== 'twin' && le !== 'mastermind') eff = le;
      }
    }
    return eff;
  }

  function buildTurnActionPanel(st, currentPlayer, currentRacer, isMyTurn) {
    const def = window.MA_RACER_MAP[currentRacer.racerId];
    const effPower = getClientEffectivePower(st, currentRacer);
    const effDef = window.MA_RACER_MAP[effPower];
    const diceVal = st.pendingRoll ? st.pendingRoll.die : (st.lastDice ? st.lastDice.value : '🎲');

    if (!isMyTurn) {
      return `
        <div class="action-panel">
          <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;">
            <div>
              <div style="font-weight:900;font-size:1rem;">
                ⏳ 輪到 <span style="color:${currentPlayer.color};">${escapeHtml(currentPlayer.name)}</span>（${def.emoji} ${def.name}）
              </div>
              <div class="text-muted">${effDef.desc}</div>
            </div>
            <div class="dice-display">${diceVal}</div>
          </div>
        </div>
      `;
    }

    // It IS my turn!
    let controlsHtml = '';
    const activeOthers = st.racers.filter(r => !r.eliminated && r.finishedRank === null && r.playerId !== currentPlayer.id);

    if (st.turnStage === 'BEFORE_MAIN') {
      if (effPower === 'hypnotist') {
        controlsHtml = `
          <div style="font-weight:800;margin-top:6px;">🌀 發動催眠師？選擇要傳送到你位置（第 ${currentRacer.pos} 格）的對手：</div>
          <div class="action-buttons">
            ${activeOthers.map(o => {
              const op = st.players.find(x => x.id === o.playerId);
              const od = window.MA_RACER_MAP[o.racerId];
              return `<button class="btn btn-purple btn-sm" data-before-target="${o.playerId}">${od.emoji} ${escapeHtml(op.name)} (第${o.pos}格)</button>`;
            }).join('')}
            <button class="btn btn-sm" id="btn-skip-before">跳過，直接擲骰</button>
          </div>
        `;
      } else if (effPower === 'third_wheel') {
        const counts = {};
        st.racers.filter(r => !r.eliminated && r.finishedRank === null).forEach(r => counts[r.pos] = (counts[r.pos] || 0) + 1);
        const spaces = Object.keys(counts).map(Number).filter(pos => counts[pos] === 2 && pos !== currentRacer.pos);
        controlsHtml = `
          <div style="font-weight:800;margin-top:6px;">💡 發動電燈泡？傳送到剛好有 2 名選手的格子：</div>
          <div class="action-buttons">
            ${spaces.map(s => `<button class="btn btn-yellow btn-sm" data-before-space="${s}">傳送到第 ${s} 格</button>`).join('')}
            <button class="btn btn-sm" id="btn-skip-before">跳過，直接擲骰</button>
          </div>
        `;
      } else if (effPower === 'cheerleader') {
        controlsHtml = `
          <div class="action-buttons">
            <button class="btn btn-orange" id="btn-before-simple">📣 幫最後一名 +2 格，自己 +1 格</button>
            <button class="btn btn-sm" id="btn-skip-before">跳過</button>
          </div>
        `;
      } else if (effPower === 'party_animal') {
        controlsHtml = `
          <div class="action-buttons">
            <button class="btn btn-purple" id="btn-before-simple">🎉 開趴！將所有對手拉近 1 格</button>
            <button class="btn btn-sm" id="btn-skip-before">跳過</button>
          </div>
        `;
      } else if (effPower === 'duelist') {
        const sameSpace = activeOthers.filter(o => o.pos === currentRacer.pos);
        controlsHtml = `
          <div style="font-weight:800;margin-top:6px;">⚔️ 選擇同格對手發起擲骰決鬥（贏家 +2 格）：</div>
          <div class="action-buttons">
            ${sameSpace.map(o => {
              const op = st.players.find(x => x.id === o.playerId);
              const od = window.MA_RACER_MAP[o.racerId];
              return `<button class="btn btn-red btn-sm" data-before-target="${o.playerId}">⚔️ 決鬥 ${od.emoji} ${escapeHtml(op.name)}</button>`;
            }).join('')}
            <button class="btn btn-sm" id="btn-skip-before">跳過</button>
          </div>
        `;
      } else if (effPower === 'genius') {
        controlsHtml = `
          <div style="font-weight:800;margin-top:6px;">🤓 天才預測：這把骰子會擲出幾點？（猜中多一回合！）</div>
          <div class="action-buttons">
            ${[1, 2, 3, 4, 5, 6].map(n => `<button class="btn btn-blue btn-sm" data-genius="${n}">猜 ${n}</button>`).join('')}
          </div>
        `;
      }
    } else if (st.turnStage === 'CHOOSE_MAIN') {
      if (currentRacer.tripped) {
        controlsHtml = `
          <div class="action-buttons">
            <button class="btn btn-orange btn-lg" id="btn-stand-up">🩹 絆倒了！點擊起身恢復（跳過本次移動）</button>
          </div>
        `;
      } else {
        let altHtml = '';
        if (effPower === 'legs') {
          altHtml = `<button class="btn btn-orange" id="btn-legs-move">🦵 大長腿：不擲骰直接 +5 格</button>`;
        } else if (effPower === 'flip_flop' && activeOthers.length > 0) {
          altHtml = activeOthers.map(o => {
            const op = st.players.find(x => x.id === o.playerId);
            const od = window.MA_RACER_MAP[o.racerId];
            return `<button class="btn btn-blue btn-sm" data-swap-target="${o.playerId}">🩴 換位 ${od.emoji}${escapeHtml(op.name)}(第${o.pos}格)</button>`;
          }).join('');
        }
        controlsHtml = `
          <div class="action-buttons">
            <button class="btn btn-red btn-lg" id="btn-roll-dice">🎲 擲骰子前進！</button>
            ${altHtml}
          </div>
        `;
      }
    } else if (st.turnStage === 'AFTER_ROLL' && st.pendingRoll) {
      const pr = st.pendingRoll;
      controlsHtml = `
        <div style="font-weight:900;font-size:1rem;margin-top:6px;">
          你擲出了 <span style="color:var(--red);font-size:1.3rem;">【${pr.die}】</span>！要做什麼？
        </div>
        <div class="action-buttons">
          <button class="btn btn-green" id="btn-keep-roll">✅ 確認前進</button>
          ${pr.rerollsLeft > 0 ? `<button class="btn btn-purple" id="btn-reroll">🔄 重擲骰子（剩 ${pr.rerollsLeft} 次）</button>` : ''}
          ${pr.canRocket ? `<button class="btn btn-red" id="btn-rocket-double">🚀 步數加倍（${pr.die * 2} 格，之後絆倒）</button>` : ''}
        </div>
      `;
    }

    return `
      <div class="action-panel">
        <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;">
          <div>
            <div style="font-weight:900;font-size:1.05rem;color:var(--red);">
              👉 輪到你啦！${escapeHtml(currentPlayer.name)}（${def.emoji} ${def.name}）
            </div>
            <div style="font-size:0.8rem;font-weight:700;color:#333;">
              ${effPower !== currentRacer.racerId ? `【模仿：${effDef.emoji}${effDef.name}】` : ''}${effDef.desc}
            </div>
          </div>
          <div class="dice-display dice-rolling">${diceVal}</div>
        </div>
        ${controlsHtml}
      </div>
    `;
  }

  function bindRaceButtons(st, currentPid) {
    const skipBtn = $('#btn-skip-before');
    if (skipBtn) skipBtn.onclick = () => dispatchAction({ type: 'SKIP_BEFORE_MAIN' }, currentPid);

    const simpleBtn = $('#btn-before-simple');
    if (simpleBtn) simpleBtn.onclick = () => dispatchAction({ type: 'USE_BEFORE_MAIN', payload: {} }, currentPid);

    document.querySelectorAll('[data-before-target]').forEach(btn => {
      btn.onclick = () => dispatchAction({ type: 'USE_BEFORE_MAIN', payload: { targetId: btn.dataset.beforeTarget } }, currentPid);
    });
    document.querySelectorAll('[data-before-space]').forEach(btn => {
      btn.onclick = () => dispatchAction({ type: 'USE_BEFORE_MAIN', payload: { targetSpace: Number(btn.dataset.beforeSpace) } }, currentPid);
    });
    document.querySelectorAll('[data-genius]').forEach(btn => {
      btn.onclick = () => dispatchAction({ type: 'USE_BEFORE_MAIN', payload: { guess: Number(btn.dataset.genius) } }, currentPid);
    });

    const standBtn = $('#btn-stand-up');
    if (standBtn) standBtn.onclick = () => dispatchAction({ type: 'STAND_UP' }, currentPid);

    const rollBtn = $('#btn-roll-dice');
    if (rollBtn) rollBtn.onclick = () => dispatchAction({ type: 'ROLL_DICE' }, currentPid);

    const legsBtn = $('#btn-legs-move');
    if (legsBtn) legsBtn.onclick = () => dispatchAction({ type: 'USE_MAIN_ALT', payload: {} }, currentPid);

    document.querySelectorAll('[data-swap-target]').forEach(btn => {
      btn.onclick = () => dispatchAction({ type: 'USE_MAIN_ALT', payload: { targetId: btn.dataset.swapTarget } }, currentPid);
    });

    const keepBtn = $('#btn-keep-roll');
    if (keepBtn) keepBtn.onclick = () => dispatchAction({ type: 'AFTER_ROLL_DECISION', decision: 'KEEP' }, currentPid);

    const rerollBtn = $('#btn-reroll');
    if (rerollBtn) rerollBtn.onclick = () => dispatchAction({ type: 'AFTER_ROLL_DECISION', decision: 'REROLL' }, currentPid);

    const rocketBtn = $('#btn-rocket-double');
    if (rocketBtn) rocketBtn.onclick = () => dispatchAction({ type: 'AFTER_ROLL_DECISION', decision: 'ROCKET_DOUBLE' }, currentPid);
  }

  // =========================================================
  // 7. RACE OVER & GAME OVER
  // =========================================================
  function renderRaceOver() {
    const st = viewState;
    const sum = st.raceSummary;
    const p1 = st.players.find(p => p.id === sum.firstId);
    const p2 = st.players.find(p => p.id === sum.secondId);
    const r1 = st.racers.find(r => r.playerId === sum.firstId);
    const r2 = st.racers.find(r => r.playerId === sum.secondId);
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

    appEl.innerHTML = `
      <div class="hero" style="background:linear-gradient(135deg,#8E24AA,#E53935);">
        <div class="hero-emojis">👑🏆🎊🔥</div>
        <h1>總冠軍：${escapeHtml(winners)}！</h1>
        <p>最高分 ${topScore} 分 — 搞怪運動會圓滿落幕！</p>
      </div>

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

        ${isHostUser() ? `
          <button class="btn btn-green btn-lg mt-3" id="btn-play-again">🔄 回到房間再玩一局！</button>
        ` : `
          <div class="text-center mt-3" style="font-weight:800;color:var(--blue);">⏳ 等待房主開啟下一局...</div>
        `}
      </div>
    `;

    const againBtn = $('#btn-play-again');
    if (againBtn) againBtn.onclick = () => dispatchAction({ type: 'PLAY_AGAIN' });
  }

  // --- SHARED RACER CARD RENDERER ---
  function renderRacerCard(r, opts = {}) {
    const cls = `racer-card ${opts.disabled ? 'disabled' : ''} ${opts.selected ? 'selected' : ''}`;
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
          <span class="badge badge-tier-${r.tier}">${r.tier}</span>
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

  $('#btn-codex').onclick = () => {
    const html = `<div class="racer-grid">${window.MA_RACERS.map(r => renderRacerCard(r)).join('')}</div>`;
    openModal('📖 36 位搞怪運動員圖鑑', html);
  };

  $('#btn-rules').onclick = () => {
    openModal('❓ 搞怪運動會快速規則', `
      <div style="font-weight:700;line-height:1.65;font-size:0.92rem;">
        <p><b>1. 蛇形選秀：</b>每位玩家輪流招募 4 名奇葩運動員組成隊伍。</p>
        <p><b>2. 四場比賽：</b>依序在 <b>溫和賽道 (Mild Mile)</b> 與 <b>瘋狂賽道 (Wild Wilds)</b> 交替進行 4 場賽跑，越後面獎盃分數越高（🥇 3/4/5/6分，🥈 1/2/3/4分）。</p>
        <p><b>3. 秘密派兵：</b>每場開始前同時秘密派出 1 名選手，每位選手整局只能出賽一次！</p>
        <p><b>4. 混亂開跑：</b>輪流擲骰前進，發動超破壞平衡的角色能力與賽道機關！只要有 <b>第 2 名</b> 衝過第 30 格終點線，該場立刻結束！</p>
        <p><b>5. 絆倒規則：</b>絆倒（💫）的選手下回合必須跳過擲骰來起身恢復。</p>
        <p><b>6. 手機 QR Code 聯機：</b>房主建立房間後，大家用手機掃描 QR Code 打開 HTML 即可同步連線一起玩（採用點對點 WebRTC，無需伺服器）。</p>
      </div>
    `);
  };

  $('#btn-mute').onclick = () => {
    const m = window.MA_SFX.toggleMute();
    $('#btn-mute').textContent = m ? '🔇' : '🔊';
  };

  // Boot!
  render();
})();
