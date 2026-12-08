
@echo off
cd /d "%~dp0"

if not exist "backups\database" mkdir "backups\database"

echo. >> "backups\database\backup.log"
echo [%date% %time%] Starting backup >> "backups\database\backup.log"

call npm run db:backup:daily >> "backups\database\backup.log" 2>&1

set "RESULT=%ERRORLEVEL%"

echo [%date% %time%] Exit code: %RESULT% >> "backups\database\backup.log"

exit /b %RESULT%
