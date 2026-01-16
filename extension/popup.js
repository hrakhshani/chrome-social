// LinkedIn Feed Categorizer - Popup Script

document.getElementById('openOptions').addEventListener('click', () => {
  chrome.runtime.openOptionsPage();
});

document.getElementById('openSavedPosts').addEventListener('click', () => {
  chrome.tabs.create({ url: chrome.runtime.getURL('saved-posts.html') });
});

// Check status
async function checkStatus() {
  const statusEl = document.getElementById('status');

  try {
    const response = await chrome.runtime.sendMessage({ type: 'GET_STATUS' });
    const syncData = await chrome.storage.sync.get(['enabled']);
    const enabled = syncData.enabled !== false;

    if (!enabled) {
      statusEl.textContent = 'Extension disabled';
      statusEl.className = 'status warning';
      return;
    }

    if (!response.configured) {
      statusEl.innerHTML = 'API key not configured<br><span class="model-info">Click Settings to add your OpenAI key</span>';
      statusEl.className = 'status warning';
      return;
    }

    const modelName = response.model || 'gpt-4o-mini';
    statusEl.innerHTML = `Ready<br><span class="model-info">Model: ${modelName}</span>`;
    statusEl.className = 'status success';

  } catch (error) {
    statusEl.textContent = 'Error checking status';
    statusEl.className = 'status warning';
  }
}

checkStatus();
