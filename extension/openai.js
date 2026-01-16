// LinkedIn Feed Categorizer - OpenAI API Integration
// Handles classification of posts using OpenAI's chat completion API

const OPENAI_API_URL = 'https://api.openai.com/v1/chat/completions';

const AVAILABLE_MODELS = [
  { id: 'gpt-4o-mini', name: 'GPT-4o Mini (Recommended)', description: 'Fast and cost-effective' },
  { id: 'gpt-4o', name: 'GPT-4o', description: 'Best quality, higher cost' },
  { id: 'gpt-4-turbo', name: 'GPT-4 Turbo', description: 'Good balance of quality and speed' },
  { id: 'gpt-3.5-turbo', name: 'GPT-3.5 Turbo', description: 'Budget option, lower quality' }
];

const DEFAULT_MODEL = 'gpt-4o-mini';

class OpenAIClassifier {
  constructor() {
    this.apiKey = null;
    this.model = DEFAULT_MODEL;
    this.maxRetries = 2;
    this.timeout = 30000; // 30 seconds
  }

  async loadSettings() {
    const data = await chrome.storage.local.get(['openaiApiKey']);
    const syncData = await chrome.storage.sync.get(['openaiModel']);

    this.apiKey = data.openaiApiKey || null;
    this.model = syncData.openaiModel || DEFAULT_MODEL;

    return {
      hasApiKey: !!this.apiKey,
      model: this.model
    };
  }

  async setApiKey(apiKey) {
    this.apiKey = apiKey;
    await chrome.storage.local.set({ openaiApiKey: apiKey });
  }

  async setModel(model) {
    this.model = model;
    await chrome.storage.sync.set({ openaiModel: model });
  }

  async validateApiKey(apiKey = null) {
    const keyToTest = apiKey || this.apiKey;

    if (!keyToTest) {
      return { valid: false, error: 'No API key provided' };
    }

    try {
      const response = await fetch('https://api.openai.com/v1/models', {
        method: 'GET',
        headers: {
          'Authorization': `Bearer ${keyToTest}`
        },
        signal: AbortSignal.timeout(10000)
      });

      if (response.ok) {
        return { valid: true };
      } else if (response.status === 401) {
        return { valid: false, error: 'Invalid API key' };
      } else {
        const data = await response.json().catch(() => ({}));
        return { valid: false, error: data.error?.message || `API error: ${response.status}` };
      }
    } catch (error) {
      if (error.name === 'TimeoutError') {
        return { valid: false, error: 'Request timed out' };
      }
      return { valid: false, error: error.message || 'Connection failed' };
    }
  }

  buildClassificationPrompt(postText, categories) {
    const categoryList = categories.map(c => {
      let desc = `- "${c.name}" (id: "${c.id}")`;
      if (c.description) {
        desc += `: ${c.description}`;
      }
      if (c.examples) {
        desc += ` Examples: ${c.examples}`;
      }
      return desc;
    }).join('\n');

    return `You are a LinkedIn post classifier. Analyze the following post and classify it into exactly ONE of the available categories.

Available categories:
${categoryList}

Post to classify:
"""
${postText.substring(0, 1500)}
"""

Instructions:
1. Read the post carefully
2. Determine which category best fits the post's primary purpose/content
3. If the post doesn't clearly fit any category, use category_id "uncategorized"
4. Assign a confidence score between 0.0 and 1.0 based on how well the post fits

Respond with ONLY a valid JSON object in this exact format (no markdown, no explanation):
{"category_id": "<id>", "category_name": "<name>", "confidence": <0.0-1.0>}`;
  }

  buildBatchClassificationPrompt(posts, categories) {
    const categoryList = categories.map(c => {
      let desc = `- "${c.name}" (id: "${c.id}")`;
      if (c.description) {
        desc += `: ${c.description}`;
      }
      return desc;
    }).join('\n');

    const postsList = posts.map((p, i) =>
      `[Post ${i + 1}]:\n"""${(p.text || p.post_text || '').substring(0, 500)}"""`
    ).join('\n\n');

    return `You are a LinkedIn post classifier. Classify each of the following ${posts.length} posts into exactly ONE of the available categories.

Available categories:
${categoryList}

Posts to classify:
${postsList}

Instructions:
1. Classify each post into exactly one category
2. Use "uncategorized" if a post doesn't clearly fit any category
3. Assign confidence scores between 0.0 and 1.0

Respond with ONLY a valid JSON array (no markdown, no explanation):
[{"post_index": 1, "category_id": "<id>", "category_name": "<name>", "confidence": <0.0-1.0>}, ...]`;
  }

  parseClassificationResponse(content) {
    try {
      // Try to extract JSON from the response
      let jsonStr = content.trim();

      // Remove markdown code blocks if present
      if (jsonStr.startsWith('```')) {
        jsonStr = jsonStr.replace(/```json?\n?/g, '').replace(/```/g, '').trim();
      }

      const result = JSON.parse(jsonStr);

      // Validate single classification result
      if (result.category_id && result.category_name !== undefined) {
        return {
          category: result.category_name,
          category_id: result.category_id,
          confidence: Math.max(0, Math.min(1, result.confidence || 0.5))
        };
      }

      // Validate batch classification result
      if (Array.isArray(result)) {
        return result.map(r => ({
          post_index: r.post_index,
          category: r.category_name,
          category_id: r.category_id,
          confidence: Math.max(0, Math.min(1, r.confidence || 0.5))
        }));
      }

      throw new Error('Invalid response format');
    } catch (error) {
      console.error('[OpenAI] Failed to parse response:', content, error);
      return {
        category: 'Uncategorized',
        category_id: 'uncategorized',
        confidence: 0
      };
    }
  }

