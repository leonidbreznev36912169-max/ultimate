// database.js — User management with SQLite
const sqlite3 = require('sqlite3').verbose();
const bcrypt = require('bcryptjs');
const path = require('path');

const DB_PATH = path.join(__dirname, 'users.db');

let db = null;

// Initialize database
function initDB() {
  return new Promise((resolve, reject) => {
    db = new sqlite3.Database(DB_PATH, (err) => {
      if (err) {
        console.error('[DB] Error opening database:', err);
        return reject(err);
      }

      console.log('[DB] Connected to SQLite database');

      // Create users table if not exists
      db.run(`
        CREATE TABLE IF NOT EXISTS users (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          username TEXT UNIQUE NOT NULL,
          password_hash TEXT NOT NULL,
          created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
          last_login DATETIME,
          total_games INTEGER DEFAULT 0,
          total_wins INTEGER DEFAULT 0,
          points INTEGER DEFAULT 3000
        )
      `, (err) => {
        if (err) {
          console.error('[DB] Error creating users table:', err);
          return reject(err);
        }

        console.log('[DB] Users table ready');

        // Ensure points column exists (for migrated DBs that may not have it)
        db.run(`ALTER TABLE users ADD COLUMN points INTEGER DEFAULT 3000`, (alterErr) => {
          if (alterErr && !/duplicate column name/i.test(alterErr.message)) {
            console.error('[DB] Error adding points column:', alterErr);
            return reject(alterErr);
          }

          // Create game history table
          db.run(`
            CREATE TABLE IF NOT EXISTS game_history (
              id INTEGER PRIMARY KEY AUTOINCREMENT,
              user_id INTEGER NOT NULL,
              game_id TEXT NOT NULL,
              placement INTEGER,
              final_position TEXT,
              created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
              FOREIGN KEY (user_id) REFERENCES users(id)
            )
          `, (err) => {
            if (err) {
              console.error('[DB] Error creating game_history table:', err);
              return reject(err);
            }

            console.log('[DB] Game history table ready');
            resolve();
          });
        });
      });
    });
  });
}

// Register or login user
async function authenticateUser(username, password) {
  return new Promise((resolve, reject) => {
    // Check if user exists
    db.get(
      'SELECT id, password_hash FROM users WHERE username = ?',
      [username],
      async (err, row) => {
        if (err) {
          console.error('[DB] Query error:', err);
          return reject(err);
        }

        if (row) {
          // User exists — verify password
          const isPasswordValid = await bcrypt.compare(password, row.password_hash);
          
          if (isPasswordValid) {
            // Update last_login
            db.run(
              'UPDATE users SET last_login = CURRENT_TIMESTAMP WHERE id = ?',
              [row.id]
            );
            console.log(`[AUTH] User "${username}" logged in successfully`);
            resolve({ success: true, userId: row.id, username, isNewUser: false });
          } else {
            console.log(`[AUTH] Invalid password for user "${username}"`);
            resolve({ success: false, message: 'Invalid password' });
          }
        } else {
          // User does not exist — register new user with hashed password
          const saltRounds = 10;
          const passwordHash = await bcrypt.hash(password, saltRounds);
          
          db.run(
            'INSERT INTO users (username, password_hash) VALUES (?, ?)',
            [username, passwordHash],
            function(err) {
              if (err) {
                console.error('[DB] Registration error:', err);
                return reject(err);
              }
              console.log(`[AUTH] New user "${username}" registered with ID ${this.lastID}`);
              resolve({ success: true, userId: this.lastID, username, isNewUser: true });
            }
          );
        }
      }
    );
  });
}

// Get user stats
function getUserStats(userId) {
  return new Promise((resolve, reject) => {
    db.get(
      'SELECT total_games, total_wins, points FROM users WHERE id = ?',
      [userId],
      (err, row) => {
        if (err) return reject(err);
        resolve(row || { total_games: 0, total_wins: 0, points: 3000 });
      }
    );
  });
}

