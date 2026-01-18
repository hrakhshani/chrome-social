// LinkedIn Feed Categorizer - Background Service Worker
// Handles OpenAI API calls and storage operations

const OPENAI_API_URL = 'https://api.openai.com/v1/chat/completions';
const DEFAULT_MODEL = 'gpt-4o-mini';
const REQUEST_TIMEOUT = 30000;
const MAX_RETRIES = 2;

// ===== SETTINGS MANAGEMENT =====

async function getSettings() {
  const localData = await chrome.storage.local.get(['openaiApiKey']);
  const syncData = await chrome.storage.sync.get(['openaiModel', 'categories', 'enabled', 'savePosts']);

  return {
    apiKey: localData.openaiApiKey || null,
    model: syncData.openaiModel || DEFAULT_MODEL,
    categories: syncData.categories || getDefaultCategories(),
    enabled: syncData.enabled !== false,
    savePosts: syncData.savePosts !== false
  };
}

function getDefaultCategories() {
  return [
    { id: 'job-posting', name: 'Job Posting', description: 'Job opportunities, hiring announcements', examples: 'hiring, job opening, we are looking for' },
    { id: 'thought-leadership', name: 'Thought Leadership', description: 'Industry insights, opinions, advice', examples: 'I believe, in my opinion, lessons learned' },
    { id: 'company-news', name: 'Company News', description: 'Company announcements, product launches', examples: 'proud to announce, launching, new product' },
    { id: 'personal-achievement', name: 'Personal Achievement', description: 'Career milestones, certifications, awards', examples: 'thrilled to announce, achieved, promoted' }
  ];
}

// ===== OPENAI CLASSIFICATION =====

function buildClassificationPrompt(postText, categories) {
  const categoryList = categories.map(c => {
    let desc = `- "${c.name}" (id: "${c.id}")`;
    if (c.description) desc += `: ${c.description}`;
    if (c.examples) desc += ` Examples: ${c.examples}`;
    return desc;
  }).join('\n');

  return `You are a LinkedIn post classifier. Analyze the following post and classify it into exactly ONE of the available categories.

Available categories:
${categoryList}

Post to classify:
"""
${postText.substring(0, 1500)}
"""

Instructions:
1. Determine which category best fits the post's primary purpose
2. If unclear, use category_id "uncategorized"
3. Assign a confidence score between 0.0 and 1.0

Respond with ONLY a valid JSON object (no markdown):
{"category_id": "<id>", "category_name": "<name>", "confidence": <0.0-1.0>}`;
}

function parseClassificationResponse(content) {
  try {
    let jsonStr = content.trim();
    if (jsonStr.startsWith('```')) {
      jsonStr = jsonStr.replace(/```json?\n?/g, '').replace(/```/g, '').trim();
    }

    const result = JSON.parse(jsonStr);

    if (result.category_id && result.category_name !== undefined) {
      return {
        category: result.category_name,
        category_id: result.category_id,
        confidence: Math.max(0, Math.min(1, result.confidence || 0.5))
      };
    }

    throw new Error('Invalid response format');
  } catch (error) {
    console.error('[Background] Failed to parse response:', content, error);
    return {
      category: 'Uncategorized',
      category_id: 'uncategorized',
      confidence: 0
    };
  }
}

