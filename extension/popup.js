// LinkedIn Feed Categorizer - Popup Script

document.getElementById('openOptions').addEventListener('click', () => {
  chrome.runtime.openOptionsPage();
});

document.getElementById('openSavedPosts').addEventListener('click', async () => {
  const data = await chrome.storage.sync.get(['serverUrl']);
  const serverUrl = data.serverUrl || 'http://127.0.0.1:5000';
  chrome.tabs.create({ url: `${serverUrl}/ui/saved-posts` });
});

// Check server status
async function checkStatus() {
  const statusEl = document.getElementById('status');
  const data = await chrome.storage.sync.get(['serverUrl', 'enabled']);
  const serverUrl = data.serverUrl || 'http://127.0.0.1:5000';
  const enabled = data.enabled !== false;

  if (!enabled) {
    statusEl.textContent = '⚠️ Extension disabled';
    return;
  }

  try {
    const response = await fetch(`${serverUrl}/api/health`, {
      method: 'GET',
      signal: AbortSignal.timeout(3000)
    });

    if (response.ok) {
      statusEl.textContent = '✓ Server online';
    } else {
      statusEl.textContent = '⚠️ Server error';
    }
  } catch (error) {
    statusEl.textContent = '⚠️ Server offline';
  }
}

checkStatus();