function getUserPoints(userId) {
  return new Promise((resolve, reject) => {
    db.get(
      'SELECT points FROM users WHERE id = ?',
      [userId],
      (err, row) => {
        if (err) return reject(err);
        resolve(row ? row.points : 3000);
      }
    );
  });
}

function updateUserPoints(userId, delta) {
  return new Promise((resolve, reject) => {
    console.log(`[DB START] updateUserPoints called: userId=${userId}, delta=${delta}`);
    
    // First get current points
    db.get(
      'SELECT points FROM users WHERE id = ?',
      [userId],
      (err, row) => {
        console.log(`[DB GET] userId=${userId}, found=${!!row}, error=${err ? err.message : 'none'}`);
        
        if (err) {
          console.error(`[DB ERROR GET] userId=${userId}: ${err.message}`);
          return reject(err);
        }
        if (!row) {
          console.error(`[DB ERROR] User ${userId} not found`);
          return reject(new Error('User not found'));
        }
        
        const currentPoints = row.points || 0;
        const newPoints = Math.max(0, currentPoints + delta);
        
        console.log(`[DB CALC] userId=${userId}: ${currentPoints} + ${delta} = ${newPoints}`);
        
        // Then update with calculated value
        db.run(
          'UPDATE users SET points = ? WHERE id = ?',
          [newPoints, userId],
          function(updateErr) {
            if (updateErr) {
              console.error(`[DB ERROR UPDATE] userId=${userId}: ${updateErr.message}`);
              return reject(updateErr);
            }
            console.log(`[DB SUCCESS] Updated userId=${userId}: points ${currentPoints} → ${newPoints}`);
            resolve();
          }
        );
      }
    );
  });
}

function setUserPoints(userId, value) {
  return new Promise((resolve, reject) => {
    db.run(
      'UPDATE users SET points = ? WHERE id = ?',
      [Math.max(0, value), userId],
      function(err) {
        if (err) return reject(err);
        resolve();
      }
    );
  });
}

// Get user game history
function getUserGameHistory(userId) {
  return new Promise((resolve, reject) => {
    db.all(
      'SELECT game_id, placement, final_position, created_at FROM game_history WHERE user_id = ? ORDER BY created_at DESC LIMIT 20',
      [userId],
      (err, rows) => {
        if (err) return reject(err);
        resolve(rows || []);
      }
    );
  });
}

// Get user ID by username
function getUserIdByUsername(username) {
  return new Promise((resolve, reject) => {
    db.get(
      'SELECT id FROM users WHERE username = ?',
      [username],
      (err, row) => {
        if (err) return reject(err);
        resolve(row ? row.id : null);
      }
    );
  });
}

// Add game result
function addGameResult(userId, gameId, placement) {
  return new Promise((resolve, reject) => {
    console.log(`[DB] Recording game result: userId=${userId}, gameId=${gameId}, placement=${placement}`);
    const finalPosition = placement === 1 ? 'WIN' : `Place ${placement}`;
    
    // Insert into game_history
    db.run(
      'INSERT INTO game_history (user_id, game_id, placement, final_position) VALUES (?, ?, ?, ?)',
      [userId, gameId, placement, finalPosition],
      function(err) {
        if (err) {
          console.error('[DB] Error adding game result:', err);
          return reject(err);
        }

        // Update user stats
        const isWin = placement === 1 ? 1 : 0;
        db.run(
          'UPDATE users SET total_games = total_games + 1, total_wins = total_wins + ? WHERE id = ?',
          [isWin, userId],
          (err) => {
            if (err) {
              console.error('[DB] Error updating user stats:', err);
              return reject(err);
            }
            console.log(`[DB] ✅ Game result saved: user ${userId} placed ${placement} in game ${gameId} (${isWin ? 'WIN' : 'LOSS'})`);
            resolve();
          }
        );
      }
    );
  });
}

module.exports = {
  initDB,
  authenticateUser,
  getUserStats,
  getUserPoints,
  updateUserPoints,
  setUserPoints,
  getUserGameHistory,
  addGameResult,
  getUserIdByUsername,
};
