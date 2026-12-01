import { db } from '../core/firebase-init.js';
import { loadPeerJs } from '../core/externalDeps.js';
import {
  ref,
  set,
  update,
  remove,
  onValue,
  onDisconnect,
  serverTimestamp
} from 'firebase/database';

const VALID_MESSAGE_TYPES = new Set([
  'presence',
  'projectile',
  'duel',
  'match',
  'town'
]);
export const LOBBY_ROOM_ID = 'lobby';
const MAX_PENDING_PAYLOADS = 75;
const NETWORK_TOPOLOGY_MODE = (import.meta.env.VITE_NETWORK_TOPOLOGY_MODE || 'star').toLowerCase();
const PEER_LOG_THROTTLE_MS = 30000;
// Presence heartbeat: each peer stamps `peers/<id>.seen` (server time) every HEARTBEAT_MS; a peer
// not heard from for PEER_STALE_MS (a frozen / backgrounded tab whose Firebase socket hasn't
// dropped yet) is skipped as host and not dialled. (Entries without `seen` — older builds — count as live.)
const HEARTBEAT_MS = 8000;
const PEER_STALE_MS = 30000;
// Connections: one that hasn't opened by then is dropped (and retried); a retry waits RETRY_MS
const CONNECT_TIMEOUT_MS = 12000;
const RETRY_MS = 5000;
const MAINTAIN_MS = 3000;          // re-dial dropped connections / re-check stale peers
// Signalling (PeerJS server) lost: reconnect; not back by then → leave the room until it is
const SIGNAL_STEP_ASIDE_MS = 10000;
const SIGNAL_RETRY_MS = [1000, 2000, 4000, 8000, 15000];

// ICE servers: STUN + TURN (from our /api/turn-credentials; in dev, Metered directly when a key is set)
async function fetchIceServers() {
  const stun = [{ urls: 'stun:stun.l.google.com:19302' }];
  const getJson = async (url) => {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 5000);
    try {
      const res = await fetch(url, { signal: controller.signal });
      if (!res.ok) throw new Error(`TURN credential fetch failed with status ${res.status}`);
      const list = await res.json();
      if (!Array.isArray(list)) throw new Error('TURN credential response was not an array');
      return list;
    } finally {
      clearTimeout(timeoutId);
    }
  };
  const turnOf = (list) => list.filter((s) => typeof s?.urls === 'string' && s.urls.startsWith('turn')).slice(0, 2);
  let turn = [];
  try {
    turn = turnOf(await getJson('/api/turn-credentials'));
  } catch (err) {
    debugNetLog('TURN via /api/turn-credentials failed:', err);
  }
  const devKey = import.meta.env.VITE_METERED_API_KEY;
  if (!turn.length && devKey) {
    try {
      turn = turnOf(await getJson(`https://multiplayer-game.metered.live/api/v1/turn/credentials?apiKey=${devKey}`));
    } catch (err) {
      console.warn('Failed to fetch TURN credentials. Falling back to STUN only.', err);
    }
  }
  if (!turn.length) console.warn('[Net] no TURN servers — peers behind strict NATs (mobile data) may not connect');
  return [...stun, ...turn];
}

const isVerboseNetDebugEnabled = () => {
  if (typeof window === 'undefined') return false;
  return Boolean(window.DEBUG_NET_VERBOSE);
};

const debugNetLog = (...args) => {
  if (isVerboseNetDebugEnabled()) {
    console.log(...args);
  }
};

