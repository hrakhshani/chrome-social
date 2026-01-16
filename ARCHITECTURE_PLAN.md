# New Architecture: Serverless Chrome Extension with OpenAI

## Overview

This document outlines the redesigned architecture that removes the Flask server entirely and performs post categorization directly inside the Chrome extension using OpenAI's API.

---

## Current vs New Architecture

### Current Architecture
```
┌─────────────┐     HTTP      ┌─────────────────┐     Embeddings    ┌──────────────┐
│   Chrome    │ ──────────►   │   Flask Server  │ ─────────────►    │ Qwen Model   │
│  Extension  │ ◄──────────   │   (app.py)      │ ◄─────────────    │ (Local GPU)  │
└─────────────┘               └─────────────────┘                   └──────────────┘
                                      │
                                      ▼
                              ┌──────────────┐
                              │   SQLite DB  │
                              └──────────────┘
```

### New Architecture (Serverless)
```
┌─────────────────────────────────────────────────────────────┐
│                     Chrome Extension                         │
│  ┌─────────────┐    ┌─────────────┐    ┌─────────────────┐  │
│  │ content.js  │───►│background.js│───►│  OpenAI API     │  │
│  │             │◄───│ (API calls) │◄───│  (Cloud)        │  │
│  └─────────────┘    └─────────────┘    └─────────────────┘  │
│         │                  │                                 │
│         ▼                  ▼                                 │
│  ┌─────────────────────────────────────────────────────┐    │
│  │          Chrome Storage (IndexedDB + Sync)          │    │
│  │  - Settings (sync)                                   │    │
│  │  - Saved posts (local IndexedDB)                    │    │
│  │  - Classification cache (local)                     │    │
│  └─────────────────────────────────────────────────────┘    │
└─────────────────────────────────────────────────────────────┘
```

---

## Key Changes Summary

| Component | Current | New |
|-----------|---------|-----|
| Classification Engine | Local Qwen embeddings + cosine similarity | OpenAI API (user-selected model) |
| API Key Management | None | User provides OpenAI API key |
| Model Selection | Fixed (Qwen3-Embedding-4B) | User chooses (gpt-4o-mini, gpt-4o, gpt-4-turbo, etc.) |
| Server | Flask on localhost:5000 | None (direct API calls) |
| Database | SQLite | Chrome IndexedDB |
| Network | Local only | Internet required for OpenAI |
| Privacy | Fully local | Posts sent to OpenAI for classification |

---

## Detailed Implementation Plan

### Phase 1: Settings & Configuration Updates

#### 1.1 Update `manifest.json`

**Changes:**
- Remove `host_permissions` for localhost
- Add `host_permissions` for OpenAI API
- Add `storage` permission for IndexedDB
- Keep existing LinkedIn permissions

```json
{
  "manifest_version": 3,
  "name": "LinkedIn Feed Categorizer",
  "version": "2.0.0",
  "description": "Categorize LinkedIn posts using AI (OpenAI-powered)",
  "permissions": [
    "storage",
    "activeTab"
  ],
  "host_permissions": [
    "https://www.linkedin.com/*",
    "https://api.openai.com/*"
  ],
  "background": {
    "service_worker": "background.js"
  },
  "content_scripts": [{
    "matches": ["https://www.linkedin.com/*"],
    "js": ["content.js"],
    "css": ["content.css"]
  }],
  "options_page": "options.html",
  "action": {
    "default_popup": "popup.html",
    "default_icon": {
      "16": "icons/icon16.png",
      "48": "icons/icon48.png",
      "128": "icons/icon128.png"
    }
  },
  "icons": {
    "16": "icons/icon16.png",
    "48": "icons/icon48.png",
    "128": "icons/icon128.png"
  }
}
```

#### 1.2 Update `options.html` - Add API Configuration Section

**New UI Elements:**
- OpenAI API Key input (password field with show/hide toggle)
- Model selector dropdown
- "Test API Connection" button
- Usage/cost warning notice

**Model Options:**
- `gpt-4o-mini` (Recommended - fast & cheap)
- `gpt-4o` (Best quality)
- `gpt-4-turbo` (Good balance)
- `gpt-3.5-turbo` (Budget option)

#### 1.3 Update `options.js` - API Key & Model Storage

**New Storage Structure:**
```javascript
{
  // Existing
  categories: [...],
  enabled: true,

  // New (removed serverUrl)
  openaiApiKey: "sk-...",        // Encrypted/stored securely
  openaiModel: "gpt-4o-mini",    // User selected model

  // New settings
  maxTokensPerRequest: 500,      // Limit response tokens
  savePosts: true,               // Whether to save classified posts
  maxSavedPosts: 100             // Ring buffer size
}
```

---

### Phase 2: Background Service Worker Refactor

#### 2.1 Rewrite `background.js`

**Remove:**
- Flask server proxy logic
- Server health checks
- localhost fetch calls

**Add:**
- OpenAI API integration
- Classification prompt engineering
- Response parsing
- Error handling for API failures
- Rate limiting logic

