# Architecture Overview - LinkedIn Feed Categorizer

## System Architecture Diagram

```
┌─────────────────────────────────────────────────────────────────────┐
│                          USER'S BROWSER                             │
│  ┌───────────────────────────────────────────────────────────────┐ │
│  │                    LinkedIn Feed Page                         │ │
│  │  ┌──────────────┐  ┌──────────────┐  ┌──────────────┐       │ │
│  │  │   Post 1     │  │   Post 2     │  │   Post 3     │       │ │
│  │  │  [Job Posting│  │ [Thought ... │  │  [Company .. │       │ │
│  │  │   Badge]     │  │   Badge]     │  │   Badge]     │       │ │
│  │  └──────────────┘  └──────────────┘  └──────────────┘       │ │
│  └───────────────────────────────────────────────────────────────┘ │
│                               ▲                                     │
│                               │ DOM Injection                       │
│                               │ (Badge Overlay)                     │
│  ┌───────────────────────────────────────────────────────────────┐ │
│  │              Chrome Extension (Content Script)                │ │
│  │                                                               │ │
│  │  ├─ DOM Detection (MutationObserver)                         │ │
│  │  ├─ Text Extraction                                          │ │
│  │  ├─ Post ID Generation (Hash)                                │ │
│  │  ├─ Cache Management (1hr TTL)                               │ │
│  │  ├─ Request Throttling & Batching                            │ │
│  │  └─ Badge Rendering                                          │ │
│  └───────────────────────────────────────────────────────────────┘ │
│                               │                                     │
│                               │ HTTP POST                           │
│                               ▼ (JSON)                              │
└─────────────────────────────────────────────────────────────────────┘
                                │
                                │
┌───────────────────────────────▼─────────────────────────────────────┐
│                      LOCAL MACHINE (127.0.0.1:5000)                 │
│  ┌───────────────────────────────────────────────────────────────┐ │
│  │                    Flask Server (Python)                      │ │
│  │                                                               │ │
│  │  ┌─────────────────────────────────────────────────────────┐ │ │
│  │  │                   REST API Layer                        │ │ │
│  │  │  ├─ /api/health         (Health check)                  │ │ │
│  │  │  ├─ /api/classify       (Single classification)         │ │ │
│  │  │  ├─ /api/classify-batch (Batch classification)          │ │ │
│  │  │  ├─ /api/saved-posts    (Query saved posts)             │ │ │
│  │  │  └─ /ui/saved-posts     (Web UI)                        │ │ │
│  │  └─────────────────────────────────────────────────────────┘ │ │
│  │                           ▲                                   │ │
│  │                           │                                   │ │
│  │  ┌────────────────────────┴────────────────────────────────┐ │ │
│  │  │           Classification Engine (embeddings.py)         │ │ │
│  │  │                                                          │ │ │
│  │  │  ┌─────────────────────────────────────────────────┐   │ │ │
│  │  │  │   SentenceTransformers Model                    │   │ │ │
│  │  │  │   (all-MiniLM-L6-v2)                            │   │ │ │
│  │  │  │                                                  │   │ │ │
│  │  │  │   ├─ Text Embedding (384 dimensions)            │   │ │ │
│  │  │  │   ├─ Category Embedding                         │   │ │ │
│  │  │  │   ├─ Cosine Similarity Calculation              │   │ │ │
│  │  │  │   └─ Best Match Selection (>0.3 threshold)      │   │ │ │
│  │  │  └─────────────────────────────────────────────────┘   │ │ │
│  │  └──────────────────────────────────────────────────────────┘ │ │
│  │                           │                                   │ │
│  │                           │ Save Result                       │ │
│  │                           ▼                                   │ │
│  │  ┌─────────────────────────────────────────────────────────┐ │ │
│  │  │            Database Layer (models.py)                   │ │ │
│  │  │                                                          │ │ │
│  │  │  ┌───────────────────────────────────────────────────┐ │ │ │
│  │  │  │           SQLite Database                         │ │ │ │
│  │  │  │       (linkedin_categorizer.db)                   │ │ │ │
│  │  │  │                                                    │ │ │ │
│  │  │  │  Table: classified_posts                          │ │ │ │
│  │  │  │  ├─ id (primary key)                              │ │ │ │
│  │  │  │  ├─ post_id (unique, indexed)                     │ │ │ │
│  │  │  │  ├─ post_text                                     │ │ │ │
│  │  │  │  ├─ author                                        │ │ │ │
│  │  │  │  ├─ url                                           │ │ │ │
│  │  │  │  ├─ category (indexed)                            │ │ │ │
│  │  │  │  ├─ confidence                                    │ │ │ │
│  │  │  │  └─ created_at (indexed)                          │ │ │ │
│  │  │  │                                                    │ │ │ │
│  │  │  │  Ring Buffer: Max 100 posts (FIFO)                │ │ │ │
│  │  │  └───────────────────────────────────────────────────┘ │ │ │
│  │  └─────────────────────────────────────────────────────────┘ │ │
│  └───────────────────────────────────────────────────────────────┘ │
└─────────────────────────────────────────────────────────────────────┘
                                ▲
                                │ HTTP GET
                                │
┌───────────────────────────────┴─────────────────────────────────────┐
│                      USER'S BROWSER (New Tab)                       │
│  ┌───────────────────────────────────────────────────────────────┐ │
│  │                  Saved Posts Web UI                           │ │
│  │            (http://127.0.0.1:5000/ui/saved-posts)             │ │
│  │                                                               │ │
│  │  ┌────────────────────────────────────────────────────────┐  │ │
│  │  │  Filter: [Category Dropdown ▼]         📊 42 posts     │  │ │
│  │  └────────────────────────────────────────────────────────┘  │ │
│  │  ┌────────────────────────────────────────────────────────┐  │ │
│  │  │  Post 1                          [Job Posting] 87%     │  │ │
│  │  │  "We are hiring..."              2025-01-15            │  │ │
│  │  │  [View on LinkedIn]                                    │  │ │
│  │  └────────────────────────────────────────────────────────┘  │ │
│  │  ┌────────────────────────────────────────────────────────┐  │ │
│  │  │  Post 2                    [Thought Leadership] 75%    │  │ │
│  │  │  "In my opinion..."              2025-01-15            │  │ │
│  │  │  [View on LinkedIn]                                    │  │ │
│  │  └────────────────────────────────────────────────────────┘  │ │
│  └───────────────────────────────────────────────────────────────┘ │
└─────────────────────────────────────────────────────────────────────┘


┌─────────────────────────────────────────────────────────────────────┐
│                    Extension Options Page                           │
│                  (chrome-extension://[id]/options.html)             │
│  ┌───────────────────────────────────────────────────────────────┐ │
│  │  Category Management                                          │ │
│  │  ┌────────────────────────────────────────────────────────┐  │ │
│  │  │  ☑ Enable categorization on LinkedIn                   │  │ │
│  │  └────────────────────────────────────────────────────────┘  │ │
│  │  ┌────────────────────────────────────────────────────────┐  │ │
│  │  │  Job Posting                              [Edit] [Del]  │  │ │
│  │  │  Job opportunities, hiring announcements                │  │ │
│  │  └────────────────────────────────────────────────────────┘  │ │
│  │  ┌────────────────────────────────────────────────────────┐  │ │
│  │  │  Thought Leadership                       [Edit] [Del]  │  │ │
│  │  │  Industry insights, opinions, advice                    │  │ │
│  │  └────────────────────────────────────────────────────────┘  │ │
│  │                                                               │ │
│  │  [+ Add Category]  [Save All Changes]                        │ │
│  └───────────────────────────────────────────────────────────────┘ │
│                           │                                         │
│                           │ chrome.storage.sync                     │
│                           ▼                                         │
│  ┌───────────────────────────────────────────────────────────────┐ │
│  │             Chrome Storage API                                │ │
│  │  {                                                            │ │
│  │    categories: [...],                                         │ │
│  │    enabled: true,                                             │ │
│  │    serverUrl: "http://127.0.0.1:5000"                         │ │
│  │  }                                                            │ │
│  └───────────────────────────────────────────────────────────────┘ │
└─────────────────────────────────────────────────────────────────────┘
```

