# Setup Checklist - LinkedIn Feed Categorizer

Follow this checklist to ensure proper installation and configuration of the LinkedIn Feed Categorizer extension.

## Prerequisites Verification

### System Requirements
- [ ] Operating System: macOS, Windows, or Linux
- [ ] Python 3.10 or higher installed
  - Check: `python3 --version`
- [ ] Chrome/Chromium browser version 88 or higher
  - Check: `chrome://version/`
- [ ] At least 2GB available RAM
- [ ] At least 500MB free disk space
- [ ] Internet connection (for initial model download)

## Server Setup

### 1. Environment Setup
- [ ] Navigate to server directory: `cd server`
- [ ] Create virtual environment: `python3 -m venv venv`
- [ ] Activate virtual environment:
  - [ ] macOS/Linux: `source venv/bin/activate`
  - [ ] Windows: `venv\Scripts\activate`
- [ ] Verify activation: prompt shows `(venv)`

### 2. Install Dependencies
- [ ] Upgrade pip: `pip install --upgrade pip`
- [ ] Install requirements: `pip install -r requirements.txt`
- [ ] Wait for installation to complete (may take 5-10 minutes)
- [ ] Verify installation: `pip list` shows flask, sentence-transformers, etc.

### 3. First Run
- [ ] Run server: `python app.py`
- [ ] Wait for model download (~80MB, first time only)
- [ ] Look for success message: "Model loaded successfully"
- [ ] Verify server running: "Running on http://127.0.0.1:5000"
- [ ] Keep terminal window open

### 4. Server Verification
Open a new terminal window:
- [ ] Test health endpoint: `curl http://127.0.0.1:5000/api/health`
- [ ] Verify response: `{"status": "healthy", "classifier_loaded": true}`
- [ ] Test web UI: Open `http://127.0.0.1:5000/ui/saved-posts` in browser
- [ ] Should see empty saved posts page (no errors)

## Extension Installation

### 1. Load Extension in Chrome
- [ ] Open Chrome browser
- [ ] Navigate to: `chrome://extensions/`
- [ ] Enable "Developer mode" (toggle in top-right corner)
- [ ] Click "Load unpacked" button
- [ ] Navigate to and select the `extension` folder
- [ ] Extension should appear in the list with a colored icon

### 2. Extension Verification
- [ ] Extension icon visible in Chrome toolbar (may need to pin it)
- [ ] No error messages shown in extensions page
- [ ] Click extension icon - popup should open
- [ ] Popup shows "Ready" status

### 3. Configure Extension Options
- [ ] Right-click extension icon → "Options"
  - OR click extension icon → "⚙️ Manage Categories"
- [ ] Options page loads successfully
- [ ] Review default categories (4 categories should be listed):
  - [ ] Job Posting
  - [ ] Thought Leadership
  - [ ] Company News
  - [ ] Personal Achievement
- [ ] Click "Test Server Connection" button
- [ ] Should show "✓ Connected (healthy)"
- [ ] "Enable categorization on LinkedIn" toggle is ON (blue)

## LinkedIn Integration Test

### 1. Basic Functionality Test
- [ ] Open new tab: https://www.linkedin.com/feed/
- [ ] Log into LinkedIn (if not already)
- [ ] Wait for feed to load
- [ ] Open DevTools (F12 or Cmd+Option+I)
- [ ] Go to Console tab
- [ ] Look for log: `[LinkedIn Categorizer] Initializing...`
- [ ] Look for log: `[LinkedIn Categorizer] Found X posts`
- [ ] Wait 2-3 seconds

### 2. Visual Badge Verification
- [ ] Look at LinkedIn posts
- [ ] Small colored badges should appear in bottom-right corner of posts
- [ ] Badges show category names (e.g., "Job Posting", "Thought Leadership")
- [ ] Hover over badge - tooltip shows confidence percentage
- [ ] Different categories have different colors

### 3. Scroll Test
- [ ] Scroll down to load more posts
- [ ] New posts should get badges within 2-3 seconds
- [ ] Scroll back up - badges persist on previously classified posts
- [ ] Performance remains smooth (no lag)

### 4. Saved Posts Test
- [ ] After viewing several posts with badges
- [ ] Click extension icon → "📊 View Saved Posts"
- [ ] New tab opens: `http://127.0.0.1:5000/ui/saved-posts`
- [ ] Posts appear in the list
- [ ] Each post shows:
  - [ ] Author name (if available)
  - [ ] Post date
  - [ ] Category badge
  - [ ] Post snippet
  - [ ] Confidence score
  - [ ] "View on LinkedIn" link (if URL available)

## Category Customization Test

### 1. Add Custom Category
- [ ] Open extension Options page
- [ ] Click "+ Add Category"
- [ ] Modal opens
- [ ] Fill in:
  - [ ] Name: "Test Category"
  - [ ] Description: "Posts about testing and QA"
  - [ ] Examples: "testing, QA, quality assurance, bug"
- [ ] Click "Save Category"
- [ ] "Test Category" appears in categories list
- [ ] Click "Save All Changes"
- [ ] See success message

### 2. Verify Category Update
- [ ] Go back to LinkedIn feed tab
- [ ] Refresh page OR wait a few seconds
- [ ] Existing badges should update
- [ ] Some posts may now show "Test Category" if relevant

