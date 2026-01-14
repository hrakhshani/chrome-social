# File Index - LinkedIn Feed Categorizer

Complete listing of all project files with descriptions.

## Project Root

| File | Type | Lines | Description |
|------|------|-------|-------------|
| README.md | Documentation | 580 | Main project documentation, setup instructions, API reference |
| TESTING.md | Documentation | 680 | Comprehensive testing guide with 24+ test cases |
| DESIGN_DECISIONS.md | Documentation | 650 | Architecture rationale and design choices |
| SETUP_CHECKLIST.md | Documentation | 340 | Step-by-step setup verification checklist |
| PROJECT_SUMMARY.md | Documentation | 400 | High-level project overview and status |
| ARCHITECTURE.md | Documentation | 600 | System architecture diagrams and data flows |
| FILE_INDEX.md | Documentation | 100 | This file - complete file listing |
| setup.sh | Script | 80 | Automated setup for macOS/Linux |
| setup.bat | Script | 70 | Automated setup for Windows |

## Extension Directory (`extension/`)

### Core Files

| File | Type | Lines | Description |
|------|------|-------|-------------|
| manifest.json | Config | 35 | Chrome extension manifest (V3) |
| content.js | JavaScript | 325 | Main content script - DOM detection, classification, badges |
| content.css | CSS | 60 | Badge styling with color-coded gradients |
| options.html | HTML | 110 | Category management interface |
| options.js | JavaScript | 280 | Options page logic - CRUD for categories |
| options.css | CSS | 350 | Options page styling |
| popup.html | HTML | 50 | Extension popup UI |
| popup.js | JavaScript | 35 | Popup logic and status check |
| ICONS_README.md | Documentation | 200 | Guide for creating extension icons |

### Icon Placeholders

| File | Type | Description |
|------|------|-------------|
| icon16.png.txt | Note | Instructions for creating 16x16 icon |
| icon48.png.txt | Note | Instructions for creating 48x48 icon |
| icon128.png.txt | Note | Instructions for creating 128x128 icon |

**⚠️ Note**: Icon PNG files need to be created before extension can be loaded. See [extension/ICONS_README.md](extension/ICONS_README.md) for instructions.

## Server Directory (`server/`)

### Core Files

| File | Type | Lines | Description |
|------|------|-------|-------------|
| app.py | Python | 260 | Flask application - REST API endpoints |
| models.py | Python | 150 | SQLAlchemy models and database logic |
| embeddings.py | Python | 165 | SentenceTransformers classification engine |
| requirements.txt | Config | 7 | Python dependencies |
| README.md | Documentation | 600 | Server-specific documentation and API reference |

### Templates Directory (`server/templates/`)

| File | Type | Lines | Description |
|------|------|-------|-------------|
| saved_posts.html | HTML/Jinja2 | 240 | Web UI for viewing saved posts |

### Runtime Files (Created at Runtime)

| File | Type | Description |
|------|------|-------------|
| linkedin_categorizer.db | SQLite | Database file (created on first run) |
| server.log | Log | Server log file (created on first run) |

## Directory Structure

```
chrom-ext-2/
├── extension/                      # Chrome Extension (9 files)
│   ├── manifest.json               # Extension configuration
│   ├── content.js                  # Main content script
│   ├── content.css                 # Badge styles
│   ├── options.html                # Settings page
│   ├── options.js                  # Settings logic
│   ├── options.css                 # Settings styles
│   ├── popup.html                  # Extension popup
│   ├── popup.js                    # Popup logic
│   ├── ICONS_README.md             # Icon creation guide
│   └── icon*.png.txt               # Icon placeholders (3 files)
│
├── server/                         # Flask Server (5 files + 1 template)
│   ├── app.py                      # Main Flask app
│   ├── models.py                   # Database models
│   ├── embeddings.py               # ML classification
│   ├── requirements.txt            # Dependencies
│   ├── README.md                   # Server docs
│   └── templates/
│       └── saved_posts.html        # Web UI template
│
├── README.md                       # Main documentation
├── TESTING.md                      # Testing guide
├── DESIGN_DECISIONS.md             # Architecture docs
├── SETUP_CHECKLIST.md              # Setup verification
├── PROJECT_SUMMARY.md              # Project overview
├── ARCHITECTURE.md                 # System diagrams
├── FILE_INDEX.md                   # This file
├── setup.sh                        # macOS/Linux setup
└── setup.bat                       # Windows setup
```

## File Statistics

### Code Files

| Category | Files | Total Lines |
|----------|-------|-------------|
| JavaScript | 3 | 640 |
| Python | 3 | 575 |
| HTML | 4 | 400 |
| CSS | 2 | 410 |
| **Total Code** | **12** | **2,025** |

### Documentation Files

| Category | Files | Total Lines |
|----------|-------|-------------|
| Markdown | 8 | 3,440 |
| README files | 3 | 1,780 |
| **Total Docs** | **11** | **5,220** |