export class Multiplayer {
  // options.roomId: room to join once the peer is open (default: the multiplayer lobby).
  // Rooms decide who connects to whom; joinRoom() moves this peer to another room
  // (e.g. a private duel room).
  constructor(playerName, onPeerData, { roomId = LOBBY_ROOM_ID } = {}) {
    this.connections = {};
    this.pendingConnections = new Map(); // peerId → the outgoing connection not open yet
    this.pendingPayloads = new Map();
    this.pendingConnectionRetries = new Map();
    this.failedConnectionAt = new Map();
    this.onPeerData = onPeerData;
    this.playerName = playerName;
    this.isHost = false;
    this.currentHostId = null;
    this.lastHostLogId = null;
    this.lastPeerLogKey = '';
    this.lastPeerLogAt = 0;
    this.lastValidPeerSetKey = '';
    this.lastOrderedPeerIds = [];
    this.onHostChange = null;
    this.onConnectionError = null;
    this.onPingUpdate = null;
    this.lastPingMs = null;
    this.lastPingAt = null;
    this.lastError = null;
    this.peersCache = {};
    this.unsubscribePeersListener = null;
    this.unsubscribeRoomListener = null;
    this.hostRecalcTimer = null;
    this.roomPeerIds = [];
    this.roomId = roomId;          // room this peer wants to be in
    this.registeredRoomId = null;  // room it's registered under in Firebase
    this.roomJoinChain = null;
    this.destroyed = false;
    this.onPeersChange = null;
    this.handleBeforeUnload = () => this.removeServerEntries();
    this.networkTopologyMode = NETWORK_TOPOLOGY_MODE === 'mesh' ? 'mesh' : 'star';
    this.serverTimeOffset = 0;
    this.unsubscribeOffsetListener = onValue(ref(db, '.info/serverTimeOffset'), (snap) => {
      this.serverTimeOffset = Number(snap.val()) || 0;
    });
    this.heartbeatTimer = null;
    this.maintainTimer = null;
    this.signalTimer = null;
    this.stepAsideTimer = null;
    this.signalLostAt = 0;
    this.signalTries = 0;
    this.steppedAside = false;   // our room / peers entries removed while signalling is down
    this.iceServers = null;

    this.initPeer(); // Start async setup
  }

  serverNow() {
    return Date.now() + this.serverTimeOffset;
  }

  // A peer entry that's still heartbeating (or from a build without the heartbeat)
  isPeerLive(entry) {
    if (!entry) return false;
    if (typeof entry.seen !== 'number') return true;
    return this.serverNow() - entry.seen <= PEER_STALE_MS;
  }

  async initPeer() {
    if (!this.iceServers) {
      try {
        this.iceServers = await fetchIceServers();
      } catch (err) {
        this.recordError(err);
        this.iceServers = [{ urls: 'stun:stun.l.google.com:19302' }];
      }
    }
    const Peer = await loadPeerJs();
    if (this.destroyed) return;
    this.createPeer(Peer);
  }

  createPeer(Peer) {
    const peer = new Peer({ config: { iceServers: this.iceServers } });
    this.peer = peer;

    peer.on('open', id => {
      if (this.destroyed || this.peer !== peer) return;
      const firstOpen = this.id !== id || !this.registeredRoomId;
      this.id = id;
      this.signalLostAt = 0;
      this.signalTries = 0;
      clearTimeout(this.signalTimer);
      clearTimeout(this.stepAsideTimer);
      this.signalTimer = null;
      this.stepAsideTimer = null;
      if (firstOpen || this.steppedAside) {
        void this.register(firstOpen);
      } else {
        // (signalling back before we stepped aside: same id, same place in the room)
        this.attachPeersListener();
        this.attachRoomListener(this.registeredRoomId);
      }
    });

    // Voice calls are disabled; only data connections are handled.
    peer.on('connection', conn => {
      if (this.peer !== peer) return;
      this.setupConnection(conn);
    });

    // Lost the PeerJS server: nobody new can reach us until it's back — reconnect, and leave
    // the room meanwhile (else we'd stay a host nobody can join)
    peer.on('disconnected', () => {
      if (this.destroyed || this.peer !== peer) return;
      this.onSignalLost();
    });
    peer.on('close', () => {
      if (this.destroyed || this.peer !== peer) return;
      this.onSignalLost();
    });

    peer.on('error', err => {
      if (this.destroyed || this.peer !== peer) return;
      const type = err?.type;
      if (type === 'peer-unavailable') {
        // (the peer we dialled isn't on the PeerJS server: its attempt is over — retried later)
        const m = /peer\s+(\S+)/i.exec(err?.message || '');
        const pid = m?.[1];
        if (pid) this.failConnectionAttempt(pid, this.pendingConnections.get(pid));
        debugNetLog('Peer unavailable:', pid);
        return;
      }
      console.warn('Peer error:', type, err);
      this.recordError(err);
      if (type === 'unavailable-id' || type === 'invalid-id') {
        // (our id can't be taken back: a fresh peer)
        this.restartPeer();
      } else if (['network', 'server-error', 'socket-error', 'socket-closed', 'disconnected'].includes(type)) {
        this.onSignalLost();
      }
    });
  }

