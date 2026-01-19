# LinkedIn Feed Categorizer

A Chrome extension that automatically categorizes LinkedIn posts using AI and displays category labels directly in your feed.

## Features

- **AI-Powered Classification** - Uses OpenAI to categorize posts (Job Posting, Thought Leadership, Company News, etc.)
- **Custom Categories** - Create your own categories with descriptions and keywords
- **Feed Filtering** - Filter posts by category directly in LinkedIn
- **Saved Posts** - Browse and export your classified posts
- **Confidence Scores** - See how confident the AI is about each classification

## Installation

1. Clone this repo or download the ZIP
2. Open Chrome and go to `chrome://extensions/`
3. Enable "Developer mode" (top right)
4. Click "Load unpacked" and select the `extension` folder

## Setup

1. Click the extension icon → **Settings**
2. Enter your [OpenAI API key](https://platform.openai.com/api-keys)
3. Choose a model (GPT-4o Mini recommended for cost efficiency)
4. Customize categories if desired
5. Click **Test Connection** to verify, then **Save**

## Usage

1. Go to [linkedin.com](https://linkedin.com)
2. The extension will auto-scroll to gather posts, then classify them
3. Category badges appear on each post
4. Use the filter buttons to show/hide categories
5. Access saved posts from the extension popup

## Tech Stack

- Vanilla JavaScript
- Chrome Extension Manifest V3
- OpenAI API
- IndexedDB for local storage

## Cost

Uses OpenAI API credits (~$0.0001-$0.002 per post depending on model selected).

## Privacy

Posts are sent to OpenAI for classification. No data is stored on external servers - everything is kept locally in your browser.
