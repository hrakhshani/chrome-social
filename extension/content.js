// LinkedIn Feed Categorizer - Content Script
// Detects posts, extracts content, classifies via local server, and overlays badges

(function() {
  'use strict';

  const CONFIG = {
    BATCH_DELAY: 500, // ms to wait before processing batch
    MAX_CONCURRENT: 3,
    CACHE_EXPIRY: 3600000, // 1 hour
    HEALTH_TIMEOUT: 3000,
    REQUEST_TIMEOUT: 10000,
  };

  let isEnabled = true;
  let categories = [];
  let processedPosts = new Map(); // postId -> {category, confidence, timestamp}
  let pendingPosts = new Set();
  let processingQueue = [];
  let activeRequests = 0;
  let batchTimer = null;
  let serverOnline = true;

  async function sendServerRequest(path, { method = 'GET', headers, body, timeout } = {}) {
    try {
      const response = await chrome.runtime.sendMessage({
        type: 'SERVER_REQUEST',
        request: {
          path,
          method,
          headers,
          body,
          timeout: timeout || CONFIG.REQUEST_TIMEOUT
        }
      });
      return response;
    } catch (error) {
      console.warn('[LinkedIn Categorizer] Background request failed:', error.message);
      return {
        ok: false,
        status: 0,
        error: error.message
      };
    }
  }

  // ===== INITIALIZATION =====
  async function init() {
    console.log('[LinkedIn Categorizer] Initializing...');

    // Load settings
    const settings = await chrome.storage.sync.get(['enabled', 'categories']);
    isEnabled = settings.enabled !== false;
    categories = settings.categories || getDefaultCategories();

    if (!isEnabled) {
      console.log('[LinkedIn Categorizer] Extension disabled');
      return;
    }

    // Check server health
    await checkServerHealth();

    // Start observing feed
    startObserver();

    // Process initial posts
    setTimeout(() => detectAndProcessPosts(), 1000);
  }

  function getDefaultCategories() {
    return [
      {
        id: 'job-posting',
        name: 'Job Posting',
        description: 'Job opportunities, hiring announcements, career openings',
        examples: 'hiring, job opening, we are looking for, join our team'
      },
      {
        id: 'thought-leadership',
        name: 'Thought Leadership',
        description: 'Industry insights, opinions, advice, and professional perspectives',
        examples: 'I believe, in my opinion, lessons learned, best practices'
      },
      {
        id: 'company-news',
        name: 'Company News',
        description: 'Company announcements, product launches, business updates',
        examples: 'proud to announce, excited to share, launching, new product'
      },
      {
        id: 'personal-achievement',
        name: 'Personal Achievement',
        description: 'Career milestones, certifications, promotions, awards',
        examples: 'thrilled to announce, happy to share, achieved, certified, promoted'
      }
    ];
  }

  // ===== SERVER COMMUNICATION =====
  async function checkServerHealth() {
    const response = await sendServerRequest('/api/health', {
      timeout: CONFIG.HEALTH_TIMEOUT
    });

    serverOnline = !!(response && response.ok);
    if (serverOnline) {
      console.log('[LinkedIn Categorizer] Server status: Online');
    } else {
      console.warn('[LinkedIn Categorizer] Server offline:', response?.error || `status ${response?.status}`);
    }
  }

  async function classifyPost(postData) {
    if (!serverOnline) {
      return { category: 'Offline', confidence: 0, offline: true };
    }

    try {
      const response = await sendServerRequest('/api/classify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          text: postData.text,
          categories: categories,
          post_id: postData.id,
          author: postData.author,
          author_image_url: postData.authorImageUrl,
          likes_count: postData.likesCount,
          comments_count: postData.commentsCount,
          url: postData.url
        })
      });

      if (!response || !response.ok) {
        throw new Error(response?.error || `Server error: ${response?.status || 'unknown'}`);
      }

      const result = response.data;
      serverOnline = true;
      return result;
    } catch (error) {
      console.error('[LinkedIn Categorizer] Classification error:', error);
      serverOnline = false;
      return { category: 'Error', confidence: 0, offline: true };
    }
  }

  // ===== POST DETECTION =====
  function detectAndProcessPosts() {
    const postElements = findPostElements();
    console.log(`[LinkedIn Categorizer] Found ${postElements.length} posts`);

    postElements.forEach(element => {
      if (element.dataset.lfcProcessed) return;

      const postData = extractPostData(element);
      if (!postData || !postData.text) return;

      element.dataset.lfcProcessed = 'true';
      element.dataset.lfcPostId = postData.id;

      // Check cache
      const cached = processedPosts.get(postData.id);
      if (cached && (Date.now() - cached.timestamp < CONFIG.CACHE_EXPIRY)) {
        overlayBadge(element, cached.category, cached.confidence);
        return;
      }

      // Add to queue
      if (!pendingPosts.has(postData.id)) {
        pendingPosts.add(postData.id);
        processingQueue.push({ element, postData });
        scheduleBatchProcess();
      }
    });
  }

  function findPostElements() {
    // Multiple selectors for robustness
    const selectors = [
      'div.feed-shared-update-v2',
      'div[data-urn*="urn:li:activity"]',
      'div.feed-shared-update-v2__description-wrapper',
    ];

    const posts = [];
    selectors.forEach(selector => {
      document.querySelectorAll(selector).forEach(el => {
        // Find the root post container
        const postContainer = el.closest('div.feed-shared-update-v2') || el;
        if (!posts.includes(postContainer)) {
          posts.push(postContainer);
        }
      });
    });

    return posts;
  }

  function extractPostData(element) {
    try {
      // Extract text content
      let text = '';

      // Try multiple selectors for post content
      const contentSelectors = [
        '.feed-shared-update-v2__description',
        '.feed-shared-text__text-view',
        '.feed-shared-inline-show-more-text',
        '[dir="ltr"]'
      ];

      for (const selector of contentSelectors) {
        const contentEl = element.querySelector(selector);
        if (contentEl) {
          text = contentEl.innerText || contentEl.textContent || '';
          if (text.length > 20) break;
        }
      }

      // Fallback: get all text
      if (!text || text.length < 20) {
        text = element.innerText || element.textContent || '';
      }

      // Clean text
      text = cleanText(text);

      if (!text || text.length < 10) {
        return null;
      }

      // Extract author
      let author = '';
      const authorSelectors = [
        '.feed-shared-actor__name',
        '.update-components-actor__name',
        '[data-control-name="actor"]'
      ];

      for (const selector of authorSelectors) {
        const authorEl = element.querySelector(selector);
        if (authorEl) {
          author = (authorEl.innerText || authorEl.textContent || '').trim();
          if (author) break;
        }
      }

      // Extract post URL
      let url = '';
      const linkEl = element.querySelector('a[href*="/feed/update/"]');
      if (linkEl) {
        url = linkEl.href;
      }

      // Extract author image
      let authorImageUrl = '';
      const avatarSelectors = [
        'img.feed-shared-actor__avatar-image',
        'img.update-components-actor__avatar-image',
        'img[data-delayed-url]',
        'img.profile-rail-card__member-photo',
        'img.presence-entity__image'
      ];

      for (const selector of avatarSelectors) {
        const imgEl = element.querySelector(selector);
        if (imgEl) {
          authorImageUrl = imgEl.src || imgEl.dataset.delayedUrl || '';
          if (authorImageUrl) break;
        }
      }

      if (!authorImageUrl) {
        const bgEl = element.querySelector('.feed-shared-actor__avatar, .update-components-actor__image');
        if (bgEl) {
          const bg = window.getComputedStyle(bgEl).backgroundImage;
          const match = bg && bg.match(/url\\(["']?(.*?)["']?\\)/);
          if (match && match[1]) {
            authorImageUrl = match[1];
          }
        }
      }

      // Extract engagement counts
      const likesCount = extractCount(element, [
        '.social-details-social-counts__reactions .t-12',
        '.social-details-social-counts__reactions span[aria-hidden="true"]',
        '.social-details-social-counts__count-value',
        '[data-test-reactions-count]'
      ]);

      const commentsCount = extractCount(element, [
        '.comment-icon + span',
        'button[data-control-name*="comments_count"] span',
        '.social-details-social-counts__comments .t-12',
        '[data-test-comments-count]'
      ]);

      // Generate stable ID
      const id = generatePostId(text, author, url);

      return { id, text, author, url, authorImageUrl, likesCount, commentsCount };
    } catch (error) {
      console.error('[LinkedIn Categorizer] Error extracting post data:', error);
      return null;
    }
  }

  function cleanText(text) {
    return text
      .replace(/…see more$/i, '')
      .replace(/see less$/i, '')
      .replace(/\s+/g, ' ')
      .trim()
      .substring(0, 2000); // Limit length
  }

  function generatePostId(text, author, url) {
    const content = `${text.substring(0, 200)}|${author}|${url}`;
    return simpleHash(content);
  }

  function simpleHash(str) {
    let hash = 0;
    for (let i = 0; i < str.length; i++) {
      const char = str.charCodeAt(i);
      hash = ((hash << 5) - hash) + char;
      hash = hash & hash; // Convert to 32-bit integer
    }
    return Math.abs(hash).toString(36);
  }

  function extractCount(element, selectors) {
    for (const selector of selectors) {
      const el = element.querySelector(selector);
      if (el) {
        const raw = (el.innerText || el.textContent || '').trim();
        const parsed = parseCount(raw);
        if (!isNaN(parsed)) {
          return parsed;
        }
      }
    }
    return 0;
  }

  function parseCount(text) {
    if (!text) return 0;
    const cleaned = text.replace(/[,\\s]/g, '').toLowerCase();
    const match = cleaned.match(/(\\d+(?:\\.\\d+)?)([km]?)/);
    if (!match) return 0;
    let value = parseFloat(match[1]);
    const suffix = match[2];
    if (suffix === 'k') value *= 1000;
    if (suffix === 'm') value *= 1000000;
    return Math.round(value);
  }

  // ===== BATCH PROCESSING =====
  function scheduleBatchProcess() {
    if (batchTimer) {
      clearTimeout(batchTimer);
    }
    batchTimer = setTimeout(() => {
      processBatch();
    }, CONFIG.BATCH_DELAY);
  }

  async function processBatch() {
    while (processingQueue.length > 0 && activeRequests < CONFIG.MAX_CONCURRENT) {
      const item = processingQueue.shift();
      if (!item) continue;

      activeRequests++;
      processPost(item.element, item.postData)
        .finally(() => {
          activeRequests--;
          pendingPosts.delete(item.postData.id);
        });
    }

    // Schedule next batch if queue not empty
    if (processingQueue.length > 0) {
      scheduleBatchProcess();
    }
  }

  async function processPost(element, postData) {
    try {
      const result = await classifyPost(postData);

      // Cache result
      processedPosts.set(postData.id, {
        category: result.category,
        confidence: result.confidence || 0,
        timestamp: Date.now(),
        offline: result.offline
      });

      // Overlay badge
      overlayBadge(element, result.category, result.confidence || 0, result.offline);
    } catch (error) {
      console.error('[LinkedIn Categorizer] Error processing post:', error);
      overlayBadge(element, 'Error', 0, false);
    }
  }

  // ===== BADGE OVERLAY =====
  function overlayBadge(element, category, confidence, offline = false) {
    // Remove existing badge
    const existing = element.querySelector('.lfc-badge');
    if (existing) {
      existing.remove();
    }

    const badge = document.createElement('div');
    badge.className = 'lfc-badge';

    let displayText = category;
    let badgeClass = 'lfc-badge-default';

    if (offline) {
      badgeClass = 'lfc-badge-offline';
      displayText = '⚠ Offline';
    } else if (category === 'Error') {
      badgeClass = 'lfc-badge-error';
      displayText = '⚠ Error';
    } else if (category === 'Uncategorized') {
      badgeClass = 'lfc-badge-uncategorized';
      displayText = 'Uncategorized';
    } else {
      badgeClass = getCategoryClass(category);
    }

    badge.className = `lfc-badge ${badgeClass}`;
    badge.textContent = displayText;
    badge.title = `Category: ${category}\nConfidence: ${(confidence * 100).toFixed(1)}%`;

    // Position badge
    element.style.position = 'relative';
    element.appendChild(badge);
  }

  function getCategoryClass(category) {
    const categoryId = category.toLowerCase().replace(/\s+/g, '-');
    const colorMap = {
      'job-posting': 'lfc-badge-job',
      'thought-leadership': 'lfc-badge-thought',
      'company-news': 'lfc-badge-news',
      'personal-achievement': 'lfc-badge-achievement',
    };
    return colorMap[categoryId] || 'lfc-badge-default';
  }

  // ===== MUTATION OBSERVER =====
  let observerThrottle = null;

  function startObserver() {
    const observer = new MutationObserver((mutations) => {
      if (observerThrottle) return;

      observerThrottle = setTimeout(() => {
        detectAndProcessPosts();
        observerThrottle = null;
      }, 1000);
    });

    // Observe feed container
    const feedContainer = document.querySelector('main') || document.body;
    observer.observe(feedContainer, {
      childList: true,
      subtree: true
    });

    console.log('[LinkedIn Categorizer] Observer started');
  }

  // ===== SCROLL HANDLER =====
  let scrollThrottle = null;

  window.addEventListener('scroll', () => {
    if (scrollThrottle) return;

    scrollThrottle = setTimeout(() => {
      detectAndProcessPosts();
      scrollThrottle = null;
    }, 2000);
  }, { passive: true });

  // ===== STORAGE LISTENER =====
  chrome.storage.onChanged.addListener((changes, namespace) => {
    if (changes.categories) {
      categories = changes.categories.newValue || getDefaultCategories();
      console.log('[LinkedIn Categorizer] Categories updated');
      // Clear cache to re-classify with new categories
      processedPosts.clear();
      // Remove all existing badges
      document.querySelectorAll('.lfc-badge').forEach(badge => badge.remove());
      document.querySelectorAll('[data-lfc-processed]').forEach(el => {
        delete el.dataset.lfcProcessed;
      });
      detectAndProcessPosts();
    }

    if (changes.enabled) {
      isEnabled = changes.enabled.newValue !== false;
      if (!isEnabled) {
        document.querySelectorAll('.lfc-badge').forEach(badge => badge.remove());
      } else {
        init();
      }
    }
  });

  // ===== START =====
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
