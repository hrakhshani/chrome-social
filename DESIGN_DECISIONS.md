# Design Decisions - LinkedIn Feed Categorizer

This document explains the key design decisions made during the development of the LinkedIn Feed Categorizer and their rationale.

## Architecture Decisions

### 1. Chrome Extension + Local Server Architecture

**Decision:** Split the solution into a Chrome extension (client) and Flask server (backend).

**Rationale:**
- **Separation of Concerns**: UI/DOM manipulation separate from ML model inference
- **Performance**: Heavy ML computations offloaded from browser
- **Model Size**: SentenceTransformers model (~80MB) too large to bundle in extension
- **Privacy**: Keeps data local while maintaining processing power
- **Flexibility**: Server can be upgraded/swapped without updating extension

**Alternatives Considered:**
- **All-in-browser**: TensorFlow.js - rejected due to limited model availability and performance
- **Cloud API**: OpenAI/Anthropic - rejected due to cost, privacy concerns, and latency
- **WASM model**: Rejected due to complexity and limited embedding model support

---

### 2. SentenceTransformers for Embeddings

**Decision:** Use SentenceTransformers library with `all-MiniLM-L6-v2` model.

**Rationale:**
- **Local Execution**: No external API calls required
- **Performance**: 80MB model, fast inference (~100-200ms)
- **Quality**: State-of-the-art semantic similarity
- **Zero-shot**: No training required, works out of the box
- **Python Ecosystem**: Easy integration with Flask

**Model Choice (`all-MiniLM-L6-v2`):**
- **Size**: 80MB (smallest SOTA model)
- **Speed**: Optimized for fast inference
- **Accuracy**: Sufficient for LinkedIn post categorization
- **Resource**: Runs on CPU (no GPU required)

**Alternatives Considered:**
- `all-mpnet-base-v2`: More accurate but 5x larger (420MB)
- `paraphrase-multilingual-*`: Supports multiple languages but larger
- Custom trained model: Rejected due to complexity and lack of training data

---

### 3. Cosine Similarity for Classification

**Decision:** Represent categories as embeddings and use cosine similarity for matching.

**Rationale:**
- **Simplicity**: No training required (zero-shot learning)
- **Flexibility**: Categories can be changed without retraining
- **Interpretability**: Similarity scores are intuitive confidence values
- **Efficiency**: Fast computation (dot product + normalization)

**Category Representation:**
- Concatenate: `"Category: {name}. Description: {description}. Examples: {examples}"`
- This gives the model maximum semantic context

**Threshold Decision (0.3):**
- Below 0.3 → "Uncategorized" (too ambiguous)
- Tuned empirically to balance precision vs coverage
- User can adjust in code if needed

**Alternatives Considered:**
- **Fine-tuned classifier**: Rejected due to lack of labeled data and complexity
- **GPT/LLM prompting**: Rejected due to cost, latency, and privacy
- **Traditional ML (TF-IDF + SVM)**: Rejected due to inferior semantic understanding

---

### 4. Manifest V3 for Chrome Extension

**Decision:** Use Manifest V3 instead of V2.

**Rationale:**
- **Future-proof**: V2 being deprecated in 2024
- **Security**: Better security model with service workers
- **Performance**: More efficient background processing
- **Requirement**: New extensions must use V3

**Challenges:**
- More restrictive APIs (e.g., chrome.storage limits)
- Service workers instead of persistent background pages
- Required code refactoring from V2 patterns

**Alternatives:**
- Manifest V2: Rejected due to deprecation timeline
- Firefox Extension: Considered for future (different manifest format)

---

### 5. Content Script Injection

**Decision:** Use content script (not popup-based interaction).

**Rationale:**
- **Automatic**: No user action required
- **Real-time**: Processes posts as user scrolls
- **Visual**: Badges integrated directly into feed
- **UX**: Seamless experience vs manual clicks

**Implementation Details:**
- MutationObserver watches for DOM changes (infinite scroll)
- Throttling (1000ms) prevents excessive processing
- Event delegation for efficiency

**Alternatives Considered:**
- **Popup-based**: User clicks extension to categorize - rejected as too manual
- **Side panel**: Separate panel showing categories - rejected as less integrated

---

### 6. SQLite Database with Ring Buffer

**Decision:** Use SQLite with automatic 100-post limit (ring buffer).

