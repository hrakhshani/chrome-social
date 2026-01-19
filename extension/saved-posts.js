// LinkedIn Feed Categorizer - Saved Posts Viewer

let currentOffset = 0;
const PAGE_SIZE = 20;
let currentCategory = '';
let allCategories = [];

// ===== INITIALIZATION =====
document.addEventListener('DOMContentLoaded', async () => {
  await loadCategories();
  await loadPosts();
  attachEventListeners();
});

function attachEventListeners() {
  document.getElementById('categoryFilter').addEventListener('change', (e) => {
    currentCategory = e.target.value;
    currentOffset = 0;
    loadPosts();
  });

  document.getElementById('exportBtn').addEventListener('click', exportPosts);
  document.getElementById('clearBtn').addEventListener('click', clearAllPosts);
  document.getElementById('loadMoreBtn').addEventListener('click', loadMorePosts);
}

// ===== DATA LOADING =====
async function loadCategories() {
  try {
    const response = await chrome.runtime.sendMessage({ type: 'GET_CATEGORIES' });
    if (response && !response.error) {
      allCategories = response;
      populateCategoryFilter();
    }
  } catch (error) {
    console.error('Error loading categories:', error);
  }
}

function populateCategoryFilter() {
  const select = document.getElementById('categoryFilter');
  select.innerHTML = '<option value="">All Categories</option>';

  allCategories.forEach(cat => {
    const option = document.createElement('option');
    option.value = cat.name;
    option.textContent = `${cat.name} (${cat.count})`;
    select.appendChild(option);
  });
}

async function loadPosts() {
  const container = document.getElementById('postsContainer');
  container.innerHTML = '<div class="loading">Loading posts...</div>';

  try {
    const response = await chrome.runtime.sendMessage({
      type: 'GET_SAVED_POSTS',
      options: {
        category: currentCategory || null,
        limit: PAGE_SIZE,
        offset: 0
      }
    });

    if (response.error) {
      throw new Error(response.error);
    }

    currentOffset = PAGE_SIZE;
    renderPosts(response.posts, false);
    updatePagination(response.hasMore);
    updateEmptyState(response.posts.length === 0);

  } catch (error) {
    console.error('Error loading posts:', error);
    container.innerHTML = '<div class="loading">Error loading posts. Please try again.</div>';
  }
}

async function loadMorePosts() {
  try {
    const response = await chrome.runtime.sendMessage({
      type: 'GET_SAVED_POSTS',
      options: {
        category: currentCategory || null,
        limit: PAGE_SIZE,
        offset: currentOffset
      }
    });

    if (response.error) {
      throw new Error(response.error);
    }

    currentOffset += PAGE_SIZE;
    renderPosts(response.posts, true);
    updatePagination(response.hasMore);

  } catch (error) {
    console.error('Error loading more posts:', error);
  }
}

// ===== RENDERING =====
function renderPosts(posts, append = false) {
  const container = document.getElementById('postsContainer');

  if (!append) {
    container.innerHTML = '';
  }

  posts.forEach(post => {
    const card = createPostCard(post);
    container.appendChild(card);
  });
}

function createPostCard(post) {
  const card = document.createElement('div');
  card.className = 'post-card';
  card.dataset.postId = post.post_id;

  const categoryClass = getCategoryClass(post.category_id || post.category);
  const initials = getInitials(post.author);
  const formattedDate = formatDate(post.created_at);
  const truncatedText = post.post_text || '';

  // Build author name with link
  const authorName = post.author || 'Unknown';
  const authorHtml = post.author_profile_url
    ? `<a href="${escapeHtml(post.author_profile_url)}" target="_blank" class="post-author-link">${escapeHtml(authorName)}</a>`
    : escapeHtml(authorName);

  // Build post links section
  let postLinksHtml = '';
  if (post.post_links && post.post_links.length > 0) {
    const linksItems = post.post_links.map(link =>
      `<a href="${escapeHtml(link.url)}" target="_blank" class="post-link-item" title="${escapeHtml(link.url)}">${escapeHtml(link.text || link.url)}</a>`
    ).join('');
    postLinksHtml = `<div class="post-links"><span class="post-links-label">Links:</span>${linksItems}</div>`;
  }

  card.innerHTML = `
    <div class="post-header">
      <div class="post-avatar">
        ${post.author_image_url
          ? `<img src="${escapeHtml(post.author_image_url)}" alt="${escapeHtml(post.author)}" onerror="this.style.display='none'; this.parentElement.textContent='${initials}';">`
          : initials}
      </div>
      <div class="post-meta">
        <div class="post-author">${authorHtml}</div>
        ${post.author_headline ? `<div class="post-headline">${escapeHtml(post.author_headline)}</div>` : ''}
        <div class="post-date">${formattedDate}</div>
      </div>
      <div class="post-category ${categoryClass}">
        ${escapeHtml(post.category)}
        <span class="confidence">${(post.confidence * 100).toFixed(0)}%</span>
      </div>
    </div>
    <div class="post-content">
      <div class="post-text truncated">${escapeHtml(truncatedText)}</div>
      ${postLinksHtml}
    </div>
    <div class="post-footer">
      <div class="post-stats">
        ${post.likes_count ? `<span>${formatCount(post.likes_count)} likes</span>` : ''}
        ${post.comments_count ? `<span>${formatCount(post.comments_count)} comments</span>` : ''}
      </div>
      <div class="post-actions">
        ${post.url ? `<a href="${escapeHtml(post.url)}" target="_blank" class="view-post-btn">View on LinkedIn</a>` : ''}
        <button class="delete-btn" onclick="deletePost('${post.post_id}')">Delete</button>
      </div>
    </div>
  `;

  return card;
}