### Configuration Files

| Category | Files |
|----------|-------|
| JSON | 1 |
| TXT | 1 |
| Scripts | 2 |
| **Total Config** | **4** |

### Grand Total

- **Total Files**: 27 (excluding runtime files)
- **Total Lines**: ~7,245
- **Code**: 2,025 lines
- **Documentation**: 5,220 lines
- **Documentation Ratio**: 72% (comprehensive documentation)

## File Dependencies

### Extension Dependencies

```
manifest.json
├── content.js          (requires content.css)
├── options.html        (requires options.js, options.css)
└── popup.html          (requires popup.js)

content.js
├── chrome.storage API
└── REST API (server)

options.js
└── chrome.storage API

popup.js
├── chrome.storage API
└── chrome.runtime API
```

### Server Dependencies

```
app.py
├── Flask
├── flask-cors
├── models.py
├── embeddings.py
└── templates/saved_posts.html

embeddings.py
├── sentence-transformers
├── torch
├── numpy
└── scikit-learn

models.py
└── sqlalchemy
```

## Key Files for Different Tasks

### Getting Started
1. Start here: [README.md](README.md)
2. Follow: [SETUP_CHECKLIST.md](SETUP_CHECKLIST.md)
3. Run: `setup.sh` or `setup.bat`

### Understanding the System
1. Architecture: [ARCHITECTURE.md](ARCHITECTURE.md)
2. Design rationale: [DESIGN_DECISIONS.md](DESIGN_DECISIONS.md)
3. Project overview: [PROJECT_SUMMARY.md](PROJECT_SUMMARY.md)

### Testing
1. Testing guide: [TESTING.md](TESTING.md)
2. Server API: [server/README.md](server/README.md)

### Development

**Working on Extension**:
- Entry point: `extension/manifest.json`
- Main logic: `extension/content.js`
- Styling: `extension/content.css`
- Settings: `extension/options.js`

**Working on Server**:
- Entry point: `server/app.py`
- Classification: `server/embeddings.py`
- Database: `server/models.py`
- UI: `server/templates/saved_posts.html`

### Configuration

**Extension Settings**:
- Manifest: `extension/manifest.json`
- Default categories: `extension/options.js` (line 3-26)

**Server Settings**:
- Dependencies: `server/requirements.txt`
- Port: `server/app.py` (line 245)
- Model: `server/embeddings.py` (line 18)
- Threshold: `server/embeddings.py` (line 19)
- Ring buffer size: `server/models.py` (line 88)

## Missing Files (Intentional)

The following files are **not included** but will be **created automatically**:

### Runtime-Generated Files
- `server/linkedin_categorizer.db` - Created on first server run
- `server/server.log` - Created on first server run
- `server/venv/` - Created during setup
- `server/__pycache__/` - Created by Python

### User-Created Files (Required)
- `extension/icon16.png` - Must be created before loading extension
- `extension/icon48.png` - Must be created before loading extension
- `extension/icon128.png` - Must be created before loading extension

See [extension/ICONS_README.md](extension/ICONS_README.md) for icon creation instructions.

## File Modification Guidelines

### Safe to Modify
✅ `extension/content.css` - Badge styling
✅ `extension/options.css` - Options page styling
✅ `server/templates/saved_posts.html` - Web UI appearance
✅ `server/app.py` - Add new endpoints
✅ `server/embeddings.py` - Change model or threshold

### Modify with Caution
⚠️ `extension/content.js` - Complex logic, test thoroughly
⚠️ `extension/options.js` - Storage logic is sensitive
⚠️ `server/models.py` - Database schema changes need migration
⚠️ `extension/manifest.json` - May break extension

### Do Not Modify (Unless You Know What You're Doing)
❌ `setup.sh` / `setup.bat` - Automated setup logic
❌ Documentation files - Keep as reference

## Version Control Recommendations

### Include in Git
✅ All code files (.js, .py, .html, .css)
✅ All documentation (.md)
✅ Configuration files (.json, .txt)
✅ Setup scripts (.sh, .bat)

### Exclude from Git (.gitignore)
❌ `server/venv/` - Virtual environment
❌ `server/__pycache__/` - Python cache
❌ `server/*.db` - Database files (user data)
❌ `server/*.log` - Log files
❌ `.DS_Store` - macOS metadata
❌ `node_modules/` - If using npm in future

## Quick Reference

**Total Project Size** (excluding venv and model):
- Source code: ~2,000 lines
- Documentation: ~5,200 lines
- Disk space: ~100 KB (code + docs only)

**After Setup** (including dependencies):
- Disk space: ~1.5 GB (includes PyTorch, model)
- Virtual environment: ~1.2 GB
- Model: ~80 MB

## File Checksums (Future)

For production releases, consider adding SHA-256 checksums to verify file integrity.

---

**Last Updated**: January 2025
**Project Version**: 1.0.0
**Total Files**: 27 source files + runtime files
