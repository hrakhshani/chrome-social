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

let categories = [];
let editingCategoryId = null;

// ===== INITIALIZATION =====
document.addEventListener('DOMContentLoaded', async () => {
  await loadSettings();
  renderCategories();
  attachEventListeners();
});

async function loadSettings() {
  try {
    const data = await chrome.storage.sync.get(['categories', 'enabled', 'serverUrl']);
    categories = data.categories || DEFAULT_CATEGORIES;

    const enabledCheckbox = document.getElementById('enableExtension');
    enabledCheckbox.checked = data.enabled !== false;

    const serverUrlInput = document.getElementById('serverUrl');
    serverUrlInput.value = data.serverUrl || 'http://127.0.0.1:5000';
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
  document.getElementById('testConnection').addEventListener('click', testServerConnection);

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
    const serverUrl = document.getElementById('serverUrl').value;
    window.open(`${serverUrl}/ui/saved-posts`, '_blank');
  });

  // Close modal on outside click
  document.getElementById('categoryModal').addEventListener('click', (e) => {
    if (e.target.id === 'categoryModal') {
      closeModal();
    }
  });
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
    const serverUrl = document.getElementById('serverUrl').value;

    await chrome.storage.sync.set({
      categories: categories,
      enabled: enabled,
      serverUrl: serverUrl
    });

    showStatus('Settings saved successfully!', 'success');
  } catch (error) {
    console.error('Error saving settings:', error);
    showStatus('Error saving settings: ' + error.message, 'error');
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

// ===== SERVER CONNECTION TEST =====
async function testServerConnection() {
  const statusEl = document.getElementById('connectionStatus');
  const serverUrl = document.getElementById('serverUrl').value;

  statusEl.textContent = 'Testing...';
  statusEl.className = 'status-text';

  try {
    const response = await fetch(`${serverUrl}/api/health`, {
      method: 'GET',
      signal: AbortSignal.timeout(5000)
    });

    if (response.ok) {
      const data = await response.json();
      statusEl.textContent = `✓ Connected (${data.status})`;
      statusEl.className = 'status-text status-success';
    } else {
      statusEl.textContent = `✗ Server error: ${response.status}`;
      statusEl.className = 'status-text status-error';
    }
  } catch (error) {
    statusEl.textContent = `✗ Connection failed: ${error.message}`;
    statusEl.className = 'status-text status-error';
  }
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