## Data Flow

### Classification Flow

```
1. User scrolls LinkedIn feed
   │
   ├─▶ MutationObserver detects new posts
   │
2. Content Script extracts post data
   │   - Text content (via selectors)
   │   - Author name
   │   - Post URL
   │   - Generate post_id (hash)
   │
3. Check cache
   │
   ├─ HIT  ──▶ Use cached result (instant)
   │
   └─ MISS ──▶ 4. Queue for classification
              │
              5. Batch & throttle requests
              │
              6. Send HTTP POST to Flask server
              │   {
              │     text: "...",
              │     categories: [...],
              │     post_id: "...",
              │     author: "...",
              │     url: "..."
              │   }
              │
              7. Server processes request
              │   │
              │   ├─▶ Generate text embedding (384D)
              │   ├─▶ Generate category embeddings
              │   ├─▶ Calculate cosine similarities
              │   ├─▶ Select best match (if >0.3)
              │   │
              │   └─▶ 8. Save to database
              │       │
              │       └─▶ Ring buffer management
              │           (delete oldest if >100 posts)
              │
              9. Return result to extension
              │   {
              │     category: "Job Posting",
              │     confidence: 0.87,
              │     saved: true
              │   }
              │
              10. Extension receives result
              │
              11. Cache result (1hr TTL)
              │
              12. Render badge on post
                  │
                  └─▶ User sees colored badge
```

