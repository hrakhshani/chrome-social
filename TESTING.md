# Testing Guide - LinkedIn Feed Categorizer

This document provides comprehensive testing instructions for both manual and automated testing of the LinkedIn Feed Categorizer extension and server.

## Table of Contents

1. [Pre-Testing Setup](#pre-testing-setup)
2. [Server Testing](#server-testing)
3. [Extension Testing](#extension-testing)
4. [Integration Testing](#integration-testing)
5. [DOM Testing](#dom-testing)
6. [Performance Testing](#performance-testing)
7. [Common Test Scenarios](#common-test-scenarios)

## Pre-Testing Setup

### 1. Environment Verification

Ensure you have completed the setup from README.md:

```bash
# Verify Python version
python3 --version  # Should be 3.10+

# Verify Chrome version
google-chrome --version  # Should be 88+

# Verify server is running
curl http://127.0.0.1:5000/api/health
```

### 2. Test Data Preparation

Create a test categories file for consistent testing:

```json
[
  {
    "id": "test-job",
    "name": "Job Posting",
    "description": "Job opportunities, hiring announcements, career openings, recruitment",
    "examples": "hiring, job opening, we are looking for, join our team, apply now"
  },
  {
    "id": "test-thought",
    "name": "Thought Leadership",
    "description": "Industry insights, professional opinions, advice, perspectives, lessons learned",
    "examples": "I believe, in my opinion, lessons learned, best practices, my experience"
  }
]
```

## Server Testing

### Test 1: Health Check

**Purpose:** Verify server is running and classifier is loaded

```bash
curl http://127.0.0.1:5000/api/health
```

**Expected Response:**
```json
{
  "status": "healthy",
  "service": "LinkedIn Feed Categorizer",
  "classifier_loaded": true
}
```

**Success Criteria:**
- [ ] HTTP 200 status
- [ ] `status: "healthy"`
- [ ] `classifier_loaded: true`

---

### Test 2: Single Classification - Job Posting

**Purpose:** Test classification of clear job posting

```bash
curl -X POST http://127.0.0.1:5000/api/classify \
  -H "Content-Type: application/json" \
  -d '{
    "text": "We are hiring a Senior Software Engineer to join our amazing team! Must have 5+ years experience with Python and React. Apply now at careers.company.com",
    "categories": [
      {
        "id": "job-posting",
        "name": "Job Posting",
        "description": "Job opportunities and hiring announcements",
        "examples": "hiring, job opening, we are looking for"
      },
      {
        "id": "personal",
        "name": "Personal Update",
        "description": "Personal announcements and life updates",
        "examples": "happy to share, excited to announce"
      }
    ],
    "post_id": "test_job_001"
  }'
```

**Expected Response:**
```json
{
  "category": "Job Posting",
  "category_id": "job-posting",
  "confidence": 0.75,  // Should be > 0.6
  "saved": true
}
```

**Success Criteria:**
- [ ] HTTP 200 status
- [ ] `category: "Job Posting"`
- [ ] `confidence > 0.6`
- [ ] `saved: true`

---

### Test 3: Single Classification - Thought Leadership

**Purpose:** Test classification of opinion/insight post

```bash
curl -X POST http://127.0.0.1:5000/api/classify \
  -H "Content-Type: application/json" \
  -d '{
    "text": "In my opinion, the future of software development lies in AI-assisted coding. I have been using GitHub Copilot for 6 months and it has transformed my workflow. Here are 5 lessons learned from my experience.",
    "categories": [
      {
        "id": "job-posting",
        "name": "Job Posting",
        "description": "Job opportunities and hiring announcements",
        "examples": "hiring, job opening"
      },
      {
        "id": "thought-leadership",
        "name": "Thought Leadership",
        "description": "Industry insights, opinions, and professional perspectives",
        "examples": "I believe, in my opinion, lessons learned"
      }
    ],
    "post_id": "test_thought_001"
  }'
```

**Expected Response:**
```json
{
  "category": "Thought Leadership",
  "category_id": "thought-leadership",
  "confidence": 0.70,  // Should be > 0.5
  "saved": true
}
```

**Success Criteria:**
- [ ] HTTP 200 status
- [ ] `category: "Thought Leadership"`
- [ ] `confidence > 0.5`

---

### Test 4: Ambiguous Content

**Purpose:** Test handling of unclear content

```bash
curl -X POST http://127.0.0.1:5000/api/classify \
  -H "Content-Type: application/json" \
  -d '{
    "text": "Great day today!",
    "categories": [
      {
        "id": "job-posting",
        "name": "Job Posting",
        "description": "Job opportunities",
        "examples": "hiring"
      }
    ],
    "post_id": "test_ambiguous_001"
  }'
```

**Expected Response:**
```json
{
  "category": "Uncategorized",
  "confidence": 0.15  // Should be < 0.3
}
```

**Success Criteria:**
- [ ] HTTP 200 status
- [ ] `category: "Uncategorized"` (or very low confidence)

---

### Test 5: Batch Classification

**Purpose:** Test batch processing efficiency

```bash
curl -X POST http://127.0.0.1:5000/api/classify-batch \
  -H "Content-Type: application/json" \
  -d '{
    "posts": [
      {
        "text": "We are hiring! Apply now.",
        "post_id": "batch_001"
      },
      {
        "text": "I believe AI will change everything.",
        "post_id": "batch_002"
      },
      {
        "text": "Proud to announce our new product launch!",
        "post_id": "batch_003"
      }
    ],
    "categories": [
      {
        "id": "job-posting",
        "name": "Job Posting",
        "description": "Job opportunities",
        "examples": "hiring, apply"
      },
      {
        "id": "thought-leadership",
        "name": "Thought Leadership",
        "description": "Industry insights and opinions",
        "examples": "I believe, I think"
      },
      {
        "id": "company-news",
        "name": "Company News",
        "description": "Product launches and company announcements",
        "examples": "proud to announce, launch"
      }
    ]
  }'
```

**Expected Response:**
```json
{
  "results": [
    {"category": "Job Posting", "confidence": 0.85, "saved": true},
    {"category": "Thought Leadership", "confidence": 0.78, "saved": true},
    {"category": "Company News", "confidence": 0.82, "saved": true}
  ]
}
```

**Success Criteria:**
- [ ] HTTP 200 status
- [ ] 3 results returned
- [ ] Each result has correct category
- [ ] Response time < 2 seconds

---

### Test 6: Saved Posts Retrieval

**Purpose:** Test database query functionality

```bash
# Get all posts
curl http://127.0.0.1:5000/api/saved-posts

# Get specific category
curl "http://127.0.0.1:5000/api/saved-posts?category=Job%20Posting"

# Get with pagination
curl "http://127.0.0.1:5000/api/saved-posts?limit=10&offset=0"
```

**Success Criteria:**
- [ ] HTTP 200 status
- [ ] Returns array of posts
- [ ] Posts have all required fields (post_id, text, category, confidence, created_at)
- [ ] Pagination works correctly

---

### Test 7: Categories List

**Purpose:** Test categories endpoint

```bash
curl http://127.0.0.1:5000/api/categories
```

**Expected Response:**
```json
{
  "categories": ["Job Posting", "Thought Leadership", "Company News"]
}
```

**Success Criteria:**
- [ ] HTTP 200 status
- [ ] Returns unique categories from database

---

### Test 8: Error Handling

**Purpose:** Test server error responses

```bash
# Missing required field
curl -X POST http://127.0.0.1:5000/api/classify \
  -H "Content-Type: application/json" \
  -d '{"categories": []}'

# Invalid endpoint
curl http://127.0.0.1:5000/api/invalid
```

**Success Criteria:**
- [ ] Missing field returns HTTP 400
- [ ] Invalid endpoint returns HTTP 404
- [ ] Error messages are descriptive

## Extension Testing

### Test 9: Extension Installation

**Steps:**
1. Open Chrome: `chrome://extensions/`
2. Enable "Developer mode"
3. Click "Load unpacked"
4. Select `extension` folder
5. Verify extension appears in toolbar

**Success Criteria:**
- [ ] Extension loads without errors
- [ ] Icon appears in Chrome toolbar
- [ ] No error messages in Extensions page

---

### Test 10: Options Page - Category Management

**Steps:**
1. Right-click extension icon → Options
2. Click "Add Category"
3. Fill in:
   - Name: "Test Category"
   - Description: "For testing purposes"
   - Examples: "test, example"
4. Click "Save Category"
5. Click "Save All Changes"

**Success Criteria:**
- [ ] Modal opens correctly
- [ ] Category is added to list
- [ ] Category persists after page refresh
- [ ] Edit and delete buttons work

---

### Test 11: Options Page - Server Connection Test

**Steps:**
1. Open Options page
2. Ensure server is running
3. Click "Test Server Connection"
4. Observe status message

**Success Criteria:**
- [ ] Shows "✓ Connected (healthy)" when server is running
- [ ] Shows "✗ Connection failed" when server is stopped
- [ ] Status updates in real-time

---

### Test 12: Extension Enable/Disable

**Steps:**
1. Open Options page
2. Toggle "Enable categorization on LinkedIn"
3. Save changes
4. Visit LinkedIn feed
5. Verify badges appear/disappear based on setting

**Success Criteria:**
- [ ] Toggle switch works
- [ ] Setting persists
- [ ] Badges respect enable/disable state

## Integration Testing

### Test 13: End-to-End Classification on LinkedIn

**Prerequisites:**
- Server running
- Extension installed and enabled
- Logged into LinkedIn

**Steps:**
1. Navigate to https://www.linkedin.com/feed/
2. Wait for page to load
3. Open DevTools Console
4. Look for `[LinkedIn Categorizer]` logs
5. Observe badges on posts

**Success Criteria:**
- [ ] Console shows "Initializing..." message
- [ ] Console shows "Found X posts" message
- [ ] Badges appear on visible posts within 2-3 seconds
- [ ] Badges have correct styling and colors
- [ ] Hovering badges shows tooltip with confidence

---

### Test 14: Scroll Behavior

**Steps:**
1. On LinkedIn feed with badges visible
2. Scroll down slowly to load new posts
3. Continue scrolling to load 20+ posts
4. Scroll back up

**Success Criteria:**
- [ ] New posts get badges as they appear
- [ ] Previously classified posts retain badges
- [ ] No duplicate badges on same post
- [ ] Performance remains smooth (no lag)
- [ ] Console shows throttled processing (not spamming)

---

### Test 15: Category Update Propagation

**Steps:**
1. Note current badges on LinkedIn feed
2. Open Options page in new tab
3. Edit a category description
4. Save changes
5. Return to LinkedIn feed tab
6. Observe badges update

**Success Criteria:**
- [ ] Badges refresh with new classifications
- [ ] All posts are re-classified with updated categories
- [ ] No errors in console

---

### Test 16: Server Offline Handling

**Steps:**
1. Ensure badges are showing on LinkedIn
2. Stop the Flask server (Ctrl+C in terminal)
3. Scroll LinkedIn to trigger new classifications
4. Observe badge behavior

**Success Criteria:**
- [ ] New posts show grey "Offline" badge
- [ ] Existing badges remain unchanged
- [ ] Console shows "Server offline" warnings
- [ ] No error spam in console
- [ ] When server restarted, new posts classify correctly

---

### Test 17: Saved Posts UI Integration

**Steps:**
1. Ensure some posts are classified on LinkedIn
2. Click extension icon → "View Saved Posts"
3. Verify posts appear in web UI
4. Test category filter dropdown
5. Click "View on LinkedIn" link

**Success Criteria:**
- [ ] Saved posts page opens in new tab
- [ ] Posts appear with correct categories
- [ ] Filter dropdown works
- [ ] LinkedIn links open correct posts
- [ ] Post snippets are readable

## DOM Testing

### Test 18: LinkedIn DOM Detection

**Purpose:** Verify extension can find post elements

**Steps:**
1. Open LinkedIn feed
2. Open DevTools Console
3. Run: `document.querySelectorAll('.feed-shared-update-v2').length`
4. Run: `document.querySelectorAll('.lfc-badge').length`

**Expected:**
- First command shows number of posts (should be > 0)
- Second command shows number of badges (should equal or be less than posts)

**Success Criteria:**
- [ ] Extension finds post containers
- [ ] Badge count matches processed posts
- [ ] Selectors work on current LinkedIn version

---

### Test 19: Text Extraction Quality

**Purpose:** Verify correct text is extracted from posts

**Steps:**
1. Open LinkedIn feed with DevTools Console
2. Find a post with visible text
3. Run in console:
```javascript
const post = document.querySelector('.feed-shared-update-v2');
const textEl = post.querySelector('.feed-shared-update-v2__description');
console.log('Extracted text:', textEl.innerText);
```

**Success Criteria:**
- [ ] Full post text is extracted
- [ ] "...see more" text is excluded or handled
- [ ] Line breaks preserved appropriately
- [ ] No HTML tags in extracted text

---

### Test 20: Badge Positioning

**Purpose:** Verify badges are positioned correctly

**Steps:**
1. On LinkedIn feed with badges
2. Inspect badge element in DevTools
3. Check CSS positioning
4. Try resizing browser window

**Success Criteria:**
- [ ] Badges appear in bottom-right of posts
- [ ] Badges don't overlap post content
- [ ] Badges remain visible on different screen sizes
- [ ] Badges have appropriate z-index

## Performance Testing

### Test 21: Classification Speed

**Purpose:** Measure server response time

```bash
# Single classification timing
time curl -X POST http://127.0.0.1:5000/api/classify \
  -H "Content-Type: application/json" \
  -d '{
    "text": "We are hiring!",
    "categories": [{"id": "job", "name": "Job", "description": "Jobs", "examples": "hiring"}]
  }'
```

**Success Criteria:**
- [ ] First request < 5 seconds (model loading)
- [ ] Subsequent requests < 500ms
- [ ] Batch requests < 1000ms for 10 posts

---

### Test 22: Memory Usage

**Purpose:** Monitor server memory consumption

**Steps:**
1. Start server
2. Note initial memory: `ps aux | grep python`
3. Send 100 classification requests
4. Check memory again

**Success Criteria:**
- [ ] Memory < 1GB after model loaded
- [ ] Memory stable (no continuous growth)
- [ ] No memory leaks after many requests

---

### Test 23: Extension Performance on LinkedIn

**Purpose:** Ensure extension doesn't slow down LinkedIn

**Steps:**
1. Open LinkedIn feed without extension
2. Use Chrome DevTools Performance tab to record scrolling
3. Enable extension and repeat
4. Compare frame rates and script execution time

**Success Criteria:**
- [ ] Frame rate remains > 30 FPS
- [ ] Script execution time increase < 20%
- [ ] No long tasks blocking main thread
- [ ] Scrolling remains smooth

---

### Test 24: Concurrent Request Handling

**Purpose:** Test server under load

```bash
# Send 10 concurrent requests
for i in {1..10}; do
  curl -X POST http://127.0.0.1:5000/api/classify \
    -H "Content-Type: application/json" \
    -d '{"text": "Test post '$i'", "categories": [{"id":"test","name":"Test","description":"Test"}]}' &
done
wait
```

**Success Criteria:**
- [ ] All requests succeed
- [ ] No 500 errors
- [ ] Server remains responsive
- [ ] Response times < 2 seconds

## Common Test Scenarios

### Scenario A: Fresh Installation

**Steps:**
1. Install extension (never used before)
2. Don't configure anything (use defaults)
3. Start server
4. Visit LinkedIn feed

**Expected:**
- Extension uses default 4 categories
- Badges appear with those categories
- No errors or warnings

---

### Scenario B: No Server Running

**Steps:**
1. Install extension
2. Don't start server
3. Visit LinkedIn feed

**Expected:**
- Extension attempts to connect
- Shows "Offline" badges
- Console warns about server offline
- No error spam

---

### Scenario C: LinkedIn UI Update (DOM Change)

**Steps:**
1. If LinkedIn changes their HTML structure
2. Extension may fail to find posts

**Debugging:**
```javascript
// In LinkedIn page console
document.querySelectorAll('[data-urn*="urn:li:activity"]').length
document.querySelectorAll('.feed-shared-update-v2').length

// Check for new class names
document.querySelectorAll('[class*="feed"]').length
```

**Fix:** Update selectors in `content.js` line 155

---

### Scenario D: Category Migration

**Steps:**
1. User has 5 custom categories
2. Wants to add 3 more
3. Wants to delete 1 old category

**Expected:**
- Can add new categories without issues
- Deleting category doesn't break classifications
- Posts with deleted category remain in database
- Future classifications use updated categories

## Test Checklist Summary

### Server Tests
- [ ] Test 1: Health Check
- [ ] Test 2: Job Posting Classification
- [ ] Test 3: Thought Leadership Classification
- [ ] Test 4: Ambiguous Content
- [ ] Test 5: Batch Classification
- [ ] Test 6: Saved Posts Retrieval
- [ ] Test 7: Categories List
- [ ] Test 8: Error Handling

### Extension Tests
- [ ] Test 9: Installation
- [ ] Test 10: Category Management
- [ ] Test 11: Server Connection Test
- [ ] Test 12: Enable/Disable Toggle

### Integration Tests
- [ ] Test 13: End-to-End Classification
- [ ] Test 14: Scroll Behavior
- [ ] Test 15: Category Update Propagation
- [ ] Test 16: Server Offline Handling
- [ ] Test 17: Saved Posts UI

### DOM Tests
- [ ] Test 18: DOM Detection
- [ ] Test 19: Text Extraction
- [ ] Test 20: Badge Positioning

### Performance Tests
- [ ] Test 21: Classification Speed
- [ ] Test 22: Memory Usage
- [ ] Test 23: Extension Performance
- [ ] Test 24: Concurrent Requests

## Reporting Issues

When reporting issues, include:

1. **Test that failed** (number and name)
2. **Expected result** vs **Actual result**
3. **Server logs** (`server/server.log`)
4. **Browser console logs** (with `[LinkedIn Categorizer]` entries)
5. **Screenshots** (especially for UI issues)
6. **Environment**:
   - OS and version
   - Chrome version
   - Python version
   - Extension version (from manifest.json)

## Automated Testing (Future)

For future development, consider:
- Selenium tests for LinkedIn integration
- Pytest for server unit tests
- Jest for extension JavaScript tests
- CI/CD pipeline (GitHub Actions)
