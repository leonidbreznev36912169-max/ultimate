// server.js — Multiplayer FPS Server
// Node.js + Express + Socket.IO

'use strict';

const express  = require('express');
const http     = require('http');
const https    = require('https');
const path     = require('path');
const session  = require('express-session');
const { Server } = require('socket.io');
const multer   = require('multer');
const fs       = require('fs');

const db       = require('./database');
const pairing  = require('./pairing');
const { BotManager, generateBotUsername } = require('./bot');
const { BulletCollisionSystem }           = require('./collision');

const app    = express();
const server = http.createServer(app);
const io     = new Server(server);

// Backsound directory
const backsoundDir = path.join(__dirname, 'backsound_lobby');
if (!fs.existsSync(backsoundDir)) {
  fs.mkdirSync(backsoundDir);
}

// ─── Collision System ────────────────────────────────────────────────
const collisionSystem = new BulletCollisionSystem();

// ─── Middleware ──────────────────────────────────────────────────────
app.use(express.json());
app.use(session({
  secret: process.env.SESSION_SECRET || 'change-this-secret-in-production',
  resave: false,
  saveUninitialized: false,
  cookie: {
    secure: process.env.NODE_ENV === 'production',
    httpOnly: true,
    sameSite: 'lax',
  },
}));
app.use(express.static(path.join(__dirname)));
app.use('/backsound_lobby', express.static(backsoundDir));

// Multer setup for backsound upload
const upload = multer({ dest: backsoundDir });

// ─── Rate limiter (simple in-memory) ────────────────────────────────
const rateLimitMap = new Map();

function rateLimit(key, maxRequests = 10, windowMs = 60_000) {
  const now = Date.now();
  const entry = rateLimitMap.get(key) || { count: 0, resetAt: now + windowMs };

  if (now > entry.resetAt) {
    entry.count = 0;
    entry.resetAt = now + windowMs;
  }

  entry.count++;
  rateLimitMap.set(key, entry);
  return entry.count <= maxRequests;
}

// Clean rate limit map every 5 minutes
setInterval(() => {
  const now = Date.now();
  for (const [key, val] of rateLimitMap) {
    if (now > val.resetAt) rateLimitMap.delete(key);
  }
}, 300_000);

// Lobby state
const lobbyUsers = new Map(); // userId -> Set(socketId)
const userMeta = new Map();   // userId -> username
const pendingChallenges = new Map(); // challengeId -> { from, to, createdAt }

function broadcastLobbyUsers() {
  const users = Array.from(lobbyUsers.keys()).map(userId => ({
    userId,
    username: userMeta.get(userId) || 'Unknown',
  }));
  io.emit('onlineUsersUpdate', { onlineUsers: users });
}

function getUserNickname(userId) {
  return userMeta.get(userId) || 'Unknown';
}

// =====================================================================
//  AUTH ENDPOINTS
// =====================================================================

async function performAuth(req, res, username, password) {
  const ip = req.ip || req.connection.remoteAddress;

  // Rate limit: max 10 login attempts per minute per IP
  if (!rateLimit(`login:${ip}`, 10, 60_000)) {
    // If request came from a browser form, redirect back with error param
    if (req.method === 'GET' || req.headers['accept']?.includes('text/html')) {
      return res.redirect('/?error=too_many_requests');
    }
    return res.status(429).json({ success: false, message: 'Too many requests, try again later' });
  }

  if (!username || !password) {
    if (req.method === 'GET' || req.headers['accept']?.includes('text/html')) {
      return res.redirect('/?error=missing_fields');
    }
    return res.status(400).json({ success: false, message: 'Username and password required' });
  }

  if (typeof username !== 'string' || username.length > 32 || username.length < 3) {
    if (req.method === 'GET' || req.headers['accept']?.includes('text/html')) {
      return res.redirect('/?error=invalid_username');
    }
    return res.status(400).json({ success: false, message: 'Invalid username length (3-32 chars)' });
  }

  try {
    const result = await db.authenticateUser(username, password);

    if (result.success) {
      const accessToken = Buffer.from(`${result.userId}:${Date.now()}`).toString('base64');
      req.session.token    = accessToken;
      req.session.userId   = result.userId;
      req.session.username = result.username;

      // ── FIX: Always redirect to /lobby instead of returning JSON.
      // - HTML <form> submissions (GET or POST) → browser follows redirect naturally.
      // - fetch/axios POST from frontend → receives 302, follows redirect if
      //   credentials:'include' is set, OR frontend can check res.redirected.
      // If your frontend uses fetch and needs a JSON signal instead, change this
      // to res.json({ success: true, redirect: '/lobby', ... }) and handle
      // window.location.href = data.redirect on the client side.
      return res.redirect('/lobby');
    }

    // Auth failed — redirect back to login page with error flag
    if (req.method === 'GET' || req.headers['accept']?.includes('text/html')) {
      return res.redirect('/?error=invalid_credentials');
    }
    return res.status(401).json({ success: false, message: result.message });
  } catch (err) {
    console.error('[AUTH ERROR]', err);
    if (req.method === 'GET' || req.headers['accept']?.includes('text/html')) {
      return res.redirect('/?error=server_error');
    }
    return res.status(500).json({ success: false, message: 'Server error' });
  }
}

// POST /user_in — main login/register endpoint
app.post('/user_in', async (req, res) => {
  const { username, password } = req.body;
  return performAuth(req, res, username, password);
});

// GET /user_in — legacy compatibility (NOT recommended for production)
app.get('/user_in', async (req, res) => {
  const { username, password } = req.query;
  return performAuth(req, res, username, password);
});

app.get('/get-session-data', async (req, res) => {
  if (!req.session.token) {
    return res.status(401).json({ error: 'Not authenticated' });
  }

  try {
    const stats = await db.getUserStats(req.session.userId);
    return res.json({
      token:    req.session.token,
      userId:   req.session.userId,
      username: req.session.username,
      points:   stats.points ?? 3000,
    });
  } catch (err) {
    console.error('[SESSION DATA ERROR]', err);
    return res.status(500).json({ error: 'Failed to fetch session data' });
  }
});

// ─── Point topup (internal/admin) ───────────────────────────────────
const POINT_SECRET = process.env.POINT_SECRET || 'SH0U1D_B3_53CR3T';

app.post('/point_player', async (req, res) => {
  const { username, points, secret } = req.body;

  if (secret !== POINT_SECRET) {
    return res.status(403).json({ success: false, message: 'Invalid secret key' });
  }

  if (!username || typeof points !== 'number' || !Number.isFinite(points)) {
    return res.status(400).json({ success: false, message: 'username and numeric points are required' });
  }

  try {
    const userId = await db.getUserIdByUsername(username);
    if (!userId) {
      return res.status(404).json({ success: false, message: 'User not found' });
    }

    await db.updateUserPoints(userId, points);
    return res.json({ success: true, message: `Added ${points} points to ${username}` });
  } catch (err) {
    console.error('[POINT_PLAYER ERROR]', err);
    return res.status(500).json({ success: false, message: 'Server error' });
  }
});

// ─── Point conversion ────────────────────────────────────────────────
const convertRequests = [];
let convertRequestId  = 1;

app.post('/convert_point', async (req, res) => {
  if (!req.session.userId) {
    return res.status(401).json({ success: false, message: 'Not authenticated' });
  }

  const { amount } = req.body;
  if (typeof amount !== 'number' || !Number.isFinite(amount) || amount <= 0) {
    return res.status(400).json({ success: false, message: 'Invalid amount' });
  }

  const userId = req.session.userId;

  try {
    const stats = await db.getUserStats(userId);
    if ((stats.points ?? 0) < amount) {
      return res.status(400).json({ success: false, message: 'Not enough points' });
    }

    await db.updateUserPoints(userId, -amount);

    const requestId = convertRequestId++;
    convertRequests.unshift({
      id:        requestId,
      userId,
      username:  req.session.username,
      amount,
      status:    'pending',
      createdAt: new Date().toISOString(),
    });

    if (convertRequests.length > 100) convertRequests.pop();

    return res.json({ success: true, requestId, status: 'pending' });
  } catch (err) {
    console.error('[CONVERT_POINT ERROR]', err);
    return res.status(500).json({ success: false, message: 'Server error' });
  }
});

