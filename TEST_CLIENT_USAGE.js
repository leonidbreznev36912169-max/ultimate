// TEST_CLIENT_USAGE.js
// How to use the new pairing & bot system from the client side

const socket = io('http://localhost:3000');

// ═════════════════════════════════════════════════════════════════
// TEST 1: SEEK GAME (PAIRING SYSTEM)
// ═════════════════════════════════════════════════════════════════

socket.on('connect', () => {
  console.log('[CLIENT] Connected to server');
  
  // User seeks a 5-minute game
  socket.emit('seekGame', {
    userId: 1,
    username: 'TestPlayer123',
    timeControl: 5  // 5 minute game
  });

  console.log('[CLIENT] Seeking opponent for 5min game...');
});

// Listen for: Opponent found (pairing successful)
socket.on('pairingFound', (data) => {
  console.log('[CLIENT] 🎯 PAIRING FOUND!');
  console.log('[CLIENT] Opponent found! Game starting...', data);
  console.log('[CLIENT] GameID:', data.gameId);
  console.log('[CLIENT] Message:', data.message);
  console.log('[CLIENT] Countdown:', data.countdown, 'seconds');
  
  /*
  Expected Output:
  [CLIENT] 🎯 PAIRING FOUND!
  [CLIENT] Opponent found! Game starting...
  [CLIENT] GameID: game_1775112008649_tf1w7ovgm
  [CLIENT] Message: Game found! Starting in 3 seconds...
  [CLIENT] Countdown: 3 seconds
  */
});

// Listen for: Auto-join game
socket.on('autoJoinGame', (data) => {
  console.log('[CLIENT] 🎮 AUTO-JOINING GAME');
  console.log('[CLIENT] GameID:', data.gameId);
  console.log('[CLIENT] Username:', data.username);
  console.log('[CLIENT] Time Control:', data.timeControl);
  
  // Game is starting! Join it
  socket.emit('joinGame', {
    username: data.username,
    gameId: data.gameId,
    count: data.timeControl,
    hasBotEnemy: data.hasBotEnemy || false
  });
});

// Listen for: Waiting for match
socket.on('waitingForMatch', (data) => {
  console.log('[CLIENT] ⏳ WAITING FOR OPPONENT');
  console.log('[CLIENT] Candidates in queue:', data.candidates);
  console.log('[CLIENT] Message:', data.message);
  
  /*
  Expected Output:
  [CLIENT] ⏳ WAITING FOR OPPONENT
  [CLIENT] Candidates in queue: 0
  [CLIENT] Message: Waiting for opponent...
  
  [60 seconds pass...]
  
  [CLIENT] 🤖 BOT SPAWNED (or opponent found)
  */
});

// ═════════════════════════════════════════════════════════════════
// TEST 2: BOT SPAWNING (NO OPPONENT AFTER 60 SECONDS)
// ═════════════════════════════════════════════════════════════════

// Listen for: Bot spawned (after 60 second timeout)
socket.on('botSpawned', (data) => {
  console.log('[CLIENT] 🤖 BOT SPAWNED!');
  console.log('[CLIENT] You waited 60 seconds with no opponent');
  console.log('[CLIENT] GameID:', data.gameId);
  console.log('[CLIENT] Bot Name:', data.botUsername);
  console.log('[CLIENT] Difficulty: MERCILESS (95% aim, 30ms reaction)');
  console.log('[CLIENT] Message:', data.message);
  
  /*
  Expected Output:
  [CLIENT] 🤖 BOT SPAWNED!
  [CLIENT] You waited 60 seconds with no opponent
  [CLIENT] GameID: game_1775112008649_tf1w7ovgm
  [CLIENT] Bot Name: NetherSlayer742
  [CLIENT] Difficulty: MERCILESS (95% aim, 30ms reaction)
  [CLIENT] Message: No opponent found. Bot "NetherSlayer742" will fight you!
  */
});

// ═════════════════════════════════════════════════════════════════
// TEST 3: MID-GAME JOINING
// ═════════════════════════════════════════════════════════════════

