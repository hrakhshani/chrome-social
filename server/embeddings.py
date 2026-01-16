"""
Embeddings and classification logic using SentenceTransformers
"""
from sentence_transformers import SentenceTransformer
from sklearn.metrics.pairwise import cosine_similarity
import numpy as np
import logging

logger = logging.getLogger(__name__)


class EmbeddingClassifier:
    """
    Uses local embeddings model to classify text into categories.
    """

    def __init__(self, model_name='Qwen/Qwen3-Embedding-4B', confidence_threshold=0.01):
        """
        Initialize the classifier with a local embeddings model.

        Args:
            model_name: SentenceTransformers model name (default: Qwen/Qwen3-Embedding-4B)
            confidence_threshold: Minimum similarity score to consider a match
        """
        self.model_name = model_name
        self.confidence_threshold = confidence_threshold
        self.model = None
        self._load_model()

    def _load_model(self):
        """Load the embeddings model"""
        try:
            logger.info(f"Loading embeddings model: {self.model_name}")
            self.model = SentenceTransformer(
                self.model_name,
                model_kwargs={"torch_dtype": "auto"},
                tokenizer_kwargs={"padding_side": "left"},
            )
            logger.info("Model loaded successfully")
        except Exception as e:
            logger.error(f"Error loading model: {e}")
            raise

    def build_category_representation(self, category):
        """
        Build a text representation of a category for embedding.

        Args:
            category: Dict with 'name', 'description', 'examples'

        Returns:
            String representation for embedding
        """
        parts = []

        # Add category name (most important)
        if 'name' in category and category['name']:
            parts.append(f"Category: {category['name']}")

        # Add description
        if 'description' in category and category['description']:
            parts.append(f"Description: {category['description']}")

        # Add examples
        if 'examples' in category and category['examples']:
            parts.append(f"Examples: {category['examples']}")

        return ". ".join(parts)

    def classify(self, text, categories):
        """
        Classify text into one of the provided categories.

        Args:
            text: Text to classify
            categories: List of category dicts with 'id', 'name', 'description', 'examples'

        Returns:
            Dict with 'category', 'confidence', 'category_id'
        """
        if not text or not categories:
            return {
                'category': 'Uncategorized',
                'category_id': 'uncategorized',
                'confidence': 0.0
            }

        try:
            # Clean and truncate text
            text = text.strip()[:2000]

            # Build category representations
            category_texts = []
            for cat in categories:
                cat_text = self.build_category_representation(cat)
                category_texts.append(cat_text)

            # Generate embeddings
            # Use prompt_name="query" for text being classified (Qwen3 is instruction-aware)
            text_embedding = self.model.encode([text], prompt_name="query")[0]
            # Documents (categories) don't need a prompt
            category_embeddings = self.model.encode(category_texts)

            # Calculate cosine similarities
            similarities = cosine_similarity(
                text_embedding.reshape(1, -1),
                category_embeddings
            )[0]

            # Find best match
            best_idx = np.argmax(similarities)
            best_score = float(similarities[best_idx])
            best_category = categories[best_idx]

            # Check if score meets threshold
            if best_score < self.confidence_threshold:
                return {
                    'category': 'Uncategorized',
                    'category_id': 'uncategorized',
                    'confidence': best_score
                }

            return {
                'category': best_category['name'],
                'category_id': best_category.get('id', best_category['name'].lower().replace(' ', '-')),
                'confidence': best_score
            }

        except Exception as e:
            logger.error(f"Classification error: {e}")
            return {
                'category': 'Error',
                'category_id': 'error',
                'confidence': 0.0,
                'error': str(e)
            }

    def batch_classify(self, texts, categories):
        """
        Classify multiple texts at once (more efficient).

        Args:
            texts: List of texts to classify
            categories: List of category dicts

        Returns:
            List of classification results
        """
        if not texts or not categories:
            return []

        try:
            # Build category representations
            category_texts = [
                self.build_category_representation(cat)
                for cat in categories
            ]

            # Clean texts
            texts = [text.strip()[:2000] for text in texts]

            # Generate embeddings (batch)
            # Use prompt_name="query" for texts being classified (Qwen3 is instruction-aware)
            text_embeddings = self.model.encode(texts, prompt_name="query")
            # Documents (categories) don't need a prompt
            category_embeddings = self.model.encode(category_texts)

            # Calculate similarities for all texts
            results = []
            for i, text_embedding in enumerate(text_embeddings):
                similarities = cosine_similarity(
                    text_embedding.reshape(1, -1),
                    category_embeddings
                )[0]

                best_idx = np.argmax(similarities)
                best_score = float(similarities[best_idx])
                best_category = categories[best_idx]

                if best_score < self.confidence_threshold:
                    results.append({
                        'category': 'Uncategorized',
                        'category_id': 'uncategorized',
                        'confidence': best_score
                    })
                else:
                    results.append({
                        'category': best_category['name'],
                        'category_id': best_category.get('id', best_category['name'].lower().replace(' ', '-')),
                        'confidence': best_score
                    })

            return results

        except Exception as e:
            logger.error(f"Batch classification error: {e}")
            return [{'category': 'Error', 'category_id': 'error', 'confidence': 0.0}] * len(texts)
