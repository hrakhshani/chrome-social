"""
Flask server for LinkedIn Feed Categorizer
Provides REST APIs for classification and saved posts management
"""
from flask import Flask, request, jsonify, render_template
from flask_cors import CORS
import logging
import sys
from datetime import datetime
from urllib.parse import urlparse
from embeddings import EmbeddingClassifier
from models import Database

# Configure logging
logging.basicConfig(
    level=logging.INFO,
    format='%(asctime)s - %(name)s - %(levelname)s - %(message)s',
    handlers=[
        logging.StreamHandler(sys.stdout),
        logging.FileHandler('server.log')
    ]
)
logger = logging.getLogger(__name__)

# Initialize Flask app
app = Flask(__name__)

# Configure CORS - Allow requests from Chrome extension
CORS(app, resources={
    r"/api/*": {
        "origins": [
            "chrome-extension://*",
            "http://localhost:*",
            "http://127.0.0.1:*"
        ],
        "methods": ["GET", "POST", "OPTIONS"],
        "allow_headers": ["Content-Type"]
    }
})

# Initialize components
db = Database('linkedin_categorizer.db')
classifier = None


def initialize_classifier():
    """Initialize the embedding classifier (lazy loading)"""
    global classifier
    if classifier is None:
        logger.info("Initializing embeddings classifier...")
        try:
            classifier = EmbeddingClassifier(
                model_name='Qwen/Qwen3-Embedding-4B',
                confidence_threshold=0.01
            )
            logger.info("Classifier initialized successfully")
        except Exception as e:
            logger.error(f"Failed to initialize classifier: {e}")
            raise


# ===== UI HELPERS =====

def build_initials(author: str) -> str:
    """Create initials for avatar placeholders"""
    if not author:
        return "IN"
    parts = [p for p in author.strip().split() if p]
    if not parts:
        return "IN"
    if len(parts) == 1:
        return parts[0][:2].upper()
    return (parts[0][0] + parts[1][0]).upper()


def derive_headline(author: str, post_text: str) -> str:
    """
    Best-effort headline/title for a LinkedIn-like card.
    Prefers text hinted in the author string, otherwise falls back to the first content line.
    """
    if author:
        for separator in [" · ", " - ", " — ", "|"]:
            if separator in author:
                candidate = author.split(separator, 1)[1].strip()
                if len(candidate) >= 3:
                    return candidate
    if post_text:
        for line in post_text.split("\n"):
            line = line.strip()
            if not line:
                continue
            if len(line) > 120:
                return f"{line[:117]}..."
            if len(line) >= 10:
                return line
    return "LinkedIn member"


def extract_domain(url: str) -> str:
    """Return a friendly domain label for link previews"""
    if not url:
        return "linkedin.com"
    domain = urlparse(url).netloc or "linkedin.com"
    return domain.replace("www.", "")


def accent_color(seed: str) -> str:
    """Deterministic color selection for avatars/pills"""
    palette = [
        "#0a66c2",  # LinkedIn blue
        "#665ed0",
        "#00897b",
        "#c37d16",
        "#a22c29",
        "#4a6fa5",
    ]
    total = sum(ord(ch) for ch in seed) or 1
    return palette[total % len(palette)]


def format_timestamp(timestamp_str: str) -> str:
    """Human-friendly date for cards"""
    if not timestamp_str:
        return "Saved just now"
    try:
        dt = datetime.fromisoformat(timestamp_str)
    except Exception:
        return "Saved recently"
    return dt.strftime("Saved on %b %d, %Y")


def enrich_posts(raw_posts):
    """Augment raw post dictionaries with LinkedIn-like display fields"""
    enriched = []
    for post in raw_posts:
        author_name = (post.get('author') or '').strip() or "LinkedIn Member"
        post_text = post.get('post_text') or ''
        enriched.append({
            **post,
            'author_name': author_name,
            'initials': build_initials(author_name),
            'headline': derive_headline(post.get('author') or '', post_text),
            'link_domain': extract_domain(post.get('url')),
            'accent_color': accent_color(author_name + (post.get('category') or '')),
            'created_display': format_timestamp(post.get('created_at')),
            'preview_line': post_text.split('\n')[0][:160] if post_text else '',
            'author_image_url': post.get('author_image_url'),
            'likes_count': post.get('likes_count') or 0,
            'comments_count': post.get('comments_count') or 0
        })
    return enriched


