@echo off
REM Setup script for LinkedIn Feed Categorizer (Windows)
REM Automates server setup and verification

echo ==========================================
echo LinkedIn Feed Categorizer - Setup Script
echo ==========================================
echo.

REM Check Python version
echo Checking Python version...
python --version >nul 2>&1
if %errorlevel% neq 0 (
    echo [ERROR] Python not found. Please install Python 3.10 or higher.
    exit /b 1
)

for /f "tokens=2" %%i in ('python --version 2^>^&1') do set PYTHON_VERSION=%%i
echo [OK] Python %PYTHON_VERSION% detected
echo.

REM Navigate to server directory
echo Setting up server...
cd server

REM Create virtual environment
if not exist "venv\" (
    echo Creating virtual environment...
    python -m venv venv
    echo [OK] Virtual environment created
) else (
    echo Virtual environment already exists
)

REM Activate virtual environment
echo Activating virtual environment...
call venv\Scripts\activate.bat

REM Upgrade pip
echo Upgrading pip...
python -m pip install --upgrade pip -q

REM Install dependencies
echo.
echo Installing dependencies (this may take 5-10 minutes)...
pip install -r requirements.txt

echo [OK] Dependencies installed

REM Test import
echo.
echo Testing installation...
python -c "from flask import Flask; from sentence_transformers import SentenceTransformer; print('All imports successful')"

echo [OK] Installation verified

REM Download model
echo.
echo Downloading embeddings model (this may take a few minutes)...
python -c "from sentence_transformers import SentenceTransformer; print('Loading model...'); model = SentenceTransformer('all-MiniLM-L6-v2'); print('Model loaded successfully')"

echo [OK] Model downloaded

REM Return to root directory
cd ..

echo.
echo ==========================================
echo [OK] Server setup complete!
echo ==========================================
echo.
echo Next steps:
echo 1. Start the server:
echo    cd server
echo    venv\Scripts\activate
echo    python app.py
echo.
echo 2. Load extension in Chrome:
echo    - Open chrome://extensions/
echo    - Enable 'Developer mode'
echo    - Click 'Load unpacked'
echo    - Select the 'extension' folder
echo.
echo 3. Visit https://www.linkedin.com/feed/
echo.
echo See SETUP_CHECKLIST.md for detailed verification steps.
echo.
pause