function getCategoryClass(categoryId) {
  if (!categoryId) return 'default';
  const normalized = categoryId.toLowerCase().replace(/\s+/g, '-');
  const classMap = {
    'job-posting': 'job-posting',
    'thought-leadership': 'thought-leadership',
    'company-news': 'company-news',
    'personal-achievement': 'personal-achievement',
    'uncategorized': 'uncategorized'
  };
  return classMap[normalized] || 'default';
}

function getInitials(name) {
  if (!name) return '?';
  const parts = name.trim().split(/\s+/);
  if (parts.length >= 2) {
    return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
  }
  return name.substring(0, 2).toUpperCase();
}

function formatDate(dateStr) {
  if (!dateStr) return '';
  try {
    const date = new Date(dateStr);
    const now = new Date();
    const diff = now - date;

    // Less than 1 hour
    if (diff < 3600000) {
      const mins = Math.floor(diff / 60000);
      return `${mins}m ago`;
    }

    // Less than 24 hours
    if (diff < 86400000) {
      const hours = Math.floor(diff / 3600000);
      return `${hours}h ago`;
    }

    // Less than 7 days
    if (diff < 604800000) {
      const days = Math.floor(diff / 86400000);
      return `${days}d ago`;
    }

    // Default format
    return date.toLocaleDateString('en-US', {
      month: 'short',
      day: 'numeric',
      year: date.getFullYear() !== now.getFullYear() ? 'numeric' : undefined
    });
  } catch {
    return dateStr;
  }
}

function formatCount(num) {
  if (!num) return '0';
  if (num >= 1000000) return (num / 1000000).toFixed(1) + 'M';
  if (num >= 1000) return (num / 1000).toFixed(1) + 'K';
  return num.toString();
}

function escapeHtml(text) {
  if (!text) return '';
  const div = document.createElement('div');
  div.textContent = text;
  return div.innerHTML;
}

function updatePagination(hasMore) {
  const pagination = document.getElementById('pagination');
  pagination.classList.toggle('hidden', !hasMore);
}

function updateEmptyState(isEmpty) {
  const emptyState = document.getElementById('emptyState');
  const container = document.getElementById('postsContainer');

  emptyState.classList.toggle('hidden', !isEmpty);
  container.classList.toggle('hidden', isEmpty);
}

// ===== ACTIONS =====
async function deletePost(postId) {
  if (!confirm('Delete this post?')) return;

  try {
    await chrome.runtime.sendMessage({
      type: 'DELETE_POST',
      postId: postId
    });

    // Remove from DOM
    const card = document.querySelector(`[data-post-id="${postId}"]`);
    if (card) {
      card.remove();
    }

    // Check if container is empty
    const container = document.getElementById('postsContainer');
    if (container.children.length === 0) {
      updateEmptyState(true);
    }

    // Reload categories
    await loadCategories();

  } catch (error) {
    console.error('Error deleting post:', error);
    alert('Failed to delete post');
  }
}

async function clearAllPosts() {
  if (!confirm('Are you sure you want to delete ALL saved posts? This cannot be undone.')) {
    return;
  }

  try {
    await chrome.runtime.sendMessage({ type: 'CLEAR_ALL_POSTS' });
    document.getElementById('postsContainer').innerHTML = '';
    updateEmptyState(true);
    updatePagination(false);
    await loadCategories();
  } catch (error) {
    console.error('Error clearing posts:', error);
    alert('Failed to clear posts');
  }
}

async function exportPosts() {
  try {
    const response = await chrome.runtime.sendMessage({ type: 'EXPORT_DATA' });

    if (response.error) {
      throw new Error(response.error);
    }

    const blob = new Blob([JSON.stringify(response, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `linkedin-posts-${new Date().toISOString().split('T')[0]}.json`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);

  } catch (error) {
    console.error('Error exporting posts:', error);
    alert('Failed to export posts');
  }
}

// Make deletePost available globally for onclick handlers
window.deletePost = deletePost;