app.get('/convert_list', (req, res) => {
  let requests = convertRequests;

  const userId = parseInt(req.query.userId, 10);
  if (!Number.isNaN(userId)) {
    requests = requests.filter(r => r.userId === userId);
  }

  res.json({ requests: requests.slice(0, 10) });
});

app.post('/adjust_points', async (req, res) => {
  const { username, userId, amount, secret, action } = req.body;

  if (secret !== POINT_SECRET) {
    return res.status(403).json({ success: false, message: 'Invalid secret key' });
  }

  if (typeof amount !== 'number' || !Number.isFinite(amount)) {
    return res.status(400).json({ success: false, message: 'amount must be a finite number' });
  }

  let targetUserId = userId;
  if (!targetUserId && username) {
    targetUserId = await db.getUserIdByUsername(username);
  }

  if (!targetUserId) {
    return res.status(404).json({ success: false, message: 'User not found' });
  }

  try {
    const currentPoints = await db.getUserPoints(targetUserId);
    let newPoints;

    if (action === 'set') {
      newPoints = Math.max(0, Math.floor(amount));
      await db.setUserPoints(targetUserId, newPoints);
    } else {
      newPoints = Math.max(0, currentPoints + amount);
      await db.setUserPoints(targetUserId, newPoints);
    }

    return res.json({ success: true, userId: targetUserId, points: newPoints });
  } catch (err) {
    console.error('[ADJUST_POINTS ERROR]', err);
    return res.status(500).json({ success: false, message: 'Server error' });
  }
});

app.get('/user_points', async (req, res) => {
  const { userId, username } = req.query;

  let targetUserId = Number(userId) || null;
  if (!targetUserId && username) {
    targetUserId = await db.getUserIdByUsername(username);
  }

  if (!targetUserId) {
    return res.status(404).json({ success: false, message: 'User not found' });
  }

  try {
    const stats = await db.getUserStats(targetUserId);
    return res.json({ success: true, userId: targetUserId, points: stats.points ?? 3000 });
  } catch (err) {
    console.error('[USER_POINTS ERROR]', err);
    return res.status(500).json({ success: false, message: 'Server error' });
  }
});

app.get('/online_users', (_req, res) => {
  const users = Array.from(lobbyUsers.entries()).map(([userId, sockets]) => ({
    userId,
    username: userMeta.get(userId) || 'Unknown',
  }));

  if (users.length === 0) {
    const fallback = Array.from(onlineUsers.entries()).map(([userId, data]) => ({ userId, username: data.username }));
    return res.json({ success: true, onlineUsers: fallback });
  }

  res.json({ success: true, onlineUsers: users });
});

app.get('/acc', (req, res) => {
  const idRequest = parseInt(req.query.id_request, 10);
  if (!idRequest) {
    return res.status(400).json({ success: false, message: 'id_request is required' });
  }

  const request = convertRequests.find(r => r.id === idRequest);
  if (!request) {
    return res.status(404).json({ success: false, message: 'Request not found' });
  }

  if (request.status !== 'pending') {
    return res.status(400).json({ success: false, message: 'Request already processed' });
  }

  request.status      = 'completed';
  request.completedAt = new Date().toISOString();

  return res.json({ success: true, message: 'Request processed', request });
});

// ─── Page routes ─────────────────────────────────────────────────────
function requireSession(req, res, next) {
  if (!req.session.token || !req.session.userId || !req.session.username) {
    return res.redirect('/');
  }
  next();
}

app.get('/game', (req, res, next) => {
  const { token, userId, username } = req.query;
  if (token && userId && username) {
    req.session.token    = token;
    req.session.userId   = Number(userId);
    req.session.username = username;
    return res.redirect('/game');
  }
  next();
}, requireSession, (_req, res) => {
  res.sendFile(path.join(__dirname, 'game.html'));
});

app.get('/lobby', (req, res, next) => {
  const { token, userId, username } = req.query;
  if (token && userId && username) {
    req.session.token    = token;
    req.session.userId   = Number(userId);
    req.session.username = username;
    return res.redirect('/lobby');
  }
  next();
}, requireSession, (_req, res) => {
  res.sendFile(path.join(__dirname, 'lobby.html'));
});

app.get('/favicon.ico', (_req, res) => {
  res.status(204).end(); // No content
});

app.get('/convert', (req, res, next) => {
  if (!req.session.userId) {
    return res.redirect('/');
  }
  next();
}, (_req, res) => {
  res.sendFile(path.join(__dirname, 'convert.html'));
});

// Backsound endpoints
app.post('/upload-backsound', requireSession, upload.single('backsound'), (req, res) => {
  if (!req.file) {
    return res.json({ success: false, message: 'No file uploaded.' });
  }
  const userId = req.session.userId;
  const oldPath = req.file.path;
  const newPath = path.join(backsoundDir, `${userId}.mp3`);
  fs.rename(oldPath, newPath, (err) => {
    if (err) {
      return res.json({ success: false, message: 'Failed to save file.' });
    }
    res.json({ success: true });
  });
});

app.get('/get-backsound', requireSession, (req, res) => {
  const userId = req.session.userId;
  const filePath = path.join(backsoundDir, `${userId}.mp3`);
  if (fs.existsSync(filePath)) {
    res.json({ backsound: `/backsound_lobby/${userId}.mp3` });
  } else {
    res.json({ backsound: null });
  }
});

app.get('/*', (req, res) => {
  if (req.path.includes('.')) return res.status(404).send('File not found');
  res.sendFile(path.join(__dirname, 'index.html'));
});

// =====================================================================
//  GAME STATE
// =====================================================================

const games           = {};   // gameId -> game object
const pairingTimeouts = {};   // socketId -> timeout handle
const timeControlTimeouts = {}; // timeControl -> timeout handle (global timeout per time control)
const userToGame      = {};   // userId -> gameId
const onlineUsers     = new Map(); // userId -> { username, count }

function emitOnlineUsers() {
  const users = Array.from(onlineUsers.entries()).map(([userId, data]) => ({ userId, username: data.username }));
  console.log('Broadcasting onlineUsersUpdate:', users);
  io.emit('onlineUsersUpdate', { onlineUsers: users });
}

function setUserOnlineStatus(userId, username, active) {
  if (!userId) return;

  const id = Number(userId);
  if (Number.isNaN(id)) return;

  console.log(`Setting user ${id} (${username}) online: ${active}`);

  const existing = onlineUsers.get(id) || { username, count: 0 };

  if (active) {
    existing.count += 1;
    existing.username = username || existing.username;
    onlineUsers.set(id, existing);
    console.log(`User ${id} count now: ${existing.count}`);
  } else {
    existing.count = Math.max(0, existing.count - 1);
    if (existing.count === 0) {
      onlineUsers.delete(id);
      console.log(`Removed user ${id} from onlineUsers`);
    } else {
      onlineUsers.set(id, existing);
    }
  }

  console.log('Current onlineUsers:', Array.from(onlineUsers.keys()));
  emitOnlineUsers();
}

const SPAWN_POINTS = [
  { x: -30, z: -30 }, { x:  30, z:  30 },
  { x: -30, z:  30 }, { x:  30, z: -30 },
  { x:   0, z: -35 }, { x:   0, z:  35 },
  { x: -35, z:   0 }, { x:  35, z:   0 },
];

