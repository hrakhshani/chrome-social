// LinkedIn Feed Categorizer - IndexedDB Storage Manager
// Replaces the Flask server's SQLite database with local browser storage

const DB_NAME = 'LinkedInCategorizer';
const DB_VERSION = 1;
const MAX_SAVED_POSTS = 100;

const STORES = {
  POSTS: 'classified_posts',
  CACHE: 'classification_cache'
};

class StorageManager {
  constructor() {
    this.db = null;
    this.maxPosts = MAX_SAVED_POSTS;
  }

  async init() {
    if (this.db) return this.db;

    return new Promise((resolve, reject) => {
      const request = indexedDB.open(DB_NAME, DB_VERSION);

      request.onerror = () => {
        console.error('[Storage] Failed to open database:', request.error);
        reject(request.error);
      };

      request.onsuccess = () => {
        this.db = request.result;
        console.log('[Storage] Database opened successfully');
        resolve(this.db);
      };

      request.onupgradeneeded = (event) => {
        const db = event.target.result;

        // Create classified_posts store
        if (!db.objectStoreNames.contains(STORES.POSTS)) {
          const postsStore = db.createObjectStore(STORES.POSTS, { keyPath: 'post_id' });
          postsStore.createIndex('category', 'category', { unique: false });
          postsStore.createIndex('created_at', 'created_at', { unique: false });
          postsStore.createIndex('classified_at', 'classified_at', { unique: false });
        }

        // Create classification_cache store
        if (!db.objectStoreNames.contains(STORES.CACHE)) {
          const cacheStore = db.createObjectStore(STORES.CACHE, { keyPath: 'post_id' });
          cacheStore.createIndex('expires_at', 'expires_at', { unique: false });
        }

        console.log('[Storage] Database schema created/upgraded');
      };
    });
  }

  async ensureDB() {
    if (!this.db) {
      await this.init();
    }
    return this.db;
  }

  // ===== SAVED POSTS =====

  async savePost(post) {
    const db = await this.ensureDB();

    const postData = {
      post_id: post.post_id || post.id,
      post_text: post.post_text || post.text,
      author: post.author || '',
      author_image_url: post.author_image_url || post.authorImageUrl || '',
      url: post.url || '',
      category: post.category,
      category_id: post.category_id || this.normalizeCategoryId(post.category),
      confidence: post.confidence || 0,
      likes_count: post.likes_count || post.likesCount || 0,
      comments_count: post.comments_count || post.commentsCount || 0,
      created_at: post.created_at || new Date().toISOString(),
      classified_at: new Date().toISOString()
    };

    return new Promise((resolve, reject) => {
      const transaction = db.transaction([STORES.POSTS], 'readwrite');
      const store = transaction.objectStore(STORES.POSTS);

      const request = store.put(postData);

      request.onsuccess = async () => {
        // Enforce ring buffer - delete oldest posts if over limit
        await this.enforcePostLimit();
        resolve(true);
      };

      request.onerror = () => {
        console.error('[Storage] Error saving post:', request.error);
        reject(request.error);
      };
    });
  }

  async enforcePostLimit() {
    const db = await this.ensureDB();

    return new Promise((resolve, reject) => {
      const transaction = db.transaction([STORES.POSTS], 'readwrite');
      const store = transaction.objectStore(STORES.POSTS);
      const countRequest = store.count();

      countRequest.onsuccess = () => {
        const count = countRequest.result;
        if (count <= this.maxPosts) {
          resolve();
          return;
        }

        // Need to delete oldest posts
        const toDelete = count - this.maxPosts;
        const index = store.index('created_at');
        const cursorRequest = index.openCursor();
        let deleted = 0;

        cursorRequest.onsuccess = (event) => {
          const cursor = event.target.result;
          if (cursor && deleted < toDelete) {
            store.delete(cursor.primaryKey);
            deleted++;
            cursor.continue();
          } else {
            resolve();
          }
        };

        cursorRequest.onerror = () => reject(cursorRequest.error);
      };

      countRequest.onerror = () => reject(countRequest.error);
    });
  }

  async getPosts({ category = null, limit = 50, offset = 0 } = {}) {
    const db = await this.ensureDB();

    return new Promise((resolve, reject) => {
      const transaction = db.transaction([STORES.POSTS], 'readonly');
      const store = transaction.objectStore(STORES.POSTS);
      const index = store.index('created_at');
      const posts = [];

      // Get all posts sorted by created_at descending
      const cursorRequest = index.openCursor(null, 'prev');

      cursorRequest.onsuccess = (event) => {
        const cursor = event.target.result;
        if (cursor) {
          const post = cursor.value;

          // Apply category filter if specified (case-insensitive)
          const categoryLower = category ? category.toLowerCase() : null;
          if (!category || post.category?.toLowerCase() === categoryLower || post.category_id?.toLowerCase() === categoryLower) {
            if (posts.length >= offset && posts.length < offset + limit) {
              posts.push(post);
            }
          }

          cursor.continue();
        } else {
          resolve(posts);
        }
      };

      cursorRequest.onerror = () => reject(cursorRequest.error);
    });
  }

