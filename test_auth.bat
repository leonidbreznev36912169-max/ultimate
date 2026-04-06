@echo off
REM Test script for Multiplayer FPS Lobby Authentication
REM Run this after: npm install and npm start

ECHO ============================================================
ECHO Testing: Random User Registration (First Time)
ECHO ============================================================

REM Test Request 1: New User Registration
REM Username: alpha_warrior_999
REM Password: MyPassword2026

ECHO.
ECHO Request:
ECHO POST /user_in HTTP/1.1
ECHO Host: localhost:3000
ECHO Content-Type: application/json
ECHO Content-Length: 60
ECHO.
ECHO {"username":"alpha_warrior_999","password":"MyPassword2026"}
ECHO.

REM PowerShell command to run the test
PowerShell -Command ^
"$body = @{username='alpha_warrior_999'; password='MyPassword2026'} | ConvertTo-Json; ^
Invoke-WebRequest -Uri 'http://localhost:3000/user_in' -Method POST -Headers @{'Content-Type'='application/json'} -Body $body | Select-Object -ExpandProperty Content | ConvertFrom-Json | ConvertTo-Json -Depth 10"

ECHO.
ECHO ============================================================
ECHO Expected Response (First Time - NEW USER):
ECHO ============================================================

ECHO {
ECHO   "success": true,
ECHO   "message": "User registered successfully",
ECHO   "userId": 1,
ECHO   "username": "alpha_warrior_999",
ECHO   "isNewUser": true,
ECHO   "accessToken": "MTo1ZTA3M...",
ECHO   "lobbyUrl": "/lobby?token=MTo1ZTA3M...&userId=1&username=alpha_warrior_999"
ECHO }

ECHO.
ECHO ============================================================
ECHO Testing: Same User Login (Second Time)
ECHO ============================================================

ECHO.
ECHO Request:
ECHO POST /user_in HTTP/1.1
ECHO Host: localhost:3000
ECHO Content-Type: application/json
ECHO.
ECHO {"username":"alpha_warrior_999","password":"MyPassword2026"}
ECHO.

REM Second test with same credentials
PowerShell -Command ^
"$body = @{username='alpha_warrior_999'; password='MyPassword2026'} | ConvertTo-Json; ^
Invoke-WebRequest -Uri 'http://localhost:3000/user_in' -Method POST -Headers @{'Content-Type'='application/json'} -Body $body | Select-Object -ExpandProperty Content | ConvertFrom-Json | ConvertTo-Json -Depth 10"

ECHO.
ECHO ============================================================
ECHO Expected Response (Second Time - EXISTING USER):
ECHO ============================================================

ECHO {
ECHO   "success": true,
ECHO   "message": "Login successful",
ECHO   "userId": 1,
ECHO   "username": "alpha_warrior_999",
ECHO   "isNewUser": false,
ECHO   "accessToken": "MTo1ZTA3M...",
ECHO   "lobbyUrl": "/lobby?token=MTo1ZTA3M...&userId=1&username=alpha_warrior_999"
ECHO }

ECHO.
ECHO ============================================================
ECHO Testing: Wrong Password
ECHO ============================================================

ECHO.
ECHO Request:
ECHO POST /user_in HTTP/1.1
ECHO Host: localhost:3000
ECHO Content-Type: application/json
ECHO.
ECHO {"username":"alpha_warrior_999","password":"WrongPassword"}
ECHO.

PowerShell -Command ^
"$body = @{username='alpha_warrior_999'; password='WrongPassword'} | ConvertTo-Json; ^
try { Invoke-WebRequest -Uri 'http://localhost:3000/user_in' -Method POST -Headers @{'Content-Type'='application/json'} -Body $body } catch { $_.Exception.Response | Select-Object -ExpandProperty Content }"

ECHO.
ECHO ============================================================
ECHO Expected Response (WRONG PASSWORD - ERROR):
ECHO ============================================================

ECHO {
ECHO   "success": false,
ECHO   "message": "Invalid password"
ECHO }

ECHO.
ECHO ============================================================
ECHO Next Steps:
ECHO ============================================================
ECHO.
ECHO 1. User gets accessToken and lobbyUrl ✓
ECHO 2. User redirected to /lobby page ✓
ECHO 3. In Lobby, user can:
ECHO    - View their stats (total_games, total_wins, win_rate)
ECHO    - See game history (last 20 games)
ECHO    - Start new games
ECHO    - Select game duration (5/10/20 minutes)
ECHO.
ECHO ============================================================
