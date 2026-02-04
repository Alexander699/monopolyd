// ============================================================
// GLOBAL ECONOMIC WARS - Network Manager (PeerJS WebRTC)
// ============================================================

// Uses PeerJS CDN for WebRTC peer-to-peer connections
// Host acts as authority; clients send actions, host broadcasts state

export class NetworkManager {
  constructor() {
    this.peer = null;
    this.connections = new Map(); // peerId -> connection
    this.isHost = false;
    this.roomCode = '';
    this.playerName = '';
    this.callback = null;
    this.players = [];
    this.localPlayerId = null;
  }

  generateRoomCode() {
    const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    let code = '';
    for (let i = 0; i < 5; i++) {
      code += chars[Math.floor(Math.random() * chars.length)];
    }
    return code;
  }

  host(name, callback) {
    this.isHost = true;
    this.playerName = name;
    this.callback = callback;
    this.roomCode = this.generateRoomCode();
    this.players = [name];

    // Create peer with room code as ID prefix
    const peerId = 'gew-' + this.roomCode;

    try {
      this.peer = new Peer(peerId);

      this.peer.on('open', () => {
        callback('room-created', { code: this.roomCode });
      });

      this.peer.on('connection', (conn) => {
        conn.on('open', () => {
          conn.on('data', (data) => this.handleHostMessage(conn, data));
        });

        conn.on('close', () => {
          this.handleDisconnect(conn);
        });
      });

      this.peer.on('error', (err) => {
        callback('error', { message: 'Connection error: ' + err.type });
      });
    } catch (e) {
      callback('error', { message: 'PeerJS not available. Make sure you have internet connection.' });
    }
  }

  join(name, code, callback) {
    this.isHost = false;
    this.playerName = name;
    this.roomCode = code;
    this.callback = callback;

    const peerId = 'gew-' + code + '-' + Math.random().toString(36).substr(2, 6);

    try {
      this.peer = new Peer(peerId);

      this.peer.on('open', () => {
        const hostId = 'gew-' + code;
        const conn = this.peer.connect(hostId);

        conn.on('open', () => {
          this.connections.set('host', conn);
          conn.send({ type: 'join', name: this.playerName });
        });

        conn.on('data', (data) => this.handleClientMessage(data));

        conn.on('close', () => {
          callback('error', { message: 'Lost connection to host' });
        });
      });

      this.peer.on('error', (err) => {
        callback('error', { message: 'Could not connect: ' + err.type });
      });
    } catch (e) {
      callback('error', { message: 'PeerJS not available. Make sure you have internet connection.' });
    }
  }

  // Host message handling
  handleHostMessage(conn, data) {
    switch (data.type) {
      case 'join':
        if (this.players.length >= 8) {
          conn.send({ type: 'error', message: 'Room is full' });
          return;
        }
        this.connections.set(data.name, conn);
        this.players.push(data.name);
        conn.send({ type: 'joined', players: [...this.players] });

        // Broadcast to all players
        this.broadcast({ type: 'player-joined', players: [...this.players] });
        this.callback('player-joined', { players: [...this.players] });
        break;

      case 'action':
        // Host processes action and broadcasts result
        this.callback('action', data);
        break;

      case 'chat':
        this.broadcast(data);
        this.callback('chat', data);
        break;
    }
  }

  // Client message handling
  handleClientMessage(data) {
    switch (data.type) {
      case 'joined':
        this.callback('joined', { players: data.players });
        break;
      case 'player-joined':
      case 'player-left':
        this.callback(data.type, { players: data.players });
        break;
      case 'game-start':
        this.localPlayerId = data.localId;
        this.callback('game-start', data);
        break;
      case 'state-update':
        this.callback('state-update', data);
        break;
      case 'chat':
        this.callback('chat', data);
        break;
      case 'error':
        this.callback('error', data);
        break;
    }
  }

  handleDisconnect(conn) {
    for (const [name, c] of this.connections) {
      if (c === conn) {
        this.connections.delete(name);
        this.players = this.players.filter(p => p !== name);
        this.broadcast({ type: 'player-left', players: [...this.players] });
        this.callback('player-left', { players: [...this.players] });
        break;
      }
    }
  }

  broadcast(data) {
    for (const [, conn] of this.connections) {
      try { conn.send(data); } catch (e) { /* ignore */ }
    }
  }

  sendAction(action) {
    if (this.isHost) {
      // Process locally
      return;
    }
    const conn = this.connections.get('host');
    if (conn) {
      conn.send({ type: 'action', ...action });
    }
  }

  sendChat(msg) {
    if (this.isHost) {
      this.broadcast({ type: 'chat', ...msg });
    } else {
      const conn = this.connections.get('host');
      if (conn) conn.send({ type: 'chat', ...msg });
    }
  }

  startGame() {
    if (!this.isHost) return;

    // Import and create game state
    import('./gameEngine.js').then(({ createGameState }) => {
      const state = createGameState(this.players);

      // Assign player IDs to connections
      this.players.forEach((name, i) => {
        const player = state.players[i];
        if (i === 0) {
          // Host
          this.localPlayerId = player.id;
          this.callback('game-start', { state, localId: player.id });
        } else {
          const conn = this.connections.get(name);
          if (conn) {
            conn.send({ type: 'game-start', state, localId: player.id });
          }
        }
      });
    });
  }

  broadcastState(state) {
    this.broadcast({ type: 'state-update', state });
  }

  destroy() {
    if (this.peer) {
      this.peer.destroy();
    }
  }
}
