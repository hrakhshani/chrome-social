# Quick Start Guide - LinkedIn Feed Categorizer

Get up and running in 15 minutes! 🚀

## Prerequisites Checklist

Before you begin, make sure you have:

- ✅ Python 3.10 or higher (`python3 --version`)
- ✅ Google Chrome 88+ (`chrome://version`)
- ✅ 2GB+ available RAM
- ✅ 500MB+ free disk space
- ✅ Internet connection (for initial setup)

## Step 1: Server Setup (5 minutes)

### Option A: Automated Setup (Recommended)

**macOS/Linux:**
```bash
./setup.sh
```

**Windows:**
```bash
setup.bat
```

The script will:
1. Create virtual environment
2. Install dependencies (~5 minutes)
3. Download AI model (~80MB)
4. Verify installation

### Option B: Manual Setup

```bash
# Navigate to server directory
cd server

# Create and activate virtual environment
python3 -m venv venv
source venv/bin/activate  # Windows: venv\Scripts\activate

# Install dependencies
pip install -r requirements.txt

# Start server
python app.py
```

**✅ Success**: You should see:
```
Loading embeddings model: all-MiniLM-L6-v2
Model loaded successfully
 * Running on http://127.0.0.1:5000
```

**Keep this terminal window open!**

## Step 2: Verify Server (1 minute)

Open a new terminal and test:

```bash
curl http://127.0.0.1:5000/api/health
```

**Expected response:**
```json
{
  "status": "healthy",
  "service": "LinkedIn Feed Categorizer",
  "classifier_loaded": true
}
```

✅ If you see this, server is ready!

## Step 3: Create Extension Icons (2 minutes)

**Quick solution**: Download any PNG image and create 3 copies:

```bash
cd extension

# Option 1: Use ImageMagick (if installed)
convert -size 16x16 xc:'#667eea' icon16.png
convert -size 48x48 xc:'#667eea' icon48.png
convert -size 128x128 xc:'#667eea' icon128.png

# Option 2: Copy any PNG file
# (Download any image from google images as "test.png")
cp test.png icon16.png
cp test.png icon48.png
cp test.png icon128.png
```

**Or**: Visit https://www.favicon-generator.org/ and download icons.

See [extension/ICONS_README.md](extension/ICONS_README.md) for more options.

## Step 4: Load Extension in Chrome (2 minutes)

1. Open Chrome and go to: `chrome://extensions/`
2. Toggle **"Developer mode"** ON (top-right corner)
3. Click **"Load unpacked"** button
4. Navigate to and select the `extension` folder
5. Extension should appear with icon in toolbar

**✅ Success**: Extension appears in list, no errors shown.

## Step 5: Configure Categories (2 minutes)

1. Right-click extension icon → **Options**
   (or click extension icon → "⚙️ Manage Categories")

2. Review default categories:
   - Job Posting
   - Thought Leadership
   - Company News
   - Personal Achievement

3. Click **"Test Server Connection"**
   - Should show: "✓ Connected (healthy)"

4. Verify **"Enable categorization on LinkedIn"** is ON (blue toggle)

5. Click **"Save All Changes"**

**✅ Success**: Connection successful, settings saved.

## Step 6: Test on LinkedIn (3 minutes)

1. Open new tab: https://www.linkedin.com/feed/
2. Log in if needed
3. Wait for feed to load (2-3 seconds)
4. Look at posts - you should see **colored badges** in bottom-right corners!

**Badge examples:**
- 🟣 Purple = Job Posting
- 🔴 Pink = Thought Leadership
- 🔵 Blue = Company News
- 🟢 Green = Personal Achievement

5. **Hover over a badge** - tooltip shows confidence percentage

6. **Scroll down** - new posts get badges automatically

**✅ Success**: Badges appear on posts within 2-3 seconds of scrolling.

## Step 7: View Saved Posts (1 minute)

