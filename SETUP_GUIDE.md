# 🚀 Multiplayer FPS Lobby - Setup Guide

## Prerequisites
Node.js is **NOT installed** on this system. You need to install it first.

### Step 1: Install Node.js
1. Download from: https://nodejs.org/ (LTS version recommended)
2. Run the installer and complete the setup
3. Restart your terminal or PowerShell

### Step 2: Install Dependencies
```bash
cd e:\WGS-ENGINE\lobby
npm install
```

### Step 3: Run the Server
```bash
npm start
```

The server will start on `http://localhost:3000`

## Testing the Authentication System

Once the server is running, you can test the `/user_in` endpoint.

### Making a Test Request:

**With cURL (Linux/macOS/Git Bash):**
```bash
curl -X POST http://localhost:3000/user_in \
  -H "Content-Type: application/json" \
  -d '{
    "username": "TestPlayer123",
    "password": "SecurePassword456"
  }'
```

**With PowerShell:**
```powershell
$body = @{
    username = "TestPlayer123"
    password = "SecurePassword456"
} | ConvertTo-Json

Invoke-WebRequest -Uri "http://localhost:3000/user_in" `
  -Method POST `
  -Headers @{"Content-Type"="application/json"} `
  -Body $body
```

### Expected Response (First Time - New User Registration):

```json
{
  "success": true,
  "message": "User registered successfully",
  "userId": 1,
  "username": "TestPlayer123",
  "isNewUser": true,
  "accessToken": "MTo2NDg0NTA0MTQ4MjU=",
  "lobbyUrl": "/lobby?token=MTo2NDg0NTA0MTQ4MjU=&userId=1&username=TestPlayer123"
}
```

### Expected Response (Second Time - Existing User Login):

```json
{
  "success": true,
  "message": "Login successful",
  "userId": 1,
  "username": "TestPlayer123",
  "isNewUser": false,
  "accessToken": "MTo2NDg0NTA0MTQ4MjU=",
  "lobbyUrl": "/lobby?token=MTo2NDg0NTA0MTQ4MjU=&userId=1&username=TestPlayer123"
}
```

### Expected Response (Wrong Password):

```json
{
  "success": false,
  "message": "Invalid password"
}
```

---

## What Happens After Login:

1. **User receives**: `lobbyUrl` with access tokens
2. **User redirected to**: `/lobby?token=...&userId=...&username=...`
3. **In Lobby**:
   - View player statistics (total games, wins, win rate)
   - See recent game history
   - Start new games with selectable duration
   - See all their past placements (wins/losses)

---

## Database Storage

The system uses SQLite with two tables:

### `users` table:
- id (auto-increment)
- username (unique)
- password_hash (bcrypt hashed)
- created_at (registration timestamp)
- last_login (latest login time)
- total_games (count)
- total_wins (count)

### `game_history` table:
- id (auto-increment)
- user_id (foreign key)
- game_id (unique game identifier)
- placement (player's final rank)
- final_position (WIN or Place #X)
- created_at (game end timestamp)

---

## Key Features Implemented

✅ **User Registration**: Auto-register new users with hashed passwords  
✅ **User Login**: Validate credentials against database  
✅ **Password Security**: bcryptjs with 10 salt rounds  
✅ **Session Token**: Secure access token generation  
✅ **Lobby Access**: Authenticated users granted lobby URL  
✅ **Player Stats**: Total games, wins, win rate  
✅ **Game History**: Track all games with placement data  
✅ **Internal Database**: SQLite for persistent storage