**Rationale:**
- **Simplicity**: No separate database server required
- **Local**: Data stays on user's machine
- **Automatic Management**: No manual cleanup needed
- **Sufficient**: 100 posts provides good history without bloat

**Ring Buffer Logic:**
- When saving 101st post, delete oldest post
- Keeps most recent 100 posts automatically
- Sorted by `created_at` timestamp

**Alternatives Considered:**
- **No database**: Just classify without saving - rejected as limiting features
- **PostgreSQL**: Overkill for local single-user app
- **IndexedDB**: More complex API, less suitable for server-side storage
- **Unlimited storage**: Rejected due to disk space concerns and complexity

---

### 7. Chrome Storage Sync for Categories

**Decision:** Store categories in `chrome.storage.sync` with local fallback.

**Rationale:**
- **Sync Across Devices**: Categories sync via Chrome account
- **Persistence**: Survives extension updates
- **Simple API**: Easy to use vs custom storage
- **Fallback**: Uses `chrome.storage.local` if sync unavailable

**Limitations:**
- Quota: 102,400 bytes (sufficient for ~50 categories)
- Sync limits: Max 512 items, 8KB per item

**Alternatives Considered:**
- **Server-side storage**: Rejected to maintain local-only architecture
- **LocalStorage**: Less reliable, no sync capability
- **File-based**: More complex, no built-in sync

---

### 8. Badge Overlay UI Pattern

**Decision:** Overlay small badge in bottom-right corner of each post.

**Rationale:**
- **Non-intrusive**: Doesn't block post content
- **Visible**: Easily scannable while scrolling
- **Familiar**: Similar to notification badges
- **Color-coded**: Quick visual identification

**Badge Design:**
- Small (4px padding, 11px font)
- Rounded corners (12px border-radius)
- Gradient backgrounds (visually appealing)
- Shadow for depth (0 2px 6px rgba(0,0,0,0.15))
- Tooltip on hover (shows confidence)

**Alternatives Considered:**
- **Top-left corner**: Too prominent, blocks author info
- **Inline tag**: Disrupts reading flow
- **Sidebar**: Requires switching context
- **Highlighting**: Too subtle, hard to notice

---

### 9. REST API Design

**Decision:** Provide separate endpoints for classify, batch, and retrieval.

**Rationale:**
- **Flexibility**: Extension can choose single vs batch
- **Caching**: Server can optimize batch requests
- **RESTful**: Standard API patterns
- **Extensibility**: Easy to add new endpoints

**Endpoint Design:**
- `/api/health` - Simple health check (no auth needed)
- `/api/classify` - Single post (saves if post_id provided)
- `/api/classify-batch` - Multiple posts (more efficient)
- `/api/saved-posts` - Query with filters
- `/ui/saved-posts` - Web UI (separate from API)

**Alternatives Considered:**
- **GraphQL**: Overkill for simple CRUD operations
- **WebSocket**: Unnecessary complexity for request/response pattern
- **gRPC**: Incompatible with browser fetch API

---

### 10. CORS Configuration

**Decision:** Allow Chrome extension origin + localhost for CORS.

**Rationale:**
- **Security**: Restrict to known origins
- **Development**: Allow localhost for testing
- **Extension**: `chrome-extension://*` pattern for all extension IDs

**Configuration:**
```python
CORS(app, resources={
    r"/api/*": {
        "origins": [
            "chrome-extension://*",
            "http://localhost:*",
            "http://127.0.0.1:*"
        ]
    }
})
```

**Alternatives Considered:**
- **Allow all origins**: Rejected due to security concerns
- **Hardcode extension ID**: Rejected as changes between installs
- **No CORS**: Doesn't work with browser security model

---

### 11. Post ID Generation (Hashing)

**Decision:** Generate post ID by hashing `text + author + url`.

**Rationale:**
- **Deduplication**: Same post gets same ID
- **Stable**: ID doesn't change unless content changes
- **Privacy**: No tracking of LinkedIn's internal IDs
- **Collision Resistance**: Simple hash sufficient for small dataset

**Hash Function:**
```javascript
function simpleHash(str) {
  let hash = 0;
  for (let i = 0; i < str.length; i++) {
    hash = ((hash << 5) - hash) + str.charCodeAt(i);
    hash = hash & hash;
  }
  return Math.abs(hash).toString(36);
}
```