  // Our entries in Firebase: rooms/<room>/<id> and peers/<id> (with server time — the host is
  // the oldest — and the heartbeat). fresh: a new id (anything old of ours removed first).
  async register(fresh) {
    if (this.destroyed || !this.id) return;
    const id = this.id;
    const assignedRoom = this.roomId || LOBBY_ROOM_ID;
    // (back as the room's newest: whoever the others chose meanwhile is the host, not us)
    this.currentHostId = null;
    this.lastValidPeerSetKey = '';
    this.lastOrderedPeerIds = [];
    debugNetLog('Entered room: ', assignedRoom);
    try {
      const roomRef = ref(db, `rooms/${assignedRoom}/${id}`);
      const peerRef = ref(db, `peers/${id}`);
      if (fresh) await remove(roomRef);
      await set(roomRef, true);
      this.registeredRoomId = assignedRoom;
      await set(peerRef, {
        name: this.playerName,
        roomId: assignedRoom,
        timestamp: serverTimestamp(),
        seen: serverTimestamp()
      });
      // Setup server-side disconnection cleanup
      onDisconnect(roomRef).remove();
      onDisconnect(peerRef).remove();
    } catch (err) {
      console.warn('Registering in the room failed:', err);
      this.recordError(err);
    }
    this.steppedAside = false;

    if (this.destroyed || this.id !== id) {
      if (this.destroyed) this.removeServerEntries();
      return;
    }
    // Still use beforeunload for graceful exit (optional)
    window.removeEventListener('beforeunload', this.handleBeforeUnload);
    window.addEventListener('beforeunload', this.handleBeforeUnload);

    this.attachPeersListener();
    this.attachRoomListener(this.registeredRoomId);
    this.startTimers();
    // joinRoom() called while we were registering
    if (this.roomId !== this.registeredRoomId) void this.joinRoom(this.roomId);

    if (fresh && typeof this.onReady === 'function') {
      try {
        this.onReady({ roomId: this.registeredRoomId, peerId: id });
      } catch (err) {
        console.warn('onReady callback failed:', err);
      }
    }
  }

  startTimers() {
    if (!this.heartbeatTimer) {
      this.lastBeatAt = Date.now();
      this.heartbeatTimer = setInterval(() => {
        if (this.destroyed || !this.id || this.steppedAside || this.signalLostAt) return;
        const now = Date.now();
        // Frozen long enough for the others to have counted us out (a backgrounded phone): we
        // come back as the room's newest — never as a host again over the one they chose meanwhile
        const wasStale = now - this.lastBeatAt > PEER_STALE_MS * 0.8;
        this.lastBeatAt = now;
        const patch = { seen: serverTimestamp() };
        if (wasStale) {
          patch.timestamp = serverTimestamp();
          this.currentHostId = null;
          this.lastValidPeerSetKey = '';
          this.lastOrderedPeerIds = [];
        }
        update(ref(db, `peers/${this.id}`), patch).catch(() => {});
      }, HEARTBEAT_MS);
    }
    if (!this.maintainTimer) {
      // (stale peers change with time alone, and dropped connections need re-dialling)
      this.maintainTimer = setInterval(() => {
        if (this.destroyed || this.signalLostAt) return;
        this.recalculateHostAndPeers();
      }, MAINTAIN_MS);
    }
  }

  stopTimers() {
    clearInterval(this.heartbeatTimer);
    clearInterval(this.maintainTimer);
    clearTimeout(this.signalTimer);
    clearTimeout(this.stepAsideTimer);
    this.heartbeatTimer = null;
    this.maintainTimer = null;
    this.signalTimer = null;
  }