// Active game already playing (started 3 minutes ago, 2 remaining)
// New player joins mid-game

socket.on('playerJoined', (data) => {
  console.log('[CLIENT] PLAYER JOINED EVENT');
  console.log('[CLIENT] Your ID:', data.yourId);
  console.log('[CLIENT] Game Started?', data.gameStarted);
  console.log('[CLIENT] Players:', Object.keys(data.players).length);
  console.log('[CLIENT] Wall Data Received:', data.collisionSystem);
  
  /*
  Expected Output (if joining mid-game):
  [CLIENT] PLAYER JOINED EVENT
  [CLIENT] Your ID: socket_id_123
  [CLIENT] Game Started? true
  [CLIENT] Players: 2
  [CLIENT] Wall Data Received: [wall_1, wall_2, wall_3, ...]
  
  ⚠️  If mid-game join:
  Your remaining time is NOT 5 minutes, but whatever's left!
  */
});

// ═════════════════════════════════════════════════════════════════
// TEST 4: BULLET-WALL COLLISION
// ═════════════════════════════════════════════════════════════════

// When you shoot a bullet
socket.emit('shoot', {
  startPos: { x: 10, y: 1.7, z: 0 },
  direction: { x: 1, y: 0, z: 0 }  // Shooting to the right
});

// Server checks if bullet hits a wall
socket.on('bulletFired', (data) => {
  console.log('[CLIENT] BULLET FIRED EVENT');
  console.log('[CLIENT] From Player:', data.playerId);
  console.log('[CLIENT] Start Position:', data.startPos);
  console.log('[CLIENT] Direction:', data.direction);
  console.log('[CLIENT] Hit Any Walls?', data.hitWall);
  
  if (data.hitWall) {
    console.log('[CLIENT] ⚠️  BULLET BLOCKED BY WALL!');
    console.log('[CLIENT] Stop Position:', data.wallHitPoint);
    console.log('[CLIENT] Target behind cover!');
  } else {
    console.log('[CLIENT] ✓ Bullet travels freely');
  }
  
  /*
  Expected Output (if bullet hits wall):
  [CLIENT] BULLET FIRED EVENT
  [CLIENT] From Player: socket_id_456
  [CLIENT] Start Position: { x: 10, y: 1.7, z: 0 }
  [CLIENT] Direction: { x: 1, y: 0, z: 0 }
  [CLIENT] Hit Any Walls? true
  [CLIENT] ⚠️  BULLET BLOCKED BY WALL!
  [CLIENT] Stop Position: { x: 15, z: 0 }
  [CLIENT] Target behind cover!
  */
});

// ═════════════════════════════════════════════════════════════════
// TEST 5: BOT ACTIONS
// ═════════════════════════════════════════════════════════════════

// When bot makes a decision (every 150ms)
socket.on('playerUpdated', (data) => {
  if (data.playerId.startsWith('bot_')) {
    console.log('[CLIENT] BOT ACTION UPDATE');
    console.log('[CLIENT] Bot ID:', data.playerId);
    console.log('[CLIENT] Position:', data.position);
    console.log('[CLIENT] HP:', data.hp);
    console.log('[CLIENT] Is Moving?', data.isMoving);
    
    if (!data.alive) {
      console.log('[CLIENT] ☠️  BOT DIED!');
    }
  }
});

// ═════════════════════════════════════════════════════════════════
// TEST 6: BOT ATTACKING
// ═════════════════════════════════════════════════════════════════

socket.on('playerHit', (data) => {
  if (data.fromBot) {
    console.log('[CLIENT] 💥 HIT BY BOT!');
    console.log('[CLIENT] Bot:', data.shooterId);
    console.log('[CLIENT] Damage:', data.damage);
    console.log('[CLIENT] Headshot?', data.isHeadshot);
    
    if (data.isHeadshot) {
      console.log('[CLIENT] 💀 INSTANT DEATH - Bot got a headshot!');
    }
  }
});

// ═════════════════════════════════════════════════════════════════
// TEST 7: CANCEL SEEKING
// ═════════════════════════════════════════════════════════════════

