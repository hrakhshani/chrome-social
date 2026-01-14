# LinkedIn Feed Categorizer

An intelligent Chrome extension that automatically categorizes LinkedIn feed posts using local AI embeddings, overlays visible category labels on posts, and saves classified posts for later review.

## Overview

This project consists of two main components:
1. **Chrome Extension** (Manifest V3) - Content script that detects LinkedIn posts, extracts content, and overlays category badges
2. **Flask Server** - Local Python server with SentenceTransformers embeddings model for semantic classification

## Key Features

- **Automatic Categorization**: Posts are classified in real-time as you scroll LinkedIn
- **Visual Labels**: Color-coded badges overlay on each post showing the category
- **Custom Categories**: Define your own categories with descriptions and examples
- **Privacy-First**: All data stays local - no cloud services or external APIs
- **Saved Posts Database**: Stores up to 100 most recent classified posts in SQLite
- **Web UI**: View and filter saved posts by category
- **Intelligent Caching**: Avoids redundant classifications with local cache
- **Offline Detection**: Shows "Offline" badge when server is unreachable

## Project Structure

```
chrom-ext-2/
├── extension/              # Chrome extension files
│   ├── manifest.json       # Extension manifest (Manifest V3)
│   ├── content.js          # Main content script for LinkedIn
│   ├── content.css         # Badge styles
│   ├── options.html        # Settings/categories management page
│   ├── options.js          # Options page logic
│   ├── options.css         # Options page styles
│   ├── popup.html          # Extension popup
│   └── popup.js            # Popup logic
│
├── server/                 # Flask server
│   ├── app.py              # Main Flask application & REST APIs
│   ├── models.py           # SQLAlchemy database models
│   ├── embeddings.py       # SentenceTransformers classifier
│   ├── requirements.txt    # Python dependencies
│   ├── templates/          # Flask templates
│   │   └── saved_posts.html
│   └── README.md           # Server-specific documentation
│
└── README.md               # This file
```

## Quick Start

### 1. Set Up the Flask Server

```bash
# Navigate to server directory
cd server

# Create virtual environment (recommended)
python3 -m venv venv

# Activate virtual environment
# On macOS/Linux:
source venv/bin/activate
# On Windows:
venv\Scripts\activate

# Install dependencies
pip install -r requirements.txt

# Run the server
python app.py
```

The server will start on `http://127.0.0.1:5000`. On first run, it will download the `all-MiniLM-L6-v2` model (~80MB).

### 2. Load the Chrome Extension

1. Open Chrome and navigate to `chrome://extensions/`
2. Enable "Developer mode" (toggle in top-right)
3. Click "Load unpacked"
4. Select the `extension` folder from this project
5. The extension icon should appear in your toolbar

### 3. Configure Categories

1. Click the extension icon and select "Manage Categories" (or right-click extension icon → Options)
2. Review the default categories or create your own
3. Each category should have:
   - **Name**: Display name (e.g., "Job Posting")
   - **Description**: Semantic description to guide classification
   - **Examples**: Keywords/phrases commonly found in this category
4. Click "Save All Changes"

### 4. Use on LinkedIn

