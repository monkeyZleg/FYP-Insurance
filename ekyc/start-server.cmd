@echo off
REM Starts the eKYC service (UI + API) on http://127.0.0.1:8000
cd /d "%~dp0"

set PY=C:\Users\leong\.dsh\dsh-runtimes\dsh-primary-runtime\dependencies\python\python.exe
if not exist "%PY%" set PY=python

start "" http://127.0.0.1:8000
"%PY%" server.py
pause
