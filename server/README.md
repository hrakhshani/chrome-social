# LinkedIn Feed Categorizer - Flask Server

This is the backend server for the LinkedIn Feed Categorizer Chrome extension. It provides REST APIs for text classification using local embeddings and manages a SQLite database of classified posts.

## Features

- **Local AI Classification**: Uses SentenceTransformers (all-MiniLM-L6-v2) for semantic text classification
- **REST API**: Flask-based endpoints for classification and data retrieval
- **SQLite Database**: Stores up to 100 most recent classified posts (ring buffer)
- **Web UI**: Simple interface to view and filter saved posts
- **CORS Enabled**: Configured for Chrome extension origin
- **Batch Processing**: Supports single and batch classification requests

## Installation

### Prerequisites

- Python 3.10 or higher
- pip (Python package manager)
- 2GB+ RAM (for loading embeddings model)
- ~200MB disk space (for model and dependencies)

### Step-by-Step Setup

#### 1. Create Virtual Environment (Recommended)

**macOS/Linux:**
```bash
cd server
python3 -m venv venv
source venv/bin/activate
```

**Windows:**
```bash
cd server
python -m venv venv
venv\Scripts\activate
```

#### 2. Install Dependencies

```bash
pip install -r requirements.txt
```

This will install:
- Flask 3.0.0 - Web framework
- flask-cors 4.0.0 - CORS support
- sentence-transformers 2.2.2 - Embeddings model
- sqlalchemy 2.0.23 - Database ORM
- torch 2.1.2 - PyTorch (required by SentenceTransformers)
- numpy 1.24.3 - Numerical computing
- scikit-learn 1.3.2 - Cosine similarity

**Note**: First installation will take several minutes as it downloads PyTorch (~800MB) and the embeddings model (~80MB).

#### 3. Run the Server

```bash
python app.py
```

Expected output:
```
Loading embeddings model: all-MiniLM-L6-v2
Model loaded successfully
Starting LinkedIn Feed Categorizer server...
 * Running on http://127.0.0.1:5000
```

The server is now ready to accept requests from the Chrome extension.

## Configuration

### Change Port

Edit `app.py` (line 245):
```python
app.run(
    host='127.0.0.1',
    port=5000,  # Change this to your preferred port
    debug=False,
    threaded=True
)
```

If you change the port, update it in the extension options page as well.

### Change Embeddings Model

Edit `embeddings.py` (line 18):
```python
classifier = EmbeddingClassifier(
    model_name='all-MiniLM-L6-v2',  # Change to another SentenceTransformers model
    confidence_threshold=0.3
)
```

Recommended alternative models:
- `all-mpnet-base-v2` - Higher accuracy, larger (420MB), slower
- `all-MiniLM-L12-v2` - Balanced option (120MB)
- `paraphrase-multilingual-MiniLM-L12-v2` - Multilingual support (420MB)