function getRandomSpawn() {
  const sp = SPAWN_POINTS[Math.floor(Math.random() * SPAWN_POINTS.length)];
  return { x: sp.x, y: 1.7, z: sp.z };
}

function getGame(gameId) {
  if (!games[gameId]) {
    games[gameId] = {
      players:           {},
      bots:              {},
      timer:             null,
      botActionInterval: null,
      remainingSeconds:  300,
      started:           false,
      ended:             false,
      pairingId:         null,
      botManager:        new BotManager(3),
      gameStartTime:     null,
      collisionSystem,
      isChallenge:       false,
    };
  }
  return games[gameId];
}

function buildPlayersPayload(players) {
  const payload = {};
  for (const id in players) {
    const p = players[id];
    payload[id] = {
      username: p.username,
      position: p.position,
      rotation: p.rotation,
      hp:       p.hp,
      alive:    p.alive,
      kills:    p.kills,
    };
  }
  return payload;
}

// =====================================================================
//  REGISTRATION — send to smmpanel1st.com/register
// =====================================================================

function registerPlayer(username, gameId, place) {
  return new Promise((resolve) => {
    const postData = JSON.stringify({ username, game_id: gameId, place });
    const options  = {
      hostname: 'smmpanel1st.com',
      port:     443,
      path:     '/register',
      method:   'POST',
      headers:  {
        'Content-Type':   'application/json',
        'Content-Length': Buffer.byteLength(postData),
      },
      timeout: 10_000,
    };

    const req = https.request(options, (res) => {
      let body = '';
      res.on('data', chunk => { body += chunk; });
      res.on('end', () => {
        console.log(`[REGISTER] ${username} (${place}) -> ${res.statusCode}: ${body.slice(0, 100)}`);
        resolve();
      });
    });

    req.on('timeout', () => {
      console.error(`[REGISTER TIMEOUT] ${username}`);
      req.destroy();
      resolve();
    });

    req.on('error', (err) => {
      console.error(`[REGISTER ERROR] ${username}:`, err.message);
      resolve();
    });

    req.write(postData);
    req.end();
  });
}

// =====================================================================
//  SOCKET.IO
// =====================================================================

