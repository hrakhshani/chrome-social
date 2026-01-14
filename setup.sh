#!/bin/bash
# Setup script for LinkedIn Feed Categorizer
# Automates server setup and verification

set -e  # Exit on error

echo "=========================================="
echo "LinkedIn Feed Categorizer - Setup Script"
echo "=========================================="
echo ""

# Colors for output
GREEN='\033[0;32m'
RED='\033[0;31m'
YELLOW='\033[1;33m'
NC='\033[0m' # No Color

# Check Python version
echo "Checking Python version..."
if command -v python3 &> /dev/null; then
    PYTHON_VERSION=$(python3 --version | cut -d' ' -f2 | cut -d'.' -f1,2)
    REQUIRED_VERSION="3.10"

    if [ "$(printf '%s\n' "$REQUIRED_VERSION" "$PYTHON_VERSION" | sort -V | head -n1)" = "$REQUIRED_VERSION" ]; then
        echo -e "${GREEN}✓ Python $PYTHON_VERSION detected${NC}"
    else
        echo -e "${RED}✗ Python 3.10+ required (found $PYTHON_VERSION)${NC}"
        exit 1
    fi
else
    echo -e "${RED}✗ Python 3 not found${NC}"
    exit 1
fi

# Navigate to server directory
echo ""
echo "Setting up server..."
cd server

# Create virtual environment
if [ ! -d "venv" ]; then
    echo "Creating virtual environment..."
    python3 -m venv venv
    echo -e "${GREEN}✓ Virtual environment created${NC}"
else
    echo -e "${YELLOW}Virtual environment already exists${NC}"
fi

# Activate virtual environment
echo "Activating virtual environment..."
source venv/bin/activate

# Upgrade pip
echo "Upgrading pip..."
pip install --upgrade pip -q

# Install dependencies
echo ""
echo "Installing dependencies (this may take 5-10 minutes)..."
pip install -r requirements.txt

echo -e "${GREEN}✓ Dependencies installed${NC}"

# Test import
echo ""
echo "Testing installation..."
python3 -c "
from flask import Flask
from sentence_transformers import SentenceTransformer
print('All imports successful')
"

echo -e "${GREEN}✓ Installation verified${NC}"

# Download model
echo ""
echo "Downloading embeddings model (this may take a few minutes)..."
python3 -c "
from sentence_transformers import SentenceTransformer
print('Loading model...')
model = SentenceTransformer('all-MiniLM-L6-v2')
print('Model loaded successfully')
"

echo -e "${GREEN}✓ Model downloaded${NC}"

# Return to root directory
cd ..

echo ""
echo "=========================================="
echo -e "${GREEN}✓ Server setup complete!${NC}"
echo "=========================================="
echo ""
echo "Next steps:"
echo "1. Start the server:"
echo "   cd server"
echo "   source venv/bin/activate"
echo "   python app.py"
echo ""
echo "2. Load extension in Chrome:"
echo "   - Open chrome://extensions/"
echo "   - Enable 'Developer mode'"
echo "   - Click 'Load unpacked'"
echo "   - Select the 'extension' folder"
echo ""
echo "3. Visit https://www.linkedin.com/feed/"
echo ""
echo "See SETUP_CHECKLIST.md for detailed verification steps."
echo ""