  async classifyPost(postData, categories) {
    if (!this.apiKey) {
      await this.loadSettings();
    }

    if (!this.apiKey) {
      return {
        category: 'Setup Required',
        category_id: 'setup-required',
        confidence: 0,
        error: 'API key not configured'
      };
    }

    const postText = postData.text || postData.post_text || '';
    if (!postText || postText.length < 10) {
      return {
        category: 'Uncategorized',
        category_id: 'uncategorized',
        confidence: 0
      };
    }

    const prompt = this.buildClassificationPrompt(postText, categories);

    for (let attempt = 0; attempt <= this.maxRetries; attempt++) {
      try {
        const controller = new AbortController();
        const timeoutId = setTimeout(() => controller.abort(), this.timeout);

        const response = await fetch(OPENAI_API_URL, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Authorization': `Bearer ${this.apiKey}`
          },
          body: JSON.stringify({
            model: this.model,
            messages: [
              {
                role: 'system',
                content: 'You are a precise post classifier. Always respond with valid JSON only, no markdown formatting.'
              },
              {
                role: 'user',
                content: prompt
              }
            ],
            max_tokens: 100,
            temperature: 0.1
          }),
          signal: controller.signal
        });

        clearTimeout(timeoutId);

        if (!response.ok) {
          const errorData = await response.json().catch(() => ({}));

          if (response.status === 429) {
            // Rate limited - wait and retry
            const retryAfter = parseInt(response.headers.get('retry-after') || '5', 10);
            await new Promise(r => setTimeout(r, retryAfter * 1000));
            continue;
          }

          if (response.status === 401) {
            return {
              category: 'API Error',
              category_id: 'api-error',
              confidence: 0,
              error: 'Invalid API key'
            };
          }

          throw new Error(errorData.error?.message || `API error: ${response.status}`);
        }

        const data = await response.json();
        const content = data.choices?.[0]?.message?.content || '';

        return this.parseClassificationResponse(content);

      } catch (error) {
        if (error.name === 'AbortError') {
          if (attempt < this.maxRetries) continue;
          return {
            category: 'Error',
            category_id: 'error',
            confidence: 0,
            error: 'Request timed out'
          };
        }

        if (attempt === this.maxRetries) {
          console.error('[OpenAI] Classification failed after retries:', error);
          return {
            category: 'Error',
            category_id: 'error',
            confidence: 0,
            error: error.message
          };
        }

        // Wait before retry
        await new Promise(r => setTimeout(r, 1000 * (attempt + 1)));
      }
    }
  }

  async classifyBatch(posts, categories) {
    if (!this.apiKey) {
      await this.loadSettings();
    }

    if (!this.apiKey) {
      return posts.map(() => ({
        category: 'Setup Required',
        category_id: 'setup-required',
        confidence: 0,
        error: 'API key not configured'
      }));
    }

    // For small batches, process individually for better accuracy
    if (posts.length <= 2) {
      const results = [];
      for (const post of posts) {
        const result = await this.classifyPost(post, categories);
        results.push(result);
      }
      return results;
    }

    // For larger batches, use batch prompt (max 5 posts per batch)
    const batchSize = 5;
    const results = [];

    for (let i = 0; i < posts.length; i += batchSize) {
      const batch = posts.slice(i, i + batchSize);
      const batchResults = await this.classifyBatchChunk(batch, categories, i);
      results.push(...batchResults);
    }

    return results;
  }

  async classifyBatchChunk(posts, categories, startIndex = 0) {
    const prompt = this.buildBatchClassificationPrompt(posts, categories);

    try {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), this.timeout * 2);

      const response = await fetch(OPENAI_API_URL, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${this.apiKey}`
        },
        body: JSON.stringify({
          model: this.model,
          messages: [
            {
              role: 'system',
              content: 'You are a precise post classifier. Always respond with valid JSON arrays only, no markdown formatting.'
            },
            {
              role: 'user',
              content: prompt
            }
          ],
          max_tokens: 50 * posts.length,
          temperature: 0.1
        }),
        signal: controller.signal
      });

      clearTimeout(timeoutId);

      if (!response.ok) {
        throw new Error(`API error: ${response.status}`);
      }

      const data = await response.json();
      const content = data.choices?.[0]?.message?.content || '';
      const parsed = this.parseClassificationResponse(content);

      if (Array.isArray(parsed)) {
        // Map results back to posts by index
        return posts.map((_, i) => {
          const result = parsed.find(r => r.post_index === i + 1);
          if (result) {
            return {
              category: result.category,
              category_id: result.category_id,
              confidence: result.confidence
            };
          }
          return {
            category: 'Uncategorized',
            category_id: 'uncategorized',
            confidence: 0
          };
        });
      }

      // Fallback to individual classification
      const results = [];
      for (const post of posts) {
        const result = await this.classifyPost(post, categories);
        results.push(result);
      }
      return results;

    } catch (error) {
      console.error('[OpenAI] Batch classification failed:', error);
      // Fallback to individual classification
      const results = [];
      for (const post of posts) {
        const result = await this.classifyPost(post, categories);
        results.push(result);
      }
      return results;
    }
  }

  getAvailableModels() {
    return AVAILABLE_MODELS;
  }

  getCurrentModel() {
    return this.model;
  }
}

// Export singleton instance
const openaiClassifier = new OpenAIClassifier();

// Export for use in other scripts
if (typeof module !== 'undefined' && module.exports) {
  module.exports = { OpenAIClassifier, openaiClassifier, AVAILABLE_MODELS, DEFAULT_MODEL };
}