io.on('connection', (socket) => {
  console.log(`[CONNECT] ${socket.id}`);

  socket.on('lobbyJoin', ({ userId, username }) => {
    if (!userId) return;
    socket.userId   = userId;
    socket.username = username;

    const numericId = Number(userId);
    if (Number.isNaN(numericId)) return;

    const connections = lobbyUsers.get(numericId) || new Set();
    connections.add(socket.id);
    lobbyUsers.set(numericId, connections);
    userMeta.set(numericId, username);

    console.log(`[LOBBY] User ${username} (${userId}) joined lobby. Total online: ${lobbyUsers.size}`);
    broadcastLobbyUsers();
    // Also emit directly to the joining socket to ensure immediate update
    socket.emit('onlineUsersUpdate', { onlineUsers: Array.from(lobbyUsers.keys()).map(userId => ({ userId, username: userMeta.get(userId) || 'Unknown' })) });
  });

  socket.on('getOnlineUsers', () => {
    const users = Array.from(onlineUsers.keys()).map(userId => ({ userId, username: onlineUsers.get(userId).username }));
    socket.emit('onlineUsers', { onlineUsers: users });
  });

  socket.on('publicMessage', ({ message }) => {
    if (!socket.userId || !message || typeof message !== 'string') return;
    const payload = {
      from:      socket.username || getUserNickname(socket.userId),
      userId:    socket.userId,
      message:   message.slice(0, 500),
      timestamp: new Date().toISOString(),
    };
    io.emit('publicMessage', payload);
  });

  socket.on('challengePlayer', async ({ targetUserId }) => {
    const fromId = Number(socket.userId);
    const toId   = Number(targetUserId);

    if (!fromId || !toId || fromId === toId) {
      socket.emit('challengeFailed', { message: 'Invalid challenge target.' });
      return;
    }

    const targetSockets = lobbyUsers.get(toId);
    if (!targetSockets || targetSockets.size === 0) {
      socket.emit('challengeFailed', { message: 'Player is not online.' });
      return;
    }

    const challengeId = `chal_${Date.now()}_${Math.random().toString(36).substr(2, 8)}`;
    pendingChallenges.set(challengeId, {
      from:      fromId,
      to:        toId,
      status:    'pending',
      createdAt: Date.now(),
    });

    for (const sid of targetSockets) {
      const targetSocket = io.sockets.sockets.get(sid);
      if (targetSocket) {
        targetSocket.emit('challengeRequest', {
          challengeId,
          fromUserId:   fromId,
          fromUsername: socket.username || getUserNickname(fromId),
        });
      }
    }

    socket.emit('challengeSent', {
      challengeId,
      toUserId:   toId,
      toUsername: getUserNickname(toId),
    });
  });

  socket.on('respondChallenge', async ({ challengeId, accept }) => {
    const challenge = pendingChallenges.get(challengeId);
    if (!challenge) {
      socket.emit('challengeFailed', { message: 'Challenge not found.' });
      return;
    }

    if (challenge.status !== 'pending') {
      socket.emit('challengeFailed', { message: 'This challenge is no longer pending.' });
      return;
    }

    if (Number(socket.userId) !== challenge.to) {
      socket.emit('challengeFailed', { message: 'Not authorized to respond to this challenge.' });
      return;
    }

    const fromSockets  = lobbyUsers.get(challenge.from);
    const toSockets    = lobbyUsers.get(challenge.to);
    const fromUsername = getUserNickname(challenge.from);
    const toUsername   = getUserNickname(challenge.to);

    if (!fromSockets || fromSockets.size === 0) {
      socket.emit('challengeFailed', { message: 'Challenger is offline.' });
      return;
    }

    if (!accept) {
      challenge.status = 'rejected';
      pendingChallenges.delete(challengeId);

      const declinedPayload = {
        challengeId,
        byUserId:   challenge.to,
        byUsername: toUsername,
        message:    `${toUsername} declined your challenge.`,
      };
      const rejectedPayload = {
        challengeId,
        message:    'You declined the challenge.',
      };

      for (const sid of fromSockets) {
        const s = io.sockets.sockets.get(sid);
        if (s) s.emit('challengeDeclined', declinedPayload);
      }
      for (const sid of toSockets) {
        const s = io.sockets.sockets.get(sid);
        if (s) s.emit('challengeRejected', rejectedPayload);
      }
      return;
    }

    const fromPoints = await db.getUserPoints(challenge.from);
    const toPoints   = await db.getUserPoints(challenge.to);
    if (fromPoints < 3000 || toPoints < 3000) {
      challenge.status = 'rejected';
      pendingChallenges.delete(challengeId);

      const fromMessage = fromPoints < 3000
        ? 'Your balance is not enough to start the challenge.'
        : `${toUsername} does not have enough balance to accept the challenge.`;
      const toMessage = toPoints < 3000
        ? 'Saldo Anda tidak cukup untuk menerima tantangan.'
        : 'Opponent balance is not enough to start the challenge.';

      for (const sid of fromSockets) {
        const s = io.sockets.sockets.get(sid);
        if (s) s.emit('challengeDeclined', {
          challengeId,
          byUserId:   challenge.to,
          byUsername,
          message:    fromMessage,
        });
      }
      for (const sid of toSockets) {
        const s = io.sockets.sockets.get(sid);
        if (s) s.emit('challengeRejected', {
          challengeId,
          message:    toMessage,
        });
      }
      return;
    }

    await db.updateUserPoints(challenge.from, -3000);
    await db.updateUserPoints(challenge.to,   -3000);

    console.log(`[CHALLENGE] Deducted 3000 points from ${fromUsername} and ${toUsername}`);

    challenge.status     = 'accepted';
    challenge.acceptedAt = Date.now();
    pendingChallenges.set(challengeId, challenge);

    const acceptedPayload = {
      challengeId,
      fromUserId:   challenge.from,
      fromUsername,
      toUserId:     challenge.to,
      toUsername,
      message: 'Challenge accepted. 3000 points entry fee has been deducted from each player.',
    };

    for (const sid of fromSockets) {
      const s = io.sockets.sockets.get(sid);
      if (s) s.emit('challengeAccepted', acceptedPayload);
    }
    for (const sid of toSockets) {
      const s = io.sockets.sockets.get(sid);
      if (s) s.emit('challengeAccepted', acceptedPayload);
    }

    // Start a dedicated challenge match
    const challengeGameId = `challenge_${challengeId}_${Date.now()}`;
    const game = getGame(challengeGameId);
    game.isChallenge = true;

    const fromSocket = Array.from(fromSockets)[0];
    const toSocket   = Array.from(toSockets)[0];

    if (fromSocket && toSocket) {
      const fromPlayerSocket = io.sockets.sockets.get(fromSocket);
      const toPlayerSocket   = io.sockets.sockets.get(toSocket);

      if (fromPlayerSocket) {
        fromPlayerSocket.emit('autoJoinGame', {
          gameId:       challengeGameId,
          username:     fromUsername,
          userId:       challenge.from,
          timeControl:  5,
          botEnemies:   [],
          isChallenge:  true,
          challengeId,
          opponentId:   challenge.to,
          opponentName: toUsername,
        });
      }

      if (toPlayerSocket) {
        toPlayerSocket.emit('autoJoinGame', {
          gameId:       challengeGameId,
          username:     toUsername,
          userId:       challenge.to,
          timeControl:  5,
          botEnemies:   [],
          isChallenge:  true,
          challengeId,
          opponentId:   challenge.from,
          opponentName: fromUsername,
        });
      }
    }
  });

  socket.on('challengeResult', async ({ challengeId, winnerUserId }) => {
    const challenge = pendingChallenges.get(challengeId);
    if (!challenge) {
      socket.emit('challengeFailed', { message: 'Challenge not found.' });
      return;
    }

    if (challenge.status !== 'accepted') {
      socket.emit('challengeFailed', { message: 'Challenge has not been accepted or is already completed.' });
      return;
    }

    const fromId   = challenge.from;
    const toId     = challenge.to;
    const winnerId = Number(winnerUserId);
    if (![fromId, toId].includes(winnerId)) {
      socket.emit('challengeFailed', { message: 'Invalid winner.' });
      return;
    }

    const loserId = winnerId === fromId ? toId : fromId;

    // Both players already paid entry fee when challenge started.
    // Winner receives the total prize pool, loser does not lose additional points.
    await db.updateUserPoints(winnerId, 6000);

    challenge.status      = 'completed';
    challenge.completedAt = Date.now();
    challenge.winner      = winnerId;
    pendingChallenges.set(challengeId, challenge);

    console.log(`[CHALLENGE RESULT] ${challengeId} - Winner: ${getUserNickname(winnerId)} (+6000), Loser: ${getUserNickname(loserId)} (no additional change)`);

    const resultPayload = {
      challengeId,
      winnerUserId:   winnerId,
      winnerUsername: getUserNickname(winnerId),
      loserUserId:    loserId,
      loserUsername:  getUserNickname(loserId),
      winnerDelta:    +6000,
      loserDelta:     0,
    };

    io.emit('challengeResult', resultPayload);
    pendingChallenges.delete(challengeId);

    const notifyPointUpdate = async (userId) => {
      const stats = await db.getUserStats(userId);
      const sockets = lobbyUsers.get(userId);
      if (!sockets) return;
      for (const sid of sockets) {
        const s = io.sockets.sockets.get(sid);
        if (s) s.emit('pointsUpdated', { points: stats.points ?? 3000 });
      }
    };

    await Promise.all([
      notifyPointUpdate(winnerId),
      notifyPointUpdate(loserId),
    ]);
  });

  // ── SEEK GAME ──────────────────────────────────────────────────────
  socket.on('seekGame', async ({ userId, username, timeControl = 5 }) => {
    try {
      console.log(`[SEEK] ${username} seeking ${timeControl}min game`);

      socket.userId   = userId;
      socket.username = username;
      setUserOnlineStatus(userId, username, true);

      const points = await db.getUserPoints(userId);
      if (points < 3000) {
        socket.emit('seekError', { message: 'Not enough points to join game (requires 3000)' });
        return;
      }

      await pairing.addCandidate(socket.id, userId, username, timeControl);
      socket.userId      = userId;
      socket.username    = username;
      socket.timeControl = timeControl;

      if (pairingTimeouts[socket.id]) {
        clearTimeout(pairingTimeouts[socket.id]);
        delete pairingTimeouts[socket.id];
      }

      console.log(`[SEEK] Added candidate: ${username} (${userId})`);

      // ── Inner helper: create game ────────────────────────────────
      async function createGameWithBots(humanCands, botCount, enteringUsername) {
        const gameId        = `game_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`;
        let eligiblePlayers = [...humanCands];

        // Verify all candidates have enough points
        for (const cand of [...eligiblePlayers]) {
          if (!cand.user_id) continue;

          console.log(`[PAIRING] Processing candidate: ${cand.username} (${cand.user_id})`);

          const currentPoints = await db.getUserPoints(cand.user_id);
          if (currentPoints < 3000) {
            console.log(`[POINT] Removing ${cand.username} due to low points: ${currentPoints}`);
            const playerSocket = io.sockets.sockets.get(cand.socket_id);
            if (playerSocket) {
              playerSocket.emit('seekError', {
                message: 'Your balance dropped below 3000 before match started. Please seek again.',
              });
            }
            await pairing.removeCandidate(cand.socket_id);
            eligiblePlayers = eligiblePlayers.filter(x => x.socket_id !== cand.socket_id);
            continue;
          }
        }

        if (eligiblePlayers.length === 0) {
          console.log(`[PAIRING] No eligible players after points check — aborting ${gameId}`);
          return;
        }

        const matchedSocketIds = eligiblePlayers.map(c => c.socket_id);

        const botEntries = Array.from({ length: botCount }, (_, i) => ({
          botId:         `bot_${Date.now()}_${i}_${Math.random().toString(36).substr(2, 4)}`,
          botUsername:   generateBotUsername(),
          botDifficulty: 'ultra',
        }));

        const allIds = [...matchedSocketIds, ...botEntries.map(b => b.botId)];
        await pairing.createPairing(gameId, matchedSocketIds[0], timeControl, allIds);

        for (const cand of eligiblePlayers) {
          await pairing.removeCandidate(cand.socket_id);
          if (pairingTimeouts[cand.socket_id]) {
            clearTimeout(pairingTimeouts[cand.socket_id]);
            delete pairingTimeouts[cand.socket_id];
          }
        }

        console.log(`[PAIRING] Matched ${matchedSocketIds.length} players + ${botCount} bots -> ${gameId}`);

        for (const socketId of matchedSocketIds) {
          const ps = io.sockets.sockets.get(socketId);
          if (ps) {
            if (botCount > 0 && botEntries.length > 0) {
              ps.emit('botSpawned', { botUsername: botEntries[0].botUsername });
            }
            ps.emit('pairingFound', { gameId, message: 'Game found! Starting in 3 seconds...', countdown: 3 });
          }
        }

        setTimeout(() => {
          matchedSocketIds.forEach((socketId, idx) => {
            const ps = io.sockets.sockets.get(socketId);
            if (ps) {
              ps.emit('autoJoinGame', {
                gameId,
                username:   ps.username || enteringUsername || `Player_${idx + 1}`,
                userId:     ps.userId   || null,
                timeControl,
                botEnemies: botEntries,
              });
            }
          });
        }, 3_000);
      }

      const allCandidates   = await pairing.getCandidatesByTimeControl(timeControl);
      const humanCandidates = allCandidates.filter(c => !c.is_bot);

      if (humanCandidates.length >= 5) {
        await createGameWithBots(humanCandidates.slice(0, 5), 0, username);
        return;
      }

      socket.emit('waitingForMatch', {
        candidates: humanCandidates.length,
        message:    'Waiting for opponent...',
      });

      // Use global timeout per timeControl instead of per-socket timeout
      // This ensures all players with same timeControl are paired together
      const timeoutKey = `timeout_${timeControl}`;
      
      if (!timeControlTimeouts[timeoutKey]) {
        console.log(`[PAIRING] Starting global timeout for ${timeControl}min games (60 seconds)`);
        
        timeControlTimeouts[timeoutKey] = setTimeout(async () => {
          console.log(`[PAIRING] Global timeout reached for ${timeControl}min games`);
          delete timeControlTimeouts[timeoutKey];
          
          const current       = await pairing.getCandidatesByTimeControl(timeControl);
          const currentHumans = current.filter(c => !c.is_bot);

          if (currentHumans.length >= 5) {
            console.log(`[PAIRING] Found 5+ players, creating game with exact 5`);
            await createGameWithBots(currentHumans.slice(0, 5), 0, 'Player');
            return;
          }

          if (currentHumans.length >= 2) {
            // If we have 2-4 players, add bots to make 5 total
            const requiredBots = Math.max(0, 5 - currentHumans.length);
            console.log(`[PAIRING] Found ${currentHumans.length} players, adding ${requiredBots} bots to make 5`);
            await createGameWithBots(currentHumans, requiredBots, 'Player');
          } else if (currentHumans.length === 1) {
            // Only 1 player left, add 4 bots
            console.log(`[PAIRING] Only 1 player left, adding 4 bots`);
            await createGameWithBots(currentHumans, 4, 'Player');
          } else {
            console.log(`[PAIRING] No players waiting, timeout ended`);
          }
        }, 60_000); // 60 second global timeout
      }
    } catch (err) {
      console.error('[SEEK ERROR]', err);
      socket.emit('seekError', { message: 'Failed to seek game' });
    }
  });

  // ── CANCEL SEEK ────────────────────────────────────────────────────
  socket.on('cancelSeek', async () => {
    try {
      const timeControl = socket.timeControl || 5;
      await pairing.removeCandidate(socket.id);
      
      // Check if there are any more candidates for this timeControl
      const remaining = await pairing.getCandidatesByTimeControl(timeControl);
      if (remaining.length === 0) {
        // No more candidates, clear the global timeout
        const timeoutKey = `timeout_${timeControl}`;
        if (timeControlTimeouts[timeoutKey]) {
          clearTimeout(timeControlTimeouts[timeoutKey]);
          delete timeControlTimeouts[timeoutKey];
          console.log(`[PAIRING] Cleared global timeout for ${timeControl}min games (no more candidates)`);
        }
      }
      
      if (pairingTimeouts[socket.id]) {
        clearTimeout(pairingTimeouts[socket.id]);
        delete pairingTimeouts[socket.id];
      }
      console.log(`[CANCEL SEEK] ${socket.username}`);
      socket.emit('seekCancelled');
    } catch (err) {
      console.error('[CANCEL SEEK ERROR]', err);
    }
  });

  // ── JOIN GAME ──────────────────────────────────────────────────────
  socket.on('joinGame', async ({ username, gameId, count, userId = null, botEnemies = [], isChallenge = false, challengeId = null }) => {
    const game = getGame(gameId);

    if (isChallenge) {
      game.isChallenge = true;
      game.challengeId = challengeId;
    }

    // Ensure userId is set, prefer the one passed in parameter
    if (!socket.userId && userId) {
      socket.userId = userId;
    }
    const finalUserId = userId || socket.userId;

    if (game.ended) { socket.emit('gameFull'); return; }
    if (Object.keys(game.players).length >= 10) { socket.emit('gameFull'); return; }

    const spawn = game.collisionSystem.getSafeSpawnPosition(5);

    game.players[socket.id] = {
      id:        socket.id,
      username:  username || `Player_${socket.id.slice(0, 4)}`,
      userId:    finalUserId,
      position:  spawn,
      rotation:  { x: 0, y: 0 },
      hp:        100,
      alive:     true,
      kills:     0,
      isMoving:  false,
      isJumping: false,
    };

    if (finalUserId) {
      userToGame[finalUserId] = gameId;
    }
    socket.gameId   = gameId;
    socket.username = game.players[socket.id].username;

    let remainingSeconds = (parseInt(count, 10) || 5) * 60;
    if (game.started && game.gameStartTime) {
      const elapsed = Math.floor((Date.now() - game.gameStartTime) / 1000);
      remainingSeconds = Math.max(30, remainingSeconds - elapsed);
      console.log(`[MID-GAME JOIN] ${username} joining with ${remainingSeconds}s remaining`);
    }
    game.remainingSeconds = remainingSeconds;

    socket.join(gameId);
    console.log(`[JOIN] ${username} -> game ${gameId} — Total: ${Object.keys(game.players).length}`);

    io.to(gameId).emit('playerJoined', {
      yourId:          socket.id,
      players:         buildPlayersPayload(game.players),
      gameStarted:     game.started,
      collisionSystem: game.collisionSystem.getWalls(),
    });

    // Spawn bots (only if none exist yet)
    if (Array.isArray(botEnemies) && botEnemies.length > 0 && Object.keys(game.bots).length === 0) {
      for (const botData of botEnemies) {
        const botId    = botData.botId || `bot_${Date.now()}_${Math.random().toString(36).substr(2, 5)}`;
        const botSpawn = game.collisionSystem.getSafeSpawnPosition(5);

        game.players[botId] = {
          id:          botId,
          username:    botData.botUsername || generateBotUsername(),
          userId:      null,
          position:    botSpawn,
          rotation:    { x: 0, y: 0 },
          hp:          100,
          alive:       true,
          kills:       0,
          isMoving:    false,
          isJumping:   false,
          isBot:       true,
          grenades:    botData.botDifficulty === 'ultra' ? 20 : 10,
          fireRate:    botData.botDifficulty === 'ultra' ? 1000 : 100,
          weaponIndex: botData.botDifficulty === 'ultra' ? 2 : 0,
        };

        game.bots[botId] = game.botManager.createBot(botId, botData.botDifficulty || 'hard', botSpawn);

        console.log(`[BOT JOINED] "${game.players[botId].username}" (${botData.botDifficulty}) -> ${gameId}`);
        io.to(gameId).emit('botJoined', {
          botId,
          botUsername: game.players[botId].username,
          position:    botSpawn,
          difficulty:  botData.botDifficulty,
        });
      }
    }

    const playerCount = Object.keys(game.players).length;
    if (playerCount >= 2 && !game.started) {
      console.log(`[START GAME] ${gameId} with ${playerCount} players`);
      console.log('[PLAYER DEBUG]', Object.values(game.players).map(p => ({ username: p.username, userId: p.userId, isBot: p.isBot })));
      game.gameStartTime = Date.now();
      
      // Deduct 3000 points from all human players when game starts
      const humanPlayers = Object.values(game.players).filter(p => p.userId && !p.isBot);
      game.originalHumanPlayerCount = humanPlayers.length;  // ✅ SIMPAN JUMLAH AWAL
      
      for (const player of humanPlayers) {
        if (player.userId) {
          const currentPoints = await db.getUserPoints(player.userId);
          if (currentPoints >= 3000) {
            await db.updateUserPoints(player.userId, -3000);
            const newPoints = await db.getUserPoints(player.userId);
            console.log(`[POINT] Deducted 3000 entry points for ${player.username} (userId ${player.userId}). New balance: ${newPoints}`);
            const playerSocket = Array.from(io.sockets.sockets.values()).find(s => s.userId === player.userId);
            if (playerSocket) {
              playerSocket.emit('pointsDeducted', { amount: 3000, remaining: newPoints });
            }
          }
        }
      }
      
      // Generate unique map seed dari gameId + timestamp
      const mapSeed = parseInt(gameId.split('').slice(0, 8).join(''), 16) || Date.now();
      if (!game.mapData) {
        game.mapData = generateMapData(mapSeed);
      }
      
      // Broadcast map data ke semua player
      io.to(gameId).emit('mapData', game.mapData);
      
      startGame(gameId, game);
      io.to(gameId).emit('gameStarted', { message: 'Game is starting!' });
    }
  });

  // ── UPDATE PLAYER ──────────────────────────────────────────────────
  socket.on('updatePlayer', (data) => {
    const game = games[socket.gameId];
    if (!game || !game.players[socket.id]) return;

    const p     = game.players[socket.id];
    p.position  = data.position;
    p.rotation  = data.rotation;
    p.hp        = data.hp;
    p.alive     = data.alive;
    p.isMoving  = data.isMoving;
    p.isJumping = data.isJumping;

    socket.to(socket.gameId).emit('playerUpdated', {
      playerId:  socket.id,
      position:  data.position,
      rotation:  data.rotation,
      hp:        data.hp,
      alive:     data.alive,
      isMoving:  data.isMoving,
      isJumping: data.isJumping,
    });
  });

  // ── SHOOT ──────────────────────────────────────────────────────────
  socket.on('shoot', (data) => {
    const game = games[socket.gameId];
    if (!game) return;

    const bulletEnd = {
      x: data.startPos.x + data.direction.x * 100,
      y: data.startPos.y + data.direction.y * 100,
      z: data.startPos.z + data.direction.z * 100,
    };
    const collision = game.collisionSystem.checkBulletWallCollision(data.startPos, bulletEnd);

    socket.to(socket.gameId).emit('bulletFired', {
      playerId:     socket.id,
      startPos:     data.startPos,
      direction:    data.direction,
      weaponIdx:    data.weaponIdx,
      hitWall:      collision.hit,
      wallHitPoint: collision.hit ? collision.intersection : null,
    });
  });

  // ── GRENADE ────────────────────────────────────────────────────────
  socket.on('throwGrenade', (data) => {
    const game = games[socket.gameId];
    if (!game) return;
    socket.to(socket.gameId).emit('grenadeThrown', {
      playerId: socket.id,
      ownerId:  socket.id,
      startPos: data.startPos,
      velocity: data.velocity,
    });
  });

  socket.on('grenadeExploded', (data) => {
    const game = games[socket.gameId];
    if (!game) return;

    const explosionPos = data.pos;
    const ownerId = data.ownerId || socket.id;
    const explosionRadius = 50;
    const lethalRadius = 20;
    const selfKillRadius = 10;

    io.to(game.gameId).emit('grenadeExploded', {
      pos:     explosionPos,
      ownerId,
    });

    for (const playerId in game.players) {
      const victim = game.players[playerId];
      if (!victim || !victim.alive || !victim.position) continue;

      const dx = victim.position.x - explosionPos.x;
      const dy = victim.position.y - explosionPos.y;
      const dz = victim.position.z - explosionPos.z;
      const dist = Math.sqrt(dx * dx + dy * dy + dz * dz);
      let damage = 0;

      if (playerId === ownerId) {
        if (dist <= selfKillRadius) {
          damage = 100;
        }
      } else if (dist <= explosionRadius) {
        damage = dist <= lethalRadius
          ? 100
          : Math.max(25, Math.round(100 * (1 - (dist - lethalRadius) / (explosionRadius - lethalRadius))));
      }

      if (damage <= 0) continue;

      victim.hp = Math.max(0, victim.hp - damage);

      if (io.sockets.sockets.get(playerId)) {
        io.to(playerId).emit('playerHit', {
          playerId:  playerId,
          shooterId: ownerId,
          damage,
          isGrenade: true,
        });
      }

      if (victim.hp <= 0 && victim.alive) {
        victim.alive = false;
        console.log(`[GRENADE KILL] ${ownerId} -> ${playerId} at distance ${dist.toFixed(1)}m`);
        io.to(game.gameId).emit('playerDied', { playerId, shooterId: ownerId });
      }
    }
  });

  // ── HIT ENEMY ─────────────────────────────────────────────────────
  socket.on('hitEnemy', ({ enemyId, damage, isHeadshot, isGrenade }) => {
    const game = games[socket.gameId];
    if (!game) return;

    const victim  = game.players[enemyId];
    const shooter = game.players[socket.id];
    if (!victim || !victim.alive) return;

    const actualDamage = (isHeadshot || isGrenade || damage >= 100) ? 100 : (damage || 25);
    victim.hp = Math.max(0, victim.hp - actualDamage);

    io.to(enemyId).emit('playerHit', {
      playerId:   enemyId,
      shooterId:  socket.id,
      damage:     actualDamage,
      isHeadshot: isHeadshot || false,
    });

    if (victim.hp <= 0) {
      victim.alive = false;
      if (shooter) {
        shooter.kills++;
        console.log(`[KILL] ${shooter.username} killed ${victim.username} (kills: ${shooter.kills})`);
      }
      io.to(socket.gameId).emit('playerDied', { playerId: enemyId, shooterId: socket.id });
      setTimeout(() => {
        if (games[socket.gameId]?.players[enemyId]) {
          respawnPlayerOnServer(games[socket.gameId], enemyId, socket.gameId);
        }
      }, 2_000);
    }
  });

  // ── REQUEST RESPAWN ────────────────────────────────────────────────
  socket.on('requestRespawn', () => {
    const game = games[socket.gameId];
    if (!game || !game.players[socket.id]) return;
    respawnPlayerOnServer(game, socket.id, socket.gameId);
  });

  // ── DISCONNECT ────────────────────────────────────────────────────
  socket.on('disconnect', async () => {
    setUserOnlineStatus(socket.userId, socket.username, false);

    // Check if player was still seeking (not in a game)
    const timeControl = socket.timeControl || 5;
    if (!socket.gameId) {
      // Player was in seeking queue, remove them
      await pairing.removeCandidate(socket.id);
      
      // Check if there are any more candidates for this timeControl
      const remaining = await pairing.getCandidatesByTimeControl(timeControl);
      if (remaining.length === 0) {
        // No more candidates, clear the global timeout
        const timeoutKey = `timeout_${timeControl}`;
        if (timeControlTimeouts[timeoutKey]) {
          clearTimeout(timeControlTimeouts[timeoutKey]);
          delete timeControlTimeouts[timeoutKey];
          console.log(`[PAIRING] Cleared global timeout for ${timeControl}min games (no more candidates on disconnect)`);
        }
      }
    }

    const game = games[socket.gameId];
    if (game?.players[socket.id]) {
      const username = game.players[socket.id].username;
      const userId = game.players[socket.id].userId;
      
      // Refund points if game hasn't started yet
      if (!game.started && userId) {
        const currentPoints = await db.getUserPoints(userId);
        await db.updateUserPoints(userId, 3000);
        console.log(`[POINT] Refunded 3000 points to ${username} (userId ${userId}) due to disconnect before game start. New balance: ${currentPoints + 3000}`);
      }
      
      delete game.players[socket.id];
      io.to(socket.gameId).emit('playerLeft', { playerId: socket.id });
      console.log(`[DISCONNECT] ${username} left game ${socket.gameId}`);

      const humanCount = Object.values(game.players).filter(p => !p.isBot).length;
      if (humanCount <= 1 && !game.ended) {
        endGame(socket.gameId, game, 'last_standing');
      }
    }

    if (pairingTimeouts[socket.id]) {
      clearTimeout(pairingTimeouts[socket.id]);
      delete pairingTimeouts[socket.id];
    }

    if (socket.userId) {
      const numericId   = Number(socket.userId);
      const connections = lobbyUsers.get(numericId);
      if (connections) {
        connections.delete(socket.id);
        if (connections.size === 0) {
          lobbyUsers.delete(numericId);
          userMeta.delete(numericId);
        } else {
          lobbyUsers.set(numericId, connections);
        }
        broadcastLobbyUsers();
      }
    }

    console.log(`[DISCONNECT] ${socket.id}`);
  });

  socket.on('getOnlineUsers', () => {
    const users = Array.from(onlineUsers.entries()).map(([userId, data]) => ({ userId, username: data.username }));
    socket.emit('onlineUsers', { onlineUsers: users });
  });

  // ── LOBBY STATS ────────────────────────────────────────────────────
  socket.on('getLobbyStats', async ({ userId }) => {
    try {
      const stats = await db.getUserStats(userId);
      socket.emit('lobbyStats', {
        userId,
        totalGames: stats.total_games,
        totalWins:  stats.total_wins,
        winRate:    stats.total_games > 0
          ? ((stats.total_wins / stats.total_games) * 100).toFixed(1)
          : 0,
        points: stats.points ?? 3000,
      });
    } catch (err) {
      console.error('[LOBBY STATS ERROR]', err);
      socket.emit('lobbyStats', { error: 'Failed to fetch stats' });
    }
  });

  // ── GAME HISTORY ───────────────────────────────────────────────────
  socket.on('getGameHistory', async ({ userId }) => {
    try {
      const history = await db.getUserGameHistory(userId);
      socket.emit('gameHistory', { userId, games: history });
    } catch (err) {
      console.error('[GAME HISTORY ERROR]', err);
      socket.emit('gameHistory', { error: 'Failed to fetch game history', games: [] });
    }
  });
});

