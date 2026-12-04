@echo off
REM Starts the eKYC API on http://127.0.0.1:8000 (called by the Express backend)
cd /d "%~dp0"

set PY=C:\Users\leong\.dsh\dsh-runtimes\dsh-primary-runtime\dependencies\python\python.exe
if not exist "%PY%" set PY=python

"%PY%" server.py
pause