// User changes mind and cancels the search
socket.emit('cancelSeek');

socket.on('seekCancelled', () => {
  console.log('[CLIENT] ✓ Seek cancelled');
  console.log('[CLIENT] Removed from waiting queue');
});

// ═════════════════════════════════════════════════════════════════
// FULL TEST SEQUENCE
// ═════════════════════════════════════════════════════════════════

console.log(`
╔════════════════════════════════════════════════════════════════╗
║              COMPLETE PAIRING & BOT SYSTEM TEST               ║
║                 Full Scenario Walkthrough                     ║
╚════════════════════════════════════════════════════════════════╝

SCENARIO: Solo Player Gets Bot (1 minute timeout)

[T=0s]  Player calls: socket.emit('seekGame', {userId, username, timeControl})
[T=1s]  [SERVER] Player added to candidates pool
[T=1s]  [CLIENT] Receives: waitingForMatch event
[T=1s]  [CLIENT] "Waiting for opponent..."

[T=30s] Still waiting... other player hasn't joined

[T=60s] ⏰ TIMEOUT TRIGGERED
[T=60s] [BOT SPAWN] "NetworkSlayer999" created (merciless difficulty)
[T=60s] [CLIENT] Receives: botSpawned event
[T=60s] [CLIENT] "No opponent found. Bot will fight you!"

[T=63s] Auto-join activates
[T=63s] [CLIENT] Receives: autoJoinGame event
[T=63s] [CLIENT] socket.emit('joinGame', {gameId, username, hasBotEnemy})

[T=63s] [SERVER] Game starts with 1 human + 1 bot
[T=63s] [CLIENT] Receives: playerJoined event (game state)
[T=63s] [CLIENT] Receives: gameStarted event
[T=63s] [CLIENT] Arena loaded with walls and obstacles

[T=65s] [BOT] First decision: Find player
[T=65s] [BOT] Player spotted! Distance 25m
[T=65s] [BOT] Action: MOVE_TOWARDS player
[T=65s] [SERVER] Bot position updated
[T=65s] [CLIENT] Receives: playerUpdated (bot moving)

[T=70s] [BOT] Player now 15m away
[T=70s] [BOT] Action: ATTACK (95% aim accuracy on merc difficulty)
[T=70s] [BOT] Takes shot!

[T=71s] [CLIENT] Receives: bulletFired event
        But wait... is player behind a wall?
        
  Scenario A: Player in the open
  ├─ [SERVER] Checks collision: No walls blocking
  ├─ [CLIENT] hitWall: false
  ├─ [BOT] Hits player! (95% accuracy!)
  └─ [CLIENT] Receives: playerHit event (took 30 damage!)

  Scenario B: Player behind cover
  ├─ [SERVER] Checks collision: Wall detected!
  ├─ [CLIENT] hitWall: true, wallHitPoint: {x, z}
  ├─ [BOT] Bullet blocked by wall!
  └─ [CLIENT] No damage! Cover saved you!

[T=300s] Time's up!
[T=300s] [GAME END] Rankings calculated
[T=300s] [CLIENT] Receives: gameEnded event
         Rankings shown to player
         
Example Winner: If player has more kills:
  Rank 1: ExamplePlayer (15 kills) - CHAMPION
  Rank 2: NetworkSlayer999 (8 kills) - BOT

═════════════════════════════════════════════════════════════════
`);

// ═════════════════════════════════════════════════════════════════
// ADVANCED: Multiple Concurrent Tests
// ═════════════════════════════════════════════════════════════════

/*
To fully test the system, simulate multiple players:

Browser 1: Player A - Seeks 5min game
Browser 2: Player B - Seeks 5min game simultaneously
→ Result: Both pairing matches, game starts

Then separately:

Browser 3: Player C - Seeks 10min game alone
→ Result: Bot spawns after 60 seconds (different time pool)

Then:

Browser 4: Player D - Seeks 5min game (while A vs B still playing)
→ Result: Player D joins mid-game with remaining time from A vs B
*/