**New Message Types:**
```javascript
// Old
{ type: 'SERVER_REQUEST', endpoint: '/api/classify', ... }

// New
{ type: 'CLASSIFY_POST', post: {...}, categories: [...] }
{ type: 'CLASSIFY_BATCH', posts: [...], categories: [...] }
{ type: 'TEST_API_CONNECTION' }
{ type: 'GET_SAVED_POSTS', filter: {...} }
{ type: 'SAVE_POST', post: {...} }
```

#### 2.2 OpenAI Classification Implementation

**Prompt Engineering Strategy:**

```javascript
const buildClassificationPrompt = (postText, categories) => {
  const categoryList = categories.map(c =>
    `- "${c.name}": ${c.description}${c.examples ? ` (Examples: ${c.examples})` : ''}`
  ).join('\n');

  return `You are a LinkedIn post classifier. Classify the following post into exactly ONE of these categories:

${categoryList}

Post to classify:
"""
${postText}
"""

Respond with ONLY a JSON object in this exact format:
{"category_id": "<id>", "category_name": "<name>", "confidence": <0.0-1.0>}

If the post doesn't clearly fit any category, use category_id "uncategorized" with low confidence.`;
};
```

**API Call Structure:**
```javascript
const classifyPost = async (post, categories, apiKey, model) => {
  const response = await fetch('https://api.openai.com/v1/chat/completions', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Authorization': `Bearer ${apiKey}`
    },
    body: JSON.stringify({
      model: model,
      messages: [
        {
          role: 'system',
          content: 'You are a precise post classifier. Always respond with valid JSON only.'
        },
        {
          role: 'user',
          content: buildClassificationPrompt(post.text, categories)
        }
      ],
      max_tokens: 100,
      temperature: 0.1  // Low temperature for consistent results
    })
  });

  const data = await response.json();
  return parseClassificationResponse(data);
};
```

#### 2.3 Batch Classification Optimization

**Strategy:** Use a single prompt with multiple posts to reduce API calls and cost.

```javascript
const classifyBatch = async (posts, categories, apiKey, model) => {
  // For batches up to 5 posts, combine in one request
  // For larger batches, chunk into groups of 5

  const prompt = `Classify these ${posts.length} LinkedIn posts:

Categories:
${formatCategories(categories)}

Posts:
${posts.map((p, i) => `[Post ${i + 1}]: """${p.text}"""`).join('\n\n')}

Respond with a JSON array of classifications:
[{"post_index": 1, "category_id": "...", "confidence": 0.X}, ...]`;

  // Make single API call for batch
};
```

---

### Phase 3: Local Storage Implementation (Replace SQLite)

#### 3.1 Create `storage.js` - IndexedDB Manager

**Database Schema:**
```javascript
const DB_NAME = 'LinkedInCategorizer';
const DB_VERSION = 1;

const STORES = {
  POSTS: 'classified_posts',      // Saved posts
  CACHE: 'classification_cache',  // Temporary cache
  STATS: 'usage_stats'            // API usage tracking
};

// classified_posts schema
{
  post_id: string,      // Primary key (hash)
  post_text: string,
  author: string,
  author_image_url: string,
  url: string,
  category: string,
  category_id: string,
  confidence: number,
  likes_count: number,
  comments_count: number,
  created_at: Date,
  classified_at: Date
}

// classification_cache schema
{
  post_id: string,      // Primary key
  category: string,
  category_id: string,
  confidence: number,
  cached_at: Date,      // For TTL
  expires_at: Date      // 1 hour from cached_at
}
```

#### 3.2 Ring Buffer Implementation

```javascript
class PostStorage {
  constructor(maxPosts = 100) {
    this.maxPosts = maxPosts;
  }

  async savePost(post) {
    const db = await this.getDB();
    const tx = db.transaction('classified_posts', 'readwrite');
    const store = tx.objectStore('classified_posts');

    // Add new post
    await store.put(post);

    // Check count and trim if needed
    const count = await store.count();
    if (count > this.maxPosts) {
      // Delete oldest posts
      const index = store.index('created_at');
      const cursor = await index.openCursor();
      const toDelete = count - this.maxPosts;
      let deleted = 0;

      while (cursor && deleted < toDelete) {
        await cursor.delete();
        deleted++;
        await cursor.continue();
      }
    }
  }

  async getPosts(filter = {}) {
    // Filter by category, pagination, etc.
  }

