-- Feedback table for storing user feedback
CREATE TABLE IF NOT EXISTS feedback (
    id TEXT PRIMARY KEY,
    type TEXT NOT NULL CHECK(type IN ('positive', 'negative')),
    ai_response TEXT NOT NULL,
    user_message TEXT,
    conversation_id TEXT,
    model_id TEXT,
    comment TEXT,
    timestamp TEXT NOT NULL,
    app_version TEXT,
    locale TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Index for efficient queries
CREATE INDEX IF NOT EXISTS idx_feedback_type ON feedback(type);
CREATE INDEX IF NOT EXISTS idx_feedback_model_id ON feedback(model_id);
CREATE INDEX IF NOT EXISTS idx_feedback_created_at ON feedback(created_at);

-- Knowledge Base versions for emergency KB updates
CREATE TABLE IF NOT EXISTS knowledge_base_versions (
    id TEXT PRIMARY KEY,
    version TEXT NOT NULL,
    content_hash TEXT NOT NULL,
    data TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_kb_version ON knowledge_base_versions(version);
CREATE INDEX IF NOT EXISTS idx_kb_created_at ON knowledge_base_versions(created_at);

-- OG NFT holder verification table (HamaDAO OG holders)
CREATE TABLE IF NOT EXISTS og_holders (
    id TEXT PRIMARY KEY,
    wallet_address TEXT NOT NULL UNIQUE,
    user_id TEXT,
    nft_count INTEGER NOT NULL DEFAULT 0,
    og_badge INTEGER NOT NULL DEFAULT 0,
    curator_instant INTEGER NOT NULL DEFAULT 0,
    pro_lifetime INTEGER NOT NULL DEFAULT 0,
    governance_multiplier INTEGER NOT NULL DEFAULT 1,
    alpha_access INTEGER NOT NULL DEFAULT 0,
    verified_at TEXT NOT NULL DEFAULT (datetime('now')),
    last_checked_at TEXT NOT NULL DEFAULT (datetime('now')),
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_og_wallet ON og_holders(wallet_address);
CREATE INDEX IF NOT EXISTS idx_og_user_id ON og_holders(user_id);

-- =============================================================================
-- Skill Marketplace Tables
-- =============================================================================

-- Skills: MCP server configurations published to the marketplace
CREATE TABLE IF NOT EXISTS skills (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    description TEXT NOT NULL,
    author_id TEXT NOT NULL,
    author_name TEXT NOT NULL,
    category TEXT NOT NULL CHECK(category IN ('language', 'safety', 'code', 'creative', 'tools', 'other')),
    version TEXT NOT NULL DEFAULT '1.0.0',
    mcp_config TEXT NOT NULL, -- JSON: the MCP server configuration
    icon_url TEXT,
    screenshots TEXT, -- JSON array of URLs
    tags TEXT, -- JSON array of tags
    price_tokens INTEGER DEFAULT 0, -- 0 = free
    install_count INTEGER DEFAULT 0,
    rating_sum REAL DEFAULT 0,
    rating_count INTEGER DEFAULT 0,
    status TEXT DEFAULT 'pending' CHECK(status IN ('pending', 'in_review', 'approved', 'rejected')),
    reviewer_id TEXT,
    review_comment TEXT,
    created_at TEXT DEFAULT (datetime('now')),
    updated_at TEXT DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_skills_category ON skills(category);
CREATE INDEX IF NOT EXISTS idx_skills_status ON skills(status);
CREATE INDEX IF NOT EXISTS idx_skills_author_id ON skills(author_id);
CREATE INDEX IF NOT EXISTS idx_skills_install_count ON skills(install_count);
CREATE INDEX IF NOT EXISTS idx_skills_created_at ON skills(created_at);

-- Skill Reviews: user ratings and comments
CREATE TABLE IF NOT EXISTS skill_reviews (
    id TEXT PRIMARY KEY,
    skill_id TEXT NOT NULL,
    user_id TEXT NOT NULL,
    rating INTEGER NOT NULL CHECK(rating >= 1 AND rating <= 5),
    comment TEXT,
    created_at TEXT DEFAULT (datetime('now')),
    FOREIGN KEY (skill_id) REFERENCES skills(id)
);

CREATE INDEX IF NOT EXISTS idx_skill_reviews_skill_id ON skill_reviews(skill_id);
CREATE INDEX IF NOT EXISTS idx_skill_reviews_user_id ON skill_reviews(user_id);

-- Skill Installs: tracks which users have installed which skills
CREATE TABLE IF NOT EXISTS skill_installs (
    skill_id TEXT NOT NULL,
    user_id TEXT NOT NULL,
    installed_at TEXT DEFAULT (datetime('now')),
    PRIMARY KEY (skill_id, user_id),
    FOREIGN KEY (skill_id) REFERENCES skills(id)
);

CREATE INDEX IF NOT EXISTS idx_skill_installs_user_id ON skill_installs(user_id);

-- Curators: users who can review and approve/reject skills
CREATE TABLE IF NOT EXISTS curators (
    user_id TEXT PRIMARY KEY,
    display_name TEXT NOT NULL,
    categories TEXT NOT NULL, -- JSON array of categories they can review
    skills_published INTEGER DEFAULT 0,
    total_downloads INTEGER DEFAULT 0,
    reviews_completed INTEGER DEFAULT 0,
    is_og BOOLEAN DEFAULT FALSE, -- HamaDAO OG gets instant curator
    curator_since TEXT DEFAULT (datetime('now'))
);

-- =============================================================================
-- Seed Data: Pre-built marketplace skills
-- =============================================================================

-- Web Search (DuckDuckGo) - free
INSERT OR IGNORE INTO skills (id, name, description, author_id, author_name, category, version, mcp_config, icon_url, tags, price_tokens, install_count, rating_sum, rating_count, status, created_at, updated_at)
VALUES (
    'skill-web-search-ddg',
    'Web Search (DuckDuckGo)',
    'Search the web using DuckDuckGo. Get real-time search results, news, and information without tracking. Perfect for fact-checking, research, and staying up to date.',
    'elio-official',
    'Elio Team',
    'tools',
    '1.0.0',
    '{"mcpServers":{"web-search":{"url":"https://mcp.duckduckgo.com/sse"}}}',
    'https://api.elio.love/icons/web-search.png',
    '["search","web","duckduckgo","research","news"]',
    0,
    1250,
    4375,
    1000,
    'approved',
    datetime('now'),
    datetime('now')
);

-- GitHub Integration - free
INSERT OR IGNORE INTO skills (id, name, description, author_id, author_name, category, version, mcp_config, icon_url, tags, price_tokens, install_count, rating_sum, rating_count, status, created_at, updated_at)
VALUES (
    'skill-github-integration',
    'GitHub Integration',
    'Connect to GitHub repositories. Browse code, create issues, manage pull requests, and review commits directly from your chat. Requires a GitHub personal access token.',
    'elio-official',
    'Elio Team',
    'code',
    '1.0.0',
    '{"mcpServers":{"github":{"url":"https://mcp.github.com/sse","headers":{"Authorization":"Bearer ${GITHUB_TOKEN}"}}}}',
    'https://api.elio.love/icons/github.png',
    '["github","code","repository","git","developer"]',
    0,
    890,
    3738,
    850,
    'approved',
    datetime('now'),
    datetime('now')
);

-- Solana Blockchain Query - free
INSERT OR IGNORE INTO skills (id, name, description, author_id, author_name, category, version, mcp_config, icon_url, tags, price_tokens, install_count, rating_sum, rating_count, status, created_at, updated_at)
VALUES (
    'skill-solana-blockchain',
    'Solana Blockchain Query',
    'Query the Solana blockchain. Check wallet balances, view transaction history, explore token metadata, and monitor on-chain activity. Perfect for Web3 developers and crypto enthusiasts.',
    'elio-official',
    'Elio Team',
    'tools',
    '1.0.0',
    '{"mcpServers":{"solana":{"url":"https://mcp.solana.com/sse","headers":{"X-API-Key":"${SOLANA_API_KEY}"}}}}',
    'https://api.elio.love/icons/solana.png',
    '["solana","blockchain","crypto","web3","defi"]',
    0,
    420,
    1680,
    400,
    'approved',
    datetime('now'),
    datetime('now')
);

-- Translation Pro - 10 tokens
INSERT OR IGNORE INTO skills (id, name, description, author_id, author_name, category, version, mcp_config, icon_url, tags, price_tokens, install_count, rating_sum, rating_count, status, created_at, updated_at)
VALUES (
    'skill-translation-pro',
    'Translation Pro',
    'Professional-grade translation powered by DeepL API. Supports 30+ languages with context-aware translations, formal/informal tone selection, and glossary support. Ideal for business and creative content.',
    'elio-official',
    'Elio Team',
    'language',
    '1.0.0',
    '{"mcpServers":{"translation":{"url":"https://mcp.deepl.com/sse","headers":{"Authorization":"DeepL-Auth-Key ${DEEPL_API_KEY}"}}}}',
    'https://api.elio.love/icons/translation.png',
    '["translation","language","deepl","multilingual","localization"]',
    10,
    310,
    1364,
    310,
    'approved',
    datetime('now'),
    datetime('now')
);

-- Code Review Assistant - 20 tokens
INSERT OR IGNORE INTO skills (id, name, description, author_id, author_name, category, version, mcp_config, icon_url, tags, price_tokens, install_count, rating_sum, rating_count, status, created_at, updated_at)
VALUES (
    'skill-code-review',
    'Code Review Assistant',
    'AI-powered code review tool. Analyze code for bugs, security vulnerabilities, performance issues, and style improvements. Supports multiple languages including TypeScript, Python, Rust, and Swift.',
    'elio-official',
    'Elio Team',
    'code',
    '1.0.0',
    '{"mcpServers":{"code-review":{"url":"https://mcp.codereview.ai/sse","headers":{"Authorization":"Bearer ${CODE_REVIEW_API_KEY}"}}}}',
    'https://api.elio.love/icons/code-review.png',
    '["code-review","security","bugs","performance","developer"]',
    20,
    185,
    832,
    190,
    'approved',
    datetime('now'),
    datetime('now')
);

-- Memory & Notes - free
INSERT OR IGNORE INTO skills (id, name, description, author_id, author_name, category, version, mcp_config, icon_url, tags, price_tokens, install_count, rating_sum, rating_count, status, created_at, updated_at)
VALUES (
    'skill-memory-notes',
    'Memory & Notes',
    'Persistent memory and note-taking for your AI assistant. Save important information, create reminders, and build a personal knowledge base that persists across conversations.',
    'elio-official',
    'Elio Team',
    'tools',
    '1.0.0',
    '{"mcpServers":{"memory":{"url":"https://mcp.memory.ai/sse"}}}',
    'https://api.elio.love/icons/memory.png',
    '["memory","notes","knowledge","reminders","productivity"]',
    0,
    2100,
    8820,
    2000,
    'approved',
    datetime('now'),
    datetime('now')
);

-- Creative Writing Coach - free
INSERT OR IGNORE INTO skills (id, name, description, author_id, author_name, category, version, mcp_config, icon_url, tags, price_tokens, install_count, rating_sum, rating_count, status, created_at, updated_at)
VALUES (
    'skill-creative-writing',
    'Creative Writing Coach',
    'Enhance your creative writing with AI-powered feedback, story structure analysis, character development suggestions, and style improvements. Great for novelists, screenwriters, and content creators.',
    'community-dev-alice',
    'Alice Chen',
    'creative',
    '1.2.0',
    '{"mcpServers":{"creative-writing":{"url":"https://mcp.writecoach.ai/sse"}}}',
    'https://api.elio.love/icons/creative-writing.png',
    '["writing","creative","storytelling","fiction","editing"]',
    0,
    560,
    2352,
    540,
    'approved',
    datetime('now'),
    datetime('now')
);

-- Safety Guard - free
INSERT OR IGNORE INTO skills (id, name, description, author_id, author_name, category, version, mcp_config, icon_url, tags, price_tokens, install_count, rating_sum, rating_count, status, created_at, updated_at)
VALUES (
    'skill-safety-guard',
    'Safety Guard',
    'Content safety filter for family-friendly conversations. Monitors and filters inappropriate content, provides age-appropriate responses, and maintains safe interaction boundaries. Recommended for kids mode.',
    'elio-official',
    'Elio Team',
    'safety',
    '1.0.0',
    '{"mcpServers":{"safety":{"url":"https://mcp.safety.elio.love/sse"}}}',
    'https://api.elio.love/icons/safety.png',
    '["safety","filter","family","kids","moderation"]',
    0,
    3200,
    14080,
    3100,
    'approved',
    datetime('now'),
    datetime('now')
);
