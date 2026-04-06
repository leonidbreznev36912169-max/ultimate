// bot.js — Bot AI System with Human-like Usernames

const BOT_FIRST_NAMES = [
  'Shadow', 'Ghost', 'Phantom', 'Viper', 'Reaper', 'Ninja', 'Specter', 'Wraith',
  'Silent', 'Blaze', 'Storm', 'Thunder', 'Inferno', 'Nexus', 'Cipher', 'Rogue',
  'Atlas', 'Titan', 'Phoenix', 'Falcon', 'Eagle', 'Hawk', 'Venom', 'Apex',
  'Fury', 'Rage', 'Chaos', 'Void', 'Eclipse', 'Nova', 'Cosmic', 'Prism',
  'Ricochet', 'Hunter', 'Striker', 'Slayer', 'Warlord', 'Gladiator', 'Warrior',
  'Knight', 'Dragon', 'Demon', 'Beast', 'Savage', 'Brutal', 'Merciless'
];

const BOT_LAST_NAMES = [
  'Pro', 'Elite', 'Master', 'Slayer', 'Killer', 'Fighter', 'Warrior', 'Beast',
  'Fury', 'Storm', 'Blade', 'Strike', 'Force', 'Power', 'Rage', 'Doom',
  'Death', 'Pain', 'Fire', 'Dark', 'Shadow', 'Night', 'Blood', 'Soul',
  'Zero', 'One', 'Nexus', 'Matrix', 'Cyber', 'Tech', 'Nova', 'Alpha',
  'Beta', 'Volt', 'Bolt', 'Flash', 'Rush', 'Speed', 'Swift', 'Quick'
];

// Generate random human-like bot username
function generateBotUsername() {
  const firstName = BOT_FIRST_NAMES[Math.floor(Math.random() * BOT_FIRST_NAMES.length)];
  const lastName = BOT_LAST_NAMES[Math.floor(Math.random() * BOT_LAST_NAMES.length)];
  const number = Math.floor(Math.random() * 1000);
  return `${firstName}${lastName}${number}`;
}

// Bot AI - Generate decision for player action
class BotAI {
  constructor(botId, botUsername, difficulty = 'medium', spawnPosition = { x: 0, y: 1.7, z: 0 }) {
    this.botId = botId;
    this.botUsername = botUsername;
    this.difficulty = difficulty; // 'easy', 'medium', 'hard', 'merciless'
    this.position = spawnPosition;
    this.rotation = { x: 0, y: Math.random() * Math.PI * 2 };
    this.hp = 100;
    this.alive = true;
    this.kills = 0;
    this.targetPlayerId = null;
    this.lastActionTime = Date.now();
    this.isMoving = false;
    this.isJumping = false;
    this.actionCooldown = this.getActionCooldown();
    this.grenadeCount = 10;
    this.fireRate = 100; // bullets per second when ultra

  }

  // Get cooldown based on difficulty
  getActionCooldown() {
    switch (this.difficulty) {
      case 'easy': return 800; // Very slow
      case 'medium': return 400; // Normal
      case 'hard': return 200; // Fast
      case 'merciless': return 100; // Lightning fast
      case 'ultra': return 10; // Super-rapid fire (100 per seconde)
      default: return 400;
    }
  }

  // Get aim accuracy based on difficulty
  getAimAccuracy() {
    switch (this.difficulty) {
      case 'easy': return 0.4; // 40% accurate
      case 'medium': return 0.7; // 70% accurate
      case 'hard': return 0.85; // 85% accurate
      case 'merciless': return 0.95; // 95% accurate
      default: return 0.7;
    }
  }

  // Get reaction time (ms) before responding to target
  getReactionTime() {
    switch (this.difficulty) {
      case 'easy': return 500;
      case 'medium': return 300;
      case 'hard': return 100;
      case 'merciless': return 30; // Near instant
      default: return 300;
    }
  }