  onSignalLost() {
    if (this.destroyed) return;
    if (!this.signalLostAt) {
      this.signalLostAt = Date.now();
      this.signalTries = 0;
      this.resetRealtimeListeners();
      // Down a while: out of the room (we can't take anyone in), back in once it's up
      clearTimeout(this.stepAsideTimer);
      this.stepAsideTimer = setTimeout(() => {
        this.stepAsideTimer = null;
        if (this.destroyed || !this.signalLostAt || this.steppedAside) return;
        this.steppedAside = true;
        this.removeServerEntries();
      }, SIGNAL_STEP_ASIDE_MS);
    }
    if (this.signalTimer) return;
    const delay = SIGNAL_RETRY_MS[Math.min(this.signalTries, SIGNAL_RETRY_MS.length - 1)];
    this.signalTimer = setTimeout(() => {
      this.signalTimer = null;
      if (this.destroyed || !this.signalLostAt) return;
      this.signalTries += 1;
      const peer = this.peer;
      if (!peer || peer.destroyed) {
        this.restartPeer();
        return;
      }
      if (peer.disconnected) {
        try {
          peer.reconnect();
        } catch (err) {
          this.recordError(err);
        }
      }
      this.onSignalLost(); // (the next try, unless 'open' comes first)
    }, delay);
  }

  // A new PeerJS peer (a new id): the old one's connections go with it
  restartPeer() {
    if (this.destroyed) return;
    const old = this.peer;
    this.peer = null;
    this.removeServerEntries();
    this.resetRealtimeListeners();
    this.closeAllConnections();
    this.registeredRoomId = null;
    this.id = null;
    this.signalLostAt = 0;
    this.steppedAside = false;
    clearTimeout(this.signalTimer);
    clearTimeout(this.stepAsideTimer);
    this.signalTimer = null;
    this.stepAsideTimer = null;
    try { old?.destroy?.(); } catch (_) { /* already destroyed */ }
    if (window.Peer) this.createPeer(window.Peer);
    else void this.initPeer();
  }

  closeAllConnections() {
    for (const conn of Object.values(this.connections)) this.closeConn(conn);
    for (const conn of this.pendingConnections.values()) this.closeConn(conn);
    this.pendingConnectionRetries.forEach(timeoutId => clearTimeout(timeoutId));
    this.pendingConnectionRetries.clear();
    this.connections = {};
    this.pendingConnections.clear();
    this.pendingPayloads.clear();
  }

  closeConn(conn) {
    if (!conn) return;
    this.stopPingLoop(conn);
    clearTimeout(conn.openTimeoutId);
    clearTimeout(conn.diagnosticsTimeoutId);
    conn.dropped = true;
    try { conn.close?.(); } catch (_) { /* already closed */ }
  }

  attachPeersListener() {
    if (this.unsubscribePeersListener) {
      this.unsubscribePeersListener();
      this.unsubscribePeersListener = null;
    }
    this.unsubscribePeersListener = onValue(ref(db, 'peers'), snapshot => {
      this.peersCache = snapshot.val() || {};
      this.scheduleHostRecalculation();
      try {
        this.onPeersChange?.(this.peersCache);
      } catch (err) {
        console.warn('onPeersChange callback failed:', err);
      }
    });
  }

  attachRoomListener(roomId) {
    if (!roomId) return;
    if (this.unsubscribeRoomListener) {
      this.unsubscribeRoomListener();
      this.unsubscribeRoomListener = null;
    }
    this.unsubscribeRoomListener = onValue(ref(db, `rooms/${roomId}`), snapshot => {
      const roomPeersObj = snapshot.val() || {};
      this.roomPeerIds = Object.keys(roomPeersObj);
      this.scheduleHostRecalculation();
    });
  }

  scheduleHostRecalculation() {
    if (this.hostRecalcTimer) return;
    this.hostRecalcTimer = setTimeout(() => {
      this.hostRecalcTimer = null;
      this.recalculateHostAndPeers();
    }, 25);
  }