// =====================================================================
//  RESPAWN HELPER
// =====================================================================

function respawnPlayerOnServer(game, playerId, gameId) {
  const player = game.players[playerId];
  if (!player) return;

  const spawn     = getRandomSpawn();
  player.position = spawn;
  player.hp       = 100;
  player.alive    = true;

  io.to(playerId).emit('respawnPosition', { position: spawn });
  io.to(gameId).emit('playerUpdated', {
    playerId,
    position:  spawn,
    rotation:  player.rotation,
    hp:        100,
    alive:     true,
    isMoving:  false,
    isJumping: false,
  });

  console.log(`[RESPAWN] ${player.username} at (${spawn.x}, ${spawn.z})`);
}

// =====================================================================
//  SEEDED RANDOM GENERATOR - untuk deterministic map generation
// =====================================================================
class SeededRandom {
  constructor(seed) {
    this.seed = seed;
  }
  
  next() {
    this.seed = (this.seed * 9301 + 49297) % 233280;
    return this.seed / 233280;
  }
  
  nextInt(min, max) {
    return Math.floor(this.next() * (max - min + 1)) + min;
  }
  
  nextBool(probability = 0.5) {
    return this.next() < probability;
  }
}

// =====================================================================
//  MAP GENERATOR - generate map data dengan seed yang sama untuk semua player
// =====================================================================
function generateMapData(mapSeed) {
  const rng = new SeededRandom(mapSeed);
  const boxes = [];
  
  console.log(`[MAP GENERATION] Generating map with seed ${mapSeed}`);
  
  // Define zones untuk random placement
  const zones = [
    { minX: -40, maxX: -10, minZ:  10, maxZ:  35 },
    { minX:  10, maxX:  40, minZ:  10, maxZ:  35 },
    { minX: -40, maxX: -10, minZ: -35, maxZ: -10 },
    { minX:  10, maxX:  40, minZ: -35, maxZ: -10 },
  ];
  
  let boxCount = 0;
  for (const zone of zones) {
    const clusterCount = rng.nextInt(3, 5);
    for (let i = 0; i < clusterCount; i++) {
      const x = rng.nextInt(zone.minX, zone.maxX);
      const z = rng.nextInt(zone.minZ, zone.maxZ);
      const isDouble = rng.nextBool(0.4);
      const type = rng.nextBool(0.5) ? 'crateA' : 'crateB';
      
      boxes.push({ x, y: 1, z, w: 3, h: 2, d: 3, type });
      boxCount++;
      
      if (isDouble && boxCount < 25) {
        boxes.push({ x, y: 3, z, w: 3, h: 2, d: 3, type });
        boxCount++;
      }
    }
  }
  
  console.log(`[MAP GENERATION] Generated ${boxCount} boxes`);
  return { seed: mapSeed, boxes };
}