# ===== API ENDPOINTS =====

@app.route('/api/health', methods=['GET'])
def health_check():
    """Health check endpoint"""
    return jsonify({
        'status': 'healthy',
        'service': 'LinkedIn Feed Categorizer',
        'classifier_loaded': classifier is not None
    }), 200


@app.route('/api/classify', methods=['POST'])
def classify_post():
    """
    Classify a single post.

    Request body:
    {
        "text": "Post content...",
        "categories": [{"id": "...", "name": "...", "description": "...", "examples": "..."}],
        "post_id": "optional_post_id",
        "author": "optional_author",
        "url": "optional_url"
    }

    Response:
    {
        "category": "Category Name",
        "category_id": "category-id",
        "confidence": 0.85,
        "saved": true
    }
    """
    try:
        # Initialize classifier if needed
        if classifier is None:
            initialize_classifier()

        data = request.json

        # Validate input
        if not data or 'text' not in data or 'categories' not in data:
            return jsonify({
                'error': 'Missing required fields: text, categories'
            }), 400

        text = data['text']
        categories = data['categories']
        post_id = data.get('post_id')
        author = data.get('author')
        author_image_url = data.get('author_image_url')
        url = data.get('url')
        likes_count = data.get('likes_count')
        comments_count = data.get('comments_count')

        if not text or not categories:
            return jsonify({
                'error': 'Text and categories must not be empty'
            }), 400

        # Classify
        result = classifier.classify(text, categories)

        # Save to database if post_id provided
        saved = False
        if post_id:
            try:
                db.save_post(
                    post_id=post_id,
                    post_text=text,
                    author=author,
                    author_image_url=author_image_url,
                    url=url,
                    category=result['category'],
                    confidence=result['confidence'],
                    likes_count=likes_count,
                    comments_count=comments_count
                )
                saved = True
            except Exception as e:
                logger.error(f"Error saving post: {e}")

        return jsonify({
            'category': result['category'],
            'category_id': result.get('category_id'),
            'confidence': result['confidence'],
            'saved': saved
        }), 200

    except Exception as e:
        logger.error(f"Classification error: {e}")
        return jsonify({
            'error': str(e),
            'category': 'Error',
            'confidence': 0.0
        }), 500


@app.route('/api/classify-batch', methods=['POST'])
def classify_batch():
    """
    Classify multiple posts at once.

    Request body:
    {
        "posts": [
            {"text": "...", "post_id": "...", "author": "...", "url": "..."},
            ...
        ],
        "categories": [...]
    }

    Response:
    {
        "results": [
            {"category": "...", "confidence": 0.85, "saved": true},
            ...
        ]
    }
    """
    try:
        if classifier is None:
            initialize_classifier()

        data = request.json

        if not data or 'posts' not in data or 'categories' not in data:
            return jsonify({
                'error': 'Missing required fields: posts, categories'
            }), 400

        posts = data['posts']
        categories = data['categories']

        if not posts or not categories:
            return jsonify({
                'error': 'Posts and categories must not be empty'
            }), 400

        # Extract texts
        texts = [post['text'] for post in posts]

        # Batch classify
        results = classifier.batch_classify(texts, categories)

        # Save posts
        for i, (post, result) in enumerate(zip(posts, results)):
            post_id = post.get('post_id')
            if post_id:
                try:
                    db.save_post(
                        post_id=post_id,
                        post_text=post['text'],
                        author=post.get('author'),
                        author_image_url=post.get('author_image_url'),
                        url=post.get('url'),
                        category=result['category'],
                        confidence=result['confidence'],
                        likes_count=post.get('likes_count'),
                        comments_count=post.get('comments_count')
                    )
                    result['saved'] = True
                except Exception as e:
                    logger.error(f"Error saving post {post_id}: {e}")
                    result['saved'] = False

        return jsonify({
            'results': results
        }), 200

    except Exception as e:
        logger.error(f"Batch classification error: {e}")
        return jsonify({
            'error': str(e)
        }), 500


