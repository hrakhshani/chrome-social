// LinkedIn Feed Categorizer - Options Page Script

const DEFAULT_CATEGORIES = [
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

let categories = [];
let editingCategoryId = null;
let apiKeyVisible = false;

// ===== INITIALIZATION =====
document.addEventListener('DOMContentLoaded', async () => {
  await loadSettings();
  renderCategories();
  attachEventListeners();
});

async function loadSettings() {
  try {
    // Load sync settings
    const syncData = await chrome.storage.sync.get(['categories', 'enabled', 'openaiModel', 'savePosts', 'selectors']);
    categories = syncData.categories || DEFAULT_CATEGORIES;

    const enabledCheckbox = document.getElementById('enableExtension');
    enabledCheckbox.checked = syncData.enabled !== false;

    const savePostsCheckbox = document.getElementById('savePosts');
    savePostsCheckbox.checked = syncData.savePosts !== false;

    const modelSelect = document.getElementById('modelSelect');
    modelSelect.value = syncData.openaiModel || 'gpt-4o-mini';

    // Load selectors
    const selectors = syncData.selectors || DEFAULT_SELECTORS;
    document.getElementById('selectorPostContainers').value = selectors.postContainers.join(', ');
    document.getElementById('selectorPostContent').value = selectors.postContent.join(', ');
    document.getElementById('selectorAuthorImage').value = selectors.authorImage.join(', ');
    document.getElementById('selectorReactionCount').value = selectors.reactionCount.join(', ');
    document.getElementById('selectorCommentCount').value = selectors.commentCount.join(', ');
    document.getElementById('selectorSocialActionsBar').value = selectors.socialActionsBar.join(', ');
    document.getElementById('selectorShareButton').value = selectors.shareButton.join(', ');

    // Load local settings (API key stored locally for security)
    const localData = await chrome.storage.local.get(['openaiApiKey']);
    const apiKeyInput = document.getElementById('apiKey');
    apiKeyInput.value = localData.openaiApiKey || '';

  } catch (error) {
    console.error('Error loading settings:', error);
    categories = DEFAULT_CATEGORIES;
  }
}

// ===== CATEGORY RENDERING =====
function renderCategories() {
  const container = document.getElementById('categoriesList');
  container.innerHTML = '';

  if (categories.length === 0) {
    container.innerHTML = '<p class="empty-state">No categories defined. Add your first category to get started.</p>';
    return;
  }

  categories.forEach(category => {
    const card = createCategoryCard(category);
    container.appendChild(card);
  });
}

function createCategoryCard(category) {
  const card = document.createElement('div');
  card.className = 'category-card';
  card.dataset.categoryId = category.id;

  card.innerHTML = `
    <div class="category-header">
      <h3 class="category-name">${escapeHtml(category.name)}</h3>
      <div class="category-actions">
        <button class="btn-icon edit-category" data-id="${category.id}" title="Edit">
          <svg width="16" height="16" fill="currentColor" viewBox="0 0 16 16">
            <path d="M12.146.146a.5.5 0 0 1 .708 0l3 3a.5.5 0 0 1 0 .708l-10 10a.5.5 0 0 1-.168.11l-5 2a.5.5 0 0 1-.65-.65l2-5a.5.5 0 0 1 .11-.168l10-10zM11.207 2.5 13.5 4.793 14.793 3.5 12.5 1.207 11.207 2.5zm1.586 3L10.5 3.207 4 9.707V10h.5a.5.5 0 0 1 .5.5v.5h.5a.5.5 0 0 1 .5.5v.5h.293l6.5-6.5zm-9.761 5.175-.106.106-1.528 3.821 3.821-1.528.106-.106A.5.5 0 0 1 5 12.5V12h-.5a.5.5 0 0 1-.5-.5V11h-.5a.5.5 0 0 1-.468-.325z"/>
          </svg>
        </button>
        <button class="btn-icon delete-category" data-id="${category.id}" title="Delete">
          <svg width="16" height="16" fill="currentColor" viewBox="0 0 16 16">
            <path d="M5.5 5.5A.5.5 0 0 1 6 6v6a.5.5 0 0 1-1 0V6a.5.5 0 0 1 .5-.5zm2.5 0a.5.5 0 0 1 .5.5v6a.5.5 0 0 1-1 0V6a.5.5 0 0 1 .5-.5zm3 .5a.5.5 0 0 0-1 0v6a.5.5 0 0 0 1 0V6z"/>
            <path fill-rule="evenodd" d="M14.5 3a1 1 0 0 1-1 1H13v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V4h-.5a1 1 0 0 1-1-1V2a1 1 0 0 1 1-1H6a1 1 0 0 1 1-1h2a1 1 0 0 1 1 1h3.5a1 1 0 0 1 1 1v1zM4.118 4 4 4.059V13a1 1 0 0 0 1 1h6a1 1 0 0 0 1-1V4.059L11.882 4H4.118zM2.5 3V2h11v1h-11z"/>
          </svg>
        </button>
      </div>
    </div>
    <div class="category-body">
      ${category.description ? `<p class="category-description">${escapeHtml(category.description)}</p>` : ''}
      ${category.examples ? `<p class="category-examples"><strong>Examples:</strong> ${escapeHtml(category.examples)}</p>` : ''}
    </div>
  `;

  return card;
}

function escapeHtml(text) {
  const div = document.createElement('div');
  div.textContent = text;
  return div.innerHTML;
}

// ===== EVENT LISTENERS =====
function attachEventListeners() {
  // Save settings
  document.getElementById('saveSettings').addEventListener('click', saveAllSettings);

  // Reset defaults
  document.getElementById('resetDefaults').addEventListener('click', resetToDefaults);

  // Test connection
  document.getElementById('testConnection').addEventListener('click', testApiConnection);

  // Toggle API key visibility
  document.getElementById('toggleApiKey').addEventListener('click', toggleApiKeyVisibility);

  // Add category
  document.getElementById('addCategory').addEventListener('click', openAddCategoryModal);

  // Category actions (edit/delete)
  document.getElementById('categoriesList').addEventListener('click', handleCategoryAction);

  // Modal actions
  document.getElementById('closeModal').addEventListener('click', closeModal);
  document.getElementById('cancelCategory').addEventListener('click', closeModal);
  document.getElementById('saveCategory').addEventListener('click', saveCategoryFromModal);

  // Open saved posts
  document.getElementById('openSavedPosts').addEventListener('click', () => {
    chrome.tabs.create({ url: chrome.runtime.getURL('saved-posts.html') });
  });

  // Reset selectors to defaults
  document.getElementById('resetSelectorsBtn').addEventListener('click', resetSelectorsToDefaults);

  // Close modal on outside click
  document.getElementById('categoryModal').addEventListener('click', (e) => {
    if (e.target.id === 'categoryModal') {
      closeModal();
    }
  });
}

// ===== API KEY MANAGEMENT =====
function toggleApiKeyVisibility() {
  const apiKeyInput = document.getElementById('apiKey');
  const eyeIcon = document.getElementById('eyeIcon');

  apiKeyVisible = !apiKeyVisible;

  if (apiKeyVisible) {
    apiKeyInput.type = 'text';
    eyeIcon.innerHTML = `
      <path d="M13.359 11.238C15.06 9.72 16 8 16 8s-3-5.5-8-5.5a7.028 7.028 0 0 0-2.79.588l.77.771A5.944 5.944 0 0 1 8 3.5c2.12 0 3.879 1.168 5.168 2.457A13.134 13.134 0 0 1 14.828 8c-.058.087-.122.183-.195.288-.335.48-.83 1.12-1.465 1.755-.165.165-.337.328-.517.486l.708.709z"/>
      <path d="M11.297 9.176a3.5 3.5 0 0 0-4.474-4.474l.823.823a2.5 2.5 0 0 1 2.829 2.829l.822.822zm-2.943 1.299.822.822a3.5 3.5 0 0 1-4.474-4.474l.823.823a2.5 2.5 0 0 0 2.829 2.829z"/>
      <path d="M3.35 5.47c-.18.16-.353.322-.518.487A13.134 13.134 0 0 0 1.172 8l.195.288c.335.48.83 1.12 1.465 1.755C4.121 11.332 5.881 12.5 8 12.5c.716 0 1.39-.133 2.02-.36l.77.772A7.029 7.029 0 0 1 8 13.5C3 13.5 0 8 0 8s.939-1.721 2.641-3.238l.708.709zm10.296 8.884-12-12 .708-.708 12 12-.708.708z"/>
    `;
  } else {
    apiKeyInput.type = 'password';
    eyeIcon.innerHTML = `
      <path d="M16 8s-3-5.5-8-5.5S0 8 0 8s3 5.5 8 5.5S16 8 16 8zM1.173 8a13.133 13.133 0 0 1 1.66-2.043C4.12 4.668 5.88 3.5 8 3.5c2.12 0 3.879 1.168 5.168 2.457A13.133 13.133 0 0 1 14.828 8c-.058.087-.122.183-.195.288-.335.48-.83 1.12-1.465 1.755C11.879 11.332 10.119 12.5 8 12.5c-2.12 0-3.879-1.168-5.168-2.457A13.134 13.134 0 0 1 1.172 8z"/>
      <path d="M8 5.5a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5zM4.5 8a3.5 3.5 0 1 1 7 0 3.5 3.5 0 0 1-7 0z"/>
    `;
  }
}

async function testApiConnection() {
  const statusEl = document.getElementById('connectionStatus');
  const apiKey = document.getElementById('apiKey').value.trim();

  if (!apiKey) {
    statusEl.textContent = 'Please enter an API key';
    statusEl.className = 'status-text status-error';
    return;
  }

  statusEl.textContent = 'Testing...';
  statusEl.className = 'status-text';

  try {
    const response = await chrome.runtime.sendMessage({
      type: 'VALIDATE_API_KEY',
      apiKey: apiKey
    });

    if (response.valid) {
      statusEl.textContent = 'API key is valid';
      statusEl.className = 'status-text status-success';
    } else {
      statusEl.textContent = response.error || 'Invalid API key';
      statusEl.className = 'status-text status-error';
    }
  } catch (error) {
    statusEl.textContent = 'Connection failed: ' + error.message;
    statusEl.className = 'status-text status-error';
  }
}

// ===== CATEGORY MANAGEMENT =====
function openAddCategoryModal() {
  editingCategoryId = null;
  document.getElementById('modalTitle').textContent = 'Add Category';
  document.getElementById('categoryName').value = '';
  document.getElementById('categoryDescription').value = '';
  document.getElementById('categoryExamples').value = '';
  document.getElementById('categoryModal').classList.remove('hidden');
}

function openEditCategoryModal(categoryId) {
  const category = categories.find(c => c.id === categoryId);
  if (!category) return;

  editingCategoryId = categoryId;
  document.getElementById('modalTitle').textContent = 'Edit Category';
  document.getElementById('categoryName').value = category.name;
  document.getElementById('categoryDescription').value = category.description || '';
  document.getElementById('categoryExamples').value = category.examples || '';
  document.getElementById('categoryModal').classList.remove('hidden');
}

function closeModal() {
  document.getElementById('categoryModal').classList.add('hidden');
  editingCategoryId = null;
}

async function saveCategoryFromModal() {
  const name = document.getElementById('categoryName').value.trim();
  const description = document.getElementById('categoryDescription').value.trim();
  const examples = document.getElementById('categoryExamples').value.trim();

  if (!name) {
    showStatus('Category name is required', 'error');
    return;
  }

  if (editingCategoryId) {
    // Edit existing
    const category = categories.find(c => c.id === editingCategoryId);
    if (category) {
      category.name = name;
      category.description = description;
      category.examples = examples;
    }
  } else {
    // Add new
    const newCategory = {
      id: generateCategoryId(name),
      name,
      description,
      examples
    };
    categories.push(newCategory);
  }

  renderCategories();
  closeModal();
  await persistCategories(editingCategoryId ? 'Category updated' : 'Category added');
}

async function deleteCategory(categoryId) {
  if (!confirm('Are you sure you want to delete this category?')) {
    return;
  }

  categories = categories.filter(c => c.id !== categoryId);
  renderCategories();
  await persistCategories('Category deleted');
}

function generateCategoryId(name) {
  const base = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  let id = base;
  let counter = 1;

  while (categories.some(c => c.id === id)) {
    id = `${base}-${counter}`;
    counter++;
  }

  return id;
}

function handleCategoryAction(e) {
  const editButton = e.target.closest('.edit-category');
  const deleteButton = e.target.closest('.delete-category');

  if (editButton) {
    const categoryId = editButton.dataset.id;
    openEditCategoryModal(categoryId);
  } else if (deleteButton) {
    const categoryId = deleteButton.dataset.id;
    deleteCategory(categoryId);
  }
}

// ===== SAVE/RESET =====
async function saveAllSettings() {
  try {
    const enabled = document.getElementById('enableExtension').checked;
    const savePosts = document.getElementById('savePosts').checked;
    const model = document.getElementById('modelSelect').value;
    const apiKey = document.getElementById('apiKey').value.trim();

    // Parse selectors from inputs
    const selectors = {
      postContainers: parseSelectorInput('selectorPostContainers'),
      postContent: parseSelectorInput('selectorPostContent'),
      authorImage: parseSelectorInput('selectorAuthorImage'),
      reactionCount: parseSelectorInput('selectorReactionCount'),
      commentCount: parseSelectorInput('selectorCommentCount'),
      socialActionsBar: parseSelectorInput('selectorSocialActionsBar'),
      shareButton: parseSelectorInput('selectorShareButton')
    };

    // Save sync settings
    await chrome.storage.sync.set({
      categories: categories,
      enabled: enabled,
      openaiModel: model,
      savePosts: savePosts,
      selectors: selectors
    });

    // Save API key locally (more secure)
    await chrome.storage.local.set({
      openaiApiKey: apiKey
    });

    showStatus('Settings saved successfully!', 'success');
  } catch (error) {
    console.error('Error saving settings:', error);
    showStatus('Error saving settings: ' + error.message, 'error');
  }
}

function parseSelectorInput(inputId) {
  const value = document.getElementById(inputId).value.trim();
  if (!value) return [];

  // Split by comma and trim each selector
  return value.split(',').map(s => s.trim()).filter(s => s.length > 0);
}

async function resetSelectorsToDefaults() {
  if (!confirm('Reset LinkedIn selectors to defaults? This will overwrite your custom selectors.')) {
    return;
  }

  document.getElementById('selectorPostContainers').value = DEFAULT_SELECTORS.postContainers.join(', ');
  document.getElementById('selectorPostContent').value = DEFAULT_SELECTORS.postContent.join(', ');
  document.getElementById('selectorAuthorImage').value = DEFAULT_SELECTORS.authorImage.join(', ');
  document.getElementById('selectorReactionCount').value = DEFAULT_SELECTORS.reactionCount.join(', ');
  document.getElementById('selectorCommentCount').value = DEFAULT_SELECTORS.commentCount.join(', ');
  document.getElementById('selectorSocialActionsBar').value = DEFAULT_SELECTORS.socialActionsBar.join(', ');
  document.getElementById('selectorShareButton').value = DEFAULT_SELECTORS.shareButton.join(', ');

  try {
    await chrome.storage.sync.set({ selectors: DEFAULT_SELECTORS });
    showStatus('Selectors reset to defaults', 'success');
  } catch (error) {
    console.error('Error resetting selectors:', error);
    showStatus('Error resetting selectors: ' + error.message, 'error');
  }
}

async function resetToDefaults() {
  if (!confirm('Reset all categories to defaults? This will delete your custom categories.')) {
    return;
  }

  categories = JSON.parse(JSON.stringify(DEFAULT_CATEGORIES));
  renderCategories();
  await persistCategories('Reset to default categories');
}

// ===== UI HELPERS =====
function showStatus(message, type = 'info') {
  const statusEl = document.getElementById('statusMessage');
  statusEl.textContent = message;
  statusEl.className = `status-message status-${type}`;
  statusEl.classList.remove('hidden');

  setTimeout(() => {
    statusEl.classList.add('hidden');
  }, 3000);
}

async function persistCategories(successMessage) {
  try {
    await chrome.storage.sync.set({ categories });
    if (successMessage) {
      showStatus(successMessage, 'success');
    }
  } catch (error) {
    console.error('Error saving categories:', error);
    showStatus('Error saving categories: ' + error.message, 'error');
  }
}