### 3. Edit/Delete Category Test
- [ ] In Options page, click edit icon (pencil) on "Test Category"
- [ ] Modal opens with existing values
- [ ] Change name to "Testing & QA"
- [ ] Click "Save Category"
- [ ] Verify name updated in list
- [ ] Click delete icon (trash) on "Testing & QA"
- [ ] Confirm deletion
- [ ] Category removed from list
- [ ] Click "Save All Changes"

## Offline Mode Test

### 1. Server Offline Handling
- [ ] Ensure badges are showing on LinkedIn
- [ ] Go to server terminal and stop server (Ctrl+C)
- [ ] Go back to LinkedIn and scroll to load new posts
- [ ] New posts should show grey "⚠ Offline" badge
- [ ] Console shows: `[LinkedIn Categorizer] Server offline`
- [ ] No error spam in console

### 2. Server Recovery
- [ ] Restart server: `python app.py`
- [ ] Wait for "Model loaded successfully"
- [ ] Go back to LinkedIn
- [ ] Scroll to load new posts
- [ ] New posts should get normal category badges
- [ ] "Offline" badges on old posts remain (cached)

## Troubleshooting Verification

If any checklist item fails, refer to the relevant troubleshooting section:

### Server Won't Start
- [ ] Check Python version: `python3 --version` (must be 3.10+)
- [ ] Check if port 5000 is in use: `lsof -i :5000` (macOS/Linux)
- [ ] Try different port: Edit `app.py` line 245
- [ ] Check logs: `cat server/server.log`

### Extension Not Loading
- [ ] Check Chrome version: `chrome://version/` (must be 88+)
- [ ] Check for errors in `chrome://extensions/` page
- [ ] Click "Errors" button on extension if visible
- [ ] Try removing and re-adding extension

### Badges Not Appearing
- [ ] Verify on correct URL: `linkedin.com/feed/` (not homepage)
- [ ] Check console for errors (F12 → Console)
- [ ] Verify extension is enabled (toggle in Options page)
- [ ] Check server is running: `curl http://127.0.0.1:5000/api/health`
- [ ] Clear cache: Go to Options → Save (resets processed posts)

### Wrong Categories Assigned
- [ ] Review category descriptions (should be detailed)
- [ ] Add more example keywords
- [ ] Check confidence score (hover badge)
- [ ] Low confidence (<30%) → "Uncategorized"
- [ ] Adjust threshold if needed: `server/embeddings.py` line 19

## Post-Setup Recommendations

### Performance Optimization
- [ ] Keep server running in background (don't restart frequently)
- [ ] Use batch classification (extension does this automatically)
- [ ] Clear old posts periodically (automatic at 100 posts)

### Category Refinement
- [ ] Monitor which categories are used most
- [ ] Refine descriptions based on misclassifications
- [ ] Add/remove categories as needed
- [ ] Export/backup categories (use Options page)

### Regular Maintenance
- [ ] Check server logs periodically: `tail -f server/server.log`
- [ ] Update dependencies: `pip install --upgrade -r requirements.txt`
- [ ] Restart server weekly to clear memory
- [ ] Check for extension updates

## Success Criteria

You've successfully set up the extension if:

✅ Server starts without errors and shows "healthy" status
✅ Extension loads in Chrome without errors
✅ Badges appear on LinkedIn posts within 2-3 seconds
✅ Hovering badges shows confidence tooltips
✅ Saved posts appear in web UI
✅ Can add/edit/delete categories in Options
✅ Server offline mode works (grey badges)
✅ Performance is smooth (no lag when scrolling)

## Next Steps

After completing this checklist:

1. **Explore Features**
   - Try different categories
   - View saved posts UI
   - Test filtering by category
   - Check confidence scores

2. **Read Documentation**
   - [README.md](README.md) - Full documentation
   - [TESTING.md](TESTING.md) - Comprehensive testing guide
   - [DESIGN_DECISIONS.md](DESIGN_DECISIONS.md) - Architecture details
   - [server/README.md](server/README.md) - API reference

3. **Customize**
   - Add categories relevant to your interests
   - Adjust badge colors (edit `extension/content.css`)
   - Change confidence threshold (edit `server/embeddings.py`)
   - Modify ring buffer size (edit `server/models.py`)

4. **Provide Feedback**
   - Report issues on GitHub
   - Suggest new features
   - Share your category configurations
   - Contribute improvements

## Quick Reference Commands

**Start Server:**
```bash
cd server
source venv/bin/activate  # macOS/Linux
python app.py
```

**Test Server:**
```bash
curl http://127.0.0.1:5000/api/health
```

**View Logs:**
```bash
tail -f server/server.log
```

**Load Extension:**
1. `chrome://extensions/`
2. Developer mode ON
3. Load unpacked → select `extension` folder

**Open Options:**
- Right-click extension icon → Options
- OR `chrome://extensions/` → Details → Extension options

**View Saved Posts:**
- Extension icon → "📊 View Saved Posts"
- OR open `http://127.0.0.1:5000/ui/saved-posts`

---

## Support

If you encounter issues not covered in this checklist:

1. Check [README.md Troubleshooting](README.md#troubleshooting) section
2. Review [TESTING.md](TESTING.md) for detailed test procedures
3. Check server logs: `server/server.log`
4. Check browser console: DevTools → Console tab
5. Open GitHub issue with details

---

**Last Updated:** January 2025
**Version:** 1.0.0