  recalculateHostAndPeers() {
    const activePeers = this.peersCache || {};
    const allPeerIds = this.roomPeerIds || [];
    const validPeerIds = allPeerIds.filter(pid => pid === this.id ? !!activePeers[pid] : this.isPeerLive(activePeers[pid]));
    const validPeerSetKey = validPeerIds.slice().sort().join(',');
    const previousHostId = this.currentHostId;
    const hostStillValid = previousHostId && validPeerIds.includes(previousHostId);

    let orderedPeerIds = this.lastOrderedPeerIds;
    let hasPeerSetChanged = validPeerSetKey !== this.lastValidPeerSetKey;
    if (hasPeerSetChanged || !hostStillValid) {
      orderedPeerIds = [...validPeerIds].sort((a, b) => {
        const timestampA = activePeers[a]?.timestamp ?? 0;
        const timestampB = activePeers[b]?.timestamp ?? 0;
        if (timestampA !== timestampB) {
          return timestampA - timestampB;
        }
        return a.localeCompare(b);
      });
      this.lastOrderedPeerIds = orderedPeerIds;
      this.lastValidPeerSetKey = validPeerSetKey;
    }

    const peerLogKey = `${this.id}|${orderedPeerIds.join(',')}`;
    const nowMs = Date.now();
    if (isVerboseNetDebugEnabled() && (peerLogKey !== this.lastPeerLogKey || nowMs - this.lastPeerLogAt > PEER_LOG_THROTTLE_MS)) {
      debugNetLog("My ID:", this.id);
      debugNetLog("Valid Peers (oldest first):", orderedPeerIds);
      this.lastPeerLogKey = peerLogKey;
      this.lastPeerLogAt = nowMs;
    }

    let hostPeerId = hostStillValid ? previousHostId : null;
    if (!hostPeerId && orderedPeerIds.length > 0) {
      hostPeerId = orderedPeerIds[0];
    }

    this.currentHostId = hostPeerId;
    this.isHost = (hostPeerId === this.id);

    if (this.isHost && this.lastHostLogId !== this.id && isVerboseNetDebugEnabled()) {
      debugNetLog("I am the host player");
      this.lastHostLogId = this.id;
    }
    if (previousHostId !== hostPeerId && hostPeerId && isVerboseNetDebugEnabled()) {
      debugNetLog("Host selected (stable):", hostPeerId);
    }

    if (previousHostId !== hostPeerId && typeof this.onHostChange === 'function') {
      try {
        this.onHostChange({
          previousHostId,
          newHostId: hostPeerId,
          isCurrentHost: this.isHost
        });
      } catch (err) {
        console.warn('Host change callback failed:', err);
      }
    }

    const desiredConnections = this.getDesiredPeerConnections(orderedPeerIds, hostPeerId);
    for (const peerId of desiredConnections) {
      if (peerId !== this.id && !this.connections[peerId] && this.shouldAttemptConnection(peerId)) {
        this.connectToPeer(peerId);
      }
    }
  }
  getDesiredPeerConnections(orderedPeerIds, hostPeerId) {
    if (!Array.isArray(orderedPeerIds)) return [];
    if (this.networkTopologyMode === 'mesh') {
      return orderedPeerIds.filter(peerId => peerId !== this.id);
    }
    if (!hostPeerId || hostPeerId === this.id) {
      return orderedPeerIds.filter(peerId => peerId !== this.id);
    }
    return [hostPeerId];
  }

  resetRealtimeListeners() {
    if (this.unsubscribeRoomListener) {
      this.unsubscribeRoomListener();
      this.unsubscribeRoomListener = null;
    }
    if (this.unsubscribePeersListener) {
      this.unsubscribePeersListener();
      this.unsubscribePeersListener = null;
    }
    if (this.hostRecalcTimer) {
      clearTimeout(this.hostRecalcTimer);
      this.hostRecalcTimer = null;
    }
  }

  // Move this peer to another room (lobby <-> private duel room). Moves are chained so
  // quick back-to-back joins land in order. Connections to peers outside the new room are
  // left open; callers address duel traffic directly with sendTo().
  joinRoom(roomId) {
    if (!roomId || this.destroyed) return Promise.resolve();
    this.roomId = roomId;
    this.roomJoinChain = (this.roomJoinChain || Promise.resolve())
      .then(() => this.syncRoomRegistration());
    return this.roomJoinChain;
  }