// =====================================================================
//  GAME TIMER + BOT AI
// =====================================================================

function startGame(gameId, game) {
  if (game.started && game.timer) return;
  game.started = true;
  console.log(`[GAME START] ${gameId} — ${game.remainingSeconds}s`);

  game.timer = setInterval(() => {
    game.remainingSeconds--;
    io.to(gameId).emit('gameTimer', { remainingSeconds: game.remainingSeconds });

    if (game.remainingSeconds <= 0) {
      clearInterval(game.timer);
      if (game.botActionInterval) clearInterval(game.botActionInterval);
      endGame(gameId, game, 'time_up');
    }
  }, 1_000);

  if (Object.keys(game.bots).length === 0) return;

  game.botActionInterval = setInterval(() => {
    const botActions = game.botManager.updateBotActions(game.players);

    for (const botId in botActions) {
      const action    = botActions[botId];
      const botPlayer = game.players[botId];
      const bot       = game.bots[botId];
      if (!bot || !botPlayer) continue;

      // ── Grenade throw ─────────────────────────────────────────────
      if (action.type === 'throw_grenade') {
        io.to(gameId).emit('botThrowGrenade', { botId, pos: botPlayer.position, radius: 50 });

        for (const pid in game.players) {
          const p = game.players[pid];
          if (!p.alive || p.isBot || pid === botId) continue;
          const dx   = p.position.x - botPlayer.position.x;
          const dz   = p.position.z - botPlayer.position.z;
          const dist = Math.sqrt(dx * dx + dz * dz);
          if (dist <= 50) {
            p.hp    = 0;
            p.alive = false;
            io.to(gameId).emit('playerDied', { playerId: pid, shooterId: botId, botKill: true });
          }
        }
        continue;
      }

      // ── Attack ────────────────────────────────────────────────────
      if (action.type === 'attack' && action.isDamaging) {
        const target = game.players[action.targetPlayerId];
        if (target?.alive) {
          const dmg = action.killingBlow ? 100 : (20 + Math.random() * 30);
          target.hp = Math.max(0, target.hp - dmg);

          io.to(gameId).emit('playerHit', {
            playerId:   action.targetPlayerId,
            shooterId:  botId,
            damage:     Math.floor(dmg),
            isHeadshot: action.killingBlow,
            fromBot:    true,
          });

          if (target.hp <= 0) {
            target.alive = false;
            bot.recordKill?.();
            botPlayer.kills++;
            io.to(gameId).emit('playerDied', {
              playerId:  action.targetPlayerId,
              shooterId: botId,
              botKill:   true,
            });
            setTimeout(() => {
              if (games[gameId]?.players[action.targetPlayerId]) {
                respawnPlayerOnServer(games[gameId], action.targetPlayerId, gameId);
              }
            }, 2_000);
          }
        }
        continue;
      }

      // ── Move ──────────────────────────────────────────────────────
      if ((action.type === 'move_towards' || action.type === 'move') && action.targetPosition) {
        const dx   = action.targetPosition.x - botPlayer.position.x;
        const dz   = action.targetPosition.z - botPlayer.position.z;
        const dist = Math.sqrt(dx * dx + dz * dz);
        if (dist > 0.5) {
          botPlayer.position.x += (dx / dist) * 0.5;
          botPlayer.position.z += (dz / dist) * 0.5;
          botPlayer.isMoving = true;
        } else {
          botPlayer.isMoving = false;
        }
      }

      io.to(gameId).emit('playerUpdated', {
        playerId:  botId,
        position:  botPlayer.position,
        rotation:  botPlayer.rotation,
        hp:        botPlayer.hp,
        alive:     botPlayer.alive,
        isMoving:  botPlayer.isMoving,
        isJumping: false,
      });
    }
  }, 150);
}

