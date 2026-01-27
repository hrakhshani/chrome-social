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
    AUTO_SCROLL_INTERVAL_MS: 2000,
    // Scanning timing parameters
    SCAN_SCROLL_WAIT_MS: 100, // wait after scrolling to post
    SCAN_CONTENT_LOAD_MS: 100, // wait for content to load after highlighting
    SCAN_HIGHLIGHT_SHOW_MS: 100 // wait to show highlight before moving to next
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
  let categoriesFromFile = false; // Track if categories were loaded from file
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
  const filteredPlaceholders = new Map(); // Tracks CSS-hidden posts
  let sessionSkipped = false; // Track if user skipped extension for this session
  let currentWarmupDuration = CONFIG.WARMUP_DURATION_MS; // Adjustable warmup duration
  let observerThrottle = null;
  let scrollThrottle = null;
  let selectorTestOverlayEl = null;
  let selectorTestState = {
    active: false,
    hiddenElement: null,
    testedSelector: null
  };

  // ===== MANUAL CATEGORIZATION STATE =====
  let manualCategorizationState = {
    active: false,
    currentPostIndex: 0,
    posts: [],
    currentPostElement: null,
    overlayEl: null
  };

  // ===== SELECTOR TEST CONFIG =====
  // Key selectors that must work for the extension to function
  const TESTABLE_SELECTORS = [
    {
      id: 'post-container',
      name: 'Post Container',
      description: 'Main post wrapper element',
      selectors: ['div[role="listitem"]', 'div.feed-shared-update-v2'],
      critical: true
    },
    {
      id: 'post-text',
      name: 'Post Text',
      description: 'Text content of the post',
      selectors: ['[data-testid="expandable-text-box"]', '.feed-shared-text__text-view'],
      critical: true
    },
    {
      id: 'author-name',
      name: 'Author Name',
      description: 'Post author display name',
      selectors: ['.update-components-actor__name', '.feed-shared-actor__name'],
      critical: false
    },
    {
      id: 'sidebar',
      name: 'Left Sidebar',
      description: 'Profile sidebar for filter bar placement',
      selectors: ['[data-view-name="identity-module"]', 'aside'],
      critical: false
    },
    {
      id: 'social-bar',
      name: 'Social Actions Bar',
      description: 'Like/Comment/Share buttons container',
      selectors: ['.social-details-social-activity-actions', '.feed-shared-social-action-bar'],
      critical: false
    }
  ];

  // ===== DEBUG PANEL STATE =====
  const debugState = {
    enabled: false, // Set to false to disable debug panel
    initialized: false,
    initAttempts: 0,

    // DOM Detection
    dom: {
      bodyFound: false,
      mainContentFound: false,
      feedContainerFound: false,
      sidebarFound: false,
      lastCheckTime: null,
      selectors: {
        // New LinkedIn structure (2024+)
        postContainer: { selector: 'div[role="listitem"]', found: 0, failed: 0 },
        postText: { selector: '[data-testid="expandable-text-box"]', found: 0, failed: 0 },
        // Legacy selectors
        postContainerLegacy: { selector: 'div.feed-shared-update-v2', found: 0, failed: 0 },
        postUrn: { selector: 'div[data-urn*="urn:li:activity"]', found: 0, failed: 0 },
        authorName: { selector: '.update-components-actor__name', found: 0, failed: 0 },
        authorLink: { selector: 'a[href*="/in/"]', found: 0, failed: 0 },
        socialBar: { selector: '.social-details-social-activity-actions', found: 0, failed: 0 },
        filterSidebar: { selector: '[data-view-name="identity-module"]', found: 0, failed: 0 }
      }
    },

    // Post Processing
    posts: {
      scanned: 0,
      processed: 0,
      cached: 0,
      errors: 0,
      promoted: 0,
      queued: 0,
      filtered: 0,
      hidden: 0
    },

    // Features Status
    features: {
      warmup: { status: 'idle', message: '' },
      autoScroll: { status: 'idle', message: '' },
      observer: { status: 'idle', message: '' },
      classification: { status: 'idle', message: '' },
      filtering: { status: 'idle', message: '' },
      categoryClick: { status: 'idle', message: '' },
      saveButton: { status: 'idle', message: '' },
      apiConnection: { status: 'idle', message: '' },
      feedContainer: { status: 'idle', message: '' }
    },

    // Recent Events Log (last 50)
    events: [],
    maxEvents: 50,

    // Errors
    errors: []
  };

  // Debug logging function
  function debugLog(category, message, data = null) {
    if (!debugState.enabled) return;

    const timestamp = new Date().toLocaleTimeString();
    const event = {
      time: timestamp,
      category,
      message,
      data: data ? JSON.stringify(data).substring(0, 100) : null
    };

    debugState.events.unshift(event);
    if (debugState.events.length > debugState.maxEvents) {
      debugState.events.pop();
    }

    updateDebugPanel();
  }

  // Debug error tracking
  function debugError(category, error, context = '') {
    if (!debugState.enabled) return;

    const timestamp = new Date().toLocaleTimeString();
    debugState.errors.unshift({
      time: timestamp,
      category,
      error: error?.message || String(error),
      context
    });

    if (debugState.errors.length > 20) {
      debugState.errors.pop();
    }

    debugLog('ERROR', `${category}: ${error?.message || error}`, { context });
  }

  // Update feature status
  function debugFeature(feature, status, message = '') {
    if (!debugState.enabled) return;
    if (debugState.features[feature]) {
      debugState.features[feature].status = status;
      debugState.features[feature].message = message;
      updateDebugPanel();
    }
  }

  // Track DOM selector success/failure
  function debugSelector(selectorName, found) {
    if (!debugState.enabled) return;
    if (debugState.dom.selectors[selectorName]) {
      if (found) {
        debugState.dom.selectors[selectorName].found++;
      } else {
        debugState.dom.selectors[selectorName].failed++;
      }
    }
  }

  // Create/Update Debug Panel
  let debugPanelEl = null;

  function createDebugPanel() {
    if (!debugState.enabled || debugPanelEl) return;

    debugPanelEl = document.createElement('div');
    debugPanelEl.className = 'lfc-debug-panel';
    debugPanelEl.innerHTML = `
      <div class="lfc-debug-header">
        <span class="lfc-debug-title">🔧 Debug Panel</span>
        <div class="lfc-debug-controls">
          <button class="lfc-debug-minimize" title="Minimize">−</button>
          <button class="lfc-debug-close" title="Close">×</button>
        </div>
      </div>
      <div class="lfc-debug-content">
        <div class="lfc-debug-section" data-section="dom">
          <div class="lfc-debug-section-title">📍 DOM Detection</div>
          <div class="lfc-debug-section-content"></div>
        </div>
        <div class="lfc-debug-section" data-section="posts">
          <div class="lfc-debug-section-title">📝 Post Processing</div>
          <div class="lfc-debug-section-content"></div>
        </div>
        <div class="lfc-debug-section" data-section="features">
          <div class="lfc-debug-section-title">⚙️ Features Status</div>
          <div class="lfc-debug-section-content"></div>
        </div>
        <div class="lfc-debug-section" data-section="events">
          <div class="lfc-debug-section-title">📋 Recent Events</div>
          <div class="lfc-debug-section-content lfc-debug-events-list"></div>
        </div>
        <div class="lfc-debug-section" data-section="errors">
          <div class="lfc-debug-section-title">❌ Errors</div>
          <div class="lfc-debug-section-content lfc-debug-errors-list"></div>
        </div>
      </div>
    `;

    document.body.appendChild(debugPanelEl);

    // Event handlers
    debugPanelEl.querySelector('.lfc-debug-minimize').addEventListener('click', () => {
      debugPanelEl.classList.toggle('lfc-debug-minimized');
    });

    debugPanelEl.querySelector('.lfc-debug-close').addEventListener('click', () => {
      debugPanelEl.remove();
      debugPanelEl = null;
      debugState.enabled = false;
    });

    // Make draggable
    makeDraggable(debugPanelEl);

    updateDebugPanel();
  }

  function makeDraggable(element) {
    const header = element.querySelector('.lfc-debug-header');
    let isDragging = false;
    let offsetX, offsetY;

    header.addEventListener('mousedown', (e) => {
      if (e.target.tagName === 'BUTTON') return;
      isDragging = true;
      offsetX = e.clientX - element.getBoundingClientRect().left;
      offsetY = e.clientY - element.getBoundingClientRect().top;
      element.style.cursor = 'grabbing';
    });

    document.addEventListener('mousemove', (e) => {
      if (!isDragging) return;
      element.style.left = (e.clientX - offsetX) + 'px';
      element.style.top = (e.clientY - offsetY) + 'px';
      element.style.right = 'auto';
      element.style.bottom = 'auto';
    });

    document.addEventListener('mouseup', () => {
      isDragging = false;
      if (element) element.style.cursor = '';
    });
  }

  function updateDebugPanel() {
    if (!debugPanelEl || !debugState.enabled) return;

    // Update DOM section
    const domSection = debugPanelEl.querySelector('[data-section="dom"] .lfc-debug-section-content');
    if (domSection) {
      const statusIcon = (status) => status ? '✅' : '❌';
      let domHtml = `
        <div class="lfc-debug-row">
          <span>Body:</span>
          <span>${statusIcon(debugState.dom.bodyFound)}</span>
        </div>
        <div class="lfc-debug-row">
          <span>Main content:</span>
          <span>${statusIcon(debugState.dom.mainContentFound)}</span>
        </div>
        <div class="lfc-debug-row">
          <span>Feed container:</span>
          <span>${statusIcon(debugState.dom.feedContainerFound)}</span>
        </div>
        <div class="lfc-debug-row">
          <span>Sidebar:</span>
          <span>${statusIcon(debugState.dom.sidebarFound)}</span>
        </div>
        <div class="lfc-debug-subsection">
          <strong>Selectors:</strong>
      `;

      for (const [name, info] of Object.entries(debugState.dom.selectors)) {
        const total = info.found + info.failed;
        const rate = total > 0 ? Math.round((info.found / total) * 100) : 0;
        const rateClass = rate >= 80 ? 'good' : rate >= 50 ? 'warn' : 'bad';
        domHtml += `
          <div class="lfc-debug-row lfc-debug-selector">
            <span title="${info.selector}">${name}:</span>
            <span class="lfc-debug-rate lfc-debug-rate--${rateClass}">${info.found}/${total} (${rate}%)</span>
          </div>
        `;
      }
      domHtml += '</div>';
      domSection.innerHTML = domHtml;
    }

    // Update Posts section
    const postsSection = debugPanelEl.querySelector('[data-section="posts"] .lfc-debug-section-content');
    if (postsSection) {
      postsSection.innerHTML = `
        <div class="lfc-debug-row">
          <span>Scanned:</span>
          <span class="lfc-debug-count">${debugState.posts.scanned}</span>
        </div>
        <div class="lfc-debug-row">
          <span>Processed:</span>
          <span class="lfc-debug-count">${debugState.posts.processed}</span>
        </div>
        <div class="lfc-debug-row">
          <span>From cache:</span>
          <span class="lfc-debug-count">${debugState.posts.cached}</span>
        </div>
        <div class="lfc-debug-row">
          <span>In queue:</span>
          <span class="lfc-debug-count">${debugState.posts.queued}</span>
        </div>
        <div class="lfc-debug-row">
          <span>Promoted:</span>
          <span class="lfc-debug-count">${debugState.posts.promoted}</span>
        </div>
        <div class="lfc-debug-row">
          <span>Filtered:</span>
          <span class="lfc-debug-count">${debugState.posts.filtered}</span>
        </div>
        <div class="lfc-debug-row">
          <span>Hidden:</span>
          <span class="lfc-debug-count">${debugState.posts.hidden}</span>
        </div>
        <div class="lfc-debug-row">
          <span>Errors:</span>
          <span class="lfc-debug-count lfc-debug-count--error">${debugState.posts.errors}</span>
        </div>
      `;
    }

    // Update Features section
    const featuresSection = debugPanelEl.querySelector('[data-section="features"] .lfc-debug-section-content');
    if (featuresSection) {
      const statusBadge = (status) => {
        const badges = {
          'idle': '<span class="lfc-debug-badge lfc-debug-badge--idle">Idle</span>',
          'active': '<span class="lfc-debug-badge lfc-debug-badge--active">Active</span>',
          'success': '<span class="lfc-debug-badge lfc-debug-badge--success">OK</span>',
          'error': '<span class="lfc-debug-badge lfc-debug-badge--error">Error</span>',
          'waiting': '<span class="lfc-debug-badge lfc-debug-badge--waiting">Waiting</span>',
          'disabled': '<span class="lfc-debug-badge lfc-debug-badge--disabled">Disabled</span>'
        };
        return badges[status] || badges['idle'];
      };

      let featuresHtml = '';
      for (const [name, info] of Object.entries(debugState.features)) {
        featuresHtml += `
          <div class="lfc-debug-row lfc-debug-feature">
            <span>${name}:</span>
            <div class="lfc-debug-feature-status">
              ${statusBadge(info.status)}
              ${info.message ? `<span class="lfc-debug-feature-msg">${info.message}</span>` : ''}
            </div>
          </div>
        `;
      }
      featuresSection.innerHTML = featuresHtml;
    }

    // Update Events section
    const eventsSection = debugPanelEl.querySelector('[data-section="events"] .lfc-debug-section-content');
    if (eventsSection) {
      if (debugState.events.length === 0) {
        eventsSection.innerHTML = '<div class="lfc-debug-empty">No events yet</div>';
      } else {
        eventsSection.innerHTML = debugState.events.slice(0, 15).map(e => `
          <div class="lfc-debug-event">
            <span class="lfc-debug-event-time">${e.time}</span>
            <span class="lfc-debug-event-cat">[${e.category}]</span>
            <span class="lfc-debug-event-msg">${e.message}</span>
          </div>
        `).join('');
      }
    }

    // Update Errors section
    const errorsSection = debugPanelEl.querySelector('[data-section="errors"] .lfc-debug-section-content');
    if (errorsSection) {
      if (debugState.errors.length === 0) {
        errorsSection.innerHTML = '<div class="lfc-debug-empty">No errors 🎉</div>';
      } else {
        errorsSection.innerHTML = debugState.errors.slice(0, 10).map(e => `
          <div class="lfc-debug-error-item">
            <span class="lfc-debug-error-time">${e.time}</span>
            <span class="lfc-debug-error-cat">[${e.category}]</span>
            <span class="lfc-debug-error-msg">${e.error}</span>
            ${e.context ? `<span class="lfc-debug-error-ctx">${e.context}</span>` : ''}
          </div>
        `).join('');
      }
    }
  }

  function removeDebugPanel() {
    if (debugPanelEl) {
      debugPanelEl.remove();
      debugPanelEl = null;
    }
  }

  // ===== SELECTOR TEST OVERLAY =====
  function showSelectorTestOverlay(onComplete) {
    removeSelectorTestOverlay();
    selectorTestState.active = true;

    selectorTestOverlayEl = document.createElement('div');
    selectorTestOverlayEl.className = 'lfc-screen-overlay lfc-selector-test-overlay';

    const card = document.createElement('div');
    card.className = 'lfc-selector-test-card';

    const header = document.createElement('div');
    header.className = 'lfc-selector-test-header';
    header.innerHTML = `
      <h2>Selector Validation</h2>
      <p>Test if LinkedIn's current page structure matches expected selectors. Click a selector to hide a matching element, then reveal it to verify.</p>
    `;

    const selectorList = document.createElement('div');
    selectorList.className = 'lfc-selector-list';

    TESTABLE_SELECTORS.forEach(selectorConfig => {
      const row = createSelectorTestRow(selectorConfig);
      selectorList.appendChild(row);
    });

    const actions = document.createElement('div');
    actions.className = 'lfc-selector-test-actions';

    const skipBtn = document.createElement('button');
    skipBtn.type = 'button';
    skipBtn.className = 'lfc-selector-test-skip';
    skipBtn.textContent = 'Skip validation';
    skipBtn.addEventListener('click', () => {
      restoreHiddenTestElement();
      removeSelectorTestOverlay();
      if (onComplete) onComplete();
    });

    const continueBtn = document.createElement('button');
    continueBtn.type = 'button';
    continueBtn.className = 'lfc-selector-test-continue';
    continueBtn.textContent = 'Continue to warmup';
    continueBtn.addEventListener('click', () => {
      restoreHiddenTestElement();
      removeSelectorTestOverlay();
      if (onComplete) onComplete();
    });

    actions.appendChild(skipBtn);
    actions.appendChild(continueBtn);

    card.appendChild(header);
    card.appendChild(selectorList);
    card.appendChild(actions);
    selectorTestOverlayEl.appendChild(card);
    document.body.appendChild(selectorTestOverlayEl);
    setBodyObscured(true);

    debugLog('SELECTOR_TEST', 'Selector test overlay shown');
  }

  function createSelectorTestRow(selectorConfig) {
    const row = document.createElement('div');
    row.className = 'lfc-selector-row';
    row.dataset.selectorId = selectorConfig.id;

    const info = document.createElement('div');
    info.className = 'lfc-selector-info';

    const nameEl = document.createElement('div');
    nameEl.className = 'lfc-selector-name';
    nameEl.innerHTML = `${selectorConfig.name} ${selectorConfig.critical ? '<span class="lfc-critical-badge">Critical</span>' : ''}`;

    const descEl = document.createElement('div');
    descEl.className = 'lfc-selector-desc';
    descEl.textContent = selectorConfig.description;

    const selectorsEl = document.createElement('div');
    selectorsEl.className = 'lfc-selector-codes';
    selectorsEl.textContent = selectorConfig.selectors.join(' | ');

    info.appendChild(nameEl);
    info.appendChild(descEl);
    info.appendChild(selectorsEl);

    const status = document.createElement('div');
    status.className = 'lfc-selector-status';

    // Find how many elements match
    let matchCount = 0;
    let workingSelector = null;
    for (const sel of selectorConfig.selectors) {
      const count = document.querySelectorAll(sel).length;
      if (count > 0 && !workingSelector) {
        workingSelector = sel;
      }
      matchCount += count;
    }

    const countBadge = document.createElement('span');
    countBadge.className = `lfc-match-count ${matchCount > 0 ? 'lfc-match-found' : 'lfc-match-none'}`;
    countBadge.textContent = matchCount > 0 ? `${matchCount} found` : 'Not found';
    status.appendChild(countBadge);

    // Debug: For post-text, show DOM of posts where text wasn't found
    if (selectorConfig.id === 'post-text') {
      const postContainerConfig = TESTABLE_SELECTORS.find(s => s.id === 'post-container');
      if (postContainerConfig) {
        const allContainers = [];
        postContainerConfig.selectors.forEach(sel => {
          document.querySelectorAll(sel).forEach(el => allContainers.push(el));
        });

        const missingTextPosts = [];
        allContainers.forEach(container => {
          let hasText = false;
          for (const textSel of selectorConfig.selectors) {
            if (container.querySelector(textSel)) {
              hasText = true;
              break;
            }
          }
          if (!hasText) {
            missingTextPosts.push(container);
          }
        });

        if (missingTextPosts.length > 0) {
          const debugSection = document.createElement('div');
          debugSection.className = 'lfc-selector-debug';
          debugSection.style.cssText = 'margin-top: 8px; padding: 8px; background: #1a1a2e; border-radius: 4px; font-size: 11px;';

          const debugTitle = document.createElement('div');
          debugTitle.style.cssText = 'color: #ff6b6b; margin-bottom: 6px; font-weight: 600;';
          debugTitle.textContent = `⚠️ ${missingTextPosts.length} posts without text selector match (showing first ${Math.min(3, missingTextPosts.length)}):`;
          debugSection.appendChild(debugTitle);

          missingTextPosts.slice(0, 3).forEach((post, idx) => {
            const postDebug = document.createElement('details');
            postDebug.style.cssText = 'margin-bottom: 6px;';

            const summary = document.createElement('summary');
            summary.style.cssText = 'cursor: pointer; color: #ffd93d; padding: 4px;';
            summary.textContent = `Post ${idx + 1} DOM`;
            postDebug.appendChild(summary);

            // Element metadata
            const metaInfo = document.createElement('div');
            metaInfo.style.cssText = 'color: #6bc5ff; padding: 4px; font-family: monospace; font-size: 10px;';
            const attrs = Array.from(post.attributes).map(a => `${a.name}="${a.value}"`).join(' ');
            metaInfo.textContent = `<${post.tagName.toLowerCase()} ${attrs}>`;
            postDebug.appendChild(metaInfo);

            const codeBlock = document.createElement('pre');
            codeBlock.style.cssText = 'max-height: 200px; overflow: auto; background: #0d0d1a; padding: 8px; border-radius: 4px; color: #a0a0a0; white-space: pre-wrap; word-break: break-all; font-size: 10px; margin: 4px 0 0 0;';
            // Use outerHTML and limit to 5000 chars
            const html = post.outerHTML || post.innerHTML || '(empty)';
            codeBlock.textContent = html.length > 5000 ? html.substring(0, 5000) + '\n... (truncated)' : html;
            if (!html || html === '(empty)') {
              codeBlock.textContent = `(empty element)\ntagName: ${post.tagName}\nchildNodes: ${post.childNodes.length}\nchildren: ${post.children.length}`;
            }
            postDebug.appendChild(codeBlock);

            debugSection.appendChild(postDebug);
          });

          row.appendChild(debugSection);
        }
      }
    }

    const controls = document.createElement('div');
    controls.className = 'lfc-selector-controls';

    const testBtn = document.createElement('button');
    testBtn.type = 'button';
    testBtn.className = 'lfc-test-btn';
    testBtn.textContent = 'Hide';
    testBtn.disabled = matchCount === 0;
    testBtn.addEventListener('click', () => {
      toggleTestElement(selectorConfig, row, testBtn);
    });

    controls.appendChild(testBtn);

    row.appendChild(info);
    row.appendChild(status);
    row.appendChild(controls);

    return row;
  }

  function toggleTestElement(selectorConfig, row, button) {
    // If we have a hidden element from a different selector, restore it first
    if (selectorTestState.hiddenElement && selectorTestState.testedSelector !== selectorConfig.id) {
      restoreHiddenTestElement();
      // Reset other buttons
      document.querySelectorAll('.lfc-selector-row').forEach(r => {
        const btn = r.querySelector('.lfc-test-btn');
        if (btn && r.dataset.selectorId !== selectorConfig.id) {
          btn.textContent = 'Hide';
          btn.classList.remove('lfc-test-btn--active');
          r.classList.remove('lfc-row-testing');
        }
      });
    }

    if (selectorTestState.hiddenElement && selectorTestState.testedSelector === selectorConfig.id) {
      // Currently hidden, restore it
      restoreHiddenTestElement();
      button.textContent = 'Hide';
      button.classList.remove('lfc-test-btn--active');
      row.classList.remove('lfc-row-testing');
      debugLog('SELECTOR_TEST', `Restored element for: ${selectorConfig.name}`);
    } else {
      // Find and hide an element
      let element = null;
      for (const sel of selectorConfig.selectors) {
        element = document.querySelector(sel);
        if (element) {
          selectorTestState.workingSelector = sel;
          break;
        }
      }

      if (element) {
        // Store original styles
        selectorTestState.hiddenElement = element;
        selectorTestState.testedSelector = selectorConfig.id;
        selectorTestState.originalDisplay = element.style.display;
        selectorTestState.originalVisibility = element.style.visibility;
        selectorTestState.originalOpacity = element.style.opacity;
        selectorTestState.originalOutline = element.style.outline;

        // Hide the element with a visual indicator
        element.style.display = 'none';

        button.textContent = 'Reveal';
        button.classList.add('lfc-test-btn--active');
        row.classList.add('lfc-row-testing');

        debugLog('SELECTOR_TEST', `Hidden element for: ${selectorConfig.name} using ${selectorTestState.workingSelector}`);
      }
    }
  }

  function restoreHiddenTestElement() {
    if (selectorTestState.hiddenElement) {
      const el = selectorTestState.hiddenElement;
      el.style.display = selectorTestState.originalDisplay || '';
      el.style.visibility = selectorTestState.originalVisibility || '';
      el.style.opacity = selectorTestState.originalOpacity || '';
      el.style.outline = selectorTestState.originalOutline || '';

      selectorTestState.hiddenElement = null;
      selectorTestState.testedSelector = null;
      selectorTestState.workingSelector = null;
    }
  }

  function removeSelectorTestOverlay() {
    restoreHiddenTestElement();
    if (selectorTestOverlayEl) {
      selectorTestOverlayEl.remove();
      selectorTestOverlayEl = null;
    }
    selectorTestState.active = false;
    setBodyObscured(false);
  }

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
    if (!isExtensionContextValid()) {
      debugLog('INIT', 'Extension context invalid, aborting');
      return;
    }

    debugLog('INIT', 'Starting initialization');
    debugState.initialized = true;

    // Create debug panel early
    if (debugState.enabled) {
      createDebugPanel();
    }

    loadSessionSkipState();

    // Load warmup duration preference first
    await loadWarmupDurationPreference();

    // Check if session was skipped
    if (sessionSkipped) {
      debugLog('INIT', 'Session was skipped by user');
      showSessionSkipBanner();
      return;
    }

    resetRuntimeState();

    // Load settings
    const settings = await safeStorageGet(['enabled', 'categories']);
    isEnabled = settings.enabled !== false;

    // Priority: 1. categories.json file, 2. user-defined via options, 3. defaults
    const fileCategories = await loadCategoriesFromFile();
    if (fileCategories) {
      categories = fileCategories;
      categoriesFromFile = true;
      debugLog('INIT', `Using ${categories.length} categories from categories.json`);
    } else {
      categories = settings.categories || getDefaultCategories();
      categoriesFromFile = false;
      debugLog('INIT', `Using ${categories.length} categories from ${settings.categories ? 'user options' : 'defaults'}`);
    }
    debugLog('INIT', `Settings loaded: enabled=${isEnabled}, categories=${categories.length}`);

    if (!isEnabled) {
      debugLog('INIT', 'Extension disabled in settings');
      debugFeature('apiConnection', 'disabled', 'Extension disabled');
      return;
    }

    // Check API status
    const status = await checkApiStatus();
    apiConfigured = status.configured;
    debugLog('INIT', `API status: configured=${apiConfigured}`);
    debugFeature('apiConnection', apiConfigured ? 'success' : 'error', apiConfigured ? 'Connected' : 'Not configured');

    // Don't start observer/scroll listener yet - auto-scan will handle it
    // They will be started after the auto-scan session ends if needed

    // Show initial choice overlay - let user decide to auto-scroll or continue normally
    debugLog('INIT', 'Showing initial choice overlay');
    setTimeout(() => {
      showInitialChoiceOverlay();
    }, 1500);

    debugLog('INIT', 'Initialization complete');
  }

  function showInitialChoiceOverlay() {
    const overlay = document.createElement('div');
    overlay.className = 'lfc-screen-overlay lfc-choice-overlay';
    overlay.id = 'lfc-choice-overlay';

    const card = document.createElement('div');
    card.className = 'lfc-warmup-overlay lfc-choice-card';

    const title = document.createElement('div');
    title.className = 'lfc-warmup-title';
    title.textContent = 'LinkedIn Feed Categorizer';

    const description = document.createElement('div');
    description.className = 'lfc-choice-description';
    description.textContent = 'Would you like to auto-scroll and categorize your feed, or continue using LinkedIn normally?';

    const actionsContainer = document.createElement('div');
    actionsContainer.className = 'lfc-warmup-actions lfc-choice-actions';

    // Continue normally button
    const continueBtn = document.createElement('button');
    continueBtn.type = 'button';
    continueBtn.className = 'lfc-skip-session-btn';
    continueBtn.textContent = 'Continue normally';
    continueBtn.addEventListener('click', () => {
      overlay.remove();
      debugLog('INIT', 'User chose to continue normally');
    });

    // Auto-scroll button
    const autoScrollBtn = document.createElement('button');
    autoScrollBtn.type = 'button';
    autoScrollBtn.className = 'lfc-start-now-btn lfc-autoscroll-btn';
    autoScrollBtn.textContent = 'Auto-scroll & Categorize';
    autoScrollBtn.addEventListener('click', () => {
      overlay.remove();
      debugLog('INIT', 'User chose to auto-scroll');
      startAutoScanSession();
    });

    actionsContainer.appendChild(continueBtn);
    actionsContainer.appendChild(autoScrollBtn);

    card.appendChild(title);
    card.appendChild(description);
    card.appendChild(actionsContainer);
    overlay.appendChild(card);
    document.body.appendChild(overlay);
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

    // Remove selector test overlay if active
    removeSelectorTestOverlay();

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
    removeSelectorTestOverlay();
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

  // ===== LOAD CATEGORIES FROM FILE =====
  async function loadCategoriesFromFile() {
    try {
      const url = chrome.runtime.getURL('categories.json');
      const response = await fetch(url);
      if (!response.ok) {
        debugLog('CATEGORIES', 'categories.json not found or not accessible');
        return null;
      }
      const data = await response.json();
      if (Array.isArray(data) && data.length > 0) {
        debugLog('CATEGORIES', `Loaded ${data.length} categories from categories.json`);
        return data;
      }
      debugLog('CATEGORIES', 'categories.json is empty or invalid');
      return null;
    } catch (err) {
      debugLog('CATEGORIES', `Failed to load categories.json: ${err.message}`);
      return null;
    }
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

  function setWarmupDuration(durationMs) {
    currentWarmupDuration = durationMs;
    // Save preference for future sessions
    saveWarmupDurationPreference(durationMs);
  }

  function startAutoScroll() {
    if (autoScrollInterval) return;

    debugLog('SCROLL', 'Auto-scroll started');
    debugFeature('autoScroll', 'active', 'Scrolling...');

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

    debugLog('WARMUP', `Ending warmup: round=${scanRound}, posts scanned=${debugState.posts.scanned}`);
    debugFeature('warmup', 'success', `Round ${scanRound} complete`);
    debugFeature('autoScroll', 'idle', 'Stopped');

    warmupActive = false;
    clearTimeout(warmupTimer);
    warmupTimer = null;
    stopAutoScroll();
    //detectAndProcessPosts();
    freezeFeedProcessing();
    removeWarmupOverlay(true);
    renderFilterBar();
    applyFilterToPosts();
    updateContinueButtonState();

    debugLog('WARMUP', `Feed frozen. Total: scanned=${debugState.posts.scanned}, processed=${debugState.posts.processed}`);
    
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

    window.scrollTo({ top: 0, behavior: 'smooth' });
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
          // Scroll to the first visible post after overlay is removed
          const firstVisiblePost = document.querySelector('[data-lfc-post-id]:not([style*="display: none"])');
          if (firstVisiblePost) {
            firstVisiblePost.scrollIntoView({ behavior: 'smooth', block: 'start' });
          }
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

  // ===== MANUAL CATEGORIZATION FEATURE =====
  function startManualCategorization() {
    debugLog('MANUAL_CAT', 'Starting manual categorization mode');
    debugFeature('warmup', 'active', 'Manual categorization');

    // Find all posts on the page
    const postElements = findPostElements();

    if (postElements.length === 0) {
      debugLog('MANUAL_CAT', 'No posts found, retrying in 1s');
      setTimeout(startManualCategorization, 1000);
      return;
    }

    manualCategorizationState.active = true;
    manualCategorizationState.posts = postElements;
    manualCategorizationState.currentPostIndex = 0;

    debugLog('MANUAL_CAT', `Found ${postElements.length} posts to categorize`);

    // Start with the first post
    showCurrentPostForCategorization();
  }

  function showCurrentPostForCategorization() {
    const { posts, currentPostIndex } = manualCategorizationState;

    // Remove previous highlights
    clearPostHighlights();

    if (currentPostIndex >= posts.length) {
      // All posts categorized
      endManualCategorization();
      return;
    }

    const postElement = posts[currentPostIndex];
    manualCategorizationState.currentPostElement = postElement;

    // Scroll post into view
    postElement.scrollIntoView({ behavior: 'smooth', block: 'center' });

    // Wait for scroll to complete, then highlight
    setTimeout(() => {
      highlightPost(postElement);
      showCategorizationOverlay();
    }, 500);
  }

  function highlightPost(postElement) {
    // Highlight the entire post body
    postElement.classList.add('lfc-manual-highlight-post');

    // Find and highlight the text content specifically
    const textSelectors = [
      '[data-testid="expandable-text-box"]',
      '.feed-shared-update-v2__description',
      '.feed-shared-text__text-view',
      '.feed-shared-inline-show-more-text'
    ];

    for (const selector of textSelectors) {
      const textEl = postElement.querySelector(selector);
      if (textEl) {
        textEl.classList.add('lfc-manual-highlight-text');
        break;
      }
    }

    debugLog('MANUAL_CAT', `Highlighted post ${manualCategorizationState.currentPostIndex + 1}`);
  }

  function clearPostHighlights() {
    document.querySelectorAll('.lfc-manual-highlight-post').forEach(el => {
      el.classList.remove('lfc-manual-highlight-post');
    });
    document.querySelectorAll('.lfc-manual-highlight-text').forEach(el => {
      el.classList.remove('lfc-manual-highlight-text');
    });
  }

  function showCategorizationOverlay() {
    removeCategorizationOverlay();

    const overlay = document.createElement('div');
    overlay.className = 'lfc-categorization-overlay';

    const card = document.createElement('div');
    card.className = 'lfc-categorization-card';

    // Header with progress
    const header = document.createElement('div');
    header.className = 'lfc-categorization-header';
    header.innerHTML = `
      <span class="lfc-categorization-title">Categorize this post</span>
      <span class="lfc-categorization-progress">${manualCategorizationState.currentPostIndex + 1} / ${manualCategorizationState.posts.length}</span>
    `;

    // Category buttons
    const buttonsContainer = document.createElement('div');
    buttonsContainer.className = 'lfc-categorization-buttons';

    categories.forEach(category => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'lfc-categorization-btn';
      btn.textContent = category.name;
      btn.dataset.categoryId = category.id;
      btn.addEventListener('click', () => {
        validateAndMoveToNext(category);
      });
      buttonsContainer.appendChild(btn);
    });

    // Skip button
    const skipBtn = document.createElement('button');
    skipBtn.type = 'button';
    skipBtn.className = 'lfc-categorization-btn lfc-categorization-skip';
    skipBtn.textContent = 'Skip';
    skipBtn.addEventListener('click', () => {
      validateAndMoveToNext(null);
    });
    buttonsContainer.appendChild(skipBtn);

    // Actions row
    const actionsRow = document.createElement('div');
    actionsRow.className = 'lfc-categorization-actions';

    const endBtn = document.createElement('button');
    endBtn.type = 'button';
    endBtn.className = 'lfc-categorization-end';
    endBtn.textContent = 'End categorization';
    endBtn.addEventListener('click', () => {
      endManualCategorization();
    });
    actionsRow.appendChild(endBtn);

    card.appendChild(header);
    card.appendChild(buttonsContainer);
    card.appendChild(actionsRow);
    overlay.appendChild(card);

    document.body.appendChild(overlay);
    manualCategorizationState.overlayEl = overlay;
  }

  function removeCategorizationOverlay() {
    if (manualCategorizationState.overlayEl) {
      manualCategorizationState.overlayEl.remove();
      manualCategorizationState.overlayEl = null;
    }
  }

  function validateAndMoveToNext(category) {
    const { currentPostElement, currentPostIndex } = manualCategorizationState;

    if (category && currentPostElement) {
      // Store the categorization
      const postData = extractPostData(currentPostElement);
      if (postData) {
        processedPosts.set(postData.id, {
          category: category.name,
          category_id: category.id,
          confidence: 1.0,
          timestamp: Date.now(),
          manual: true
        });

        // Mark the post element with the category
        currentPostElement.dataset.lfcProcessed = 'true';
        currentPostElement.dataset.lfcPostId = postData.id;
        currentPostElement.dataset.lfcCategory = category.id;
        currentPostElement.dataset.lfcCategoryLabel = category.name;

        // Apply badge overlay
        overlayBadge(currentPostElement, category.name, 1.0, false);

        debugLog('MANUAL_CAT', `Post ${currentPostIndex + 1} categorized as: ${category.name}`);
        debugState.posts.processed++;
      }
    } else {
      debugLog('MANUAL_CAT', `Post ${currentPostIndex + 1} skipped`);
    }

    // Move to next post
    manualCategorizationState.currentPostIndex++;

    // Short delay before showing next post
    setTimeout(() => {
      showCurrentPostForCategorization();
    }, 300);
  }

  function endManualCategorization() {
    debugLog('MANUAL_CAT', 'Ending manual categorization');

    clearPostHighlights();
    removeCategorizationOverlay();

    manualCategorizationState.active = false;
    manualCategorizationState.currentPostElement = null;

    debugFeature('warmup', 'success', 'Manual categorization complete');

    // Show filter bar with categorized posts
    renderFilterBar();
    applyFilterToPosts();

    // Scroll to top
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  function renderFilterBar() {
    removeFilterBar();
    debugLog('FILTER', 'Rendering filter bar');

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
      debugLog('FILTER', 'Filter bar using floating fallback mode');
      debugFeature('categoryClick', 'waiting', 'Floating mode');
    } else {
      debugFeature('categoryClick', 'success', 'Sidebar mode');
    }

    setActiveFilter(activeFilter);
    updateContinueButtonState();
    checkFeedContainerSelector();
    debugLog('FILTER', 'Filter bar rendered successfully');
  }

  function checkFeedContainerSelector() {
    const feedTypeContainer = document.querySelector('main div[componentkey*="FeedType"]')?.parentElement;
    const mainEl = document.querySelector('main');

    if (feedTypeContainer) {
      debugFeature('feedContainer', 'success', 'FeedType parent');
      debugLog('FEED', 'Feed container: FeedType parent found');
    } else if (mainEl) {
      debugFeature('feedContainer', 'warning', 'main (FeedType not found)');
      debugLog('FEED', 'Feed container: Using main element (FeedType not found)');
    } else {
      debugFeature('feedContainer', 'error', 'body fallback only');
      debugLog('FEED', 'Feed container: Only body available (main not found)');
    }
  }

  function injectIntoLeftSidebar(element) {
    // Find LinkedIn's left sidebar - try identity module first (new structure), then fallbacks
    const identityModule = document.querySelector('[data-view-name="identity-module"]');
    const sidebar = identityModule?.closest('aside') ||
                    identityModule?.parentElement ||
                    document.querySelector('aside[aria-label*="sidebar" i]') ||
                    document.querySelector('aside') ||
                    document.querySelector('[role="complementary"]') ||
                    document.querySelector('[role="region"][aria-label="Side Bar"]');
    debugSelector('filterSidebar', !!sidebar);

    if (!sidebar) {
      debugLog('SIDEBAR', 'Sidebar not found with any selector');
      return false;
    }
    debugLog('SIDEBAR', `Found sidebar via: ${identityModule ? 'identity-module' : 'fallback'} (${sidebar.tagName}.${sidebar.className?.split(' ')[0] || 'no-class'})`);

    // Try to insert after the identity module (profile card) - new LinkedIn structure
    if (identityModule) {
      const identityContainer = identityModule.closest('div[class]') || identityModule.parentElement;
      if (identityContainer && identityContainer.parentNode) {
        identityContainer.parentNode.insertBefore(element, identityContainer.nextSibling);
        debugLog('SIDEBAR', 'Filter bar injected after identity-module');
        return true;
      }
    }

    // Find the card with "Post impressions" (the growth widgets card) - legacy
    const growthWidgetsCard = sidebar.querySelector('.feed-left-nav-growth-widgets__entity-list-item')?.closest('.artdeco-card');

    if (growthWidgetsCard && growthWidgetsCard.parentNode) {
      // Insert after the growth widgets card (which contains Post impressions)
      growthWidgetsCard.parentNode.insertBefore(element, growthWidgetsCard.nextSibling);
      debugLog('SIDEBAR', 'Filter bar injected after growth widgets card');
      return true;
    }

    // Fallback: find any artdeco-card in sidebar and insert after the second one
    const cards = sidebar.querySelectorAll('.artdeco-card, div[class*="card"], div[class*="module"]');
    if (cards.length >= 1) {
      const targetCard = cards[0]; // First card - usually the profile card
      if (targetCard.parentNode) {
        targetCard.parentNode.insertBefore(element, targetCard.nextSibling);
        debugLog('SIDEBAR', `Filter bar injected after card[0] (found ${cards.length} cards)`);
        return true;
      }
    }

    // Last fallback: append to sidebar
    if (sidebar) {
      sidebar.appendChild(element);
      debugLog('SIDEBAR', 'Filter bar appended to sidebar (fallback)');
      return true;
    }

    debugLog('SIDEBAR', 'Failed to inject filter bar');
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
      // Scroll to the first visible post after filtering
      const firstVisiblePost = document.querySelector('[data-lfc-post-id]:not([style*="display: none"])');
      if (firstVisiblePost) {
        firstVisiblePost.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }
    });
    return button;
  }

  function renderFilterActions() {
    const actions = document.createElement('div');
    actions.className = 'lfc-filter-actions';

    // Jump to top & auto-scroll button
    const jumpScrollBtn = document.createElement('button');
    jumpScrollBtn.type = 'button';
    jumpScrollBtn.className = 'lfc-filter-continue lfc-jump-scroll-btn';
    jumpScrollBtn.textContent = 'Jump to Top & Auto-scroll';
    jumpScrollBtn.addEventListener('click', () => {
      const isActive = jumpScrollBtn.classList.contains('lfc-jump-scroll-active');

      if (isActive) {
        // Stop auto-scroll
        stopAutoScroll();
        feedFrozen = true;
        jumpScrollBtn.textContent = 'Jump to Top & Auto-scroll';
        jumpScrollBtn.classList.remove('lfc-jump-scroll-active');
      } else {
        // Scroll to top first
        window.scrollTo(0, 0);
        // Unfreeze the feed so auto-scroll can process posts
        feedFrozen = false;
        // Start auto-scrolling
        startAutoScroll();
        // Update button to show active state
        jumpScrollBtn.textContent = 'Scrolling... (Click to stop)';
        jumpScrollBtn.classList.add('lfc-jump-scroll-active');
      }
    });

    actions.appendChild(jumpScrollBtn);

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
    const prevFilter = activeFilter;
    activeFilter = id || 'all';

    debugLog('FILTER', `Filter changed: ${prevFilter} → ${activeFilter}`);
    debugFeature('categoryClick', 'active', `Applying filter: ${activeFilter}`);

    // Log what categories exist in the DOM for debugging
    const allProcessed = document.querySelectorAll('[data-lfc-post-id]');
    const categoryBreakdown = {};
    allProcessed.forEach(post => {
      const cat = post.dataset.lfcCategory || 'NO_CATEGORY';
      categoryBreakdown[cat] = (categoryBreakdown[cat] || 0) + 1;
    });
    debugLog('FILTER', `Category breakdown: ${JSON.stringify(categoryBreakdown)}`);

    document.querySelectorAll('.lfc-filter-button').forEach(btn => {
      const isMatch = btn.dataset.filterId === activeFilter;
      btn.classList.toggle('is-active', isMatch);
    });

    applyFilterToPosts();
    checkFeedContainerSelector();
    debugFeature('categoryClick', 'success', `Filter: ${activeFilter}`);
  }

  function applyFilterToPosts() {
    // Get all posts from multiple sources to ensure we don't miss any
    const visiblePosts = findPostElements();
    const processedPosts = document.querySelectorAll('[data-lfc-post-id]');

    // Combine all posts into a Set to avoid duplicates
    const allPostsSet = new Set();
    visiblePosts.forEach(p => allPostsSet.add(p));
    processedPosts.forEach(p => allPostsSet.add(p));

    const posts = Array.from(allPostsSet);

    debugLog('FILTER', `Finding posts: visible=${visiblePosts.length}, processed=${processedPosts.length}, total unique=${posts.length}`);

    let shown = 0;
    let hidden = 0;
    let noCategory = 0;
    let notProcessed = 0;

    posts.forEach((post, index) => {
      const categoryId = normalizeCategoryId(post.dataset.lfcCategory);
      const categoryLabel = post.dataset.lfcCategoryLabel || '';
      const processed = !!post.dataset.lfcPostId;
      const postId = post.dataset.lfcPostId || 'unprocessed';

      // Track stats for debugging
      if (!processed) notProcessed++;
      if (!categoryId && processed) noCategory++;

      const matches = activeFilter === 'all'
        ? true
        : (processed && categoryId === activeFilter);

      // Log first few posts for debugging
      if (index < 5 || (activeFilter !== 'all' && categoryId === activeFilter)) {
        debugLog('FILTER', `Post[${index}] id=${postId.substring(0, 8)}, cat="${categoryId}", label="${categoryLabel}", filter="${activeFilter}", matches=${matches}`);
      }

      if (matches) {
        restorePostElement(post);
        shown++;
      } else {
        hidePostElement(post);
        hidden++;
      }
    });

    debugState.posts.filtered = shown;
    debugState.posts.hidden = hidden;
    debugLog('FILTER', `Applied filter "${activeFilter}": shown=${shown}, hidden=${hidden}, noCategory=${noCategory}, notProcessed=${notProcessed}`);
    debugFeature('filtering', 'success', `${shown} shown, ${hidden} hidden`);
    updateDebugPanel();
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

function hidePostElement(post) {
  if (!post) return;

  // If class exists but map is missing, repair tracking
  if (post.classList.contains('lfc-filtered-hidden')) {
    if (!filteredPlaceholders.has(post)) filteredPlaceholders.set(post, true);
    return;
  }

  post.classList.add('lfc-filtered-hidden');
  post.style.display = 'none';
  filteredPlaceholders.set(post, true);
  debugLog('HIDE', `Post hidden via CSS, tracked=${filteredPlaceholders.size}`);
}

  function restorePostElement(post) {
    if (!post) return;
  
    // Restore if it appears hidden by our mechanism
    const isHidden = post.classList.contains('lfc-filtered-hidden') || post.style.display === 'none';
    if (!isHidden) return;
  
    post.classList.remove('lfc-filtered-hidden');
    post.style.display = '';
  
    // Best-effort cleanup of tracking (if present)
    filteredPlaceholders.delete(post);
  
    debugLog('RESTORE', `Post restored via CSS (tracked=${filteredPlaceholders.size})`);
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
    applyFilterToPosts();
    updateContinueButtonState();
  }

  // ===== AUTO-SCAN SESSION (30 seconds) =====
  const AUTO_SCAN_DURATION_MS = 30000; // 30 seconds
  let autoScanActive = false;
  let autoScanTimer = null;

  async function startAutoScanSession() {
    debugLog('AUTO_SCAN', 'Starting 30-second auto-scan session');

    // Hide debug panel if visible
    if (debugPanelEl) {
      debugPanelEl.style.display = 'none';
    }

    autoScanActive = true;
    const startTime = Date.now();

    // Continuously scan posts for 30 seconds
    while (autoScanActive && (Date.now() - startTime) < AUTO_SCAN_DURATION_MS) {
      const postElements = findPostElements();
      const unprocessedPosts = postElements.filter(el => !el.dataset.lfcProcessed);

      if (unprocessedPosts.length > 0) {
        debugLog('AUTO_SCAN', `Found ${unprocessedPosts.length} unprocessed posts`);
        await processPostsSequentially(unprocessedPosts);
      }

      // Small delay before checking for more posts
      await new Promise(resolve => setTimeout(resolve, 500));

      // Scroll down to load more posts if needed
      if (autoScanActive && (Date.now() - startTime) < AUTO_SCAN_DURATION_MS) {
        window.scrollBy({ top: 300, behavior: 'smooth' });
        await new Promise(resolve => setTimeout(resolve, 800));
      }
    }

    endAutoScanSession();
  }

  function isActuallyVisible(el) {
    return !!(el.offsetParent || el.getClientRects().length);
  }
  
  function scrollToFirstVisiblePost() {
    const posts = Array.from(document.querySelectorAll('[data-lfc-post-id]'));
    const first = posts.find(isActuallyVisible);
    if (first) first.scrollIntoView({ block: 'start', behavior: 'auto' });
    else window.scrollTo(0, 0);
  }

  function endAutoScanSession() {
    debugLog('AUTO_SCAN', 'Ending auto-scan session');
    autoScanActive = false;

    if (autoScanTimer) {
      clearTimeout(autoScanTimer);
      autoScanTimer = null;
    }

    // Freeze feed processing
    feedFrozen = true;

    // Scroll to top
    // important: wait one more frame so layout settles
    requestAnimationFrame(() => {
      window.scrollTo(0, 0);                 // force to top
      setTimeout(scrollToFirstVisiblePost, 100);
    });

    // Show debug panel again if it was enabled
    if (debugPanelEl && debugState.enabled) {
      debugPanelEl.style.display = '';
    }

    // Render the filter bar on the left side
    setTimeout(() => {
      renderFilterBar();
      applyFilterToPosts();
      debugLog('AUTO_SCAN', `Session complete. Total processed: ${debugState.posts.processed}`);
    }, 500);
  }

  function stopAutoScanSession() {
    autoScanActive = false;
  }

  // ===== POST DETECTION =====
  let isScrollingThroughPosts = false;

  function detectAndProcessPosts({ force = false } = {}) {
    if ((!isEnabled || feedFrozen) && !force) {
      if (activeFilter !== 'all') {
        applyFilterToPosts();
      }
      debugLog('POSTS', `Skipped detection: enabled=${isEnabled}, frozen=${feedFrozen}, force=${force}`);
      return;
    }

    // Prevent multiple simultaneous scroll-throughs
    if (isScrollingThroughPosts) {
      debugLog('POSTS', 'Already scrolling through posts, skipping');
      return;
    }

    const postElements = findPostElements();
    const unprocessedPosts = postElements.filter(el => !el.dataset.lfcProcessed);

    if (unprocessedPosts.length === 0) {
      debugLog('POSTS', 'No unprocessed posts found');
      return;
    }

    debugLog('POSTS', `Found ${unprocessedPosts.length} unprocessed posts, starting scroll-through`);
    isScrollingThroughPosts = true;

    // Process posts sequentially with scrolling
    processPostsSequentially(unprocessedPosts).finally(() => {
      isScrollingThroughPosts = false;
      updateDebugPanel();
    });
  }

  async function processPostsSequentially(posts) {
    let newPosts = 0;
    let cachedPosts = 0;
    let extractionFailed = 0;

    for (const element of posts) {
      if (element.dataset.lfcProcessed) continue;
      if (!isEnabled || feedFrozen) break;

      // Scroll element into view with smooth behavior
      element.scrollIntoView({ behavior: 'smooth', block: 'center' });

      // Wait for scroll to complete
      await new Promise(resolve => setTimeout(resolve, CONFIG.SCAN_SCROLL_WAIT_MS));

      // Highlight the post container
      element.classList.add('lfc-scanning-highlight');

      // Find and highlight the text content
      const textSelectors = [
        '[data-testid="expandable-text-box"]',
        '.feed-shared-update-v2__description',
        '.feed-shared-text__text-view',
        '.feed-shared-inline-show-more-text'
      ];
      let textEl = null;
      for (const selector of textSelectors) {
        textEl = element.querySelector(selector);
        if (textEl) {
          textEl.classList.add('lfc-scanning-text');
          break;
        }
      }

      // Wait for content to load
      await new Promise(resolve => setTimeout(resolve, CONFIG.SCAN_CONTENT_LOAD_MS));

      debugState.posts.scanned++;
      const postData = extractPostData(element);

      if (!postData || !postData.text) {
        extractionFailed++;
        debugLog('POSTS', 'Post extraction failed - no text found');
        // Remove highlights before continuing
        element.classList.remove('lfc-scanning-highlight');
        if (textEl) textEl.classList.remove('lfc-scanning-text');
        continue;
      }

      element.dataset.lfcProcessed = 'true';
      element.dataset.lfcPostId = postData.id;

      // Check cache
      const cached = processedPosts.get(postData.id);
      if (cached && (Date.now() - cached.timestamp < CONFIG.CACHE_EXPIRY)) {
        debugState.posts.cached++;
        cachedPosts++;
        overlayBadge(element, cached.category, cached.confidence, cached.needsSetup);
        // Delay to show category, then remove highlights
        await new Promise(resolve => setTimeout(resolve, CONFIG.SCAN_HIGHLIGHT_SHOW_MS));
        element.classList.remove('lfc-scanning-highlight');
        if (textEl) textEl.classList.remove('lfc-scanning-text');
        continue;
      }

      // Add to queue and process immediately for visual feedback
      if (!pendingPosts.has(postData.id)) {
        pendingPosts.add(postData.id);
        processingQueue.push({ element, postData });
        newPosts++;
        debugState.posts.queued = processingQueue.length;
        scheduleBatchProcess();
      }

      // Delay to show highlight, then remove
      await new Promise(resolve => setTimeout(resolve, CONFIG.SCAN_HIGHLIGHT_SHOW_MS));
      element.classList.remove('lfc-scanning-highlight');
      if (textEl) textEl.classList.remove('lfc-scanning-text');
    }

    if (newPosts > 0 || cachedPosts > 0 || extractionFailed > 0) {
      debugLog('POSTS', `Detected: new=${newPosts}, cached=${cachedPosts}, failed=${extractionFailed}, queue=${processingQueue.length}`);
    }
  }

  function findPostElements() {
    // Multiple selectors for robustness - updated for new LinkedIn DOM structure
    // Note: postText is not included here - it's used in extractPostData() to find text within each post
    const selectors = [
      // New LinkedIn structure (2024+)
      { name: 'postContainer', selector: 'div[role="listitem"]' },
      // Legacy selectors as fallback
      { name: 'postContainerLegacy', selector: 'div.feed-shared-update-v2' },
      { name: 'postUrn', selector: 'div[data-urn*="urn:li:activity"]' },
    ];

    const posts = [];
    const selectorResults = {};

    selectors.forEach(({ name, selector }) => {
      const elements = document.querySelectorAll(selector);
      selectorResults[name] = elements.length;

      // Track selector success/failure
      if (elements.length > 0) {
        debugSelector(name, true);
      } else {
        debugSelector(name, false);
      }

      elements.forEach(el => {
        // Find the root post container - try new structure first, then legacy
        let postContainer = el.closest('div[role="listitem"]');
        if (!postContainer) {
          postContainer = el.closest('div.feed-shared-update-v2') || el;
        }
        if (postContainer && !posts.includes(postContainer)) {
          posts.push(postContainer);
        }
      });
    });

    // Log selector results periodically
    if (posts.length > 0 || debugState.posts.scanned === 0) {
      debugLog('DOM', `Selectors found: ${JSON.stringify(selectorResults)}, unique posts: ${posts.length}`);
    }

    return posts;
  }

  function extractPostData(element) {
    try {
      // Track extraction results
      const extraction = {
        text: false,
        author: false,
        authorUrl: false,
        postUrl: false,
        image: false,
        headline: false
      };

      // Extract text content
      let text = '';
      let textSource = 'none';

      // Try multiple selectors for post content - new LinkedIn structure first
      const contentSelectors = [
        '[data-testid="expandable-text-box"]',  // New LinkedIn (2024+)
        '.feed-shared-update-v2__description',  // Legacy
        '.feed-shared-text__text-view',  // Legacy
        '.feed-shared-inline-show-more-text',  // Legacy
        '[dir="ltr"]'  // Fallback
      ];

      for (const selector of contentSelectors) {
        const contentEl = element.querySelector(selector);
        if (contentEl) {
          text = contentEl.innerText || contentEl.textContent || '';
          if (text.length > 20) {
            textSource = selector;
            debugSelector('postText', true);
            break;
          }
        }
      }

      // Fallback: get all text
      if (!text || text.length < 20) {
        text = element.innerText || element.textContent || '';
        textSource = 'fallback-innerText';
        debugSelector('postText', false);
      }

      // Clean text
      text = cleanText(text);

      if (!text || text.length < 10) {
        debugLog('EXTRACT', `No text found, tried selectors: ${contentSelectors.join(', ')}`);
        return null;
      }
      extraction.text = true;
      debugLog('EXTRACT', `Text found via: ${textSource} (${text.length} chars)`);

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
      const contentContainer = element.querySelector('.feed-shared-update-v2__description, .feed-shared-text__text-view, .feed-shared-inline-show-more-text');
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

      // Extract author image
      let authorImageUrl = '';
      const avatarSelectors = [
        '.update-components-actor__image img',
        '.feed-shared-actor__avatar img',
        'img.feed-shared-actor__avatar-image',
        'img.update-components-actor__avatar-image',
        '.update-components-actor__avatar img',
        '.ivm-view-attr__img--centered',
        'img.EntityPhoto-circle-3',
        'img.presence-entity__image',
        'img[data-delayed-url]',
        'img.profile-rail-card__member-photo'
      ];

      for (const selector of avatarSelectors) {
        const imgEl = element.querySelector(selector);
        if (imgEl) {
          authorImageUrl = imgEl.src || imgEl.dataset.delayedUrl || imgEl.dataset.ghostSrc || '';
          // Make sure it's a valid image URL, not a placeholder
          if (authorImageUrl && !authorImageUrl.includes('data:image/gif') && authorImageUrl.startsWith('http')) {
            break;
          }
          authorImageUrl = '';
        }
      }

      if (!authorImageUrl) {
        const bgEl = element.querySelector('.feed-shared-actor__avatar, .update-components-actor__image, .update-components-actor__avatar');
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

      // Track extraction success
      extraction.author = !!author;
      extraction.authorUrl = !!authorProfileUrl;
      extraction.postUrl = !!url;
      extraction.image = !!authorImageUrl;
      extraction.headline = !!authorHeadline;

      // Track selector success for author and social bar
      debugSelector('authorName', !!author);
      debugSelector('authorLink', !!authorProfileUrl);
      debugSelector('socialBar', !!element.querySelector('.social-details-social-activity-actions'));

      // Log extraction summary
      const successCount = Object.values(extraction).filter(v => v).length;
      const totalFields = Object.keys(extraction).length;
      debugLog('EXTRACT', `Post extracted: ${successCount}/${totalFields} fields (text=${text.length}chars, author=${author || 'N/A'}, promoted=${isPromoted})`);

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
      debugError('EXTRACT', e, 'extractPostData failed');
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
      debugFeature('classification', 'active', `Processing post...`);

      // If post is flagged as promoted, skip LLM call and directly categorize
      if (postData.isPromoted) {
        result = {
          category: 'Promoted',
          category_id: 'promoted',
          confidence: 1.0
        };
        debugState.posts.promoted++;
        debugLog('CLASSIFY', `Promoted post detected (skipped API)`);
      } else {
        result = await classifyPost(postData);
        debugLog('CLASSIFY', `API result: category=${result.category}, confidence=${(result.confidence * 100).toFixed(0)}%`);
      }

      // Cache result
      processedPosts.set(postData.id, {
        category: result.category,
        category_id: result.category_id,
        confidence: result.confidence || 0,
        timestamp: Date.now(),
        needsSetup: result.needsSetup
      });

      debugState.posts.processed++;
      debugState.posts.queued = processingQueue.length;
      debugFeature('classification', 'success', `${debugState.posts.processed} processed`);

      // Overlay badge
      overlayBadge(element, result.category, result.confidence || 0, result.needsSetup);
      updateDebugPanel();
    } catch (e) {
      debugState.posts.errors++;
      debugError('CLASSIFY', e, `Post ID: ${postData.id}`);
      debugFeature('classification', 'error', e.message);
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
    // Find the social actions bar (contains Like, Comment, Repost, Send buttons)
    const socialActionsBar = postElement.querySelector('.social-details-social-activity-actions, .feed-shared-social-action-bar');
    if (!socialActionsBar) {
      debugSelector('socialBar', false);
      debugFeature('saveButton', 'error', 'Social bar not found');
      return;
    }
    debugSelector('socialBar', true);

    // Check if we already added a save button
    if (socialActionsBar.querySelector('.lfc-save-btn')) return;

    debugFeature('saveButton', 'success', 'Button added');

    // Find the send button container to understand the structure
    const sendButton = socialActionsBar.querySelector('button[aria-label*="Send"], button[aria-label*="send"]');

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

    debugLog('OBSERVER', 'Starting mutation observer');
    debugFeature('observer', 'active', 'Watching DOM');

    feedObserver = new MutationObserver(() => {
      if (feedFrozen && activeFilter !== 'all') {
        applyFilterToPosts();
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

    debugLog('OBSERVER', `Observing: ${feedContainer.tagName}`);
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

        if (changes.categories && !categoriesFromFile) {
          // Only update from storage if not using file-based categories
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

    debugState.initAttempts = initAttempts;

    // Ensure we're on the LinkedIn feed page
    if (!window.location.href.includes('linkedin.com/feed')) {
      debugLog('INIT', 'Not on feed page, skipping');
      return;
    }

    // Wait for body to be available
    debugState.dom.bodyFound = !!document.body;
    if (!document.body) {
      debugLog('DOM', `Body not found, retry ${initAttempts}/${MAX_INIT_ATTEMPTS}`);
      scheduleRetry();
      return;
    }

    // Wait for main content area to be available (LinkedIn's SPA needs this)
    const mainContent = document.querySelector('main') || document.querySelector('[role="main"]');
    debugState.dom.mainContentFound = !!mainContent;
    debugState.dom.lastCheckTime = new Date().toLocaleTimeString();

    if (!mainContent) {
      debugLog('DOM', `Main content not found, retry ${initAttempts}/${MAX_INIT_ATTEMPTS}`);
      scheduleRetry();
      return;
    }

    // Check for feed container - try new structure first, then legacy
    const feedContainer = document.querySelector('div[role="listitem"]') ||
                          document.querySelector('.feed-shared-update-v2') ||
                          document.querySelector('[data-urn*="urn:li:activity"]');
    debugState.dom.feedContainerFound = !!feedContainer;

    // Check sidebar - try identity module first (new structure), then fallbacks
    const identityModule = document.querySelector('[data-view-name="identity-module"]');
    const sidebar = identityModule?.closest('aside') ||
                    identityModule?.parentElement ||
                    document.querySelector('aside') ||
                    document.querySelector('[role="complementary"]') ||
                    document.querySelector('[role="region"][aria-label="Side Bar"]');
    debugState.dom.sidebarFound = !!sidebar;

    debugLog('DOM', `Found: body=${debugState.dom.bodyFound}, main=${debugState.dom.mainContentFound}, feed=${debugState.dom.feedContainerFound}, sidebar=${debugState.dom.sidebarFound}`);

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