  async syncRoomRegistration() {
    const roomId = this.roomId;
    const previousRoomId = this.registeredRoomId;
    if (!this.id || this.destroyed || previousRoomId === roomId || this.steppedAside) return;
    try {
      if (previousRoomId) {
        const previousRoomRef = ref(db, `rooms/${previousRoomId}/${this.id}`);
        await onDisconnect(previousRoomRef).cancel();
        await remove(previousRoomRef);
      }
      const roomRef = ref(db, `rooms/${roomId}/${this.id}`);
      await set(roomRef, true);
      onDisconnect(roomRef).remove();
      // (a new room: we're its newest, not as old as our time online)
      await update(ref(db, `peers/${this.id}`), { roomId, timestamp: serverTimestamp(), seen: serverTimestamp() });
    } catch (err) {
      console.warn('joinRoom failed:', err);
      this.recordError(err);
    }
    this.registeredRoomId = roomId;
    if (this.destroyed) return;
    this.roomPeerIds = [];
    this.currentHostId = null;
    this.lastValidPeerSetKey = '';
    this.lastOrderedPeerIds = [];
    this.attachRoomListener(roomId);
  }

  getRoomId() {
    return this.roomId;
  }

  // Everyone online: { [peerId]: { name, roomId, timestamp } }
  getOnlinePeers() {
    return { ...(this.peersCache || {}) };
  }

  removeServerEntries() {
    if (!this.id) return;
    remove(ref(db, `rooms/${this.registeredRoomId || this.roomId}/${this.id}`)).catch(() => {});
    remove(ref(db, `peers/${this.id}`)).catch(() => {});
  }

  // Leave multiplayer entirely: drop presence in Firebase, close every connection.
  destroy() {
    if (this.destroyed) return;
    this.destroyed = true;
    this.resetRealtimeListeners();
    this.stopTimers();
    this.unsubscribeOffsetListener?.();
    window.removeEventListener('beforeunload', this.handleBeforeUnload);
    this.removeServerEntries();
    this.closeAllConnections();
    try { this.peer?.destroy?.(); } catch (_) { /* already destroyed */ }
  }

  connectToPeer(peerId) {
    if (this.pendingConnections.has(peerId) || this.connections[peerId]?.open) {
      return;
    }
    if (!this.peer || this.peer.destroyed || this.peer.disconnected) {
      debugNetLog('Peer connection not ready for', peerId);
      return;
    }
    let conn = null;
    try {
      conn = this.peer.connect(peerId, { reliable: true });
    } catch (err) {
      console.warn('Failed to create peer connection for', peerId, err);
    }
    if (!conn) {
      this.failedConnectionAt.set(peerId, Date.now());
      return;
    }
    conn.outgoing = true;
    this.pendingConnections.set(peerId, conn);
    this.setupConnection(conn);
  }

  // A connection attempt that failed (error, never opened, peer unavailable): forgotten, retried
  // after RETRY_MS if there's still something to send (and by the maintenance pass in any case)
  failConnectionAttempt(peerId, conn) {
    if (!peerId) return;
    if (conn) {
      if (this.pendingConnections.get(peerId) === conn) this.pendingConnections.delete(peerId);
      if (this.connections[peerId] === conn) delete this.connections[peerId];
      this.closeConn(conn);
    } else {
      this.pendingConnections.delete(peerId);
    }
    this.failedConnectionAt.set(peerId, Date.now());
    if (this.pendingPayloads.get(peerId)?.length) this.scheduleConnectionRetry(peerId);
  }

  // Both ends may dial each other (the host dials everyone; a player dials the host, and
  // sendTo() dials on demand): of two open connections between the same pair, both ends keep
  // the one dialled by the lower id and close the other
  preferConn(a, b) {
    const dialler = (c) => (c.outgoing ? this.id : c.peer);
    const lower = this.id < a.peer ? this.id : a.peer;
    if (dialler(a) === lower) return a;
    if (dialler(b) === lower) return b;
    return a;
  }

