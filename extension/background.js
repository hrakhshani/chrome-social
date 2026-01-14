// Background service worker to proxy API requests and avoid page CSP blocks
const DEFAULT_SERVER_URL = 'http://127.0.0.1:5000';
const DEFAULT_TIMEOUT = 10000;

async function getServerUrl() {
  const { serverUrl } = await chrome.storage.sync.get(['serverUrl']);
  return serverUrl || DEFAULT_SERVER_URL;
}

async function performRequest(request) {
  const {
    path = '',
    method = 'GET',
    headers = {},
    body,
    timeout = DEFAULT_TIMEOUT
  } = request || {};

  const baseUrl = (await getServerUrl()) || DEFAULT_SERVER_URL;
  const normalizedBase = baseUrl.endsWith('/') ? baseUrl.slice(0, -1) : baseUrl;
  const normalizedPath = path.startsWith('/') ? path : `/${path}`;
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort('timeout'), timeout);

  try {
    const response = await fetch(`${normalizedBase}${normalizedPath}`, {
      method,
      headers,
      body,
      signal: controller.signal
    });

    const contentType = response.headers.get('content-type') || '';
    const data = contentType.includes('application/json')
      ? await response.json()
      : await response.text();

    return {
      ok: response.ok,
      status: response.status,
      data
    };
  } catch (error) {
    return {
      ok: false,
      status: 0,
      error: error.message || String(error)
    };
  } finally {
    clearTimeout(timeoutId);
  }
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message?.type === 'SERVER_REQUEST') {
    performRequest(message.request)
      .then(sendResponse)
      .catch(error => sendResponse({
        ok: false,
        status: 0,
        error: error.message || String(error)
      }));
    return true; // Keep the message channel open for async response
  }
  return false;
});