**Alternatives Considered:**
- **LinkedIn post URN**: Not always available in DOM
- **Timestamp-based**: Not stable across reloads
- **UUID**: Random, no deduplication
- **Cryptographic hash (SHA-256)**: Overkill, requires external library

---

### 12. Caching Strategy

**Decision:** Client-side in-memory cache with 1-hour expiry.

**Rationale:**
- **Performance**: Avoids redundant server calls
- **UX**: Instant badge display for seen posts
- **Freshness**: 1-hour expiry allows for category updates
- **Simplicity**: No persistent cache management

**Cache Key:** Post ID (hash)
**Cache Value:** `{category, confidence, timestamp}`

**Alternatives Considered:**
- **No caching**: Wasteful, slow user experience
- **Persistent cache (localStorage)**: More complex, potential staleness
- **Server-side cache**: Requires session management
- **Longer TTL**: Rejected to allow category updates to propagate

---

### 13. Throttling and Debouncing

**Decision:** Throttle MutationObserver (1000ms) and scroll events (2000ms).

**Rationale:**
- **Performance**: Prevents excessive DOM scanning
- **Efficiency**: Batches multiple posts together
- **Smooth UX**: Doesn't block main thread
- **Resource Management**: Limits server requests

**Implementation:**
```javascript
let observerThrottle = null;
observer.callback = () => {
  if (observerThrottle) return;
  observerThrottle = setTimeout(() => {
    detectAndProcessPosts();
    observerThrottle = null;
  }, 1000);
};
```

**Alternatives Considered:**
- **No throttling**: Causes performance issues
- **Shorter delays**: More responsive but higher load
- **Request coalescing**: More complex, minimal benefit

---

### 14. Concurrent Request Limiting

**Decision:** Max 3 concurrent classification requests.

**Rationale:**
- **Server Load**: Prevents overwhelming server
- **Browser Limits**: Chrome limits connections per domain
- **Responsiveness**: Balances speed vs resource usage
- **Queue Management**: Excess requests queued automatically

**Implementation:**
```javascript
let activeRequests = 0;
const MAX_CONCURRENT = 3;

async function processBatch() {
  while (queue.length > 0 && activeRequests < MAX_CONCURRENT) {
    activeRequests++;
    processPost(queue.shift())
      .finally(() => activeRequests--);
  }
}
```

**Alternatives Considered:**
- **Unlimited**: Causes server overload
- **Single request**: Too slow for rapid scrolling
- **Higher limit (5-10)**: Minimal benefit, more server load

---

### 15. Error Handling Strategy

**Decision:** Graceful degradation with offline/error badges.

**Rationale:**
- **UX**: User sees something vs nothing
- **Debugging**: Error badges indicate issue exists
- **Resilience**: Extension continues working after errors
- **No Spam**: Failed requests trigger offline mode

**Behavior:**
- Server timeout → "Offline" badge (grey)
- Classification error → "Error" badge (red)
- No categories defined → Use defaults
- DOM not found → Retry on next scroll

**Alternatives Considered:**
- **Silent failure**: Bad UX, user confused
- **Alert popups**: Too intrusive
- **Retry loops**: Could cause infinite loops
- **Disable extension**: Too aggressive

---

### 16. Default Categories

**Decision:** Provide 4 opinionated default categories.

**Rationale:**
- **Onboarding**: Works out of box without setup
- **Examples**: Shows users how to structure categories
- **Common Use Cases**: Covers typical LinkedIn content
- **Customizable**: Users can edit/delete/add more

**Chosen Defaults:**
1. Job Posting - Most valuable to filter
2. Thought Leadership - Common content type
3. Company News - Announcements and updates
4. Personal Achievement - Milestones and celebrations

**Alternatives Considered:**
- **No defaults**: Requires immediate setup (friction)
- **More defaults (10+)**: Overwhelming, too specific
- **Industry-specific**: Too narrow for general use

---

### 17. Web UI for Saved Posts

**Decision:** Provide Flask-rendered HTML UI instead of SPA.

**Rationale:**
- **Simplicity**: No build step, no framework overhead
- **Server-side**: Easier to implement with Flask
- **Performance**: Fast initial load
- **SEO**: N/A (local-only tool)