  setupConnection(conn) {
    if (!conn || typeof conn.on !== 'function') {
      console.warn('Invalid peer connection', conn);
      if (conn?.peer) this.failConnectionAttempt(conn.peer, null);
      return;
    }
    const peerId = conn.peer;
    // (one that never opens — ICE failing quietly — is given up on)
    conn.openTimeoutId = setTimeout(() => {
      if (conn.open || conn.dropped) return;
      debugNetLog('Connection to', peerId, 'did not open in time');
      this.failConnectionAttempt(peerId, conn);
    }, CONNECT_TIMEOUT_MS);

    conn.on('open', () => {
      clearTimeout(conn.openTimeoutId);
      if (conn.dropped || this.destroyed) return;
      if (this.pendingConnections.get(peerId) === conn) this.pendingConnections.delete(peerId);
      const existing = this.connections[peerId];
      if (existing && existing !== conn && existing.open && !existing.dropped) {
        const keep = this.preferConn(existing, conn);
        const drop = keep === existing ? conn : existing;
        // (a message already sent on the dropped one has gone out; data on either is handled)
        this.closeConn(drop);
        if (keep === existing) return;
      }
      this.connections[peerId] = conn;
      this.failedConnectionAt.delete(peerId);
      if (this.pendingConnectionRetries.has(peerId)) {
        clearTimeout(this.pendingConnectionRetries.get(peerId));
        this.pendingConnectionRetries.delete(peerId);
      }
      debugNetLog("Connected to peer:", peerId);
      const queuedPayloads = this.pendingPayloads.get(peerId);
      if (queuedPayloads?.length) {
        queuedPayloads.forEach(payload => conn.send(payload));
        this.pendingPayloads.delete(peerId);
      }
      this.runOneShotConnectionDiagnostics(conn);
      this.startPingLoop(conn);
    });

    // (data on any connection to the peer counts — a duplicate may carry a few before it's closed)
    conn.on('data', data => {
      const isObjectPayload = data && typeof data === 'object' && !Array.isArray(data);
      if (!isObjectPayload) {
        console.warn('Dropping non-object peer payload', data);
        return;
      }
      if (data?.type === 'ping') {
        if (conn.open) conn.send({ type: 'pong', ts: data.ts || Date.now() });
        return;
      }
      if (data?.type === 'pong') {
        const sentAt = data.ts || this.pendingPings?.[peerId];
        if (sentAt) {
          const rtt = Date.now() - sentAt;
          this.lastPingMs = rtt;
          this.lastPingAt = Date.now();
          this.onPingUpdate?.(rtt);
        }
        return;
      }
      if (typeof data.type !== 'string' || !VALID_MESSAGE_TYPES.has(data.type)) {
        console.warn('Dropping unknown peer payload type', data);
        return;
      }
      this.onPeerData(peerId, data);
    });

    conn.on('close', () => {
      this.stopPingLoop(conn);
      clearTimeout(conn.openTimeoutId);
      clearTimeout(conn.diagnosticsTimeoutId);
      conn.diagnosticsTimeoutId = null;
      // (only this connection's own place: a duplicate closing leaves the one in use alone)
      if (this.connections[peerId] === conn) delete this.connections[peerId];
      if (this.pendingConnections.get(peerId) === conn) this.pendingConnections.delete(peerId);
      if (!conn.dropped && !this.connections[peerId] && this.pendingPayloads.get(peerId)?.length) {
        this.scheduleConnectionRetry(peerId);
      }
    });

    conn.on('error', err => {
      if (conn.dropped) return;
      console.warn('Peer connection error:', peerId, err);
      this.recordError(err);
      if (this.connections[peerId] === conn || this.pendingConnections.get(peerId) === conn || !conn.open) {
        this.failConnectionAttempt(peerId, conn);
      }
    });
  }

  shouldAttemptConnection(peerId) {
    if (!peerId) return false;
    if (this.pendingConnections.has(peerId)) return false;
    const lastFailedAt = this.failedConnectionAt.get(peerId) || 0;
    const now = Date.now();
    return now - lastFailedAt > RETRY_MS;
  }

  send(data) {
    Object.values(this.connections).forEach(conn => {
      if (conn && typeof conn.send === 'function') {
        if (conn.open) {
          conn.send(data);
        } else if (typeof conn.once === 'function') {
          conn.once('open', () => conn.send(data));
        } else {
          console.warn("Invalid connection object", conn);
        }
      }
    });
  }

  getId() {
    return this.id;
  }

  getHostId() {
    return this.currentHostId;
  }

  getTopologyMode() {
    return this.networkTopologyMode;
  }

  sendTo(peerId, data) {
    if (!peerId || peerId === this.id) return;
    const existing = this.connections[peerId];
    if (existing?.open) {
      existing.send(data);
      return;
    }
    this.enqueuePendingPayload(peerId, data);
    if (this.pendingConnections.has(peerId)) return;
    if (!this.shouldAttemptConnection(peerId)) {
      this.scheduleConnectionRetry(peerId);
      return;
    }
    this.connectToPeer(peerId);
  }