1. Click extension icon → **"📊 View Saved Posts"**
   (or open: http://127.0.0.1:5000/ui/saved-posts)

2. You should see posts you just viewed on LinkedIn

3. Try the category filter dropdown

4. Click **"View on LinkedIn"** to open original post

**✅ Success**: Saved posts appear in web interface.

## Troubleshooting

### Badges Not Appearing?

**Check Console** (F12 → Console tab):
```
[LinkedIn Categorizer] Initializing...
[LinkedIn Categorizer] Found X posts
```

If you see errors:

1. **"Server offline"** → Restart server: `python app.py`
2. **No logs at all** → Extension not loaded or disabled
3. **"Error classifying"** → Check server terminal for errors

**Quick Fix**:
- Go to extension Options → Save changes (resets cache)
- Refresh LinkedIn page

### Server Won't Start?

**Error**: "ModuleNotFoundError: No module named 'flask'"

**Solution**:
```bash
cd server
source venv/bin/activate  # Activate virtual environment!
pip install -r requirements.txt
python app.py
```

### Extension Won't Load?

**Error**: "Required icon files not found"

**Solution**: Create icon files (see Step 3 above)

### Wrong Categories?

**Solution**:
- Open Options page
- Edit category descriptions to be more specific
- Add more example keywords
- Save and refresh LinkedIn

## What's Next?

### Customize Categories

1. Open Options page
2. Click "+ Add Category"
3. Fill in:
   - **Name**: Short name (e.g., "Sales Posts")
   - **Description**: What belongs in this category
   - **Examples**: Keywords commonly found

4. Click "Save Category" then "Save All Changes"
5. Refresh LinkedIn - new category will be used!

### Test Classification Quality

Visit different LinkedIn posts and observe:
- Job postings → Should be "Job Posting"
- Opinion pieces → "Thought Leadership"
- Product launches → "Company News"
- Promotions/awards → "Personal Achievement"

If wrong, improve category descriptions!

## Common Usage Patterns

### Daily Use

1. Start server once (leave running)
2. Browse LinkedIn normally
3. Badges appear automatically
4. Check saved posts periodically

### Stopping and Restarting

**Stop server**: Ctrl+C in server terminal

**Restart server**:
```bash
cd server
source venv/bin/activate
python app.py
```

**Disable extension**: Toggle off in Options page

### Updating Categories

1. Open Options → Edit categories
2. Save changes
3. Extension auto-refreshes on LinkedIn

## Performance Tips

✅ **Keep server running** - Don't restart frequently
✅ **Use descriptive category names** - Helps classification
✅ **Add example keywords** - Improves accuracy
✅ **Check confidence scores** - Hover badges to see quality

## Getting Help

### Documentation

- 📖 [README.md](README.md) - Full documentation
- 🧪 [TESTING.md](TESTING.md) - Detailed testing guide
- 🏗️ [ARCHITECTURE.md](ARCHITECTURE.md) - How it works
- ✅ [SETUP_CHECKLIST.md](SETUP_CHECKLIST.md) - Detailed setup

### Debugging

1. **Check server logs**: `cat server/server.log`
2. **Check browser console**: F12 → Console tab
3. **Test server**: `curl http://127.0.0.1:5000/api/health`
4. **Check extension**: chrome://extensions/ → Details → Errors

### Support

- Review troubleshooting in [README.md](README.md#troubleshooting)
- Check [TESTING.md](TESTING.md) for test procedures
- Open GitHub issue with logs and screenshots

## Success Checklist

You're all set if:

- ✅ Server running without errors
- ✅ Extension loaded in Chrome
- ✅ Badges appear on LinkedIn posts
- ✅ Badges show tooltips on hover
- ✅ Saved posts appear in web UI
- ✅ Can add/edit categories in Options

## Quick Command Reference

**Start server:**
```bash
cd server
source venv/bin/activate
python app.py
```

**Test server:**
```bash
curl http://127.0.0.1:5000/api/health
```

**View logs:**
```bash
tail -f server/server.log
```

**Open extensions:**
```
chrome://extensions/
```

**Open saved posts:**
```
http://127.0.0.1:5000/ui/saved-posts
```

## Time Estimate

- ⏱️ **Total setup time**: 15 minutes
  - Server setup: 5 min
  - Verification: 1 min
  - Icons: 2 min
  - Extension load: 2 min
  - Configuration: 2 min
  - Testing: 3 min

- ⏱️ **First model download**: Automatic during setup (~2 min)
- ⏱️ **Daily startup**: 30 seconds (just start server)

## Pro Tips

💡 **Faster classification**: Keep server running in background
💡 **Better accuracy**: Use detailed category descriptions
💡 **Quick access**: Pin extension icon to toolbar
💡 **Monitor performance**: Check server.log occasionally
💡 **Backup categories**: Export settings from Options page

---

**🎉 Congratulations!** You're now using AI-powered LinkedIn feed categorization!

Enjoy organized, labeled posts with complete privacy and local processing.

---

**Need more details?** See [README.md](README.md) for comprehensive documentation.
**Having issues?** Check [TESTING.md](TESTING.md) for troubleshooting procedures.