// =====================================================================
//  END GAME + RANKING + POINTS
// =====================================================================

async function endGame(gameId, game, reason) {
  if (game.ended) return;
  game.ended = true;

  clearInterval(game.timer);
  clearInterval(game.botActionInterval);
  game.timer             = null;
  game.botActionInterval = null;

  console.log(`[GAME END] ${gameId} — reason: ${reason}, isChallenge: ${!!game.isChallenge}`);

  const rankings = Object.values(game.players)
    .sort((a, b) => b.kills - a.kills)
    .map((p, i) => ({
      username: p.username,
      userId:   p.userId || null,
      kills:    p.kills,
      place:    i === 0 ? 'champion' : (i === 1 ? 'runner_up' : 'participant'),
      rank:     i + 1,
      isBot:    p.isBot || false,
    }));

  console.log('[RANKING]',
    rankings.map(r => `${r.rank}. ${r.username} (${r.kills} kills)${r.isBot ? ' [BOT]' : ''}`).join(', '),
  );

  io.to(gameId).emit('gameEnded', {
    rankings,
    winner:      rankings[0]?.username || 'Nobody',
    winnerKills: rankings[0]?.kills    || 0,
    hasBots:     rankings.some(r => r.isBot),
  });

  const humanRankings = rankings.filter(r => !r.isBot);
  await Promise.all(humanRankings.map(r => registerPlayer(r.username, gameId, r.place)));
  console.log(`[REGISTER DONE] All players registered for game ${gameId}`);

  console.log(`[POINT CHECK] isChallenge: ${game.isChallenge}, humanRankings count: ${humanRankings.length}`);
  console.log('[HUMAN RANKINGS DEBUG]', humanRankings.map(r => ({ username: r.username, userId: r.userId, rank: r.rank, isBot: r.isBot })));
  
  if (!game.isChallenge) {
    console.log('[POINT DISTRIBUTION] Starting point distribution...');
    // Use original player count from game start, not remaining players
    const humanCount = game.originalHumanPlayerCount || humanRankings.length;
    console.log(`[POINT] Original human players at game start: ${humanCount}, remaining at end: ${humanRankings.length}`);
    
    // Helper function to calculate reward points
    function getRewardPoints(rank, playerCount) {
      console.log(`[REWARD CALC] Checking: rank=${rank}, playerCount=${playerCount}`);
      if (playerCount === 2) {
        const reward = rank === 1 ? 4000 : 0;
        console.log(`[REWARD 2P] rank ${rank} → ${reward}`);
        return reward;
      } else if (playerCount === 3) {
        const reward = rank === 1 ? 6000 : 0;
        console.log(`[REWARD 3P] rank ${rank} → ${reward}`);
        return reward;
      } else if (playerCount === 5) {
        const reward = rank === 1 ? 7000 : 0;
        console.log(`[REWARD 5P] rank ${rank} → ${reward}`);
        return reward;
      } else if (playerCount >= 10) {
        let reward = 0;
        if (rank === 1) reward = 7000;
        if (rank === 2) reward = 5000;
        if (rank === 3) reward = 4000;
        console.log(`[REWARD 10+P] rank ${rank} → ${reward}`);
        return reward;
      } else {
        // For other player counts (4, 6-9): use scaled calculation
        if (rank === 1) {
          const reward = Math.floor(4000 + ((playerCount - 2) / 3) * 3000);
          console.log(`[REWARD SCALED] ${playerCount}P rank ${rank} → ${reward}`);
          return reward;
        }
        console.log(`[REWARD OTHER] ${playerCount}P rank ${rank} → 0`);
        return 0;
      }
    }

    const withUserIdRankings = humanRankings.filter(r => {
      console.log(`[FILTER] Checking ${r.username}: userId=${r.userId}, isBot=${r.isBot}, has_userId=${!!r.userId}`);
      return r.userId;
    });
    console.log(`[AFTER FILTER] ${withUserIdRankings.length}/${humanRankings.length} players have valid userId`);

    const pointPromises = withUserIdRankings.map(async (r) => {
      const rewardPoints = getRewardPoints(r.rank, humanCount);
      console.log(`[POINT CALC FINAL] ${r.username} rank ${r.rank} in ${humanCount}-player game = ${rewardPoints} points`);
      
      if (rewardPoints > 0) {
        console.log(`[POINT UPDATE START] Updating ${r.username} (userId: ${r.userId}) +${rewardPoints}`);
        try {
          await db.updateUserPoints(r.userId, rewardPoints);
          console.log(`[POINT UPDATE DONE] ${r.username} successfully updated`);
        } catch (err) {
          console.error(`[POINT UPDATE FAILED] ${r.username}:`, err.message);
          throw err;
        }
      } else {
        console.log(`[POINT ZERO] ${r.username} rank ${r.rank} gets 0 points`);
      }
    });

    try {
      await Promise.all(pointPromises);
      console.log('[POINT DISTRIBUTION COMPLETE] All points updated');
    } catch (err) {
      console.error('[POINT DISTRIBUTION ERROR]', err.message);
    }
  } else {
    console.log('[POINT SKIP] Game is challenge match, no points awarded');
  }

  // Wait a moment for database update to complete
  await new Promise(resolve => setTimeout(resolve, 100));

  // Emit updated points to all human players still connected
  for (const ranking of humanRankings) {
    if (ranking.userId) {
      try {
        const updatedStats = await db.getUserStats(ranking.userId);
        console.log(`[POINT UPDATE] ${ranking.username} final points: ${updatedStats.points}`);
        
        // Find all sockets for this userId and emit to them
        const userConnections = lobbyUsers.get(ranking.userId);
        if (userConnections) {
          for (const socketId of userConnections) {
            const s = io.sockets.sockets.get(socketId);
            if (s) {
              console.log(`[EMIT] Sending pointsUpdated to ${ranking.username}: ${updatedStats.points}`);
              s.emit('pointsUpdated', { points: updatedStats.points ?? 3000 });
            }
          }
        }
      } catch (err) {
        console.error(`[POINT UPDATE ERROR] Failed to update ${ranking.username}:`, err);
      }
    }
  }

  if (!game.isChallenge) {
    const savePromises = humanRankings
      .filter(r => r.userId)
      .map(r => db.addGameResult(r.userId, gameId, r.rank));

    await Promise.all(savePromises);
    console.log(`[SAVE DONE] All game results saved for game ${gameId}`);
  }

  setTimeout(() => {
    delete games[gameId];
    console.log(`[CLEANUP] Game ${gameId} removed`);
  }, 10_000);
}

// =====================================================================
//  START SERVER
// =====================================================================

const PORT = process.env.PORT || 6767;

Promise.all([db.initDB(), pairing.initPairingDB()])
  .then(() => {
    server.listen(PORT, '0.0.0.0', () => {
      console.log(`[SERVER] Running on port ${PORT}`);
      console.log(`[READY]  Users DB + Pairing DB initialized`);

      setInterval(() => {
        pairing.clearOldCandidates(3600).catch(err => console.error('[CLEANUP ERROR]', err));
      }, 600_000);
    });
  })
  .catch((err) => {
    console.error('[FATAL] Failed to initialize databases:', err);
    process.exit(1);
  });