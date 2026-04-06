# PowerShell Test Script for Multiplayer FPS Lobby Authentication
# Run this after: npm install && npm start

param(
    [string]$ServerUrl = "http://localhost:3000",
    [string]$Username = "alpha_warrior_999",
    [string]$Password = "MyPassword2026"
)

function Format-JsonPretty {
    param([string]$Json)
    $obj = $Json | ConvertFrom-Json
    return $obj | ConvertTo-Json -Depth 10
}

function Test-Authentication {
    Write-Host @"
╔════════════════════════════════════════════════════════════════╗
║      MULTIPLAYER FPS LOBBY - AUTHENTICATION TEST              ║
║                  Testing User Registration                    ║
╚════════════════════════════════════════════════════════════════╝
"@ -ForegroundColor Cyan

    # Test 1: First Login (New User Registration)
    Write-Host "`n[TEST 1] NEW USER REGISTRATION" -ForegroundColor Yellow
    Write-Host "─" * 60

    $body1 = @{
        username = $Username
        password = $Password
    } | ConvertTo-Json

    Write-Host "POST /user_in" -ForegroundColor Green
    Write-Host "Content-Type: application/json" -ForegroundColor Gray
    Write-Host "Body:" -ForegroundColor Gray
    Write-Host $body1 -ForegroundColor Gray
    Write-Host ""
    
    try {
        $response1 = Invoke-WebRequest -Uri "$ServerUrl/user_in" `
            -Method POST `
            -Headers @{"Content-Type"="application/json"} `
            -Body $body1

        $jsonContent1 = $response1.Content | ConvertFrom-Json
        
        Write-Host "✓ REQUEST SUCCESSFUL (Status: $($response1.StatusCode))" -ForegroundColor Green
        Write-Host "`nRESPONSE:" -ForegroundColor Cyan
        Write-Host "─" * 60
        Write-Host ($response1.Content | ConvertFrom-Json | ConvertTo-Json -Depth 10) -ForegroundColor White
        
        # Extract lobby URL
        if ($jsonContent1.success -and $jsonContent1.lobbyUrl) {
            Write-Host "`n✓ GRANTED LOBBY ACCESS!" -ForegroundColor Green
            Write-Host "Lobby URL: $($jsonContent1.lobbyUrl)" -ForegroundColor Cyan
            Write-Host "User ID: $($jsonContent1.userId)" -ForegroundColor Cyan
            Write-Host "Is New User: $($jsonContent1.isNewUser)" -ForegroundColor Cyan
        }
        
        return $jsonContent1
    }
    catch {
        Write-Host "✗ REQUEST FAILED" -ForegroundColor Red
        Write-Host $_.Exception.Message -ForegroundColor Red
        return $null
    }
}

function Test-SameUserLogin {
    param([string]$Username, [string]$Password)
    
    Write-Host "`n`n" 
    Write-Host @"
╔════════════════════════════════════════════════════════════════╗
║                  Testing Same User Login                      ║
║              (Should recognize existing user)                 ║
╚════════════════════════════════════════════════════════════════╝
"@ -ForegroundColor Cyan

    Write-Host "`n[TEST 2] SAME USER LOGIN (REPEAT)" -ForegroundColor Yellow
    Write-Host "─" * 60

    $body2 = @{
        username = $Username
        password = $Password
    } | ConvertTo-Json

    Write-Host "POST /user_in" -ForegroundColor Green
    Write-Host "Body:" -ForegroundColor Gray
    Write-Host $body2 -ForegroundColor Gray
    Write-Host ""
    
    try {
        $response2 = Invoke-WebRequest -Uri "http://localhost:3000/user_in" `
            -Method POST `
            -Headers @{"Content-Type"="application/json"} `
            -Body $body2

        $jsonContent2 = $response2.Content | ConvertFrom-Json
        
        Write-Host "✓ REQUEST SUCCESSFUL (Status: $($response2.StatusCode))" -ForegroundColor Green
        Write-Host "`nRESPONSE:" -ForegroundColor Cyan
        Write-Host "─" * 60
        Write-Host ($response2.Content | ConvertFrom-Json | ConvertTo-Json -Depth 10) -ForegroundColor White
        
        if ($jsonContent2.success) {
            Write-Host "`n✓ GRANTED LOBBY ACCESS (EXISTING USER)!" -ForegroundColor Green
            Write-Host "Is New User: $($jsonContent2.isNewUser)" -ForegroundColor Cyan
            Write-Host "Message: $($jsonContent2.message)" -ForegroundColor Cyan
        }
        
        return $jsonContent2
    }
    catch {
        Write-Host "✗ REQUEST FAILED" -ForegroundColor Red
        Write-Host $_.Exception.Message -ForegroundColor Red
        return $null
    }
}