  async getAllPosts() {
    const db = await this.ensureDB();

    return new Promise((resolve, reject) => {
      const transaction = db.transaction([STORES.POSTS], 'readonly');
      const store = transaction.objectStore(STORES.POSTS);
      const request = store.getAll();

      request.onsuccess = () => {
        // Sort by created_at descending
        const posts = request.result.sort((a, b) =>
          new Date(b.created_at) - new Date(a.created_at)
        );
        resolve(posts);
      };

      request.onerror = () => reject(request.error);
    });
  }

  async getPostCount() {
    const db = await this.ensureDB();

    return new Promise((resolve, reject) => {
      const transaction = db.transaction([STORES.POSTS], 'readonly');
      const store = transaction.objectStore(STORES.POSTS);
      const request = store.count();

      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
  }

  async getCategories() {
    const posts = await this.getAllPosts();
    const categories = new Map();

    posts.forEach(post => {
      if (post.category) {
        // Use lowercase key for case-insensitive grouping
        const categoryKey = post.category.toLowerCase();
        if (!categories.has(categoryKey)) {
          categories.set(categoryKey, {
            name: post.category,
            id: post.category_id || this.normalizeCategoryId(post.category),
            count: 0
          });
        }
        categories.get(categoryKey).count++;
      }
    });

    return Array.from(categories.values());
  }

  async deletePost(postId) {
    const db = await this.ensureDB();

    return new Promise((resolve, reject) => {
      const transaction = db.transaction([STORES.POSTS], 'readwrite');
      const store = transaction.objectStore(STORES.POSTS);
      const request = store.delete(postId);

      request.onsuccess = () => resolve(true);
      request.onerror = () => reject(request.error);
    });
  }

  async clearAllPosts() {
    const db = await this.ensureDB();

    return new Promise((resolve, reject) => {
      const transaction = db.transaction([STORES.POSTS], 'readwrite');
      const store = transaction.objectStore(STORES.POSTS);
      const request = store.clear();

      request.onsuccess = () => resolve(true);
      request.onerror = () => reject(request.error);
    });
  }

  // ===== CLASSIFICATION CACHE =====

  async getCachedClassification(postId) {
    const db = await this.ensureDB();

    return new Promise((resolve, reject) => {
      const transaction = db.transaction([STORES.CACHE], 'readonly');
      const store = transaction.objectStore(STORES.CACHE);
      const request = store.get(postId);

      request.onsuccess = () => {
        const result = request.result;
        if (result && new Date(result.expires_at) > new Date()) {
          resolve(result);
        } else {
          resolve(null);
        }
      };

      request.onerror = () => reject(request.error);
    });
  }

  async cacheClassification(postId, category, categoryId, confidence, ttlMs = 3600000) {
    const db = await this.ensureDB();

    const cacheData = {
      post_id: postId,
      category,
      category_id: categoryId,
      confidence,
      cached_at: new Date().toISOString(),
      expires_at: new Date(Date.now() + ttlMs).toISOString()
    };

    return new Promise((resolve, reject) => {
      const transaction = db.transaction([STORES.CACHE], 'readwrite');
      const store = transaction.objectStore(STORES.CACHE);
      const request = store.put(cacheData);

      request.onsuccess = () => resolve(true);
      request.onerror = () => reject(request.error);
    });
  }

  async clearExpiredCache() {
    const db = await this.ensureDB();

    return new Promise((resolve, reject) => {
      const transaction = db.transaction([STORES.CACHE], 'readwrite');
      const store = transaction.objectStore(STORES.CACHE);
      const index = store.index('expires_at');
      const now = new Date().toISOString();
      const range = IDBKeyRange.upperBound(now);
      const cursorRequest = index.openCursor(range);

      cursorRequest.onsuccess = (event) => {
        const cursor = event.target.result;
        if (cursor) {
          store.delete(cursor.primaryKey);
          cursor.continue();
        } else {
          resolve();
        }
      };

      cursorRequest.onerror = () => reject(cursorRequest.error);
    });
  }

  async clearAllCache() {
    const db = await this.ensureDB();

    return new Promise((resolve, reject) => {
      const transaction = db.transaction([STORES.CACHE], 'readwrite');
      const store = transaction.objectStore(STORES.CACHE);
      const request = store.clear();

      request.onsuccess = () => resolve(true);
      request.onerror = () => reject(request.error);
    });
  }

  // ===== UTILITIES =====

  normalizeCategoryId(name) {
    if (!name) return '';
    return String(name).trim().toLowerCase().replace(/\s+/g, '-');
  }

  async exportData() {
    const posts = await this.getAllPosts();
    return {
      exported_at: new Date().toISOString(),
      total_posts: posts.length,
      posts
    };
  }

  async importData(data) {
    if (!data || !data.posts || !Array.isArray(data.posts)) {
      throw new Error('Invalid import data format');
    }

    for (const post of data.posts) {
      await this.savePost(post);
    }

    return data.posts.length;
  }
}

// Export singleton instance
const storageManager = new StorageManager();

// Export for use in other scripts
if (typeof module !== 'undefined' && module.exports) {
  module.exports = { StorageManager, storageManager };
}
