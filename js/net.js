// 搞怪運動會 Magical Athlete — Zero-Backend Multiplayer via MQTT over TLS WebSocket v2
// Supports Party Emotes, Live Latency Ping, Auto-Reconnect Session, and Mobile 4G/5G NAT Bypass

(function () {
  const BROKERS = [
    { name: 'EMQX',   url: 'wss://broker.emqx.io:8084/mqtt' },
    { name: 'HiveMQ', url: 'wss://broker.hivemq.com:8884/mqtt' }
  ];

  const TOPIC_ROOT = 'ma25/v2/';
  const SESSION_KEY = 'ma25_last_session';

  function generateRoomCode() {
    const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    let code = '';
    for (let i = 0; i < 4; i++) {
      code += chars[Math.floor(Math.random() * chars.length)];
    }
    return code;
  }

  class NetworkManager {
    constructor({ onState, onClientJoin, onClientLeave, onClientAction, onEmote, onConnState, onStatus, onError }) {
      this.onState = onState || (() => {});
      this.onClientJoin = onClientJoin || (() => {});
      this.onClientLeave = onClientLeave || (() => {});
      this.onClientAction = onClientAction || (() => {});
      this.onEmote = onEmote || (() => {});
      this.onConnState = onConnState || (() => {});
      this.onStatus = onStatus || (() => {});
      this.onError = onError || (() => {});

      this.client = null;
      this.role = null;       // 'host' | 'client'
      this.roomCode = null;
      this.brokerIdx = 0;
      this.myId = this.loadOrCreatePlayerId();
      this.knownClients = new Set();
      this.retryTimer = null;
      this.pingTimer = null;
      this.lastGetStateFn = null;
      this._visHandler = null;
    }

    loadOrCreatePlayerId() {
      let id = localStorage.getItem('ma_player_id');
      if (!id) {
        id = 'p_' + Math.random().toString(36).slice(2, 10);
        localStorage.setItem('ma_player_id', id);
      }
      return id;
    }

    static saveSession(info) {
      try {
        localStorage.setItem(SESSION_KEY, JSON.stringify({ ...info, ts: Date.now() }));
      } catch (_) {}
    }

    static loadSession() {
      try {
        const raw = localStorage.getItem(SESSION_KEY);
        if (!raw) return null;
        const data = JSON.parse(raw);
        if (!data || !data.roomCode || Date.now() - data.ts > 2 * 60 * 60 * 1000) return null;
        return data;
      } catch (_) { return null; }
    }

    static clearSession() {
      try { localStorage.removeItem(SESSION_KEY); } catch (_) {}
    }

    destroy() {
      if (this.retryTimer) { clearInterval(this.retryTimer); this.retryTimer = null; }
      if (this.pingTimer) { clearInterval(this.pingTimer); this.pingTimer = null; }
      if (this._visHandler) {
        document.removeEventListener('visibilitychange', this._visHandler);
        this._visHandler = null;
      }
      if (this.client) {
        try { this.client.end(true); } catch (_) {}
        this.client = null;
      }
      this.knownClients.clear();
      this.role = null;
      this.roomCode = null;
      this.lastGetStateFn = null;
      this.onConnState({ state: 'offline', latencyMs: null, brokerName: '' });
    }

    connectBroker(startIdx = 0) {
      return new Promise((resolve, reject) => {
        if (typeof mqtt === 'undefined') {
          reject(new Error('連線元件載入失敗，請重新整理頁面'));
          return;
        }

        const tryIdx = (idx) => {
          if (idx >= BROKERS.length) {
            reject(new Error('所有公開連線節點皆無法連線，請檢查手機網絡'));
            return;
          }
          const broker = BROKERS[idx];
          this.onStatus(`正在連接伺服器 (${broker.name})...`);
          this.onConnState({ state: 'reconnecting', latencyMs: null, brokerName: broker.name });

          const clientId = 'ma25_' + this.myId + '_' + Math.random().toString(36).slice(2, 6);
          const c = mqtt.connect(broker.url, {
            clientId,
            clean: true,
            connectTimeout: 7000,
            reconnectPeriod: 2500,
            keepalive: 25
          });

          let settled = false;
          const timer = setTimeout(() => {
            if (!settled) {
              settled = true;
              try { c.end(true); } catch (_) {}
              tryIdx(idx + 1);
            }
          }, 7500);

          c.on('connect', () => {
            if (!settled) {
              settled = true;
              clearTimeout(timer);
              this.brokerIdx = idx;
              this.client = c;
              this.onConnState({ state: 'online', latencyMs: null, brokerName: broker.name });
              resolve(c);
            } else {
              this.onConnState({ state: 'online', latencyMs: null, brokerName: broker.name });
            }
          });

          c.on('offline', () => {
            if (settled) this.onConnState({ state: 'reconnecting', latencyMs: null, brokerName: broker.name });
          });

          c.on('error', () => {
            if (!settled) {
              settled = true;
              clearTimeout(timer);
              try { c.end(true); } catch (_) {}
              tryIdx(idx + 1);
            }
          });
        };

        tryIdx(startIdx);
      });
    }

    topicIn(code) { return `${TOPIC_ROOT}${code}/in`; }
    topicOut(code, pid) { return `${TOPIC_ROOT}${code}/out/${pid}`; }
    topicEmote(code) { return `${TOPIC_ROOT}${code}/emote`; }
    topicPing(code, pid) { return `${TOPIC_ROOT}${code}/ping/${pid}`; }

    startLatencyPing(c, code) {
      const pTopic = this.topicPing(code, this.myId);
      c.subscribe(pTopic, { qos: 0 });
      const sendPing = () => {
        if (this.client && this.client.connected) {
          this.client.publish(pTopic, JSON.stringify({ t: Date.now() }), { qos: 0 });
        }
      };
      sendPing();
      this.pingTimer = setInterval(sendPing, 10000);
    }

    async createHostRoom(customCode) {
      this.destroy();
      const code = (customCode || generateRoomCode()).toUpperCase();
      this.role = 'host';
      this.roomCode = code;

      const c = await this.connectBroker(0);
      const inTopic = this.topicIn(code);
      const emoteTopic = this.topicEmote(code);
      const pingTopic = this.topicPing(code, this.myId);

      c.subscribe([inTopic, emoteTopic], { qos: 0 });
      this.startLatencyPing(c, code);

      c.on('reconnect', () => {
        c.subscribe([inTopic, emoteTopic, pingTopic], { qos: 0 });
        if (this.lastGetStateFn) this.broadcastState(this.lastGetStateFn);
      });

      c.on('message', (topic, payload) => {
        if (topic === pingTopic) {
          try {
            const d = JSON.parse(payload.toString());
            if (d && d.t) {
              this.onConnState({ state: 'online', latencyMs: Math.max(1, Date.now() - d.t), brokerName: BROKERS[this.brokerIdx].name });
            }
          } catch (_) {}
          return;
        }
        if (topic === emoteTopic) {
          try {
            const em = JSON.parse(payload.toString());
            if (em && em.emoji) this.onEmote(em);
          } catch (_) {}
          return;
        }
        if (topic !== inTopic) return;
        let msg;
        try { msg = JSON.parse(payload.toString()); } catch (_) { return; }
        if (!msg || typeof msg !== 'object') return;

        if (msg.type === 'HELLO' && msg.playerId) {
          this.knownClients.add(msg.playerId);
          this.onClientJoin({ id: msg.playerId, name: msg.name, color: msg.color });
          if (this.lastGetStateFn) {
            this.sendStateToClient(msg.playerId, this.lastGetStateFn(msg.playerId));
          }
        } else if (msg.type === 'SYNC_REQ' && msg.playerId) {
          this.knownClients.add(msg.playerId);
          if (this.lastGetStateFn) {
            this.sendStateToClient(msg.playerId, this.lastGetStateFn(msg.playerId));
          }
        } else if (msg.type === 'ACTION' && msg.playerId) {
          this.knownClients.add(msg.playerId);
          this.onClientAction(msg.playerId, msg.action);
        } else if (msg.type === 'LEAVE' && msg.playerId) {
          this.knownClients.delete(msg.playerId);
          this.onClientLeave(msg.playerId);
        }
      });

      this._visHandler = () => {
        if (document.visibilityState === 'visible' && this.client && this.lastGetStateFn) {
          this.broadcastState(this.lastGetStateFn);
        }
      };
      document.addEventListener('visibilitychange', this._visHandler);

      this.onStatus(`房間 ${code} 已就緒！朋友掃 QR Code 即可秒連`);
      return code;
    }

    async joinRoom(code, playerName, playerColor, preferredBrokerIdx = 0) {
      this.destroy();
      const cleanCode = code.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
      if (!cleanCode) throw new Error('請輸入有效的 4 位房號');
      this.role = 'client';
      this.roomCode = cleanCode;

      const c = await this.connectBroker(preferredBrokerIdx);
      const inTopic = this.topicIn(cleanCode);
      const myOutTopic = this.topicOut(cleanCode, this.myId);
      const emoteTopic = this.topicEmote(cleanCode);
      const pingTopic = this.topicPing(cleanCode, this.myId);

      const helloPayload = JSON.stringify({
        type: 'HELLO',
        playerId: this.myId,
        name: playerName,
        color: playerColor
      });

      return new Promise((resolve, reject) => {
        let joined = false;
        let attempts = 0;

        const sendHello = () => {
          if (this.client && this.client.connected) {
            this.client.publish(inTopic, helloPayload, { qos: 0 });
          }
        };

        c.subscribe([myOutTopic, emoteTopic], { qos: 0 }, () => {
          sendHello();
        });
        this.startLatencyPing(c, cleanCode);

        this.retryTimer = setInterval(() => {
          if (joined) { clearInterval(this.retryTimer); this.retryTimer = null; return; }
          attempts++;
          if (attempts >= 10) {
            clearInterval(this.retryTimer);
            this.retryTimer = null;
            reject(new Error('找不到此房間，請確認房主頁面保持開啟且房號正確'));
            return;
          }
          sendHello();
        }, 1500);

        c.on('message', (topic, payload) => {
          if (topic === pingTopic) {
            try {
              const d = JSON.parse(payload.toString());
              if (d && d.t) {
                this.onConnState({ state: 'online', latencyMs: Math.max(1, Date.now() - d.t), brokerName: BROKERS[this.brokerIdx].name });
              }
            } catch (_) {}
            return;
          }
          if (topic === emoteTopic) {
            try {
              const em = JSON.parse(payload.toString());
              if (em && em.emoji) this.onEmote(em);
            } catch (_) {}
            return;
          }
          if (topic !== myOutTopic) return;
          let msg;
          try { msg = JSON.parse(payload.toString()); } catch (_) { return; }
          if (msg && msg.type === 'STATE' && msg.state) {
            if (!joined) {
              joined = true;
              if (this.retryTimer) { clearInterval(this.retryTimer); this.retryTimer = null; }
              NetworkManager.saveSession({
                roomCode: cleanCode,
                brokerIdx: this.brokerIdx,
                name: playerName,
                color: playerColor
              });
              this.onStatus(`已成功加入房間 ${cleanCode}！`);
              resolve(cleanCode);
            }
            this.onState(msg.state);
          }
        });

        c.on('reconnect', () => {
          c.subscribe([myOutTopic, emoteTopic, pingTopic], { qos: 0 }, () => {
            c.publish(inTopic, JSON.stringify({ type: 'SYNC_REQ', playerId: this.myId }), { qos: 0 });
          });
        });

        this._visHandler = () => {
          if (document.visibilityState === 'visible' && this.client && this.client.connected) {
            c.publish(inTopic, JSON.stringify({ type: 'SYNC_REQ', playerId: this.myId }), { qos: 0 });
          }
        };
        document.addEventListener('visibilitychange', this._visHandler);
      });
    }

    sendStateToClient(pid, stateObj) {
      if (this.role !== 'host' || !this.client || !this.client.connected) return;
      try {
        this.client.publish(
          this.topicOut(this.roomCode, pid),
          JSON.stringify({ type: 'STATE', state: stateObj }),
          { qos: 0 }
        );
      } catch (_) {}
    }

    broadcastState(getStateForPlayerFn) {
      if (this.role !== 'host') return;
      this.lastGetStateFn = getStateForPlayerFn;
      this.knownClients.forEach(pid => {
        this.sendStateToClient(pid, getStateForPlayerFn(pid));
      });
    }

    sendAction(action) {
      if (this.role === 'client' && this.client && this.client.connected) {
        this.client.publish(
          this.topicIn(this.roomCode),
          JSON.stringify({ type: 'ACTION', playerId: this.myId, action }),
          { qos: 0 }
        );
      }
    }

    sendEmote(emoji, senderName) {
      if (!this.roomCode || !this.client || !this.client.connected) return false;
      this.client.publish(
        this.topicEmote(this.roomCode),
        JSON.stringify({ kind: 'emote', emoji, senderName, ts: Date.now() }),
        { qos: 0 }
      );
      return true;
    }

    sendTeamSignal(teamId, senderName, text) {
      if (!this.roomCode || !this.client || !this.client.connected) return false;
      this.client.publish(
        this.topicEmote(this.roomCode),
        JSON.stringify({ kind: 'team_signal', teamId, senderName, text, emoji: '📡', ts: Date.now() }),
        { qos: 0 }
      );
      return true;
    }

    getJoinUrl() {
      if (!this.roomCode) return window.location.href;
      const base = window.location.origin + window.location.pathname;
      return `${base}?room=${encodeURIComponent(this.roomCode)}&b=${this.brokerIdx}`;
    }
  }

  window.NetworkManager = NetworkManager;
})();