  async getCategories() {
    // Get distinct categories from saved posts
  }
}
```

---

### Phase 4: Content Script Updates

#### 4.1 Update `content.js`

**Remove:**
- Server health check logic
- `serverUrl` references
- Server offline handling UI

**Modify:**
- Change message passing to use new types
- Update error handling for API errors
- Add "API not configured" state
- Handle rate limiting gracefully

**New States:**
```javascript
const EXTENSION_STATES = {
  NOT_CONFIGURED: 'not_configured',  // No API key
  READY: 'ready',                     // API key valid
  RATE_LIMITED: 'rate_limited',       // Hit API limits
  API_ERROR: 'api_error',             // API returned error
  CLASSIFYING: 'classifying'          // In progress
};
```

#### 4.2 Update Badge Display

**New Badge States:**
- Existing category badges (keep as-is)
- "Setup Required" - Yellow badge when API not configured
- "Rate Limited" - Orange badge when hitting API limits
- "API Error" - Red badge for API failures

---

### Phase 5: Popup Updates

#### 5.1 Update `popup.html` and `popup.js`

**Remove:**
- "View Saved Posts" link to Flask UI
- Server status indicator

**Add:**
- API status indicator (configured/not configured)
- Quick link to options for API setup
- "View Saved Posts" opens new local HTML page
- Model name display
- Optional: Usage stats (requests today, estimated cost)

---

### Phase 6: Saved Posts Viewer (New)

#### 6.1 Create `saved-posts.html`

**Purpose:** Replace Flask's `/ui/saved-posts` endpoint with a local HTML page.

**Features:**
- Display saved posts from IndexedDB
- Category filtering
- Pagination
- Search functionality
- Export to JSON/CSV
- Delete individual posts
- Clear all posts

**UI Design:**
- Reuse existing Flask UI design/CSS
- LinkedIn-style post cards
- Category color badges
- Confidence percentage display

#### 6.2 Create `saved-posts.js`

**Functions:**
- Load posts from IndexedDB
- Render post cards
- Handle filtering
- Handle pagination
- Export functionality

---

### Phase 7: Error Handling & Edge Cases

#### 7.1 API Key Validation

```javascript
const validateApiKey = async (apiKey) => {
  try {
    const response = await fetch('https://api.openai.com/v1/models', {
      headers: { 'Authorization': `Bearer ${apiKey}` }
    });
    return response.ok;
  } catch {
    return false;
  }
};
```

#### 7.2 Rate Limiting Handling

- Track requests per minute
- Implement exponential backoff
- Queue requests when rate limited
- Show user-friendly message

#### 7.3 Cost Awareness

- Track token usage
- Display estimated cost in options
- Optional: Set daily/monthly limits
- Warn when approaching limits

---

## File Changes Summary

### Files to DELETE (Server Directory)
```
/server/
  ├── app.py           (DELETE)
  ├── embeddings.py    (DELETE)
  ├── models.py        (DELETE)
  ├── requirements.txt (DELETE)
  └── *.db             (DELETE)
```

### Files to MODIFY (Extension Directory)
```
/extension/
  ├── manifest.json    (MODIFY - permissions, remove localhost)
  ├── background.js    (REWRITE - OpenAI integration)
  ├── content.js       (MODIFY - new message types, remove server refs)
  ├── options.html     (MODIFY - add API config UI)
  ├── options.js       (MODIFY - API key/model management)
  ├── popup.html       (MODIFY - update status display)
  └── popup.js         (MODIFY - remove server status)
```

### Files to CREATE (Extension Directory)
```
/extension/
  ├── storage.js       (NEW - IndexedDB management)
  ├── openai.js        (NEW - OpenAI API wrapper)
  ├── saved-posts.html (NEW - local posts viewer)
  ├── saved-posts.js   (NEW - posts viewer logic)
  └── saved-posts.css  (NEW - posts viewer styles)
```

---

## Migration Considerations

### Data Migration
- Existing SQLite data won't be migrated (clean start)
- User categories in Chrome storage will persist
- Classification cache will reset

### User Communication
- Clear messaging about the change
- Explain OpenAI API key requirement
- Privacy notice (posts sent to OpenAI)
- Cost implications

---

## Security Considerations

### API Key Storage
- Store in `chrome.storage.local` (not sync - don't sync secrets)
- Never expose in content scripts
- Only accessible in background worker

### Data Privacy
- Posts are sent to OpenAI for classification
- Add privacy notice in options page
- Option to disable saving posts
- Clear data option

---

## Cost Estimation

**Per-post cost (approximate):**
- Input: ~200-500 tokens per post
- Output: ~30 tokens
- gpt-4o-mini: ~$0.0001 per post
- gpt-4o: ~$0.002 per post

**Example usage:**
- 100 posts/day with gpt-4o-mini: ~$0.01/day (~$3/month)
- 100 posts/day with gpt-4o: ~$0.20/day (~$6/month)

---

## Implementation Order

1. **Phase 1:** Settings & Configuration (options page)
2. **Phase 2:** Background worker (OpenAI integration)
3. **Phase 3:** Storage (IndexedDB)
4. **Phase 4:** Content script updates
5. **Phase 5:** Popup updates
6. **Phase 6:** Saved posts viewer
7. **Phase 7:** Testing & error handling
8. **Final:** Delete server directory

---

## Testing Checklist

- [ ] API key validation works
- [ ] Model selection persists
- [ ] Classification returns correct categories
- [ ] Batch classification works
- [ ] Posts save to IndexedDB
- [ ] Ring buffer trims old posts
- [ ] Cache prevents duplicate API calls
- [ ] Rate limiting handled gracefully
- [ ] Saved posts viewer displays correctly
- [ ] Category filtering works
- [ ] Extension works when API key not set (graceful degradation)
- [ ] Error states display correctly