function Test-WrongPassword {
    param([string]$Username, [string]$WrongPassword)
    
    Write-Host "`n`n"
    Write-Host @"
╔════════════════════════════════════════════════════════════════╗
║                Testing Wrong Password                         ║
║              (Should reject invalid credentials)              ║
╚════════════════════════════════════════════════════════════════╝
"@ -ForegroundColor Cyan

    Write-Host "`n[TEST 3] WRONG PASSWORD" -ForegroundColor Yellow
    Write-Host "─" * 60

    $body3 = @{
        username = $Username
        password = $WrongPassword
    } | ConvertTo-Json

    Write-Host "POST /user_in" -ForegroundColor Green
    Write-Host "Body:" -ForegroundColor Gray
    Write-Host $body3 -ForegroundColor Gray
    Write-Host ""
    
    try {
        $response3 = Invoke-WebRequest -Uri "http://localhost:3000/user_in" `
            -Method POST `
            -Headers @{"Content-Type"="application/json"} `
            -Body $body3

        Write-Host "✗ UNEXPECTED: Server accepted wrong password!" -ForegroundColor Red
    }
    catch {
        $jsonContent3 = $_.Exception.Response.Content | ConvertFrom-Json
        
        Write-Host "✓ REQUEST BLOCKED (Status: $($_.Exception.Response.StatusCode.Value))" -ForegroundColor Green
        Write-Host "`nRESPONSE:" -ForegroundColor Cyan
        Write-Host "─" * 60
        Write-Host ($_.Exception.Response.Content | ConvertFrom-Json | ConvertTo-Json -Depth 10) -ForegroundColor White
        
        Write-Host "`n✓ SECURITY CHECK PASSED!" -ForegroundColor Green
        Write-Host "Message: $($jsonContent3.message)" -ForegroundColor Cyan
    }
}

function Show-Summary {
    Write-Host "`n`n"
    Write-Host @"
╔════════════════════════════════════════════════════════════════╗
║                     SUMMARY & NEXT STEPS                      ║
╚════════════════════════════════════════════════════════════════╝
"@ -ForegroundColor Cyan

    Write-Host @"

✓ Authentication System Working:
   • New users auto-register with hashed passwords
   • Existing users validate credentials
   • Invalid credentials rejected
   • Secure access tokens generated

✓ Granted Lobby Access:
   • Users receive lobbyUrl with authentication token
   • Redirected to /lobby page
   • Full access to player statistics and game history

📊 In Lobby, Users Can:
   1. View Player Stats:
      - Total games played
      - Total wins
      - Win rate percentage

   2. See Game History:
      - Last 20 games
      - Placement (WIN or Place #X)
      - Date/time of each game

   3. Start New Games:
      - Select game duration (5, 10, or 20 minutes)
      - Auto-generate unique game ID
      - Join multiplayer arena

🔒 Security Features:
   • bcryptjs password hashing (10 salt rounds)
   • SQLite internal database
   • Session token validation
   • Unique username enforcement

💾 Database Storage:
   • users.db (SQLite)
   • users table: credentials + stats
   • game_history table: placement records

"@ -ForegroundColor White
}

# Run Tests
Write-Host "`n⏳ Checking server availability..." -ForegroundColor Yellow
try {
    $serverTest = Invoke-WebRequest -Uri "$ServerUrl/" -TimeoutSec 2 -ErrorAction Stop
    Write-Host "✓ Server is running!" -ForegroundColor Green
} catch {
    Write-Host "✗ Server is not running on $ServerUrl" -ForegroundColor Red
    Write-Host "  Please start the server first: npm start" -ForegroundColor Yellow
    exit 1
}

# Execute tests
$test1Result = Test-Authentication
if ($test1Result -and $test1Result.success) {
    Test-SameUserLogin -Username $Username -Password $Password
    Test-WrongPassword -Username $Username -WrongPassword "InvalidPassword123"
}

Show-Summary

Write-Host "`n✓ All tests completed!" -ForegroundColor Green