1. Navigate to [linkedin.com/feed](https://www.linkedin.com/feed/)
2. As you scroll, badges will appear on posts showing their category
3. Hover over badges to see confidence scores
4. Posts are automatically saved to the local database

### 5. View Saved Posts

- Click extension icon → "View Saved Posts"
- Or visit `http://127.0.0.1:5000/ui/saved-posts` directly
- Filter by category and view post history

## How It Works

### Classification Pipeline

1. **Detection**: MutationObserver watches for new posts in the LinkedIn feed
2. **Extraction**: Post text, author, and URL are extracted using robust DOM selectors
3. **Deduplication**: Post hash is generated to prevent duplicate classifications
4. **Classification**: Text is sent to Flask server via REST API
5. **Embedding**: SentenceTransformers generates embeddings for post and categories
6. **Matching**: Cosine similarity determines best category match
7. **Overlay**: Badge is injected into post DOM with color-coded category
8. **Storage**: Post metadata and classification saved to SQLite

### Category Matching

Categories are represented as embeddings of their name + description + examples. The classifier:
- Generates embeddings for the post text (truncated to 2000 chars)
- Computes cosine similarity with each category embedding
- Returns the highest-scoring category if above threshold (default: 0.3)
- Returns "Uncategorized" if below threshold

### Caching & Performance

- **Client-side cache**: Classified posts cached in memory for 1 hour
- **Batch processing**: Posts are queued and processed with concurrency limit
- **Debouncing**: Scroll events throttled to reduce redundant processing
- **Offline handling**: Failed requests trigger offline mode to prevent spam

## Configuration

### Extension Settings

Available in Options page (`chrome://extensions/` → Details → Extension options):
- Enable/disable categorization
- Manage categories (CRUD operations)
- Test server connection
- Open saved posts viewer

### Server Configuration

Edit `app.py` to customize:
- **Port**: Default `5000` (line 245)
- **Model**: Default `all-MiniLM-L6-v2` (embeddings.py line 18)
- **Confidence threshold**: Default `0.3` (embeddings.py line 18)
- **Database path**: Default `linkedin_categorizer.db` (models.py)
- **Ring buffer size**: Default 100 posts (models.py line 88)

## API Endpoints

### Health Check
```
GET /api/health
Response: {"status": "healthy", "classifier_loaded": true}
```

### Classify Single Post
```
POST /api/classify
Body: {
  "text": "Post content...",
  "categories": [...],
  "post_id": "abc123",
  "author": "John Doe",
  "url": "https://..."
}
Response: {
  "category": "Job Posting",
  "category_id": "job-posting",
  "confidence": 0.87,
  "saved": true
}
```

### Batch Classify
```
POST /api/classify-batch
Body: {
  "posts": [{...}, {...}],
  "categories": [...]
}
Response: {"results": [{...}, {...}]}
```

### Get Saved Posts
```
GET /api/saved-posts?category=Job+Posting&limit=50&offset=0
Response: {
  "posts": [...],
  "total": 100,
  "limit": 50,
  "offset": 0
}
```

## Testing

### Test Server Connection
```bash
curl http://127.0.0.1:5000/api/health
```

### Test Classification
```bash
curl -X POST http://127.0.0.1:5000/api/classify \
  -H "Content-Type: application/json" \
  -d '{
    "text": "We are hiring a Senior Software Engineer! Apply now.",
    "categories": [
      {
        "id": "job-posting",
        "name": "Job Posting",
        "description": "Job opportunities and hiring announcements",
        "examples": "hiring, job opening, apply now"
      }
    ]
  }'
```

### Manual DOM Testing

1. Open LinkedIn feed and DevTools Console
2. Run: `document.querySelectorAll('.feed-shared-update-v2').length`
3. Should return the number of visible posts
4. Check for badges: `document.querySelectorAll('.lfc-badge').length`

## Troubleshooting

### Badges Not Appearing

- Check if extension is enabled (icon should be colored, not greyed out)
- Open DevTools Console and look for `[LinkedIn Categorizer]` logs
- Verify you're on `linkedin.com/feed/` (not homepage or other pages)
- Check if server is running: `curl http://127.0.0.1:5000/api/health`
- Clear extension cache: go to Options → Save (this resets processed posts)

### Server Connection Failed

- Ensure Flask server is running: `python app.py` in server directory
- Check firewall/antivirus isn't blocking port 5000
- Verify URL in extension Options matches server (default: `http://127.0.0.1:5000`)
- Test connection: Click "Test Server Connection" in Options

### Classification Quality Issues

- Add more descriptive category descriptions
- Include relevant example keywords/phrases
- Adjust confidence threshold in `server/embeddings.py` (default: 0.3)
- Use more specific category names
- Check server logs: `tail -f server/server.log`

### LinkedIn DOM Changes

LinkedIn frequently updates their UI. If posts aren't detected:
1. Open DevTools and inspect post structure
2. Update selectors in `content.js` (lines 155-170)
3. Look for elements with class patterns like `feed-shared-*`

## Design Decisions

### Why Local Embeddings?

- **Privacy**: No data leaves your machine
- **Cost**: No API fees
- **Speed**: No network latency for cloud APIs
- **Offline**: Works without internet (after model download)

### Why Manifest V3?

- Required for new Chrome extensions (V2 deprecated in 2024)
- Better security with service workers vs background pages
- More restrictive but future-proof

### Why SQLite Ring Buffer?

- Simple, serverless database
- Automatic size management (100 posts max)
- No manual cleanup needed
- Sufficient for local MVP use case

### Why Cosine Similarity?

- Fast and effective for semantic similarity
- Works well with sentence embeddings
- No training required (zero-shot classification)
- Threshold-based for "Uncategorized" handling

### Why Chrome Storage Sync?

- Categories sync across devices (with fallback to local)
- Persists extension updates
- Simple API vs complex state management

## Limitations

- **LinkedIn Only**: Only works on linkedin.com/feed
- **Text-Only**: Doesn't analyze images, videos, or links
- **English-Optimized**: Model trained primarily on English
- **No Automation**: Read-only (doesn't like/comment/message)
- **DOM Dependent**: May break if LinkedIn changes HTML structure
- **Single User**: No multi-user support or authentication

## Future Enhancements

- [ ] Export saved posts to CSV/JSON
- [ ] Custom badge positions/styles
- [ ] Multi-language support
- [ ] Category analytics dashboard
- [ ] Browser notifications for specific categories
- [ ] Integration with other social platforms
- [ ] Custom embedding models
- [ ] Cloud sync option (optional)

## Requirements

- **Browser**: Chrome 88+ or Chromium-based browser
- **Python**: 3.10 or higher
- **OS**: macOS, Windows, or Linux
- **RAM**: 2GB+ recommended (for embeddings model)
- **Disk**: ~200MB for model and dependencies

## License

MIT License - see LICENSE file for details

## Contributing

Contributions welcome! Please:
1. Fork the repository
2. Create a feature branch
3. Test thoroughly on LinkedIn
4. Submit a pull request

## Support

For issues or questions:
- Check Troubleshooting section above
- Review server logs: `server/server.log`
- Check browser console for extension errors
- Open a GitHub issue with details

## Acknowledgments

- [SentenceTransformers](https://www.sbert.net/) for embeddings
- [Flask](https://flask.palletsprojects.com/) for web framework
- LinkedIn for the platform (please respect their Terms of Service)