See [SentenceTransformers models](https://www.sbert.net/docs/pretrained_models.html) for more options.

### Change Confidence Threshold

Edit `embeddings.py` (line 19):
```python
confidence_threshold=0.3  # Lower = more classifications, higher = more "Uncategorized"
```

Recommended range: 0.2 - 0.5

### Change Database Path

Edit `app.py` (line 37):
```python
db = Database('linkedin_categorizer.db')  # Change path as needed
```

### Change Ring Buffer Size

Edit `models.py` (line 88):
```python
if total_posts > 100:  # Change 100 to your desired maximum
```

## API Reference

### Base URL

```
http://127.0.0.1:5000
```

### Endpoints

#### 1. Health Check

Check if server is running and classifier is loaded.

**Request:**
```
GET /api/health
```

**Response:**
```json
{
  "status": "healthy",
  "service": "LinkedIn Feed Categorizer",
  "classifier_loaded": true
}
```

**Example:**
```bash
curl http://127.0.0.1:5000/api/health
```

---

#### 2. Classify Single Post

Classify a single post and optionally save it to the database.

**Request:**
```
POST /api/classify
Content-Type: application/json

{
  "text": "Post content to classify",
  "categories": [
    {
      "id": "job-posting",
      "name": "Job Posting",
      "description": "Job opportunities and hiring announcements",
      "examples": "hiring, job opening, apply now"
    },
    {
      "id": "thought-leadership",
      "name": "Thought Leadership",
      "description": "Industry insights and opinions",
      "examples": "I believe, in my opinion, lessons learned"
    }
  ],
  "post_id": "abc123",  // Optional: required for saving
  "author": "John Doe",  // Optional
  "url": "https://linkedin.com/feed/update/..."  // Optional
}
```

**Response:**
```json
{
  "category": "Job Posting",
  "category_id": "job-posting",
  "confidence": 0.87,
  "saved": true
}
```

**Example:**
```bash
curl -X POST http://127.0.0.1:5000/api/classify \
  -H "Content-Type: application/json" \
  -d '{
    "text": "We are hiring a Senior Software Engineer! Apply now at careers.company.com",
    "categories": [
      {
        "id": "job-posting",
        "name": "Job Posting",
        "description": "Job opportunities and hiring announcements",
        "examples": "hiring, job opening, apply now"
      }
    ],
    "post_id": "test123",
    "author": "Tech Company"
  }'
```

---

#### 3. Batch Classify

Classify multiple posts at once (more efficient than individual requests).

**Request:**
```
POST /api/classify-batch
Content-Type: application/json

{
  "posts": [
    {
      "text": "First post content",
      "post_id": "post1",
      "author": "Author 1",
      "url": "https://..."
    },
    {
      "text": "Second post content",
      "post_id": "post2",
      "author": "Author 2",
      "url": "https://..."
    }
  ],
  "categories": [...]  // Same as single classify
}
```

**Response:**
```json
{
  "results": [
    {
      "category": "Job Posting",
      "category_id": "job-posting",
      "confidence": 0.87,
      "saved": true
    },
    {
      "category": "Thought Leadership",
      "category_id": "thought-leadership",
      "confidence": 0.75,
      "saved": true
    }
  ]
}
```

---

#### 4. Get Saved Posts

Retrieve saved posts with optional filtering and pagination.

**Request:**
```
GET /api/saved-posts?category={category}&limit={limit}&offset={offset}
```

**Query Parameters:**
- `category` (optional): Filter by category name (e.g., "Job Posting")
- `limit` (optional): Number of posts to return (default: 50, max: 100)
- `offset` (optional): Pagination offset (default: 0)

**Response:**
```json
{
  "posts": [
    {
      "id": 1,
      "post_id": "abc123",
      "post_text": "Post content...",
      "author": "John Doe",
      "url": "https://...",
      "category": "Job Posting",
      "confidence": 0.87,
      "created_at": "2025-01-15T10:30:00"
    }
  ],
  "total": 42,
  "limit": 50,
  "offset": 0
}
```

**Examples:**
```bash
# Get all posts
curl http://127.0.0.1:5000/api/saved-posts

# Get only Job Posting category
curl http://127.0.0.1:5000/api/saved-posts?category=Job%20Posting

# Get posts 50-100
curl http://127.0.0.1:5000/api/saved-posts?limit=50&offset=50
```

---

#### 5. Get Categories

Get list of unique categories in the database.

**Request:**
```
GET /api/categories
```

**Response:**
```json
{
  "categories": [
    "Job Posting",
    "Thought Leadership",
    "Company News"
  ]
}
```

---

#### 6. Saved Posts UI

Web interface to view and filter saved posts.

**Request:**
```
GET /ui/saved-posts?category={category}
```

**Example:**
- View all: http://127.0.0.1:5000/ui/saved-posts
- Filter by category: http://127.0.0.1:5000/ui/saved-posts?category=Job%20Posting

## Database Schema

### ClassifiedPost Table

| Column       | Type     | Description                           |
|-------------|----------|---------------------------------------|
| id          | Integer  | Primary key (auto-increment)         |
| post_id     | String   | Unique post hash (indexed)           |
| post_text   | String   | Post content (max 5000 chars)        |
| author      | String   | Post author name (nullable)          |
| url         | String   | LinkedIn post URL (nullable)         |
| category    | String   | Classified category (indexed)        |
| confidence  | Float    | Classification confidence (0-1)      |
| created_at  | DateTime | Timestamp (indexed, UTC)             |

### Ring Buffer Logic

- Database automatically maintains 100 most recent posts
- When a new post is saved and total exceeds 100, oldest posts are deleted
- Deletion happens after successful save in the same transaction
- Posts are sorted by `created_at` for ring buffer management

## Testing

### 1. Test Server Startup

```bash
python app.py
```

Should see:
```
Loading embeddings model: all-MiniLM-L6-v2
Model loaded successfully
Starting LinkedIn Feed Categorizer server...
 * Running on http://127.0.0.1:5000
```

### 2. Test Health Endpoint

```bash
curl http://127.0.0.1:5000/api/health
```

Expected: `{"status": "healthy", ...}`

### 3. Test Classification

```bash
curl -X POST http://127.0.0.1:5000/api/classify \
  -H "Content-Type: application/json" \
  -d '{
    "text": "Excited to announce that we are hiring! Join our team as a Software Engineer.",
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
    ]
  }'
```

Expected: Should return `"category": "Job Posting"` with high confidence

### 4. Test Saved Posts Retrieval

```bash
curl http://127.0.0.1:5000/api/saved-posts
```

Expected: JSON array of saved posts (empty if none yet)

### 5. Test Web UI

Open browser: http://127.0.0.1:5000/ui/saved-posts

Expected: Should see saved posts interface

## Troubleshooting

### Issue: Server Won't Start

**Error:** `ModuleNotFoundError: No module named 'flask'`

**Solution:**
```bash
# Ensure virtual environment is activated
source venv/bin/activate  # macOS/Linux
venv\Scripts\activate     # Windows

# Reinstall dependencies
pip install -r requirements.txt
```

---

### Issue: Model Download Fails

**Error:** `OSError: Can't load tokenizer for 'all-MiniLM-L6-v2'`

**Solution:**
```bash
# Check internet connection
# Try manual download
python -c "from sentence_transformers import SentenceTransformer; SentenceTransformer('all-MiniLM-L6-v2')"

# If behind proxy, set environment variables
export HTTP_PROXY=http://proxy.example.com:8080
export HTTPS_PROXY=http://proxy.example.com:8080
```

---

### Issue: CORS Errors in Browser Console

**Error:** `Access-Control-Allow-Origin header is missing`

**Solution:** Already configured in `app.py`. If still occurring:
1. Check Chrome extension ID is correct
2. Ensure server restarted after code changes
3. Check `flask-cors` is installed: `pip show flask-cors`

---

### Issue: Out of Memory

**Error:** `RuntimeError: [enforce fail at alloc_cpu.cpp:114]`

**Solution:**
```python
# Use smaller model in embeddings.py
model_name='all-MiniLM-L6-v2'  # Current (80MB)
# Instead of:
model_name='all-mpnet-base-v2'  # (420MB)
```

---

### Issue: Slow Classification

**Observations:** First classification is slow (~5 seconds), subsequent ones fast

**Explanation:** Model loads lazily on first request. This is normal.

**Solution (if too slow):**
- Use smaller model (all-MiniLM-L6-v2 is already the smallest)
- Ensure running on CPU (GPU not required for this model size)
- Use batch endpoint for multiple posts

---

### Issue: Database Locked

**Error:** `sqlite3.OperationalError: database is locked`

**Solution:**
```bash
# Close any SQLite browser tools
# Check for zombie processes
ps aux | grep python

# If needed, delete and recreate database
rm linkedin_categorizer.db
python app.py  # Will create new database
```

---

### Issue: Categories Always "Uncategorized"

**Possible Causes:**
1. Confidence threshold too high
2. Category descriptions too vague
3. Post text too short

**Solutions:**
```python
# Lower threshold in embeddings.py
confidence_threshold=0.2  # Instead of 0.3

# Improve category descriptions in extension
# Add more specific examples and keywords
```

## Logging

Logs are written to:
- **Console**: stdout (visible in terminal)
- **File**: `server.log` (in server directory)

Log levels:
- `INFO`: Normal operations
- `WARNING`: Non-critical issues
- `ERROR`: Classification/database errors

View logs in real-time:
```bash
tail -f server.log
```

## Performance

### Benchmarks (on MacBook Pro M1)

- **Model loading**: ~3 seconds (first startup)
- **Single classification**: ~100-200ms
- **Batch classification (10 posts)**: ~400-600ms
- **Database save**: ~10-20ms
- **Memory usage**: ~400-600MB (with model loaded)

### Optimization Tips

1. **Use batch endpoint** for multiple posts (shares embedding computation)
2. **Keep server running** (don't restart frequently)
3. **Use smaller model** if memory constrained
4. **Increase concurrency** if needed (Flask threaded=True already enabled)

## Security Considerations

- **Local only**: Server binds to 127.0.0.1 (not accessible from network)
- **No authentication**: Not needed for local-only access
- **CORS restricted**: Only Chrome extension origins allowed
- **Input validation**: Text truncated to 2000 chars, SQL injection prevented by ORM
- **No sensitive data**: Posts are public LinkedIn content

## Deployment Notes

This server is designed for **local development only**. For production:

- [ ] Add authentication (JWT, API keys)
- [ ] Use PostgreSQL instead of SQLite
- [ ] Deploy behind reverse proxy (nginx)
- [ ] Enable HTTPS
- [ ] Add rate limiting
- [ ] Implement proper logging (rotating files)
- [ ] Add monitoring (Prometheus, Grafana)
- [ ] Use gunicorn or uwsgi instead of Flask dev server

## License

MIT License - Part of LinkedIn Feed Categorizer project