### Storage Flow

```
Extension Options Page
   │
   ├─ User creates/edits category
   │  {
   │    id: "job-posting",
   │    name: "Job Posting",
   │    description: "Job opportunities...",
   │    examples: "hiring, job opening..."
   │  }
   │
   ├─▶ Save to chrome.storage.sync
   │   (syncs across devices)
   │
   └─▶ Trigger storage.onChanged event
       │
       └─▶ Content script receives update
           │
           ├─▶ Clear local cache
           ├─▶ Remove all existing badges
           └─▶ Re-classify all posts with new categories
```

## Component Responsibilities

### Content Script (content.js)

**Responsibilities**:
- DOM detection and monitoring
- Text extraction from posts
- Post deduplication (hashing)
- Request batching and throttling
- Server communication
- Cache management
- Badge rendering
- Error handling (offline mode)

**Key Functions**:
- `detectAndProcessPosts()` - Find and process visible posts
- `extractPostData()` - Extract text, author, URL from post DOM
- `classifyPost()` - Send classification request to server
- `overlayBadge()` - Render category badge on post
- `startObserver()` - Watch for DOM changes

### Flask Server (app.py)

**Responsibilities**:
- HTTP request handling
- Request validation
- CORS configuration
- Error handling
- Logging
- Database coordination

**Key Endpoints**:
- `/api/health` - Health check
- `/api/classify` - Single classification
- `/api/classify-batch` - Batch classification
- `/api/saved-posts` - Query posts
- `/ui/saved-posts` - Render web UI

### Classification Engine (embeddings.py)

**Responsibilities**:
- Model loading and management
- Text preprocessing
- Embedding generation
- Similarity calculation
- Category selection
- Confidence scoring

**Key Methods**:
- `_load_model()` - Load SentenceTransformers model
- `build_category_representation()` - Create category text
- `classify()` - Single text classification
- `batch_classify()` - Multiple texts classification

### Database Layer (models.py)

**Responsibilities**:
- Database schema definition
- ORM mapping
- CRUD operations
- Ring buffer implementation
- Query optimization

**Key Methods**:
- `save_post()` - Save classified post (with ring buffer)
- `get_posts()` - Query posts with filters
- `get_categories()` - List unique categories
- `get_post_count()` - Count posts

## Communication Protocols

### Extension ↔ Server

**Protocol**: HTTP/1.1
**Format**: JSON
**Authentication**: None (local-only)
**CORS**: Enabled for chrome-extension://*

**Request Headers**:
```
Content-Type: application/json
Origin: chrome-extension://[extension-id]
```

**Response Headers**:
```
Content-Type: application/json
Access-Control-Allow-Origin: chrome-extension://*
```

### Extension Internal

**Protocol**: Chrome Extension Messaging
**Storage**: chrome.storage.sync (with local fallback)

**Messages**:
- `storage.onChanged` - Category updates
- Cache updates (in-memory Map)

## Scalability Considerations

