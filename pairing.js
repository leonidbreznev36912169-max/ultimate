// pairing.js — Matchmaking & Pairing System
const sqlite3 = require('sqlite3').verbose();
const path = require('path');

const PAIRING_DB_PATH = path.join(__dirname, 'the_pairing.db');

let pairingDb = null;

// Initialize pairing database
function initPairingDB() {
  return new Promise((resolve, reject) => {
    pairingDb = new sqlite3.Database(PAIRING_DB_PATH, (err) => {
      if (err) {
        console.error('[PAIRING DB] Error opening database:', err);
        reject(err);
      } else {
        console.log('[PAIRING DB] Connected to SQLite pairing database');
        
        // Create candidates table
        pairingDb.run(`
          CREATE TABLE IF NOT EXISTS candidates (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            socket_id TEXT UNIQUE NOT NULL,
            user_id INTEGER NOT NULL,
            username TEXT NOT NULL,
            time_control INTEGER NOT NULL,
            seeking_time DATETIME DEFAULT CURRENT_TIMESTAMP,
            is_bot BOOLEAN DEFAULT 0,
            bot_difficulty TEXT
          )
        `, (err) => {
          if (err) {
            console.error('[PAIRING DB] Error creating candidates table:', err);
            reject(err);
          } else {
            console.log('[PAIRING DB] Candidates table ready');
            
            // Create pairings table
            pairingDb.run(`
              CREATE TABLE IF NOT EXISTS pairings (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                game_id TEXT UNIQUE NOT NULL,
                group_leader_socket_id TEXT NOT NULL,
                created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
                time_control INTEGER NOT NULL,
                status TEXT DEFAULT 'waiting'
              )
            `, (err) => {
              if (err) {
                console.error('[PAIRING DB] Error creating pairings table:', err);
                reject(err);
              } else {
                console.log('[PAIRING DB] Pairings table ready');
                
                // Create pairing_members table
                pairingDb.run(`
                  CREATE TABLE IF NOT EXISTS pairing_members (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    pairing_id INTEGER NOT NULL,
                    socket_id TEXT NOT NULL,
                    user_id INTEGER NOT NULL,
                    username TEXT NOT NULL,
                    joined_at DATETIME DEFAULT CURRENT_TIMESTAMP,
                    is_bot BOOLEAN DEFAULT 0,
                    FOREIGN KEY (pairing_id) REFERENCES pairings(id)
                  )
                `, (err) => {
                  if (err) {
                    console.error('[PAIRING DB] Error creating pairing_members table:', err);
                    reject(err);
                  } else {
                    console.log('[PAIRING DB] Pairing members table ready');
                    resolve();
                  }
                });
              }
            });
          }
        });
      }
    });
  });
}

// Add candidate to seeking pool
function addCandidate(socketId, userId, username, timeControl) {
  return new Promise((resolve, reject) => {
    pairingDb.run(
      `INSERT INTO candidates (socket_id, user_id, username, time_control, is_bot) 
       VALUES (?, ?, ?, ?, 0)`,
      [socketId, userId, username, timeControl],
      function(err) {
        if (err) {
          if (err.message.includes('UNIQUE')) {
            console.log(`[PAIRING] ${username} already seeking`);
          } else {
            console.error('[PAIRING] Error adding candidate:', err);
            return reject(err);
          }
        }
        console.log(`[PAIRING] ${username} added to seeking pool (${timeControl} min)`);
        resolve();
      }
    );
  });
}

// Add bot candidate
function addBotCandidate(socketId, userId, username, timeControl, difficulty = 'medium') {
  return new Promise((resolve, reject) => {
    pairingDb.run(
      `INSERT INTO candidates (socket_id, user_id, username, time_control, is_bot, bot_difficulty) 
       VALUES (?, ?, ?, ?, 1, ?)`,
      [socketId, userId, username, timeControl, difficulty],
      function(err) {
        if (err) {
          console.error('[PAIRING] Error adding bot candidate:', err);
          return reject(err);
        }
        console.log(`[PAIRING] Bot "${username}" added (${timeControl} min, ${difficulty})`);
        resolve();
      }
    );
  });
}

// Find matching candidates by time control
function findMatchingCandidates(timeControl, maxGroupSize = 2) {
  return new Promise((resolve, reject) => {
    pairingDb.all(
      `SELECT * FROM candidates 
       WHERE time_control = ? 
       ORDER BY seeking_time ASC 
       LIMIT ?`,
      [timeControl, maxGroupSize],
      (err, rows) => {
        if (err) {
          console.error('[PAIRING] Error finding candidates:', err);
          return reject(err);
        }
        resolve(rows || []);
      }
    );
  });
}