  enqueuePendingPayload(peerId, data) {
    if (!this.pendingPayloads.has(peerId)) {
      this.pendingPayloads.set(peerId, []);
    }
    const queue = this.pendingPayloads.get(peerId);
    queue.push(data);
    if (queue.length > MAX_PENDING_PAYLOADS) {
      const dropCount = queue.length - MAX_PENDING_PAYLOADS;
      queue.splice(0, dropCount);
      console.warn(
        `Pending payload queue exceeded ${MAX_PENDING_PAYLOADS}; dropped ${dropCount} oldest messages for peer ${peerId}.`
      );
    }
  }

  scheduleConnectionRetry(peerId) {
    if (!peerId || this.pendingConnectionRetries.has(peerId)) return;
    const lastFailedAt = this.failedConnectionAt.get(peerId) || 0;
    const now = Date.now();
    const delayMs = Math.max(0, RETRY_MS - (now - lastFailedAt));
    const timeoutId = setTimeout(() => {
      this.pendingConnectionRetries.delete(peerId);
      if (!this.pendingPayloads.get(peerId)?.length) {
        return;
      }
      if (!this.shouldAttemptConnection(peerId)) {
        this.scheduleConnectionRetry(peerId);
        return;
      }
      this.connectToPeer(peerId);
    }, delayMs);
    this.pendingConnectionRetries.set(peerId, timeoutId);
  }

  recordError(err) {
    const message = err?.message || String(err || 'Unknown error');
    this.lastError = {
      message,
      timestamp: Date.now()
    };
    if (typeof this.onConnectionError === 'function') {
      this.onConnectionError(this.lastError);
    }
  }

  runOneShotConnectionDiagnostics(conn) {
    if (!isVerboseNetDebugEnabled()) return;
    const maxAttempts = 6;
    const attemptDelayMs = 1000;
    let attempts = 0;

    const runDiagnostics = async () => {
      attempts += 1;
      try {
        const pc = conn._pc || conn.peerConnection || conn._connection?.peerConnection;
        if (!pc) {
          if (attempts < maxAttempts) {
            conn.diagnosticsTimeoutId = setTimeout(runDiagnostics, attemptDelayMs);
          } else {
            debugNetLog("RTCPeerConnection not ready for", conn.peer);
          }
          return;
        }
        if (['failed', 'disconnected', 'closed'].includes(pc.connectionState)) {
          return;
        }
        const stats = await pc.getStats();
        stats.forEach(report => {
          if (report.type === 'candidate-pair' && report.state === 'succeeded') {
            debugNetLog(`Connected to peer ${conn.peer}`);
            debugNetLog('Selected candidate pair:');
            debugNetLog(`Local: ${report.localCandidateId}`);
            debugNetLog(`Remote: ${report.remoteCandidateId}`);
          }
        });
      } catch (err) {
        console.warn(`Could not access RTCPeerConnection stats for peer ${conn.peer}`, err);
      }
    };

    conn.diagnosticsTimeoutId = setTimeout(runDiagnostics, attemptDelayMs);
  }

  startPingLoop(conn) {
    if (!conn || !conn.peer) return;
    if (!this.pendingPings) {
      this.pendingPings = {};
    }
    this.stopPingLoop(conn);
    conn.pingIntervalId = setInterval(() => {
      if (!conn.open) return;
      const ts = Date.now();
      this.pendingPings[conn.peer] = ts;
      conn.send({ type: 'ping', ts });
    }, 8000);
  }

  stopPingLoop(conn) {
    if (conn?.pingIntervalId) {
      clearInterval(conn.pingIntervalId);
      conn.pingIntervalId = null;
    }
  }

  reconnect() {
    this.resetRealtimeListeners();
    this.attachPeersListener();
    this.attachRoomListener(this.roomId);
    if (this.peer?.disconnected) {
      try {
        this.peer.reconnect();
      } catch (err) {
        this.recordError(err);
      }
      return;
    }
    if (this.peer?.destroyed) {
      this.recordError(new Error('Peer connection was destroyed.'));
      return;
    }
    Object.keys(this.connections).forEach(peerId => {
      try {
        this.connectToPeer(peerId);
      } catch (err) {
        this.recordError(err);
      }
    });
  }
}
