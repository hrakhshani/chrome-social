"""
Database models for LinkedIn Feed Categorizer
"""
from sqlalchemy import create_engine, Column, String, Float, DateTime, Integer, text
from sqlalchemy.ext.declarative import declarative_base
from sqlalchemy.orm import sessionmaker
from datetime import datetime
import os

Base = declarative_base()


class ClassifiedPost(Base):
    """Stores classified LinkedIn posts"""
    __tablename__ = 'classified_posts'

    id = Column(Integer, primary_key=True, autoincrement=True)
    post_id = Column(String(100), unique=True, nullable=False, index=True)
    post_text = Column(String(5000), nullable=False)
    author = Column(String(200), nullable=True)
    author_image_url = Column(String(500), nullable=True)
    url = Column(String(500), nullable=True)
    category = Column(String(100), nullable=False, index=True)
    confidence = Column(Float, nullable=False)
    likes_count = Column(Integer, nullable=True)
    comments_count = Column(Integer, nullable=True)
    created_at = Column(DateTime, default=datetime.utcnow, index=True)

    def to_dict(self):
        """Convert to dictionary"""
        return {
            'id': self.id,
            'post_id': self.post_id,
            'post_text': self.post_text,
            'author': self.author,
            'author_image_url': self.author_image_url,
            'url': self.url,
            'likes_count': self.likes_count,
            'comments_count': self.comments_count,
            'category': self.category,
            'confidence': self.confidence,
            'created_at': self.created_at.isoformat() if self.created_at else None
        }


class Database:
    """Database manager with ring buffer logic"""

    def __init__(self, db_path='linkedin_categorizer.db'):
        self.db_path = db_path
        self.engine = create_engine(f'sqlite:///{db_path}', echo=False)
        Base.metadata.create_all(self.engine)
        self.ensure_schema()
        self.Session = sessionmaker(bind=self.engine)

    def ensure_schema(self):
        """
        Ensure optional columns exist (for backward compatibility with older DBs).
        """
        with self.engine.begin() as conn:
            columns = [
                row[1] for row in conn.exec_driver_sql("PRAGMA table_info(classified_posts);")
            ]
            if 'author_image_url' not in columns:
                conn.exec_driver_sql("ALTER TABLE classified_posts ADD COLUMN author_image_url VARCHAR(500)")
            if 'likes_count' not in columns:
                conn.exec_driver_sql("ALTER TABLE classified_posts ADD COLUMN likes_count INTEGER")
            if 'comments_count' not in columns:
                conn.exec_driver_sql("ALTER TABLE classified_posts ADD COLUMN comments_count INTEGER")

    def get_session(self):
        """Get a new database session"""
        return self.Session()

    def save_post(self, post_id, post_text, author, url, category, confidence, author_image_url=None, likes_count=None, comments_count=None):
        """
        Save a classified post. Implements ring buffer: keep only 100 most recent posts.
        """
        session = self.get_session()
        try:
            # Check if post already exists
            existing = session.query(ClassifiedPost).filter_by(post_id=post_id).first()

            if existing:
                # Update existing post
                existing.post_text = post_text
                existing.author = author
                existing.author_image_url = author_image_url
                existing.url = url
                existing.category = category
                existing.confidence = confidence
                existing.likes_count = likes_count
                existing.comments_count = comments_count
                existing.created_at = datetime.utcnow()
            else:
                # Create new post
                new_post = ClassifiedPost(
                    post_id=post_id,
                    post_text=post_text,
                    author=author,
                    author_image_url=author_image_url,
                    url=url,
                    category=category,
                    confidence=confidence,
                    likes_count=likes_count,
                    comments_count=comments_count
                )
                session.add(new_post)

            session.commit()

            # Implement ring buffer: keep only 100 most recent posts
            total_posts = session.query(ClassifiedPost).count()
            if total_posts > 100:
                # Delete oldest posts
                posts_to_delete = total_posts - 100
                oldest_posts = (
                    session.query(ClassifiedPost)
                    .order_by(ClassifiedPost.created_at.asc())
                    .limit(posts_to_delete)
                    .all()
                )
                for post in oldest_posts:
                    session.delete(post)
                session.commit()

            return True
        except Exception as e:
            session.rollback()
            raise e
        finally:
            session.close()

    def get_posts(self, category=None, limit=100, offset=0):
        """
        Retrieve posts, optionally filtered by category.
        Returns posts sorted by most recent first.

        If limit is None, all matching posts are returned (no pagination).
        """
        session = self.get_session()
        try:
            query = session.query(ClassifiedPost)

            if category and category.lower() != 'all':
                query = query.filter(ClassifiedPost.category == category)

            query = query.order_by(ClassifiedPost.created_at.desc())

            if limit is not None:
                query = query.limit(limit).offset(offset)

            posts = query.all()
            return [post.to_dict() for post in posts]
        finally:
            session.close()

    def get_post_count(self, category=None):
        """Get total count of posts, optionally filtered by category"""
        session = self.get_session()
        try:
            query = session.query(ClassifiedPost)
            if category and category.lower() != 'all':
                query = query.filter(ClassifiedPost.category == category)
            return query.count()
        finally:
            session.close()

    def get_categories(self):
        """Get list of unique categories in the database"""
        session = self.get_session()
        try:
            categories = (
                session.query(ClassifiedPost.category)
                .distinct()
                .all()
            )
            return [cat[0] for cat in categories]
        finally:
            session.close()