@app.route('/api/saved-posts', methods=['GET'])
def get_saved_posts():
    """
    Get saved posts with optional filtering.

    Query params:
    - category: Filter by category (optional). When provided (and not 'all'),
      pagination is disabled and all matching posts are returned.
    - limit: Number of posts to return (default: 50, max: 100) when not filtering
    - offset: Offset for pagination (default: 0) when not filtering

    Response:
    {
        "posts": [...],
        "total": 100,
        "limit": 50,
        "offset": 0,
        "has_more": true,
        "pagination_enabled": true
    }
    """
    try:
        category = request.args.get('category')
        is_filtered = category and category.lower() != 'all'

        if is_filtered:
            total = db.get_post_count(category=category)
            posts = db.get_posts(category=category, limit=None, offset=0)
            limit = total
            offset = 0
            has_more = False
        else:
            limit = min(int(request.args.get('limit', 50)), 100)
            offset = int(request.args.get('offset', 0))
            posts = db.get_posts(category=None, limit=limit, offset=offset)
            total = db.get_post_count(category=None)
            has_more = (offset + len(posts)) < total

        return jsonify({
            'posts': posts,
            'total': total,
            'limit': limit,
            'offset': offset,
            'has_more': has_more,
            'pagination_enabled': not is_filtered
        }), 200

    except Exception as e:
        logger.error(f"Error fetching posts: {e}")
        return jsonify({
            'error': str(e)
        }), 500


@app.route('/api/categories', methods=['GET'])
def get_categories():
    """Get list of unique categories in the database"""
    try:
        categories = db.get_categories()
        return jsonify({
            'categories': categories
        }), 200
    except Exception as e:
        logger.error(f"Error fetching categories: {e}")
        return jsonify({
            'error': str(e)
        }), 500


# ===== UI ENDPOINTS =====

@app.route('/')
def index():
    """Root endpoint"""
    return jsonify({
        'service': 'LinkedIn Feed Categorizer API',
        'version': '1.0.0',
        'endpoints': {
            'health': '/api/health',
            'classify': '/api/classify',
            'classify_batch': '/api/classify-batch',
            'saved_posts': '/api/saved-posts',
            'categories': '/api/categories',
            'ui': '/ui/saved-posts'
        }
    })


@app.route('/ui/saved-posts')
def saved_posts_ui():
    """Web UI for viewing saved posts"""
    try:
        # Get all categories for filter
        categories = db.get_categories()

        # Get selected category from query params
        selected_category = (request.args.get('category') or 'all').strip()
        is_filtered = selected_category.lower() != 'all'
        category_filter = selected_category if is_filtered else None

        # Get posts
        raw_posts = db.get_posts(
            category=category_filter,
            limit=None if is_filtered else 100
        )
        posts = enrich_posts(raw_posts)

        return render_template(
            'saved_posts.html',
            posts=posts,
            categories=categories,
            selected_category=selected_category,
            pagination_enabled=not is_filtered
        )
    except Exception as e:
        logger.error(f"Error rendering saved posts UI: {e}")
        return f"Error loading saved posts: {str(e)}", 500


# ===== ERROR HANDLERS =====

@app.errorhandler(404)
def not_found(error):
    return jsonify({'error': 'Endpoint not found'}), 404


@app.errorhandler(500)
def internal_error(error):
    logger.error(f"Internal server error: {error}")
    return jsonify({'error': 'Internal server error'}), 500


# ===== MAIN =====

if __name__ == '__main__':
    logger.info("Starting LinkedIn Feed Categorizer server...")

    # Initialize classifier on startup (optional - can be lazy loaded)
    try:
        initialize_classifier()
    except Exception as e:
        logger.warning(f"Could not initialize classifier on startup: {e}")
        logger.warning("Classifier will be initialized on first request")

    # Run server
    app.run(
        host='127.0.0.1',
        port=5000,
        debug=False,
        threaded=True
    )