// Create pairing (group of players)
function createPairing(gameId, leaderSocketId, timeControl, memberSocketIds) {
  return new Promise((resolve, reject) => {
    pairingDb.run(
      `INSERT INTO pairings (game_id, group_leader_socket_id, time_control, status) 
       VALUES (?, ?, ?, 'active')`,
      [gameId, leaderSocketId, timeControl],
      function(err) {
        if (err) {
          console.error('[PAIRING] Error creating pairing:', err);
          return reject(err);
        }

        const pairingId = this.lastID;

        // Add members to pairing
        const memberPromises = memberSocketIds.map(socketId =>
          new Promise((res, rej) => {
            pairingDb.get(
              'SELECT user_id, username, is_bot FROM candidates WHERE socket_id = ?',
              [socketId],
              (err, candidate) => {
                if (err) return rej(err);
                if (!candidate) return res();

                pairingDb.run(
                  `INSERT INTO pairing_members (pairing_id, socket_id, user_id, username, is_bot) 
                   VALUES (?, ?, ?, ?, ?)`,
                  [pairingId, socketId, candidate.user_id, candidate.username, candidate.is_bot || 0],
                  (err) => {
                    if (err) return rej(err);
                    res();
                  }
                );
              }
            );
          })
        );

        Promise.all(memberPromises)
          .then(() => {
            console.log(`[PAIRING] Created pairing ${gameId} with ${memberSocketIds.length} members`);
            resolve({ pairingId, gameId, members: memberSocketIds });
          })
          .catch(reject);
      }
    );
  });
}

// Remove candidate from seeking pool
function removeCandidate(socketId) {
  return new Promise((resolve, reject) => {
    pairingDb.run(
      'DELETE FROM candidates WHERE socket_id = ?',
      [socketId],
      function(err) {
        if (err) {
          console.error('[PAIRING] Error removing candidate:', err);
          return reject(err);
        }
        resolve();
      }
    );
  });
}

// Get candidates with timeout (for bot spawning)
function getCandidateByTimeout(timeControl, timeoutSeconds = 60) {
  return new Promise((resolve, reject) => {
    const cutoffTime = new Date(Date.now() - timeoutSeconds * 1000).toISOString();
    
    pairingDb.get(
      `SELECT * FROM candidates 
       WHERE time_control = ? AND seeking_time <= ? AND is_bot = 0
       ORDER BY seeking_time ASC LIMIT 1`,
      [timeControl, cutoffTime],
      (err, row) => {
        if (err) {
          console.error('[PAIRING] Error getting candidate by timeout:', err);
          return reject(err);
        }
        resolve(row);
      }
    );
  });
}

// Get all candidates with specific time control
function getCandidatesByTimeControl(timeControl) {
  return new Promise((resolve, reject) => {
    pairingDb.all(
      'SELECT * FROM candidates WHERE time_control = ? ORDER BY seeking_time ASC',
      [timeControl],
      (err, rows) => {
        if (err) {
          console.error('[PAIRING] Error getting candidates:', err);
          return reject(err);
        }
        resolve(rows || []);
      }
    );
  });
}

// Get pairing by game ID
function getPairingByGameId(gameId) {
  return new Promise((resolve, reject) => {
    pairingDb.get(
      'SELECT * FROM pairings WHERE game_id = ?',
      [gameId],
      (err, row) => {
        if (err) {
          console.error('[PAIRING] Error getting pairing:', err);
          return reject(err);
        }
        resolve(row);
      }
    );
  });
}

// Get pairing members
function getPairingMembers(pairingId) {
  return new Promise((resolve, reject) => {
    pairingDb.all(
      'SELECT * FROM pairing_members WHERE pairing_id = ?',
      [pairingId],
      (err, rows) => {
        if (err) {
          console.error('[PAIRING] Error getting pairing members:', err);
          return reject(err);
        }
        resolve(rows || []);
      }
    );
  });
}

// Clear old candidates (cleanup)
function clearOldCandidates(maxAgeSeconds = 3600) {
  return new Promise((resolve, reject) => {
    const cutoffTime = new Date(Date.now() - maxAgeSeconds * 1000).toISOString();
    
    pairingDb.run(
      'DELETE FROM candidates WHERE seeking_time < ?',
      [cutoffTime],
      function(err) {
        if (err) {
          console.error('[PAIRING] Error clearing old candidates:', err);
          return reject(err);
        }
        console.log(`[PAIRING] Cleared ${this.changes} old candidates`);
        resolve(this.changes);
      }
    );
  });
}

module.exports = {
  initPairingDB,
  addCandidate,
  addBotCandidate,
  findMatchingCandidates,
  createPairing,
  removeCandidate,
  getCandidateByTimeout,
  getCandidatesByTimeControl,
  getPairingByGameId,
  getPairingMembers,
  clearOldCandidates,
};