**Technology Stack:**
- Flask Jinja2 templates
- Vanilla JavaScript (no framework)
- CSS (no preprocessor)

**Alternatives Considered:**
- **React/Vue SPA**: Overkill for simple CRUD UI
- **Extension popup**: Too small for viewing posts
- **No UI**: API-only rejected as less user-friendly

---

### 18. No Authentication

**Decision:** No user authentication or API keys.

**Rationale:**
- **Local-only**: Server only accessible on 127.0.0.1
- **Single-user**: Not a multi-tenant application
- **Simplicity**: No auth complexity needed
- **Security Model**: OS-level access control sufficient

**Security Considerations:**
- Server binds to loopback only (not 0.0.0.0)
- CORS restricts origins
- No sensitive data (public LinkedIn posts)

**Future Consideration:**
- If deployed to network, add authentication
- Could use Chrome extension ID as API key

---

## Technology Choices

### Frontend (Extension)
- **JavaScript**: Native browser support, no compilation
- **Manifest V3**: Required for modern extensions
- **Chrome Storage API**: Built-in persistence

### Backend (Server)
- **Flask**: Lightweight, perfect for simple REST APIs
- **Python**: Best ecosystem for ML/NLP
- **SentenceTransformers**: Best local embeddings library
- **SQLAlchemy**: Robust ORM, prevents SQL injection
- **SQLite**: Serverless, perfect for local app

### Styling
- **Vanilla CSS**: No build step required
- **Gradients**: Modern, visually appealing badges
- **System fonts**: Consistent with OS

## Performance Optimizations

1. **Lazy Model Loading**: Model loads on first request, not startup
2. **Batch Embeddings**: Process multiple texts in one model call
3. **Client Caching**: Avoid redundant classifications
4. **Throttling**: Prevent excessive DOM scanning
5. **Request Queue**: Manage concurrent classifications
6. **Database Indexing**: Fast queries on post_id, category, created_at
7. **Text Truncation**: Limit to 2000 chars to reduce processing time

## Privacy & Security Design

1. **Local-only**: No cloud services or external APIs
2. **No Tracking**: No analytics or telemetry
3. **Minimal Permissions**: Only LinkedIn host permission
4. **Read-only**: No POST/PUT/DELETE to LinkedIn
5. **User Control**: Categories user-defined
6. **Data Retention**: 100-post limit prevents bloat
7. **Open Source**: Code auditable

## Future-Proofing

1. **Modular Architecture**: Easy to swap models or databases
2. **API Versioning**: Ready for `/api/v2` if needed
3. **Extension Options**: Settings page for configuration
4. **Logging**: Comprehensive logs for debugging
5. **Error Handling**: Graceful degradation
6. **Documentation**: Extensive README and testing docs

## Trade-offs Made

| Decision | Pro | Con | Rationale |
|----------|-----|-----|-----------|
| Local server required | Privacy, control | Setup friction | Privacy > convenience |
| Manifest V3 | Future-proof | More restrictive APIs | V2 deprecated |
| Ring buffer (100 posts) | Simple, automatic | Limited history | Sufficient for MVP |
| Client-side caching | Fast UX | Potential staleness | 1hr TTL mitigates |
| No authentication | Simple | Less secure if exposed | Local-only assumption |
| Opinionated defaults | Quick start | May not fit all users | Customizable |
| Single model | Simplicity | No specialization | General model sufficient |
| Badge overlay | Non-intrusive | Requires precise positioning | Best visibility/intrusion balance |

## Lessons Learned

1. **LinkedIn DOM is fragile**: Multiple selectors needed for resilience
2. **Throttling is essential**: Prevents performance issues
3. **User testing needed**: Default categories may not fit all users
4. **Documentation matters**: Complex setup requires good docs
5. **Error visibility**: Silent failures confuse users
6. **Cache invalidation**: Balance performance vs freshness

## Open Questions for Future Iterations

1. **Should posts be exportable?** CSV/JSON export feature
2. **Multi-language support?** Use multilingual model
3. **Analytics dashboard?** Show category distributions
4. **Custom themes?** User-defined badge colors
5. **Cloud sync option?** Optional backend for cross-device
6. **Other platforms?** Twitter, Reddit support
7. **Mobile extension?** Chrome mobile support

---

This document should be updated as the project evolves and new design decisions are made.
