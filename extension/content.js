// LinkedIn Feed Categorizer - Content Script
// Detects posts, extracts content, classifies via OpenAI, and overlays badges

(function() {
  'use strict';

  const CONFIG = {
    BATCH_DELAY: 500, // ms to wait before processing batch
    MAX_CONCURRENT: 3,
    CACHE_EXPIRY: 3600000, // 1 hour
    STATUS_TIMEOUT: 3000,
    REQUEST_TIMEOUT: 30000,
    WARMUP_DURATION_MS: 50000, // time to auto-scroll and gather posts before freezing
    AUTO_SCROLL_INTERVAL_MS: 2000
  };

  let isEnabled = true;
  let apiConfigured = false;
  let categories = [];
  let processedPosts = new Map(); // postId -> {category, confidence, timestamp}
  let pendingPosts = new Set();
  let processingQueue = [];
  let activeRequests = 0;
  let batchTimer = null;
  let warmupTimer = null;
  let autoScrollInterval = null;
  let warmupActive = false;
  let feedFrozen = false;
  let countdownInterval = null;
  let feedObserver = null;
  let filterBarEl = null;
  let filterButtonsEl = null;
  let warmupOverlayEl = null;
  let warmupProgressFillEl = null;
  let activeFilter = 'all';
  let scrollHandler = null;
  let scanRound = 1;
  let lastFrozenScrollTop = 0;
  let hiddenBin = null;
  const filteredPlaceholders = new Map();

  async function sendClassifyRequest(post) {
    try {
      const response = await chrome.runtime.sendMessage({
        type: 'CLASSIFY_POST',
        post: post,
        categories: categories
      });
      return response;
    } catch (error) {
      console.warn('[LinkedIn Categorizer] Classification request failed:', error.message);
      return {
        category: 'Error',
        category_id: 'error',
        confidence: 0,
        error: error.message
      };
    }
  }

  async function checkApiStatus() {
    try {
      const response = await chrome.runtime.sendMessage({ type: 'GET_STATUS' });
      return response;
    } catch (error) {
      console.warn('[LinkedIn Categorizer] Status check failed:', error.message);
      return { configured: false, enabled: true };
    }
  }

  // ===== INITIALIZATION =====
  async function init() {
    console.log('[LinkedIn Categorizer] Initializing...');

    resetRuntimeState();

    // Load settings
    const settings = await chrome.storage.sync.get(['enabled', 'categories']);
    isEnabled = settings.enabled !== false;
    categories = settings.categories || getDefaultCategories();

    if (!isEnabled) {
      console.log('[LinkedIn Categorizer] Extension disabled');
      return;
    }

    // Check API status
    const status = await checkApiStatus();
    apiConfigured = status.configured;

    if (!apiConfigured) {
      console.log('[LinkedIn Categorizer] API not configured - showing setup required badges');
    }

    // Start observing feed
    startObserver();
    setupScrollListener();
    startWarmupSequence();

    // Process initial posts
    setTimeout(() => detectAndProcessPosts(), 500);
  }

  function resetRuntimeState() {
    clearTimeout(warmupTimer);
    clearInterval(autoScrollInterval);
    clearInterval(countdownInterval);
    warmupTimer = null;
    autoScrollInterval = null;
    countdownInterval = null;
    warmupActive = false;
    feedFrozen = false;
    activeFilter = 'all';
    scanRound = 1;
    lastFrozenScrollTop = 0;
    warmupProgressFillEl = null;
    filterButtonsEl = null;
    restoreAllFilteredPosts();
    removeHiddenBin();
    if (observerThrottle) {
      clearTimeout(observerThrottle);
      observerThrottle = null;
    }
    if (scrollThrottle) {
      clearTimeout(scrollThrottle);
      scrollThrottle = null;
    }
    stopObserver();
    removeScrollListener();
    removeWarmupOverlay();
    removeFilterBar();
    setBodyObscured(false);
  }

  function getDefaultCategories() {
    return [
      {
        id: 'promoted',
        name: 'Promoted',
        description: 'Sponsored content and advertisements',
        examples: 'LinkedIn ads, sponsored posts'
      },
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
        examples: 'thrilled to announce, happy to share, achieved, certified'
      }
    ];
  }

  // ===== CLASSIFICATION =====
  async function classifyPost(postData) {
    if (!apiConfigured) {
      return { category: 'Setup Required', category_id: 'setup-required', confidence: 0, needsSetup: true };
    }

    try {
      const result = await sendClassifyRequest(postData);

      if (result.error && result.category_id === 'setup-required') {
        apiConfigured = false;
        return { category: 'Setup Required', category_id: 'setup-required', confidence: 0, needsSetup: true };
      }

      return result;
    } catch (error) {
      console.error('[LinkedIn Categorizer] Classification error:', error);
      return { category: 'Error', category_id: 'error', confidence: 0 };
    }
  }

  // ===== WARMUP & FILTERING =====
  function startWarmupSequence({ continuation = false } = {}) {
    if (warmupActive || feedFrozen) return;

    warmupActive = true;
    scanRound = continuation ? scanRound + 1 : 1;
    showWarmupOverlay(CONFIG.WARMUP_DURATION_MS, { continuation });
    startAutoScroll();

    warmupTimer = setTimeout(() => {
      endWarmupSequence();
    }, CONFIG.WARMUP_DURATION_MS);
    updateContinueButtonState();
  }

  function startAutoScroll() {
    if (autoScrollInterval) return;

    autoScrollInterval = setInterval(() => {
      if (!isEnabled || feedFrozen) return;
      const distance = Math.max(window.innerHeight * 0.8, 400);
      window.scrollBy({ top: distance, behavior: 'smooth' });
      detectAndProcessPosts();
    }, CONFIG.AUTO_SCROLL_INTERVAL_MS);
  }

  function stopAutoScroll() {
    if (autoScrollInterval) {
      clearInterval(autoScrollInterval);
      autoScrollInterval = null;
    }
  }

  function endWarmupSequence() {
    if (!warmupActive) return;

    warmupActive = false;
    clearTimeout(warmupTimer);
    warmupTimer = null;
    stopAutoScroll();
    detectAndProcessPosts();
    freezeFeedProcessing();
    removeWarmupOverlay(true);
    renderFilterBar();
    applyFilterToPosts();
    window.scrollTo({ top: 0, behavior: 'smooth' });
    updateContinueButtonState();
  }

  function freezeFeedProcessing() {
    lastFrozenScrollTop = Math.max(lastFrozenScrollTop, window.scrollY || 0);
    feedFrozen = true;
    removeScrollListener();
    stopAutoScroll();
    updateContinueButtonState();
  }

  function showWarmupOverlay(durationMs, { continuation = false } = {}) {
    removeWarmupOverlay();

    warmupOverlayEl = document.createElement('div');
    warmupOverlayEl.className = 'lfc-screen-overlay';

    const card = document.createElement('div');
    card.className = 'lfc-warmup-overlay';

    const title = document.createElement('div');
    title.className = 'lfc-warmup-title';
    title.textContent = continuation
      ? `Loading next posts (round ${scanRound})`
      : 'Preparing your feed';

    const countdownEl = document.createElement('div');
    countdownEl.className = 'lfc-warmup-countdown';

    const progressBar = document.createElement('div');
    progressBar.className = 'lfc-progress-bar';

    const progressFill = document.createElement('div');
    progressFill.className = 'lfc-progress-fill';
    progressBar.appendChild(progressFill);
    warmupProgressFillEl = progressFill;

    card.appendChild(title);
    card.appendChild(countdownEl);
    card.appendChild(progressBar);
    warmupOverlayEl.appendChild(card);
    document.body.appendChild(warmupOverlayEl);
    setBodyObscured(true);

    let remaining = durationMs;
    const updateCountdown = () => {
      if (remaining <= 0) {
        countdownEl.textContent = 'Finalizing filters...';
        if (warmupProgressFillEl) {
          warmupProgressFillEl.style.width = '100%';
        }
        return;
      }
      const seconds = Math.ceil(remaining / 1000);
      countdownEl.textContent = `Auto-scrolling for ${seconds}s to load posts`;
      remaining -= 1000;
      if (warmupProgressFillEl) {
        const pct = Math.max(0, Math.min(1, 1 - (remaining / durationMs)));
        warmupProgressFillEl.style.width = `${(pct * 100).toFixed(1)}%`;
      }
    };

    updateCountdown();
    countdownInterval = setInterval(() => {
      updateCountdown();
      if (remaining <= 0) {
        clearInterval(countdownInterval);
        countdownInterval = null;
      }
    }, 1000);
  }

  function removeWarmupOverlay(showReadyMessage = false) {
    if (countdownInterval) {
      clearInterval(countdownInterval);
      countdownInterval = null;
    }

    setBodyObscured(false);

    if (warmupOverlayEl) {
      if (showReadyMessage) {
        warmupOverlayEl.classList.add('lfc-overlay-complete');
        const card = warmupOverlayEl.querySelector('.lfc-warmup-overlay');
        if (card) {
          card.classList.add('lfc-warmup-complete');
          card.textContent = `Round ${scanRound} ready — feed frozen until refresh or continue`;
          card.style.pointerEvents = 'none';
        }
        setTimeout(() => {
          warmupOverlayEl?.remove();
          warmupOverlayEl = null;
          warmupProgressFillEl = null;
        }, 2500);
      } else {
        warmupOverlayEl.remove();
        warmupOverlayEl = null;
        warmupProgressFillEl = null;
      }
    }
  }

  function renderFilterBar() {
    removeFilterBar();

    filterBarEl = document.createElement('div');
    filterBarEl.className = 'lfc-filter-bar artdeco-card overflow-hidden mb2';

    const title = document.createElement('div');
    title.className = 'lfc-filter-title';
    title.textContent = 'Filter by category';
    filterBarEl.appendChild(title);

    filterButtonsEl = document.createElement('div');
    filterButtonsEl.className = 'lfc-filter-buttons';
    filterBarEl.appendChild(filterButtonsEl);
    rebuildFilterButtons();

    filterBarEl.appendChild(renderFilterActions());

    // Try to inject into LinkedIn's left sidebar
    const inserted = injectIntoLeftSidebar(filterBarEl);
    if (!inserted) {
      // Fallback: append to body if sidebar not found
      document.body.appendChild(filterBarEl);
      filterBarEl.classList.add('lfc-filter-bar--floating');
    }

    setActiveFilter(activeFilter);
    updateContinueButtonState();
  }

  function injectIntoLeftSidebar(element) {
    // Find LinkedIn's left sidebar
    const sidebar = document.querySelector('[role="region"][aria-label="Side Bar"]');
    if (!sidebar) return false;

    // Find the card with "Post impressions" (the growth widgets card)
    const growthWidgetsCard = sidebar.querySelector('.feed-left-nav-growth-widgets__entity-list-item')?.closest('.artdeco-card');

    if (growthWidgetsCard && growthWidgetsCard.parentNode) {
      // Insert after the growth widgets card (which contains Post impressions)
      growthWidgetsCard.parentNode.insertBefore(element, growthWidgetsCard.nextSibling);
      return true;
    }

    // Fallback: find any artdeco-card in sidebar and insert after the second one
    const cards = sidebar.querySelectorAll('.artdeco-card');
    if (cards.length >= 2) {
      const targetCard = cards[1]; // Second card (index 1) - usually the one with profile viewers/post impressions
      if (targetCard.parentNode) {
        targetCard.parentNode.insertBefore(element, targetCard.nextSibling);
        return true;
      }
    }

    // Last fallback: append to sidebar
    if (sidebar) {
      sidebar.appendChild(element);
      return true;
    }

    return false;
  }

  function createFilterButton(id, label) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'lfc-filter-button';
    button.dataset.filterId = id;
    button.textContent = label;
    button.addEventListener('click', () => {
      setActiveFilter(id);
    });
    return button;
  }

  function renderFilterActions() {
    const actions = document.createElement('div');
    actions.className = 'lfc-filter-actions';

    const continueBtn = document.createElement('button');
    continueBtn.type = 'button';
    continueBtn.className = 'lfc-filter-continue';
    continueBtn.textContent = 'Load more posts';
    continueBtn.dataset.role = 'lfc-continue';
    continueBtn.addEventListener('click', continueScanningFromLastPost);

    actions.appendChild(continueBtn);
    return actions;
  }

  function updateContinueButtonState() {
    const button = filterBarEl?.querySelector('button[data-role="lfc-continue"]');
    if (!button) return;
    if (warmupActive) {
      button.disabled = true;
      button.textContent = 'Scanning...';
    } else if (feedFrozen) {
      button.disabled = false;
      button.textContent = 'Load more posts';
    } else {
      button.disabled = true;
      button.textContent = 'Scanning...';
    }
  }

  function setActiveFilter(id) {
    activeFilter = id || 'all';

    document.querySelectorAll('.lfc-filter-button').forEach(btn => {
      const isMatch = btn.dataset.filterId === activeFilter;
      btn.classList.toggle('is-active', isMatch);
    });

    applyFilterToPosts({ includeUnprocessed: true });
  }

  function applyFilterToPosts({ includeUnprocessed = false } = {}) {
    const posts = includeUnprocessed ? findPostElements() : document.querySelectorAll('[data-lfc-post-id]');
    posts.forEach(post => {
      const categoryId = normalizeCategoryId(post.dataset.lfcCategory);
      const processed = !!post.dataset.lfcPostId;
      const matches = activeFilter === 'all'
        ? true
        : (processed && categoryId === activeFilter);

      if (matches) {
        restorePostElement(post);
        post.style.display = '';
      } else {
        hidePostElement(post);
      }
    });
  }

  function removeFilterBar() {
    if (filterBarEl) {
      filterBarEl.remove();
      filterBarEl = null;
    }
    filterButtonsEl = null;
  }

  function normalizeCategoryId(value) {
    if (!value) return '';
    return String(value).trim().toLowerCase().replace(/\s+/g, '-');
  }

  function setBodyObscured(state) {
    const body = document.body;
    if (!body) return;
    body.classList.toggle('lfc-hide-content', !!state);
  }

  function ensureHiddenBin() {
    if (hiddenBin && document.body.contains(hiddenBin)) return;
    hiddenBin = document.createElement('div');
    hiddenBin.className = 'lfc-hidden-bin';
    hiddenBin.style.display = 'none';
    document.body.appendChild(hiddenBin);
  }

  function removeHiddenBin() {
    if (hiddenBin && hiddenBin.parentNode) {
      hiddenBin.parentNode.removeChild(hiddenBin);
    }
    hiddenBin = null;
  }

  function hidePostElement(post) {
    if (!post || filteredPlaceholders.has(post)) return;
    const placeholder = document.createComment('lfc-hidden');
    filteredPlaceholders.set(post, placeholder);
    if (post.parentNode) {
      post.parentNode.replaceChild(placeholder, post);
    }
    ensureHiddenBin();
    hiddenBin.appendChild(post);
  }

  function restorePostElement(post) {
    const placeholder = filteredPlaceholders.get(post);
    if (!placeholder) return;
    if (placeholder.parentNode) {
      placeholder.parentNode.replaceChild(post, placeholder);
    } else {
      const parent = document.querySelector('main') || document.body;
      parent.appendChild(post);
    }
    filteredPlaceholders.delete(post);
  }

  function restoreAllFilteredPosts() {
    Array.from(filteredPlaceholders.keys()).forEach(post => {
      restorePostElement(post);
    });
    filteredPlaceholders.clear();
  }

  function collectCategoryCounts() {
    const posts = document.querySelectorAll('[data-lfc-post-id][data-lfc-category]');
    const counts = new Map();
    let total = 0;

    posts.forEach(post => {
      const id = normalizeCategoryId(post.dataset.lfcCategory);
      if (!id) return;
      total += 1;
      const label = getCategoryLabel(id, post.dataset.lfcCategoryLabel || post.dataset.lfcCategory);
      if (counts.has(id)) {
        counts.get(id).count += 1;
      } else {
        counts.set(id, { id, label, count: 1 });
      }
    });

    return { total, entries: Array.from(counts.values()) };
  }

  function getCategoryLabel(categoryId, fallback = '') {
    const match = categories.find(cat => normalizeCategoryId(cat.id || cat.name) === categoryId);
    return match?.name || match?.id || fallback || categoryId;
  }

  function rebuildFilterButtons() {
    if (!filterButtonsEl) return;

    const { total, entries } = collectCategoryCounts();
    filterButtonsEl.innerHTML = '';

    const hasActive = activeFilter === 'all' || entries.some(entry => entry.id === activeFilter);
    if (!hasActive) {
      activeFilter = 'all';
    }

    filterButtonsEl.appendChild(createFilterButton('all', `All (${total})`));

    entries
      .filter(entry => entry.count > 0)
      .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label))
      .forEach(entry => {
        filterButtonsEl.appendChild(createFilterButton(entry.id, `${entry.label} (${entry.count})`));
      });

    setActiveFilter(activeFilter);
  }

  function refreshFilterUI() {
    rebuildFilterButtons();
    applyFilterToPosts({ includeUnprocessed: true });
    updateContinueButtonState();
  }

  function continueScanningFromLastPost() {
    if (warmupActive) return;

    const resumeTop = Math.max(lastFrozenScrollTop, window.scrollY || 0);
    feedFrozen = false;
    warmupActive = false;
    updateContinueButtonState();
    startObserver();
    setupScrollListener();
    window.scrollTo({ top: resumeTop, behavior: 'auto' });
    startWarmupSequence({ continuation: true });
  }

  // ===== POST DETECTION =====
  function detectAndProcessPosts({ force = false } = {}) {
    if ((!isEnabled || feedFrozen) && !force) {
      if (activeFilter !== 'all') {
        applyFilterToPosts({ includeUnprocessed: true });
      }
      return;
    }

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
        overlayBadge(element, cached.category, cached.confidence, cached.needsSetup);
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
          const match = bg && bg.match(/url\(["']?(.*?)["']?\)/);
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

      // Check if post is promoted (LinkedIn ads)
      const isPromoted = checkIfPromoted(element);

      // Generate stable ID
      const id = generatePostId(text, author, url);

      return { id, text, author, url, authorImageUrl, likesCount, commentsCount, isPromoted };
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
    const cleaned = text.replace(/[,\s]/g, '').toLowerCase();
    const match = cleaned.match(/(\d+(?:\.\d+)?)([km]?)/);
    if (!match) return 0;
    let value = parseFloat(match[1]);
    const suffix = match[2];
    if (suffix === 'k') value *= 1000;
    if (suffix === 'm') value *= 1000000;
    return Math.round(value);
  }

  function checkIfPromoted(element) {
    // Check for LinkedIn's "Promoted" indicator in the post header
    // The indicator appears in .update-components-actor__sub-description
    const subDescSelectors = [
      '.update-components-actor__sub-description',
      '.feed-shared-actor__sub-description'
    ];

    for (const selector of subDescSelectors) {
      const subDescEl = element.querySelector(selector);
      if (subDescEl) {
        const text = (subDescEl.innerText || subDescEl.textContent || '').trim().toLowerCase();
        if (text === 'promoted') {
          return true;
        }
      }
    }

    // Also check aria-hidden spans that might contain "Promoted"
    const hiddenSpans = element.querySelectorAll('.update-components-actor__sub-description span[aria-hidden="true"]');
    for (const span of hiddenSpans) {
      const text = (span.innerText || span.textContent || '').trim().toLowerCase();
      if (text === 'promoted') {
        return true;
      }
    }

    return false;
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
      let result;

      // If post is flagged as promoted, skip LLM call and directly categorize
      if (postData.isPromoted) {
        result = {
          category: 'Promoted',
          category_id: 'promoted',
          confidence: 1.0
        };
      } else {
        result = await classifyPost(postData);
      }

      // Cache result
      processedPosts.set(postData.id, {
        category: result.category,
        category_id: result.category_id,
        confidence: result.confidence || 0,
        timestamp: Date.now(),
        needsSetup: result.needsSetup
      });

      // Overlay badge
      overlayBadge(element, result.category, result.confidence || 0, result.needsSetup);
    } catch (error) {
      console.error('[LinkedIn Categorizer] Error processing post:', error);
      overlayBadge(element, 'Error', 0, false);
    }
  }

  // ===== BADGE OVERLAY =====
  function overlayBadge(element, category, confidence, needsSetup = false) {
    // Remove existing badge
    const existing = element.querySelector('.lfc-badge');
    if (existing) {
      existing.remove();
    }

    const badge = document.createElement('div');
    badge.className = 'lfc-badge';

    let displayText = category;
    let badgeClass = 'lfc-badge-default';

    if (needsSetup) {
      badgeClass = 'lfc-badge-setup';
      displayText = 'Setup Required';
      badge.style.cursor = 'pointer';
      badge.addEventListener('click', () => {
        chrome.runtime.openOptionsPage();
      });
    } else if (category === 'Error' || category === 'API Error') {
      badgeClass = 'lfc-badge-error';
      displayText = 'Error';
    } else if (category === 'Uncategorized') {
      badgeClass = 'lfc-badge-uncategorized';
      displayText = 'Uncategorized';
    } else {
      badgeClass = getCategoryClass(category);
    }

    badge.className = `lfc-badge ${badgeClass}`;
    badge.textContent = displayText;
    badge.title = needsSetup
      ? 'Click to configure OpenAI API key'
      : `Category: ${category}\nConfidence: ${(confidence * 100).toFixed(1)}%`;

    // Position badge
    element.style.position = 'relative';
    element.dataset.lfcCategory = normalizeCategoryId(category);
    element.dataset.lfcCategoryLabel = category;
    element.appendChild(badge);

    if (filterBarEl) {
      refreshFilterUI();
    }
  }

  function getCategoryClass(category) {
    const categoryId = normalizeCategoryId(category);
    const colorMap = {
      'promoted': 'lfc-badge-promoted',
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
    stopObserver();

    feedObserver = new MutationObserver(() => {
      if (feedFrozen && activeFilter !== 'all') {
        applyFilterToPosts({ includeUnprocessed: true });
        return;
      }

      if (observerThrottle) return;

      observerThrottle = setTimeout(() => {
        if (!feedFrozen) {
          detectAndProcessPosts();
        }
        observerThrottle = null;
      }, 800);
    });

    // Observe feed container
    const feedContainer = document.querySelector('main') || document.body;
    feedObserver.observe(feedContainer, {
      childList: true,
      subtree: true
    });

    console.log('[LinkedIn Categorizer] Observer started');
  }

  function stopObserver() {
    if (feedObserver) {
      feedObserver.disconnect();
      feedObserver = null;
    }
  }

  // ===== SCROLL HANDLER =====
  let scrollThrottle = null;

  function setupScrollListener() {
    if (scrollHandler || feedFrozen) return;

    scrollHandler = () => {
      if (scrollThrottle) return;

      scrollThrottle = setTimeout(() => {
        detectAndProcessPosts();
        scrollThrottle = null;
      }, 2000);
    };

    window.addEventListener('scroll', scrollHandler, { passive: true });
  }

  function removeScrollListener() {
    if (scrollHandler) {
      window.removeEventListener('scroll', scrollHandler);
      scrollHandler = null;
    }
  }

  // ===== STORAGE LISTENER =====
  chrome.storage.onChanged.addListener((changes) => {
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
      restoreAllFilteredPosts();
      if (filterBarEl) {
        renderFilterBar();
      }
      refreshFilterUI();
      detectAndProcessPosts({ force: true });
    }

    if (changes.enabled) {
      isEnabled = changes.enabled.newValue !== false;
      if (!isEnabled) {
        document.querySelectorAll('.lfc-badge').forEach(badge => badge.remove());
        stopAutoScroll();
        stopObserver();
        removeScrollListener();
        removeWarmupOverlay();
        removeFilterBar();
        setBodyObscured(false);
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
