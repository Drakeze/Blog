-- Dates are ISO-8601 text; tags/slugHistory/meta are JSON text. ids are 24-hex strings (see lib/db.ts).
CREATE TABLE posts (
  id TEXT PRIMARY KEY,
  slug TEXT NOT NULL UNIQUE,
  title TEXT NOT NULL,
  content TEXT NOT NULL,
  excerpt TEXT NOT NULL DEFAULT '',
  coverImage TEXT,
  tags TEXT NOT NULL DEFAULT '[]',
  slugHistory TEXT NOT NULL DEFAULT '[]',
  status TEXT NOT NULL CHECK (status IN ('draft','published')),
  authorId TEXT NOT NULL,
  authorName TEXT NOT NULL,
  authorImageUrl TEXT,
  publishedAt TEXT,
  newsletterSentAt TEXT,
  createdAt TEXT NOT NULL,
  updatedAt TEXT NOT NULL
);
CREATE INDEX posts_status_published ON posts(status, publishedAt DESC);

-- Comments/likes/bookmarks key off the post slug. ON UPDATE CASCADE also fixes
-- the old bug where renaming a slug orphaned them.
CREATE TABLE comments (
  id TEXT PRIMARY KEY,
  postId TEXT NOT NULL REFERENCES posts(slug) ON DELETE CASCADE ON UPDATE CASCADE,
  userId TEXT NOT NULL,
  userDisplayName TEXT NOT NULL,
  userImageUrl TEXT,
  content TEXT NOT NULL,
  parentId TEXT REFERENCES comments(id) ON DELETE CASCADE,
  createdAt TEXT NOT NULL,
  updatedAt TEXT NOT NULL
);
CREATE INDEX comments_post ON comments(postId, createdAt);
CREATE INDEX comments_parent ON comments(parentId);

CREATE TABLE likes (
  id TEXT PRIMARY KEY,
  fingerprint TEXT NOT NULL,
  postSlug TEXT NOT NULL REFERENCES posts(slug) ON DELETE CASCADE ON UPDATE CASCADE,
  createdAt TEXT NOT NULL,
  UNIQUE (fingerprint, postSlug)
);
CREATE INDEX likes_post ON likes(postSlug);
CREATE INDEX likes_created ON likes(createdAt);

CREATE TABLE bookmarks (
  id TEXT PRIMARY KEY,
  userId TEXT NOT NULL,
  postSlug TEXT NOT NULL REFERENCES posts(slug) ON DELETE CASCADE ON UPDATE CASCADE,
  postTitle TEXT NOT NULL,
  postExcerpt TEXT NOT NULL,
  postCoverImage TEXT,
  createdAt TEXT NOT NULL,
  UNIQUE (userId, postSlug)
);

CREATE TABLE subscribers (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL UNIQUE COLLATE NOCASE,
  userId TEXT,
  confirmed INTEGER NOT NULL DEFAULT 0,
  confirmToken TEXT UNIQUE,
  confirmedAt TEXT,
  unsubscribeToken TEXT NOT NULL UNIQUE,
  createdAt TEXT NOT NULL
);

CREATE TABLE email_logs (
  id TEXT PRIMARY KEY,
  "to" TEXT NOT NULL,
  template TEXT NOT NULL,
  subject TEXT,
  status TEXT NOT NULL,
  providerMessageId TEXT,
  error TEXT,
  meta TEXT,
  createdAt TEXT NOT NULL
);

-- Shared fixed-window rate limiter (see lib/rate-limit.ts).
CREATE TABLE rate_limits (
  key TEXT NOT NULL,
  window INTEGER NOT NULL,
  count INTEGER NOT NULL,
  PRIMARY KEY (key, window)
);

-- Full-text search (replaces Atlas Search). External-content table kept in sync by triggers.
CREATE VIRTUAL TABLE posts_fts USING fts5(
  title, excerpt, content, tags,
  content='posts', content_rowid='rowid', tokenize='porter unicode61'
);
CREATE TRIGGER posts_ai AFTER INSERT ON posts BEGIN
  INSERT INTO posts_fts(rowid, title, excerpt, content, tags) VALUES (new.rowid, new.title, new.excerpt, new.content, new.tags);
END;
CREATE TRIGGER posts_ad AFTER DELETE ON posts BEGIN
  INSERT INTO posts_fts(posts_fts, rowid, title, excerpt, content, tags) VALUES ('delete', old.rowid, old.title, old.excerpt, old.content, old.tags);
END;
CREATE TRIGGER posts_au AFTER UPDATE ON posts BEGIN
  INSERT INTO posts_fts(posts_fts, rowid, title, excerpt, content, tags) VALUES ('delete', old.rowid, old.title, old.excerpt, old.content, old.tags);
  INSERT INTO posts_fts(rowid, title, excerpt, content, tags) VALUES (new.rowid, new.title, new.excerpt, new.content, new.tags);
END;