### Current Design (Single User)
- ✅ SQLite sufficient
- ✅ Single-threaded Flask sufficient
- ✅ No authentication needed
- ✅ Local-only binding secure

### Scaling to Multi-User

**Database**:
- Replace SQLite with PostgreSQL
- Add user_id column to posts table
- Implement proper indexing

**Server**:
- Add authentication (JWT, API keys)
- Use gunicorn/uwsgi with workers
- Add rate limiting per user
- Implement caching (Redis)

**Extension**:
- Add user login flow
- Store auth token in chrome.storage
- Send token with requests

**Deployment**:
- Containerize with Docker
- Deploy behind load balancer
- Use CDN for static assets
- Add monitoring and logging

## Security Architecture

### Threat Model

**Protected Against**:
- ✅ SQL injection (SQLAlchemy ORM)
- ✅ XSS (No eval, sanitized inputs)
- ✅ CSRF (Local-only, no cookies)
- ✅ Unauthorized access (loopback binding)
- ✅ Data exfiltration (no external calls)

**Not Protected Against** (acceptable for local-only):
- ⚠️ Local malware (OS-level issue)
- ⚠️ Physical access (OS-level issue)
- ⚠️ Other extensions (Chrome sandboxing)

### Privacy Architecture

**Data Flow**:
1. LinkedIn post text → Extension
2. Extension → Local server (127.0.0.1)
3. Server → Local database
4. Database → Local disk

**No External Communication**:
- ❌ No cloud services
- ❌ No analytics
- ❌ No telemetry
- ❌ No third-party APIs

## Performance Architecture

### Caching Strategy

**Client-Side** (Extension):
- In-memory Map of classified posts
- TTL: 1 hour
- Eviction: Automatic on category updates

**Server-Side**:
- Model kept in memory (lazy load)
- No query caching (SQLite fast enough)

### Throttling Strategy

**DOM Observer**: 1000ms debounce
**Scroll Events**: 2000ms debounce
**API Requests**: Max 3 concurrent

### Optimization Techniques

1. **Batch Processing**: Multiple posts in single model inference
2. **Lazy Loading**: Model loads on first request
3. **Request Queuing**: Prevent server overload
4. **Efficient Selectors**: Minimize DOM traversal
5. **Minimal Re-renders**: Only update changed badges

## Deployment Architecture

### Development Setup (Current)
```
User's Machine
├── Chrome Browser (Extension)
└── Terminal (Flask Server)
    └── Python venv
        └── SQLite DB file
```

### Production Setup (Future)
```
User's Machine (Extension)
    │
    ├─ HTTPS ─▶ Cloud Server
    │           ├── nginx (reverse proxy)
    │           ├── gunicorn (WSGI)
    │           ├── Flask app
    │           ├── PostgreSQL
    │           └── Redis (cache)
    │
    └─ Optional: Self-hosted server on local network
```

## Technology Decisions Summary

| Component | Technology | Rationale |
|-----------|-----------|-----------|
| Extension | Manifest V3 | Future-proof, required for new extensions |
| Server | Flask | Lightweight, perfect for REST APIs |
| Model | SentenceTransformers | Best local embeddings library |
| Database | SQLite | Serverless, perfect for local app |
| Classification | Cosine Similarity | Zero-shot, flexible, interpretable |
| Storage | chrome.storage.sync | Built-in sync, persistent |
| Caching | In-memory Map | Fast, sufficient for short TTL |

## Monitoring & Debugging

### Logging

**Client-Side** (Browser Console):
```
[LinkedIn Categorizer] Initializing...
[LinkedIn Categorizer] Found 5 posts
[LinkedIn Categorizer] Server status: Online
```

**Server-Side** (server.log):
```
2025-01-15 10:30:00 - INFO - Classification request received
2025-01-15 10:30:00 - INFO - Classified as 'Job Posting' (0.87)
2025-01-15 10:30:00 - INFO - Saved post to database
```

### Health Monitoring

**Endpoints**:
- `/api/health` - Server status
- Extension popup shows status

**Metrics**:
- Server online/offline
- Classifier loaded status
- Number of posts classified

---

This architecture document provides a comprehensive overview of the system design, data flows, and component interactions.
