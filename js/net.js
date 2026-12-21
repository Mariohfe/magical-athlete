// 搞怪運動會 Magical Athlete — WebRTC P2P Multiplayer (PeerJS)
// Zero-backend multiplayer for GitHub Pages + QR Code scanning

(function () {
  const ROOM_PREFIX = 'ma25-room-';

  function generateRoomCode() {
    const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    let code = '';
    for (let i = 0; i < 4; i++) {
      code += chars[Math.floor(Math.random() * chars.length)];
    }
    return code;
  }

  class NetworkManager {
    constructor({ onState, onClientJoin, onClientLeave, onClientAction, onStatus, onError }) {
      this.onState = onState || (() => {});
      this.onClientJoin = onClientJoin || (() => {});
      this.onClientLeave = onClientLeave || (() => {});
      this.onClientAction = onClientAction || (() => {});
      this.onStatus = onStatus || (() => {});
      this.onError = onError || (() => {});

      this.peer = null;
      this.role = null; // 'host' | 'client' | 'local'
      this.roomCode = null;
      this.myId = this.loadOrCreatePlayerId();
      this.connections = new Map(); // host: playerId -> DataConnection
      this.hostConn = null;         // client: DataConnection to host
    }

    loadOrCreatePlayerId() {
      let id = sessionStorage.getItem('ma_player_id');
      if (!id) {
        id = 'p_' + Math.random().toString(36).slice(2, 10);
        sessionStorage.setItem('ma_player_id', id);
      }
      return id;
    }

    destroy() {
      if (this.hostConn) {
        try { this.hostConn.close(); } catch (_) {}
        this.hostConn = null;
      }
      this.connections.forEach(c => { try { c.close(); } catch (_) {} });
      this.connections.clear();
      if (this.peer) {
        try { this.peer.destroy(); } catch (_) {}
        this.peer = null;
      }
      this.role = null;
      this.roomCode = null;
    }

    createHostRoom(customCode) {
      return new Promise((resolve, reject) => {
        if (typeof Peer === 'undefined') {
          reject(new Error('PeerJS 載入失敗，請檢查網絡連線'));
          return;
        }
        this.destroy();
        const code = (customCode || generateRoomCode()).toUpperCase();
        const peerId = ROOM_PREFIX + code;
        this.role = 'host';
        this.roomCode = code;
        this.onStatus('正在建立多人房間...');

        const peer = new Peer(peerId, {
          debug: 1,
          config: {
            iceServers: [
              { urls: 'stun:stun.l.google.com:19302' },
              { urls: 'stun:stun1.l.google.com:19302' },
              { urls: 'stun:global.stun.twilio.com:3478' }
            ]
          }
        });
        this.peer = peer;

        let settled = false;
        const timeout = setTimeout(() => {
          if (!settled) {
            settled = true;
            reject(new Error('建立房間逾時，請再試一次'));
          }
        }, 12000);

        peer.on('open', () => {
          if (!settled) {
            settled = true;
            clearTimeout(timeout);
            this.onStatus(`房間 ${code} 已就緒！掃描 QR Code 即可加入`);
            resolve(code);
          }
        });

        peer.on('connection', conn => {
          conn.on('data', msg => {
            if (!msg || typeof msg !== 'object') return;
            if (msg.type === 'HELLO') {
              const pid = msg.playerId || conn.peer;
              conn._playerId = pid;
              this.connections.set(pid, conn);
              this.onClientJoin({ id: pid, name: msg.name, color: msg.color });
            } else if (msg.type === 'ACTION') {
              const pid = conn._playerId || msg.playerId;
              this.onClientAction(pid, msg.action);
            }
          });

          conn.on('close', () => {
            if (conn._playerId) {
              this.connections.delete(conn._playerId);
              this.onClientLeave(conn._playerId);
            }
          });

          conn.on('error', () => {
            if (conn._playerId) {
              this.connections.delete(conn._playerId);
              this.onClientLeave(conn._playerId);
            }
          });
        });

        peer.on('error', err => {
          if (!settled) {
            settled = true;
            clearTimeout(timeout);
            if (err.type === 'unavailable-id') {
              // Retry with a new code
              this.createHostRoom().then(resolve).catch(reject);
            } else {
              reject(new Error('連線錯誤：' + (err.message || err.type)));
            }
          } else {
            this.onError('網絡警告：' + (err.message || err.type));
          }
        });
      });
    }

    joinRoom(code, playerName, playerColor) {
      return new Promise((resolve, reject) => {
        if (typeof Peer === 'undefined') {
          reject(new Error('PeerJS 載入失敗，請檢查網絡連線'));
          return;
        }
        this.destroy();
        const cleanCode = code.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
        if (!cleanCode) {
          reject(new Error('請輸入有效的 4 位房號'));
          return;
        }
        this.role = 'client';
        this.roomCode = cleanCode;
        this.onStatus(`正在連線至房間 ${cleanCode}...`);

        const peer = new Peer({
          debug: 1,
          config: {
            iceServers: [
              { urls: 'stun:stun.l.google.com:19302' },
              { urls: 'stun:stun1.l.google.com:19302' },
              { urls: 'stun:global.stun.twilio.com:3478' }
            ]
          }
        });
        this.peer = peer;

        let settled = false;
        const timeout = setTimeout(() => {
          if (!settled) {
            settled = true;
            reject(new Error('找不到房間或連線逾時，請確認房號是否正確且房主在線上'));
          }
        }, 12000);

        peer.on('open', () => {
          const conn = peer.connect(ROOM_PREFIX + cleanCode, { reliable: true });
          this.hostConn = conn;

          conn.on('open', () => {
            conn.send({
              type: 'HELLO',
              playerId: this.myId,
              name: playerName,
              color: playerColor
            });
            if (!settled) {
              settled = true;
              clearTimeout(timeout);
              this.onStatus(`已加入房間 ${cleanCode}！`);
              resolve(cleanCode);
            }
          });

          conn.on('data', msg => {
            if (!msg || typeof msg !== 'object') return;
            if (msg.type === 'STATE') {
              this.onState(msg.state);
            }
          });

          conn.on('close', () => {
            this.onError('與房主的連線已中斷（可重新整理頁面嘗試重連）');
          });

          conn.on('error', err => {
            if (!settled) {
              settled = true;
              clearTimeout(timeout);
              reject(new Error('無法連接房間：' + (err.message || err.type)));
            }
          });
        });

        peer.on('error', err => {
          if (!settled) {
            settled = true;
            clearTimeout(timeout);
            reject(new Error('連線失敗：' + (err.type === 'peer-unavailable' ? '找不到此房號' : err.message || err.type)));
          } else {
            this.onError('連線異常：' + (err.message || err.type));
          }
        });
      });
    }

    broadcastState(getStateForPlayerFn) {
      if (this.role !== 'host') return;
      this.connections.forEach((conn, pid) => {
        if (conn.open) {
          try {
            conn.send({ type: 'STATE', state: getStateForPlayerFn(pid) });
          } catch (_) {}
        }
      });
    }

    sendAction(action) {
      if (this.role === 'client' && this.hostConn && this.hostConn.open) {
        this.hostConn.send({ type: 'ACTION', playerId: this.myId, action });
      }
    }

    getJoinUrl() {
      if (!this.roomCode) return window.location.href;
      const base = window.location.origin + window.location.pathname;
      return `${base}?room=${encodeURIComponent(this.roomCode)}`;
    }
  }

  window.NetworkManager = NetworkManager;
})();