async function classifyPost(postData, categories, apiKey, model) {
  if (!apiKey) {
    return {
      category: 'Setup Required',
      category_id: 'setup-required',
      confidence: 0,
      error: 'API key not configured'
    };
  }

  const postText = postData.text || postData.post_text || '';
  if (!postText || postText.length < 10) {
    return {
      category: 'Uncategorized',
      category_id: 'uncategorized',
      confidence: 0
    };
  }

  const prompt = buildClassificationPrompt(postText, categories);

  for (let attempt = 0; attempt <= MAX_RETRIES; attempt++) {
    try {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), REQUEST_TIMEOUT);

      const response = await fetch(OPENAI_API_URL, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${apiKey}`
        },
        body: JSON.stringify({
          model: model,
          messages: [
            { role: 'system', content: 'You are a precise post classifier. Always respond with valid JSON only.' },
            { role: 'user', content: prompt }
          ],
          max_tokens: 100,
          temperature: 0.1
        }),
        signal: controller.signal
      });

      clearTimeout(timeoutId);

      if (!response.ok) {
        const errorData = await response.json().catch(() => ({}));

        if (response.status === 429) {
          const retryAfter = parseInt(response.headers.get('retry-after') || '5', 10);
          await new Promise(r => setTimeout(r, retryAfter * 1000));
          continue;
        }

        if (response.status === 401) {
          return { category: 'API Error', category_id: 'api-error', confidence: 0, error: 'Invalid API key' };
        }

        throw new Error(errorData.error?.message || `API error: ${response.status}`);
      }

      const data = await response.json();
      const content = data.choices?.[0]?.message?.content || '';

      return parseClassificationResponse(content);

    } catch (error) {
      if (error.name === 'AbortError') {
        if (attempt < MAX_RETRIES) continue;
        return { category: 'Error', category_id: 'error', confidence: 0, error: 'Request timed out' };
      }

      if (attempt === MAX_RETRIES) {
        console.error('[Background] Classification failed:', error);
        return { category: 'Error', category_id: 'error', confidence: 0, error: error.message };
      }

      await new Promise(r => setTimeout(r, 1000 * (attempt + 1)));
    }
  }
}

async function validateApiKey(apiKey) {
  if (!apiKey) {
    return { valid: false, error: 'No API key provided' };
  }

  try {
    const response = await fetch('https://api.openai.com/v1/models', {
      method: 'GET',
      headers: { 'Authorization': `Bearer ${apiKey}` },
      signal: AbortSignal.timeout(10000)
    });

    if (response.ok) {
      return { valid: true };
    } else if (response.status === 401) {
      return { valid: false, error: 'Invalid API key' };
    } else {
      const data = await response.json().catch(() => ({}));
      return { valid: false, error: data.error?.message || `API error: ${response.status}` };
    }
  } catch (error) {
    return { valid: false, error: error.message || 'Connection failed' };
  }
}

// ===== INDEXEDDB STORAGE =====

const DB_NAME = 'LinkedInCategorizer';
const DB_VERSION = 1;
const MAX_SAVED_POSTS = 100;

let dbInstance = null;

async function getDB() {
  if (dbInstance) return dbInstance;

  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);

    request.onerror = () => reject(request.error);

    request.onsuccess = () => {
      dbInstance = request.result;
      resolve(dbInstance);
    };

    request.onupgradeneeded = (event) => {
      const db = event.target.result;

      if (!db.objectStoreNames.contains('classified_posts')) {
        const store = db.createObjectStore('classified_posts', { keyPath: 'post_id' });
        store.createIndex('category', 'category', { unique: false });
        store.createIndex('created_at', 'created_at', { unique: false });
      }

      if (!db.objectStoreNames.contains('classification_cache')) {
        const cache = db.createObjectStore('classification_cache', { keyPath: 'post_id' });
        cache.createIndex('expires_at', 'expires_at', { unique: false });
      }
    };
  });
}

async function savePost(post) {
  const db = await getDB();

  const postData = {
    post_id: post.post_id || post.id,
    post_text: post.post_text || post.text,
    author: post.author || '',
    author_image_url: post.author_image_url || post.authorImageUrl || '',
    url: post.url || '',
    category: post.category,
    category_id: post.category_id,
    confidence: post.confidence || 0,
    likes_count: post.likes_count || post.likesCount || 0,
    comments_count: post.comments_count || post.commentsCount || 0,
    created_at: post.created_at || new Date().toISOString(),
    classified_at: new Date().toISOString()
  };

  return new Promise((resolve, reject) => {
    const tx = db.transaction(['classified_posts'], 'readwrite');
    const store = tx.objectStore('classified_posts');

    store.put(postData).onsuccess = async () => {
      // Enforce ring buffer
      const countReq = store.count();
      countReq.onsuccess = () => {
        const count = countReq.result;
        if (count > MAX_SAVED_POSTS) {
          const index = store.index('created_at');
          const cursor = index.openCursor();
          let deleted = 0;
          const toDelete = count - MAX_SAVED_POSTS;

          cursor.onsuccess = (e) => {
            const c = e.target.result;
            if (c && deleted < toDelete) {
              store.delete(c.primaryKey);
              deleted++;
              c.continue();
            }
          };
        }
      };
      resolve(true);
    };

    tx.onerror = () => reject(tx.error);
  });
}

async function getPosts({ category = null, limit = 50, offset = 0 } = {}) {
  const db = await getDB();

  return new Promise((resolve, reject) => {
    const tx = db.transaction(['classified_posts'], 'readonly');
    const store = tx.objectStore('classified_posts');
    const request = store.getAll();

    request.onsuccess = () => {
      let posts = request.result.sort((a, b) => new Date(b.created_at) - new Date(a.created_at));

      if (category) {
        posts = posts.filter(p => p.category === category || p.category_id === category);
      }

      const total = posts.length;
      posts = posts.slice(offset, offset + limit);

      resolve({ posts, total, hasMore: offset + limit < total });
    };

    request.onerror = () => reject(request.error);
  });
}

async function getCategories() {
  const db = await getDB();

  return new Promise((resolve, reject) => {
    const tx = db.transaction(['classified_posts'], 'readonly');
    const store = tx.objectStore('classified_posts');
    const request = store.getAll();

    request.onsuccess = () => {
      const categories = new Map();
      request.result.forEach(post => {
        if (post.category) {
          if (!categories.has(post.category)) {
            categories.set(post.category, { name: post.category, id: post.category_id, count: 0 });
          }
          categories.get(post.category).count++;
        }
      });
      resolve(Array.from(categories.values()));
    };

    request.onerror = () => reject(request.error);
  });
}

async function deletePost(postId) {
  const db = await getDB();

  return new Promise((resolve, reject) => {
    const tx = db.transaction(['classified_posts'], 'readwrite');
    tx.objectStore('classified_posts').delete(postId).onsuccess = () => resolve(true);
    tx.onerror = () => reject(tx.error);
  });
}

async function clearAllPosts() {
  const db = await getDB();

  return new Promise((resolve, reject) => {
    const tx = db.transaction(['classified_posts'], 'readwrite');
    tx.objectStore('classified_posts').clear().onsuccess = () => resolve(true);
    tx.onerror = () => reject(tx.error);
  });
}

async function getCachedClassification(postId) {
  const db = await getDB();

  return new Promise((resolve, reject) => {
    const tx = db.transaction(['classification_cache'], 'readonly');
    const request = tx.objectStore('classification_cache').get(postId);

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

async function cacheClassification(postId, category, categoryId, confidence, ttlMs = 3600000) {
  const db = await getDB();

  const cacheData = {
    post_id: postId,
    category,
    category_id: categoryId,
    confidence,
    cached_at: new Date().toISOString(),
    expires_at: new Date(Date.now() + ttlMs).toISOString()
  };

  return new Promise((resolve, reject) => {
    const tx = db.transaction(['classification_cache'], 'readwrite');
    tx.objectStore('classification_cache').put(cacheData).onsuccess = () => resolve(true);
    tx.onerror = () => reject(tx.error);
  });
}

async function clearCache() {
  const db = await getDB();

  return new Promise((resolve, reject) => {
    const tx = db.transaction(['classification_cache'], 'readwrite');
    tx.objectStore('classification_cache').clear().onsuccess = () => resolve(true);
    tx.onerror = () => reject(tx.error);
  });
}

async function exportData() {
  const { posts } = await getPosts({ limit: 10000 });
  return {
    exported_at: new Date().toISOString(),
    total_posts: posts.length,
    posts
  };
}

// ===== MESSAGE HANDLER =====

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  const { type } = message;

  if (type === 'OPEN_OPTIONS_PAGE') {
    chrome.runtime.openOptionsPage();
    return false;
  }

  if (type === 'CLASSIFY_POST') {
    handleClassifyPost(message).then(sendResponse);
    return true;
  }

  if (type === 'CLASSIFY_BATCH') {
    handleClassifyBatch(message).then(sendResponse);
    return true;
  }

  if (type === 'VALIDATE_API_KEY') {
    validateApiKey(message.apiKey).then(sendResponse);
    return true;
  }

  if (type === 'GET_STATUS') {
    handleGetStatus().then(sendResponse);
    return true;
  }

  if (type === 'GET_SAVED_POSTS') {
    getPosts(message.options || {}).then(sendResponse).catch(e => sendResponse({ error: e.message }));
    return true;
  }

  if (type === 'GET_CATEGORIES') {
    getCategories().then(sendResponse).catch(e => sendResponse({ error: e.message }));
    return true;
  }

  if (type === 'DELETE_POST') {
    deletePost(message.postId).then(sendResponse).catch(e => sendResponse({ error: e.message }));
    return true;
  }

  if (type === 'CLEAR_ALL_POSTS') {
    clearAllPosts().then(sendResponse).catch(e => sendResponse({ error: e.message }));
    return true;
  }

  if (type === 'CLEAR_CACHE') {
    clearCache().then(sendResponse).catch(e => sendResponse({ error: e.message }));
    return true;
  }

  if (type === 'EXPORT_DATA') {
    exportData().then(sendResponse).catch(e => sendResponse({ error: e.message }));
    return true;
  }

  return false;
});

async function handleClassifyPost(message) {
  const settings = await getSettings();

  if (!settings.apiKey) {
    return {
      category: 'Setup Required',
      category_id: 'setup-required',
      confidence: 0,
      error: 'API key not configured'
    };
  }

  const { post, categories } = message;
  const postId = post.id || post.post_id;

  // Check cache first
  const cached = await getCachedClassification(postId);
  if (cached) {
    return {
      category: cached.category,
      category_id: cached.category_id,
      confidence: cached.confidence,
      cached: true
    };
  }

  // Classify with OpenAI
  const result = await classifyPost(post, categories || settings.categories, settings.apiKey, settings.model);

  // Cache the result
  if (result.category_id && result.category_id !== 'error' && result.category_id !== 'setup-required') {
    await cacheClassification(postId, result.category, result.category_id, result.confidence);
  }

  // Save the post if enabled
  if (settings.savePosts && result.category_id && result.category_id !== 'error' && result.category_id !== 'setup-required') {
    await savePost({
      ...post,
      category: result.category,
      category_id: result.category_id,
      confidence: result.confidence
    });
    result.saved = true;
  }

  return result;
}

async function handleClassifyBatch(message) {
  const settings = await getSettings();

  if (!settings.apiKey) {
    return {
      results: message.posts.map(() => ({
        category: 'Setup Required',
        category_id: 'setup-required',
        confidence: 0,
        error: 'API key not configured'
      }))
    };
  }

  const { posts, categories } = message;
  const results = [];

  for (const post of posts) {
    const postId = post.id || post.post_id;

    // Check cache
    const cached = await getCachedClassification(postId);
    if (cached) {
      results.push({
        category: cached.category,
        category_id: cached.category_id,
        confidence: cached.confidence,
        cached: true
      });
      continue;
    }

    // Classify
    const result = await classifyPost(post, categories || settings.categories, settings.apiKey, settings.model);

    // Cache
    if (result.category_id && result.category_id !== 'error' && result.category_id !== 'setup-required') {
      await cacheClassification(postId, result.category, result.category_id, result.confidence);
    }

    // Save
    if (settings.savePosts && result.category_id && result.category_id !== 'error' && result.category_id !== 'setup-required') {
      await savePost({
        ...post,
        category: result.category,
        category_id: result.category_id,
        confidence: result.confidence
      });
      result.saved = true;
    }

    results.push(result);
  }

  return { results };
}

async function handleGetStatus() {
  const settings = await getSettings();

  return {
    configured: !!settings.apiKey,
    model: settings.model,
    enabled: settings.enabled
  };
}

// Initialize database on startup
getDB().catch(console.error);
