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

  // Default LinkedIn selectors - can be overridden by user settings
  const DEFAULT_SELECTORS = {
    postContainers: [
      '[data-view-name="feed-full-update"]',
      'div[role="listitem"]'
    ],
    postContent: [
      '[data-view-name="feed-commentary"]',
      '.feed-shared-update-v2__description',
      '.feed-shared-text__text-view',
      '.feed-shared-inline-show-more-text',
      '[dir="ltr"]'
    ],
    authorImage: [
      '[data-view-name="feed-actor-image"] img',
      '[data-view-name="feed-actor-image"]',
      '.update-components-actor__image img',
      '.feed-shared-actor__avatar img',
      'img.feed-shared-actor__avatar-image'
    ],
    reactionCount: [
      '[data-view-name="feed-reaction-count"]',
      '.social-details-social-counts__reactions .t-12',
      '.social-details-social-counts__count-value'
    ],
    commentCount: [
      '[data-view-name="feed-comment-count"]',
      '.comment-icon + span',
      'button[data-control-name*="comments_count"] span'
    ],
    socialActionsBar: [
      '.social-details-social-activity-actions',
      '.feed-shared-social-action-bar',
      '[data-view-name*="feed-action"]'
    ],
    shareButton: [
      '[data-view-name="feed-share-button"]',
      'button[aria-label*="Send"]',
      'button[aria-label*="send"]'
    ]
  };

  const TIMER_PRESETS = [
    { label: '30s', value: 30000 },
    { label: '50s', value: 50000 },
    { label: '90s', value: 90000 },
    { label: '2m', value: 120000 }
  ];

  let isEnabled = true;
  let apiConfigured = false;
  let categories = [];
  let selectors = { ...DEFAULT_SELECTORS }; // Current selectors (can be customized by user)
  let processedPosts = new Map(); // postId -> {category, confidence, timestamp}
  let pendingPosts = new Set();
  let savedPostIds = new Set(); // Track which posts user has manually saved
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
  let sessionBannerEl = null;
  let activeFilter = 'all';
  let scrollHandler = null;
  let scanRound = 1;
  let lastFrozenScrollTop = 0;
  let hiddenBin = null;
  const filteredPlaceholders = new Map();
  let sessionSkipped = false; // Track if user skipped extension for this session
  let currentWarmupDuration = CONFIG.WARMUP_DURATION_MS; // Adjustable warmup duration
  let observerThrottle = null;
  let scrollThrottle = null;

  // Check if extension context is still valid
  // Must be defined early as it's used by many functions
  function isExtensionContextValid() {
    try {
      // This will throw if the context is invalidated
      return !!chrome.runtime?.id;
    } catch (e) {
      return false;
    }
  }

  // Safe wrapper for chrome.runtime.sendMessage - fails silently
  async function safeSendMessage(message) {
    if (!isExtensionContextValid()) return null;
    try {
      return await chrome.runtime.sendMessage(message);
    } catch (e) {
      // Silently fail - context may be invalidated
      return null;
    }
  }

  // Safe wrapper for chrome.storage.sync.get - fails silently
  async function safeStorageGet(keys) {
    if (!isExtensionContextValid()) return {};
    try {
      return await chrome.storage.sync.get(keys);
    } catch (e) {
      // Silently fail - context may be invalidated
      return {};
    }
  }

  // Safe wrapper for chrome.storage.sync.set - fails silently
  async function safeStorageSet(items) {
    if (!isExtensionContextValid()) return;
    try {
      await chrome.storage.sync.set(items);
    } catch (e) {
      // Silently fail - context may be invalidated
    }
  }

  // Load saved warmup duration preference
  async function loadWarmupDurationPreference() {
    const result = await safeStorageGet(['warmupDuration']);
    if (result.warmupDuration && typeof result.warmupDuration === 'number') {
      currentWarmupDuration = result.warmupDuration;
    }
  }

  // Save warmup duration preference
  async function saveWarmupDurationPreference(durationMs) {
    await safeStorageSet({ warmupDuration: durationMs });
  }

  function loadSessionSkipState() {
    // Skip state is only runtime - resets on page refresh
    sessionSkipped = false;
  }

  function persistSessionSkipState(value) {
    // Only keep in runtime memory - don't persist to storage
    // This way, refreshing the page will show the warmup overlay again
    sessionSkipped = value;
  }

  async function sendClassifyRequest(post) {
    const response = await safeSendMessage({
      type: 'CLASSIFY_POST',
      post: post,
      categories: categories
    });

    // If no response (context invalidated), return silent offline state
    if (!response) {
      return {
        category: 'Offline',
        category_id: 'offline',
        confidence: 0
      };
    }
    return response;
  }

  async function checkApiStatus() {
    const response = await safeSendMessage({ type: 'GET_STATUS' });
    // If no response, return default state
    if (!response) {
      return { configured: false, enabled: true };
    }
    return response;
  }

  // ===== INITIALIZATION =====
  async function init() {
    // Early exit if extension context is invalid
    if (!isExtensionContextValid()) return;

    loadSessionSkipState();

    // Load warmup duration preference first
    await loadWarmupDurationPreference();

    // Check if session was skipped
    if (sessionSkipped) {
      showSessionSkipBanner();
      return;
    }

    resetRuntimeState();

    // Load settings
    const settings = await safeStorageGet(['enabled', 'categories', 'selectors']);
    isEnabled = settings.enabled !== false;
    categories = settings.categories || getDefaultCategories();
    selectors = settings.selectors || { ...DEFAULT_SELECTORS };

    if (!isEnabled) {
      return;
    }

    // Check API status
    const status = await checkApiStatus();
    apiConfigured = status.configured;

    // Start observing feed
    startObserver();
    setupScrollListener();
    startWarmupSequence();

    // Process initial posts
    setTimeout(() => detectAndProcessPosts(), 500);
  }

  function skipSession() {
    persistSessionSkipState(true);

    // Stop all active processes first
    clearTimeout(warmupTimer);
    clearInterval(autoScrollInterval);
    clearInterval(countdownInterval);
    warmupTimer = null;
    autoScrollInterval = null;
    countdownInterval = null;
    warmupActive = false;
    feedFrozen = false;

    // Remove overlay immediately
    if (warmupOverlayEl) {
      warmupOverlayEl.remove();
      warmupOverlayEl = null;
      warmupProgressFillEl = null;
    }

    // Remove body obscuring class
    setBodyObscured(false);

    // Stop observers
    stopObserver();
    removeScrollListener();
    removeFilterBar();

    // Clean up any existing category headers
    document.querySelectorAll('.lfc-category-header').forEach(header => header.remove());
    document.querySelectorAll('[data-lfc-processed]').forEach(el => {
      delete el.dataset.lfcProcessed;
      delete el.dataset.lfcPostId;
      delete el.dataset.lfcCategory;
      delete el.dataset.lfcCategoryLabel;
    });

    // Restore any filtered posts
    restoreAllFilteredPosts();
    removeHiddenBin();
    showSessionSkipBanner();
  }

  function resetRuntimeState() {
    clearTimeout(warmupTimer);
    clearInterval(autoScrollInterval);
    clearInterval(countdownInterval);
    clearTimeout(batchTimer);
    warmupTimer = null;
    autoScrollInterval = null;
    countdownInterval = null;
    batchTimer = null;
    warmupActive = false;
    feedFrozen = false;
    activeFilter = 'all';
    scanRound = 1;
    lastFrozenScrollTop = 0;
    warmupProgressFillEl = null;
    filterButtonsEl = null;

    // Clear processing state
    processedPosts.clear();
    pendingPosts.clear();
    savedPostIds.clear();
    processingQueue.length = 0;
    activeRequests = 0;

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
    removeSessionSkipBanner();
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

    const result = await sendClassifyRequest(postData);

    if (result.error && result.category_id === 'setup-required') {
      apiConfigured = false;
      return { category: 'Setup Required', category_id: 'setup-required', confidence: 0, needsSetup: true };
    }

    return result;
  }

  // ===== WARMUP & FILTERING =====
  function startWarmupSequence({ continuation = false } = {}) {
    if (warmupActive || feedFrozen) return;

    warmupActive = true;
    scanRound = continuation ? scanRound + 1 : 1;
    showWarmupOverlay(currentWarmupDuration, { continuation });
    startAutoScroll();

    warmupTimer = setTimeout(() => {
      endWarmupSequence();
    }, currentWarmupDuration);
    updateContinueButtonState();
  }

  function setWarmupDuration(durationMs) {
    currentWarmupDuration = durationMs;
    // Save preference for future sessions
    saveWarmupDurationPreference(durationMs);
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

    // Timer adjustment controls
    const timerControls = document.createElement('div');
    timerControls.className = 'lfc-timer-controls';

    const timerLabel = document.createElement('span');
    timerLabel.className = 'lfc-timer-label';
    timerLabel.textContent = 'Adjust time:';

    const timerPresets = document.createElement('div');
    timerPresets.className = 'lfc-timer-presets';

    // Check if current duration matches a preset
    const isCustomDuration = !TIMER_PRESETS.some(p => p.value === currentWarmupDuration);

    TIMER_PRESETS.forEach(preset => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'lfc-timer-preset-btn';
      if (preset.value === currentWarmupDuration) {
        btn.classList.add('is-active');
      }
      btn.textContent = preset.label;
      btn.addEventListener('click', () => {
        // Update active state
        timerPresets.querySelectorAll('.lfc-timer-preset-btn').forEach(b => b.classList.remove('is-active'));
        btn.classList.add('is-active');
        customInput.classList.remove('is-active');
        // Restart warmup with new duration
        restartWarmupWithDuration(preset.value, continuation);
      });
      timerPresets.appendChild(btn);
    });

    // Custom time input
    const customInput = document.createElement('input');
    customInput.type = 'number';
    customInput.className = 'lfc-timer-custom-input';
    customInput.placeholder = 'sec';
    customInput.min = '10';
    customInput.max = '300';
    customInput.title = 'Enter custom duration (10-300 seconds)';
    if (isCustomDuration) {
      customInput.value = Math.round(currentWarmupDuration / 1000);
      customInput.classList.add('is-active');
    }

    customInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        const seconds = parseInt(customInput.value, 10);
        if (seconds >= 10 && seconds <= 300) {
          timerPresets.querySelectorAll('.lfc-timer-preset-btn').forEach(b => b.classList.remove('is-active'));
          customInput.classList.add('is-active');
          restartWarmupWithDuration(seconds * 1000, continuation);
        }
      }
    });

    customInput.addEventListener('blur', () => {
      const seconds = parseInt(customInput.value, 10);
      if (seconds >= 10 && seconds <= 300) {
        timerPresets.querySelectorAll('.lfc-timer-preset-btn').forEach(b => b.classList.remove('is-active'));
        customInput.classList.add('is-active');
        restartWarmupWithDuration(seconds * 1000, continuation);
      }
    });

    timerPresets.appendChild(customInput);

    timerControls.appendChild(timerLabel);
    timerControls.appendChild(timerPresets);

    // Action buttons container
    const actionsContainer = document.createElement('div');
    actionsContainer.className = 'lfc-warmup-actions';

    // Skip session button
    const skipBtn = document.createElement('button');
    skipBtn.type = 'button';
    skipBtn.className = 'lfc-skip-session-btn';
    skipBtn.textContent = 'Skip for this session';
    skipBtn.addEventListener('click', () => {
      skipSession();
    });

    // Start now button (end warmup immediately)
    const startNowBtn = document.createElement('button');
    startNowBtn.type = 'button';
    startNowBtn.className = 'lfc-start-now-btn';
    startNowBtn.textContent = 'Start now';
    startNowBtn.addEventListener('click', () => {
      endWarmupSequence();
    });

    actionsContainer.appendChild(skipBtn);
    actionsContainer.appendChild(startNowBtn);

    card.appendChild(title);
    card.appendChild(countdownEl);
    card.appendChild(progressBar);
    card.appendChild(timerControls);
    card.appendChild(actionsContainer);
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

  function restartWarmupWithDuration(newDurationMs, continuation = false) {
    // Clear existing warmup timer
    clearTimeout(warmupTimer);
    clearInterval(countdownInterval);
    stopAutoScroll();

    // Update duration
    setWarmupDuration(newDurationMs);

    // Remove current overlay and restart
    removeWarmupOverlay();
    warmupActive = false;

    // Start fresh warmup with new duration
    warmupActive = true;
    showWarmupOverlay(newDurationMs, { continuation });
    startAutoScroll();

    warmupTimer = setTimeout(() => {
      endWarmupSequence();
    }, newDurationMs);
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

  function showSessionSkipBanner() {
    // Do nothing - let LinkedIn load normally when skipped
  }

  function removeSessionSkipBanner() {
    if (sessionBannerEl && sessionBannerEl.parentNode) {
      sessionBannerEl.parentNode.removeChild(sessionBannerEl);
    }
    sessionBannerEl = null;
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
    const posts = [];
    const seen = new Set();

    selectors.postContainers.forEach(selector => {
      document.querySelectorAll(selector).forEach(el => {
        // Find the root post container
        const postContainer = el.closest(selectors.postContainers[0]) || el;

        if (postContainer && !seen.has(postContainer)) {
          seen.add(postContainer);
          posts.push(postContainer);
        }
      });
    });

    return posts;
  }

  function extractPostData(element) {
    try {
      // Extract text content using configurable selectors
      let text = '';

      for (const selector of selectors.postContent) {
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
        '.update-components-actor__name .visually-hidden',
        '.update-components-actor__name span[aria-hidden="true"]',
        '.update-components-actor__name span span',
        '.update-components-actor__name',
        '.feed-shared-actor__name .visually-hidden',
        '.feed-shared-actor__name span[aria-hidden="true"]',
        '.feed-shared-actor__name',
        '.update-components-actor__title span',
        '.feed-shared-actor__title span',
        '[data-control-name="actor"]',
        '.update-components-actor__meta-link span',
        '.feed-shared-actor__meta-link span'
      ];

      for (const selector of authorSelectors) {
        const authorEl = element.querySelector(selector);
        if (authorEl) {
          let authorText = (authorEl.innerText || authorEl.textContent || '').trim();
          // Clean up the author text - remove "View X's profile" and similar suffixes
          authorText = authorText.replace(/View\s+.*'s\s+profile/i, '').trim();
          authorText = authorText.split('\n')[0].trim(); // Get first line only
          if (authorText && authorText.length > 1 && authorText.length < 100) {
            author = authorText;
            break;
          }
        }
      }

      // Extract author profile URL
      let authorProfileUrl = '';
      const authorLinkSelectors = [
        '.update-components-actor__meta a[href*="/in/"]',
        '.update-components-actor__meta-link',
        '.update-components-actor a[href*="/in/"]',
        'a.feed-shared-actor__container-link',
        'a.update-components-actor__container-link',
        'a[data-control-name="actor_container"]',
        '.feed-shared-actor a[href*="/in/"]',
        '.update-components-actor__image-link',
        '.feed-shared-actor__avatar-link',
        'a[href*="/in/"][class*="actor"]',
        'a[href*="/company/"]'
      ];

      for (const selector of authorLinkSelectors) {
        const authorLinkEl = element.querySelector(selector);
        if (authorLinkEl && authorLinkEl.href) {
          const href = authorLinkEl.href;
          // Validate it's a profile or company URL
          if (href.includes('/in/') || href.includes('/company/')) {
            authorProfileUrl = href;
            // Clean tracking params from URL
            try {
              const urlObj = new URL(authorProfileUrl);
              urlObj.search = '';
              authorProfileUrl = urlObj.toString();
            } catch (e) {}
            if (authorProfileUrl) break;
          }
        }
      }

      // Extract post URL - try multiple methods
      let url = '';
      const postUrlSelectors = [
        'a[href*="/feed/update/"]',
        'a.feed-shared-update-v2__time-anchor',
        'a.update-components-actor__sub-description-link',
        '.feed-shared-update-v2__control-menu-container a[href*="activity"]'
      ];

      for (const selector of postUrlSelectors) {
        const linkEl = element.querySelector(selector);
        if (linkEl && linkEl.href) {
          url = linkEl.href;
          break;
        }
      }

      // Fallback: construct URL from data-urn attribute
      if (!url) {
        const urnEl = element.closest('[data-urn]') || element.querySelector('[data-urn]');
        if (urnEl) {
          const urn = urnEl.dataset.urn;
          if (urn && urn.includes('activity')) {
            const activityId = urn.split(':').pop();
            url = `https://www.linkedin.com/feed/update/urn:li:activity:${activityId}/`;
          }
        }
      }

      // Extract links mentioned in the post content
      const postLinks = [];
      const contentContainer = element.querySelector(selectors.postContent.join(', '));
      if (contentContainer) {
        const links = contentContainer.querySelectorAll('a[href]');
        links.forEach(link => {
          const href = link.href;
          const linkText = (link.innerText || link.textContent || '').trim();
          // Filter out LinkedIn internal tracking links and hashtags
          if (href &&
              !href.includes('linkedin.com/feed/hashtag') &&
              !href.includes('linkedin.com/signup') &&
              !href.includes('lnkd.in') &&
              linkText) {
            postLinks.push({
              url: href,
              text: linkText.substring(0, 100)
            });
          }
        });
      }

      // Extract author image using configurable selectors
      let authorImageUrl = '';

      for (const selector of selectors.authorImage) {
        const imgEl = element.querySelector(selector);
        if (imgEl) {
          // If it's a link element, look for img inside
          const img = imgEl.tagName === 'IMG' ? imgEl : imgEl.querySelector('img');
          if (img) {
            authorImageUrl = img.src || img.dataset.delayedUrl || img.dataset.ghostSrc || '';
            // Make sure it's a valid image URL, not a placeholder
            if (authorImageUrl && !authorImageUrl.includes('data:image/gif') && authorImageUrl.startsWith('http')) {
              break;
            }
          }
          authorImageUrl = '';
        }
      }

      if (!authorImageUrl) {
        const bgEl = element.querySelector(selectors.authorImage.join(', '));
        if (bgEl) {
          const bg = window.getComputedStyle(bgEl).backgroundImage;
          const match = bg && bg.match(/url\(["']?(.*?)["']?\)/);
          if (match && match[1] && match[1].startsWith('http')) {
            authorImageUrl = match[1];
          }
        }
      }

      // Extract author headline/title
      let authorHeadline = '';
      const headlineSelectors = [
        '.update-components-actor__description .visually-hidden',
        '.update-components-actor__description span[aria-hidden="true"]',
        '.update-components-actor__description',
        '.feed-shared-actor__description .visually-hidden',
        '.feed-shared-actor__description span[aria-hidden="true"]',
        '.feed-shared-actor__description',
        '.update-components-actor__subtext',
        '.feed-shared-actor__sub-description',
        '.update-components-actor__supplementary-actor-info',
        '.feed-shared-actor__supplementary-actor-info'
      ];

      for (const selector of headlineSelectors) {
        const headlineEl = element.querySelector(selector);
        if (headlineEl) {
          let headlineText = (headlineEl.innerText || headlineEl.textContent || '').trim();
          // Clean up - get first line, remove time indicators
          headlineText = headlineText.split('\n')[0].trim();
          headlineText = headlineText.replace(/\s*•\s*\d+[hmdw].*$/i, '').trim(); // Remove "• 3h" time suffix
          if (headlineText && headlineText.length > 1) {
            authorHeadline = headlineText;
            break;
          }
        }
      }

      // Extract engagement counts using configurable selectors
      const likesCount = extractCount(element, selectors.reactionCount);
      const commentsCount = extractCount(element, selectors.commentCount);

      // Check if post is promoted (LinkedIn ads)
      const isPromoted = checkIfPromoted(element);

      // Generate stable ID
      const id = generatePostId(text, author, url);

      return {
        id,
        text,
        author,
        authorProfileUrl,
        authorHeadline,
        url,
        postLinks,
        authorImageUrl,
        likesCount,
        commentsCount,
        isPromoted
      };
    } catch (e) {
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
          // Continue processing queue when a request completes
          if (processingQueue.length > 0) {
            processBatch();
          }
        });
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
    } catch (e) {
      // Silently fail
      overlayBadge(element, 'Error', 0, false);
    }
  }

  // ===== BADGE OVERLAY =====
  function overlayBadge(element, category, confidence, needsSetup = false) {
    // Remove existing category header
    const existing = element.querySelector('.lfc-category-header');
    if (existing) {
      existing.remove();
    }

    // Create category header bar
    const header = document.createElement('div');
    header.className = 'lfc-category-header';

    const badge = document.createElement('div');
    badge.className = 'lfc-badge';

    let displayText = category;
    let badgeClass = 'lfc-badge-default';
    let headerClass = 'lfc-header-default';

    if (needsSetup) {
      badgeClass = 'lfc-badge-setup';
      headerClass = 'lfc-header-setup';
      displayText = 'Setup Required';
      badge.style.cursor = 'pointer';
      badge.style.pointerEvents = 'auto';
      badge.addEventListener('click', () => {
        safeSendMessage({ type: 'OPEN_OPTIONS_PAGE' });
      });
    } else if (category === 'Error' || category === 'API Error') {
      badgeClass = 'lfc-badge-error';
      headerClass = 'lfc-header-error';
      displayText = 'Error';
    } else if (category === 'Uncategorized') {
      badgeClass = 'lfc-badge-uncategorized';
      headerClass = 'lfc-header-uncategorized';
      displayText = 'Uncategorized';
    } else {
      badgeClass = getCategoryClass(category);
      headerClass = getHeaderClass(category);
    }

    header.classList.add(headerClass);
    badge.className = `lfc-badge ${badgeClass}`;
    badge.textContent = displayText;
    badge.title = needsSetup
      ? 'Click to configure OpenAI API key'
      : `Category: ${category}\nConfidence: ${(confidence * 100).toFixed(1)}%`;

    header.appendChild(badge);

    // Store category data on element
    element.dataset.lfcCategory = normalizeCategoryId(category);
    element.dataset.lfcCategoryLabel = category;

    // Prepend header as first child of post
    element.insertBefore(header, element.firstChild);

    // Add save button next to send button in social actions bar
    if (!needsSetup && category !== 'Error' && category !== 'API Error') {
      addSaveButtonToSocialBar(element, category, confidence);
    }

    if (filterBarEl) {
      refreshFilterUI();
    }
  }

  function getHeaderClass(category) {
    const categoryId = normalizeCategoryId(category);
    const headerMap = {
      'promoted': 'lfc-header-promoted',
      'job-posting': 'lfc-header-job',
      'thought-leadership': 'lfc-header-thought',
      'company-news': 'lfc-header-news',
      'personal-achievement': 'lfc-header-achievement',
    };
    return headerMap[categoryId] || 'lfc-header-default';
  }

  function addSaveButtonToSocialBar(postElement, category, confidence) {
    // Find the social actions bar using configurable selectors
    const socialActionsBar = postElement.querySelector(selectors.socialActionsBar.join(', '));
    if (!socialActionsBar) return;

    // Check if we already added a save button
    if (socialActionsBar.querySelector('.lfc-save-btn')) return;

    // Find the send/share button using configurable selectors
    const sendButton = socialActionsBar.querySelector(selectors.shareButton.join(', '));

    const saveBtn = createSaveButton(postElement, category, confidence, true);

    // Wrap in a container that matches LinkedIn's button wrapper structure
    const wrapper = document.createElement('div');
    wrapper.className = 'lfc-action-wrapper';
    wrapper.appendChild(saveBtn);

    if (sendButton) {
      // Find the actual wrapper element (LinkedIn wraps each button in a div)
      const sendWrapper = sendButton.closest('.feed-shared-social-action-bar__action-button') ||
                          sendButton.closest('[class*="social-action"]') ||
                          sendButton.parentElement;

      if (sendWrapper && sendWrapper.parentElement === socialActionsBar) {
        // Insert after the send button's wrapper
        sendWrapper.insertAdjacentElement('afterend', wrapper);
      } else if (sendWrapper) {
        // Insert after the send wrapper
        sendWrapper.insertAdjacentElement('afterend', wrapper);
      } else {
        // Fallback: append to the end of the social actions bar
        socialActionsBar.appendChild(wrapper);
      }
    } else {
      // Fallback: append to the end of the social actions bar
      socialActionsBar.appendChild(wrapper);
    }
  }

  function createSaveButton(postElement, category, confidence, inline = false) {
    const postId = postElement.dataset.lfcPostId;
    const isSaved = savedPostIds.has(postId);

    const saveBtn = document.createElement('button');
    saveBtn.type = 'button';
    const inlineClass = inline ? ' lfc-save-btn--inline' : '';
    saveBtn.className = `lfc-save-btn${inlineClass}${isSaved ? ' lfc-save-btn--saved' : ''}`;
    saveBtn.title = isSaved ? 'Post saved' : 'Save this post';

    if (inline) {
      // Inline style with text label like LinkedIn's buttons
      saveBtn.innerHTML = isSaved
        ? `${getSavedIcon()}`
        : `${getSaveIcon()}`;
    } else {
      saveBtn.innerHTML = isSaved ? getSavedIcon() : getSaveIcon();
    }

    saveBtn.addEventListener('click', async (e) => {
      e.stopPropagation();
      e.preventDefault();

      if (savedPostIds.has(postId)) {
        // Already saved, show feedback
        return;
      }

      // Extract post data
      const postData = extractPostData(postElement);
      if (!postData) {
        return;
      }

      // Show saving state
      saveBtn.classList.add('lfc-save-btn--saving');
      saveBtn.innerHTML = inline
        ? `${getSavingIcon()}<span>Saving...</span>`
        : getSavingIcon();

      const response = await safeSendMessage({
        type: 'SAVE_POST',
        post: {
          ...postData,
          category: category,
          category_id: normalizeCategoryId(category),
          confidence: confidence
        }
      });

      if (response?.success) {
        savedPostIds.add(postId);
        saveBtn.classList.remove('lfc-save-btn--saving');
        saveBtn.classList.add('lfc-save-btn--saved');
        saveBtn.innerHTML = inline
          ? `${getSavedIcon()}<span>Saved</span>`
          : getSavedIcon();
        saveBtn.title = 'Post saved';
      } else {
        // Silently reset button state on failure
        saveBtn.classList.remove('lfc-save-btn--saving');
        saveBtn.innerHTML = inline
          ? `${getSaveIcon()}<span>Save</span>`
          : getSaveIcon();
        saveBtn.title = 'Save failed - click to retry';
      }
    });

    return saveBtn;
  }

  function getSaveIcon() {
    return `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
      <path d="M19 21l-7-5-7 5V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z"></path>
    </svg>`;
  }

  function getSavedIcon() {
    return `<svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
      <path d="M19 21l-7-5-7 5V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z"></path>
    </svg>`;
  }

  function getSavingIcon() {
    return `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" class="lfc-spin">
      <circle cx="12" cy="12" r="10" stroke-dasharray="32" stroke-dashoffset="32"></circle>
    </svg>`;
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
  }

  function stopObserver() {
    if (feedObserver) {
      feedObserver.disconnect();
      feedObserver = null;
    }
  }

  // ===== SCROLL HANDLER =====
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
  // Wrap in try-catch to handle invalidated context - fails silently
  function setupStorageListener() {
    if (!isExtensionContextValid()) return;

    try {
      chrome.storage.onChanged.addListener((changes) => {
        // Skip if context is now invalid
        if (!isExtensionContextValid()) return;

        if (changes.selectors) {
          selectors = changes.selectors.newValue || { ...DEFAULT_SELECTORS };
          // Clear cache and re-process with new selectors
          processedPosts.clear();
          document.querySelectorAll('.lfc-category-header').forEach(header => header.remove());
          document.querySelectorAll('[data-lfc-processed]').forEach(el => {
            delete el.dataset.lfcProcessed;
          });
          restoreAllFilteredPosts();
          if (!sessionSkipped) {
            detectAndProcessPosts({ force: true });
          }
        }

        if (changes.categories) {
          categories = changes.categories.newValue || getDefaultCategories();
          // Clear cache to re-classify with new categories
          processedPosts.clear();
          // Remove all existing category headers
          document.querySelectorAll('.lfc-category-header').forEach(header => header.remove());
          document.querySelectorAll('[data-lfc-processed]').forEach(el => {
            delete el.dataset.lfcProcessed;
          });
          restoreAllFilteredPosts();
          if (filterBarEl) {
            renderFilterBar();
          }
          if (!sessionSkipped) {
            refreshFilterUI();
            detectAndProcessPosts({ force: true });
          }
        }

        if (changes.enabled) {
          isEnabled = changes.enabled.newValue !== false;
          if (!isEnabled) {
            document.querySelectorAll('.lfc-category-header').forEach(header => header.remove());
            stopAutoScroll();
            stopObserver();
            removeScrollListener();
            removeWarmupOverlay();
            removeFilterBar();
            removeSessionSkipBanner();
            persistSessionSkipState(false);
            restoreAllFilteredPosts();
            removeHiddenBin();
            setBodyObscured(false);
          } else {
            init();
          }
        }
      });
    } catch (e) {
      // Silently fail - extension context may be invalid
    }
  }

  setupStorageListener();

  // ===== START =====
  let initAttempts = 0;
  const MAX_INIT_ATTEMPTS = 30; // Try for up to 15 seconds (30 * 500ms)
  let hasInitialized = false;

  function safeInit() {
    // Prevent double initialization
    if (hasInitialized) return;

    // Ensure we're on the LinkedIn feed page
    if (!window.location.href.includes('linkedin.com/feed')) return;

    // Wait for body to be available
    if (!document.body) {
      scheduleRetry();
      return;
    }

    // Wait for main content area to be available (LinkedIn's SPA needs this)
    const mainContent = document.querySelector('main') || document.querySelector('[role="main"]');
    if (!mainContent) {
      scheduleRetry();
      return;
    }

    hasInitialized = true;
    init();
  }

  function scheduleRetry() {
    initAttempts++;
    if (initAttempts < MAX_INIT_ATTEMPTS) {
      setTimeout(safeInit, 500);
    }
  }

  // Watch for SPA navigation to /feed
  function setupNavigationListener() {
    // Listen for URL changes (SPA navigation)
    let lastUrl = window.location.href;

    const checkUrlChange = () => {
      if (window.location.href !== lastUrl) {
        const previousUrl = lastUrl;
        lastUrl = window.location.href;
        const isNowOnFeed = lastUrl.includes('linkedin.com/feed');
        const wasOnFeedBefore = previousUrl.includes('linkedin.com/feed');

        if (isNowOnFeed && !wasOnFeedBefore) {
          // Reset state for fresh initialization
          hasInitialized = false;
          initAttempts = 0;
          safeInit();
        } else if (!isNowOnFeed && wasOnFeedBefore) {
          // Navigated away from feed - clean up
          resetRuntimeState();
          hasInitialized = false;
        }
      }
    };

    // Use multiple methods to detect navigation
    // 1. Intercept history API
    const originalPushState = history.pushState;
    const originalReplaceState = history.replaceState;

    history.pushState = function(...args) {
      originalPushState.apply(this, args);
      setTimeout(checkUrlChange, 100);
    };

    history.replaceState = function(...args) {
      originalReplaceState.apply(this, args);
      setTimeout(checkUrlChange, 100);
    };

    // 2. Listen for popstate events (back/forward navigation)
    window.addEventListener('popstate', () => {
      setTimeout(checkUrlChange, 100);
    });

    // 3. Periodic check as fallback (every 2 seconds)
    setInterval(checkUrlChange, 2000);
  }

  // Start initialization
  setupNavigationListener();

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => {
      setTimeout(safeInit, 300);
    });
  } else {
    // Small delay to ensure LinkedIn's SPA has initialized
    setTimeout(safeInit, 300);
  }
})();