  // Decide next move
  decideAction(allPlayers, currentTime = Date.now()) {
    if (!this.alive) return null;

    const timeSinceLastAction = currentTime - this.lastActionTime;
    if (timeSinceLastAction < this.actionCooldown) {
      return null; // Still in cooldown
    }

    // Find nearest alive player
    let nearestPlayer = null;
    let minDistance = Infinity;

    for (const playerId in allPlayers) {
      const player = allPlayers[playerId];
      if (!player.alive || player.id === this.botId) continue;

      const distance = this.calculateDistance(this.position, player.position);
      if (distance < minDistance) {
        minDistance = distance;
        nearestPlayer = player;
      }
    }

    if (!nearestPlayer) {
      // No target, move randomly
      return this.moveRandomly();
    }

    this.targetPlayerId = nearestPlayer.id;

    // Use grenade when close and still available, avoiding instant multiple throws
    if (this.grenadeCount > 0 && minDistance < 25 && Math.random() < 0.15) {
      this.grenadeCount -= 1;
      return { type: 'throw_grenade' };
    }

    // Decide action based on distance
    if (minDistance < 15) {
      // Close - attack with high probability
      return this.attackAction(nearestPlayer);
    } else if (minDistance < 30) {
      // Medium - approach and attack
      return {
        type: 'move_and_attack',
        targetPosition: nearestPlayer.position,
        attack: Math.random() < (this.difficulty === 'merciless' ? 0.8 : 0.5),
      };
    } else {
      // Far - move closer
      return {
        type: 'move_towards',
        targetPosition: nearestPlayer.position,
      };
    }
  }

  // Attack action
  attackAction(targetPlayer) {
    const accuracy = this.getAimAccuracy();
    const shouldHit = Math.random() < accuracy;

    // Add random aim deviation (harder for lower difficulties)
    const deviationFactor = 1 - accuracy;

    return {
      type: 'attack',
      targetPlayerId: targetPlayer.id,
      shouldHit,
      deviationFactor,
      isDamaging: true,
      killingBlow: this.difficulty === 'merciless' && Math.random() < 0.1, // 10% chance bot gets headshot on merciless
    };
  }

  // Move randomly
  moveRandomly() {
    this.isMoving = true;
    setTimeout(() => { this.isMoving = false; }, 1000 + Math.random() * 1000);

    return {
      type: 'move',
      direction: {
        x: (Math.random() - 0.5) * 2,
        z: (Math.random() - 0.5) * 2,
      },
      jump: Math.random() < 0.2,
    };
  }

  // Calculate distance between two points
  calculateDistance(pos1, pos2) {
    const dx = pos1.x - pos2.x;
    const dy = pos1.y - pos2.y;
    const dz = pos1.z - pos2.z;
    return Math.sqrt(dx * dx + dy * dy + dz * dz);
  }

  // Take damage
  takeDamage(damage, isHeadshot = false) {
    if (!this.alive) return;

    const finalDamage = isHeadshot ? 100 : damage;
    this.hp = Math.max(0, this.hp - finalDamage);

    if (this.hp <= 0) {
      this.alive = false;
    }
  }

  // Record kill
  recordKill() {
    this.kills++;
  }

  // Reset for respawn
  respawn(spawnPosition) {
    this.position = spawnPosition;
    this.hp = 100;
    this.alive = true;
    this.targetPlayerId = null;
    this.lastActionTime = Date.now();
  }

  // Get bot state
  getState() {
    return {
      id: this.botId,
      username: this.botUsername,
      position: this.position,
      rotation: this.rotation,
      hp: this.hp,
      alive: this.alive,
      kills: this.kills,
      isMoving: this.isMoving,
      isJumping: this.isJumping,
    };
  }
}

// Bot Manager - Manages multiple bots in a game
class BotManager {
  constructor(maxBotsPerGame = 3) {
    this.bots = {};
    this.maxBotsPerGame = maxBotsPerGame;
  }

  createBot(botId, difficulty = 'medium', spawnPosition = null) {
    const username = generateBotUsername();
    const bot = new BotAI(botId, username, difficulty, spawnPosition);
    this.bots[botId] = bot;
    console.log(`[BOT] Created bot "${username}" (${difficulty})`);
    return bot;
  }

  getBot(botId) {
    return this.bots[botId];
  }

  removeBot(botId) {
    delete this.bots[botId];
    console.log(`[BOT] Removed bot ${botId}`);
  }

  getAllBots() {
    return this.bots;
  }

  updateBotActions(allPlayers) {
    const actions = {};
    const now = Date.now();

    for (const botId in this.bots) {
      const bot = this.bots[botId];
      const action = bot.decideAction(allPlayers, now);
      if (action) {
        actions[botId] = action;
        bot.lastActionTime = now;
      }
    }

    return actions;
  }

  getBotCount() {
    return Object.keys(this.bots).length;
  }
}

module.exports = {
  generateBotUsername,
  BotAI,
  BotManager,
};
