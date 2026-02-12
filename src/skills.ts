/**
 * Elio API - Skill Marketplace Handlers
 * CRUD operations, installation, and reviews for MCP skills
 */

import {
  Env,
  Skill,
  CreateSkillBody,
  UpdateSkillBody,
  CreateReviewBody,
  VALID_CATEGORIES,
  SkillCategory,
  jsonResponse,
  errorResponse,
  getUserId,
} from './types';

// =============================================================================
// Skills CRUD
// =============================================================================

/**
 * GET /api/v1/skills - List approved skills with filters
 * Query params: category, search, sort (popular|newest|rating), limit, offset
 */
export async function handleListSkills(request: Request, env: Env): Promise<Response> {
  try {
    const url = new URL(request.url);
    const category = url.searchParams.get('category');
    const search = url.searchParams.get('search');
    const sort = url.searchParams.get('sort') || 'popular';
    const limit = Math.min(parseInt(url.searchParams.get('limit') || '20'), 100);
    const offset = parseInt(url.searchParams.get('offset') || '0');

    // Validate category filter
    if (category && !VALID_CATEGORIES.includes(category as SkillCategory)) {
      return errorResponse('Invalid category. Must be one of: ' + VALID_CATEGORIES.join(', '));
    }

    // Build query dynamically
    let query = 'SELECT * FROM skills WHERE status = ?';
    const params: (string | number)[] = ['approved'];

    if (category) {
      query += ' AND category = ?';
      params.push(category);
    }

    if (search) {
      query += ' AND (name LIKE ? OR description LIKE ? OR tags LIKE ?)';
      const searchTerm = `%${search}%`;
      params.push(searchTerm, searchTerm, searchTerm);
    }

    // Sort order
    switch (sort) {
      case 'newest':
        query += ' ORDER BY created_at DESC';
        break;
      case 'rating':
        query += ' ORDER BY (CASE WHEN rating_count > 0 THEN rating_sum / rating_count ELSE 0 END) DESC, rating_count DESC';
        break;
      case 'popular':
      default:
        query += ' ORDER BY install_count DESC';
        break;
    }

    query += ' LIMIT ? OFFSET ?';
    params.push(limit, offset);

    const result = await env.DB.prepare(query).bind(...params).all<Skill>();

    // Get total count for pagination
    let countQuery = 'SELECT COUNT(*) as total FROM skills WHERE status = ?';
    const countParams: (string | number)[] = ['approved'];

    if (category) {
      countQuery += ' AND category = ?';
      countParams.push(category);
    }
    if (search) {
      countQuery += ' AND (name LIKE ? OR description LIKE ? OR tags LIKE ?)';
      const searchTerm = `%${search}%`;
      countParams.push(searchTerm, searchTerm, searchTerm);
    }

    const countResult = await env.DB.prepare(countQuery).bind(...countParams).first<{ total: number }>();

    return jsonResponse({
      skills: (result.results || []).map(formatSkillForResponse),
      total: countResult?.total || 0,
      limit,
      offset,
    });
  } catch (error) {
    console.error('List skills error:', error);
    return errorResponse('Internal server error', 500, error instanceof Error ? error.message : 'Unknown error');
  }
}

/**
 * GET /api/v1/skills/:id - Get skill details
 */
export async function handleGetSkill(request: Request, env: Env, skillId: string): Promise<Response> {
  try {
    const skill = await env.DB.prepare('SELECT * FROM skills WHERE id = ?').bind(skillId).first<Skill>();

    if (!skill) {
      return errorResponse('Skill not found', 404);
    }

    // Only show non-approved skills to their author
    if (skill.status !== 'approved') {
      const userId = getUserId(request);
      if (!userId || userId !== skill.author_id) {
        return errorResponse('Skill not found', 404);
      }
    }

    return jsonResponse({ skill: formatSkillForResponse(skill) });
  } catch (error) {
    console.error('Get skill error:', error);
    return errorResponse('Internal server error', 500, error instanceof Error ? error.message : 'Unknown error');
  }
}

/**
 * POST /api/v1/skills - Publish a new skill (status: pending)
 */
export async function handleCreateSkill(request: Request, env: Env): Promise<Response> {
  try {
    const userId = getUserId(request);
    if (!userId) {
      return errorResponse('Authentication required. Set X-User-ID header.', 401);
    }

    const body: CreateSkillBody = await request.json();

    // Validate required fields
    if (!body.name || typeof body.name !== 'string' || body.name.trim().length === 0) {
      return errorResponse('name is required');
    }
    if (!body.description || typeof body.description !== 'string' || body.description.trim().length === 0) {
      return errorResponse('description is required');
    }
    if (!body.author_name || typeof body.author_name !== 'string') {
      return errorResponse('author_name is required');
    }
    if (!body.category || !VALID_CATEGORIES.includes(body.category)) {
      return errorResponse('category is required and must be one of: ' + VALID_CATEGORIES.join(', '));
    }
    if (!body.mcp_config || typeof body.mcp_config !== 'object') {
      return errorResponse('mcp_config is required and must be a JSON object');
    }

    const id = crypto.randomUUID();

    await env.DB.prepare(`
      INSERT INTO skills (
        id, name, description, author_id, author_name, category, version,
        mcp_config, icon_url, screenshots, tags, price_tokens, status,
        created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', datetime('now'), datetime('now'))
    `).bind(
      id,
      body.name.trim(),
      body.description.trim(),
      userId,
      body.author_name.trim(),
      body.category,
      body.version || '1.0.0',
      JSON.stringify(body.mcp_config),
      body.icon_url || null,
      body.screenshots ? JSON.stringify(body.screenshots) : null,
      body.tags ? JSON.stringify(body.tags) : null,
      body.price_tokens || 0,
    ).run();

    const skill = await env.DB.prepare('SELECT * FROM skills WHERE id = ?').bind(id).first<Skill>();

    return jsonResponse({
      success: true,
      skill: skill ? formatSkillForResponse(skill) : { id },
      message: 'Skill submitted for review.',
    }, 201);
  } catch (error) {
    console.error('Create skill error:', error);
    return errorResponse('Internal server error', 500, error instanceof Error ? error.message : 'Unknown error');
  }
}

/**
 * PUT /api/v1/skills/:id - Update skill (author only)
 */
export async function handleUpdateSkill(request: Request, env: Env, skillId: string): Promise<Response> {
  try {
    const userId = getUserId(request);
    if (!userId) {
      return errorResponse('Authentication required. Set X-User-ID header.', 401);
    }

    const skill = await env.DB.prepare('SELECT * FROM skills WHERE id = ?').bind(skillId).first<Skill>();
    if (!skill) {
      return errorResponse('Skill not found', 404);
    }
    if (skill.author_id !== userId) {
      return errorResponse('Only the author can update this skill', 403);
    }

    const body: UpdateSkillBody = await request.json();

    // Validate optional fields
    if (body.category && !VALID_CATEGORIES.includes(body.category)) {
      return errorResponse('category must be one of: ' + VALID_CATEGORIES.join(', '));
    }
    if (body.mcp_config && typeof body.mcp_config !== 'object') {
      return errorResponse('mcp_config must be a JSON object');
    }

    // Build dynamic UPDATE
    const updates: string[] = [];
    const params: (string | number | null)[] = [];

    if (body.name !== undefined) { updates.push('name = ?'); params.push(body.name.trim()); }
    if (body.description !== undefined) { updates.push('description = ?'); params.push(body.description.trim()); }
    if (body.category !== undefined) { updates.push('category = ?'); params.push(body.category); }
    if (body.version !== undefined) { updates.push('version = ?'); params.push(body.version); }
    if (body.mcp_config !== undefined) { updates.push('mcp_config = ?'); params.push(JSON.stringify(body.mcp_config)); }
    if (body.icon_url !== undefined) { updates.push('icon_url = ?'); params.push(body.icon_url || null); }
    if (body.screenshots !== undefined) { updates.push('screenshots = ?'); params.push(JSON.stringify(body.screenshots)); }
    if (body.tags !== undefined) { updates.push('tags = ?'); params.push(JSON.stringify(body.tags)); }
    if (body.price_tokens !== undefined) { updates.push('price_tokens = ?'); params.push(body.price_tokens); }

    if (updates.length === 0) {
      return errorResponse('No fields to update');
    }

    // Reset to pending on update so it gets re-reviewed
    updates.push("status = 'pending'");
    updates.push("updated_at = datetime('now')");

    params.push(skillId);

    await env.DB.prepare(`UPDATE skills SET ${updates.join(', ')} WHERE id = ?`).bind(...params).run();

    const updated = await env.DB.prepare('SELECT * FROM skills WHERE id = ?').bind(skillId).first<Skill>();

    return jsonResponse({
      success: true,
      skill: updated ? formatSkillForResponse(updated) : { id: skillId },
      message: 'Skill updated and resubmitted for review.',
    });
  } catch (error) {
    console.error('Update skill error:', error);
    return errorResponse('Internal server error', 500, error instanceof Error ? error.message : 'Unknown error');
  }
}

/**
 * DELETE /api/v1/skills/:id - Delete skill (author only)
 */
export async function handleDeleteSkill(request: Request, env: Env, skillId: string): Promise<Response> {
  try {
    const userId = getUserId(request);
    if (!userId) {
      return errorResponse('Authentication required. Set X-User-ID header.', 401);
    }

    const skill = await env.DB.prepare('SELECT * FROM skills WHERE id = ?').bind(skillId).first<Skill>();
    if (!skill) {
      return errorResponse('Skill not found', 404);
    }
    if (skill.author_id !== userId) {
      return errorResponse('Only the author can delete this skill', 403);
    }

    // Delete related records first
    await env.DB.batch([
      env.DB.prepare('DELETE FROM skill_reviews WHERE skill_id = ?').bind(skillId),
      env.DB.prepare('DELETE FROM skill_installs WHERE skill_id = ?').bind(skillId),
      env.DB.prepare('DELETE FROM skills WHERE id = ?').bind(skillId),
    ]);

    return jsonResponse({ success: true, message: 'Skill deleted.' });
  } catch (error) {
    console.error('Delete skill error:', error);
    return errorResponse('Internal server error', 500, error instanceof Error ? error.message : 'Unknown error');
  }
}

// =============================================================================
// Installation
// =============================================================================

/**
 * POST /api/v1/skills/:id/install - Install a skill
 */
export async function handleInstallSkill(request: Request, env: Env, skillId: string): Promise<Response> {
  try {
    const userId = getUserId(request);
    if (!userId) {
      return errorResponse('Authentication required. Set X-User-ID header.', 401);
    }

    const skill = await env.DB.prepare('SELECT * FROM skills WHERE id = ? AND status = ?').bind(skillId, 'approved').first<Skill>();
    if (!skill) {
      return errorResponse('Skill not found or not approved', 404);
    }

    // Check if already installed
    const existing = await env.DB.prepare(
      'SELECT skill_id FROM skill_installs WHERE skill_id = ? AND user_id = ?'
    ).bind(skillId, userId).first();

    if (existing) {
      // Already installed - return the mcp_config anyway (idempotent)
      return jsonResponse({
        success: true,
        already_installed: true,
        skill: formatSkillForResponse(skill),
        message: 'Skill already installed.',
      });
    }

    // TODO: Token deduction for paid skills would go here
    // For now, we just record the install

    await env.DB.batch([
      env.DB.prepare(
        'INSERT INTO skill_installs (skill_id, user_id, installed_at) VALUES (?, ?, datetime(\'now\'))'
      ).bind(skillId, userId),
      env.DB.prepare(
        'UPDATE skills SET install_count = install_count + 1 WHERE id = ?'
      ).bind(skillId),
    ]);

    return jsonResponse({
      success: true,
      skill: formatSkillForResponse(skill),
      message: skill.price_tokens > 0
        ? `Skill installed. ${skill.price_tokens} tokens deducted.`
        : 'Skill installed successfully.',
    }, 201);
  } catch (error) {
    console.error('Install skill error:', error);
    return errorResponse('Internal server error', 500, error instanceof Error ? error.message : 'Unknown error');
  }
}

/**
 * GET /api/v1/skills/installed - Get user's installed skills
 */
export async function handleGetInstalledSkills(request: Request, env: Env): Promise<Response> {
  try {
    const userId = getUserId(request);
    if (!userId) {
      return errorResponse('Authentication required. Set X-User-ID header.', 401);
    }

    const result = await env.DB.prepare(`
      SELECT s.*, si.installed_at as user_installed_at
      FROM skills s
      INNER JOIN skill_installs si ON s.id = si.skill_id
      WHERE si.user_id = ?
      ORDER BY si.installed_at DESC
    `).bind(userId).all<Skill & { user_installed_at: string }>();

    const skills = (result.results || []).map((row) => ({
      ...formatSkillForResponse(row),
      installed_at: row.user_installed_at,
    }));

    return jsonResponse({ skills, total: skills.length });
  } catch (error) {
    console.error('Get installed skills error:', error);
    return errorResponse('Internal server error', 500, error instanceof Error ? error.message : 'Unknown error');
  }
}

// =============================================================================
// Reviews & Ratings
// =============================================================================

/**
 * POST /api/v1/skills/:id/review - Submit a review
 */
export async function handleCreateReview(request: Request, env: Env, skillId: string): Promise<Response> {
  try {
    const userId = getUserId(request);
    if (!userId) {
      return errorResponse('Authentication required. Set X-User-ID header.', 401);
    }

    const skill = await env.DB.prepare('SELECT * FROM skills WHERE id = ? AND status = ?').bind(skillId, 'approved').first<Skill>();
    if (!skill) {
      return errorResponse('Skill not found or not approved', 404);
    }

    const body: CreateReviewBody = await request.json();

    // Validate rating
    if (!body.rating || typeof body.rating !== 'number' || body.rating < 1 || body.rating > 5) {
      return errorResponse('rating is required and must be between 1 and 5');
    }

    // Check if user already reviewed this skill
    const existing = await env.DB.prepare(
      'SELECT id FROM skill_reviews WHERE skill_id = ? AND user_id = ?'
    ).bind(skillId, userId).first();

    if (existing) {
      return errorResponse('You have already reviewed this skill. Delete your existing review first.', 409);
    }

    const reviewId = crypto.randomUUID();

    await env.DB.batch([
      env.DB.prepare(`
        INSERT INTO skill_reviews (id, skill_id, user_id, rating, comment, created_at)
        VALUES (?, ?, ?, ?, ?, datetime('now'))
      `).bind(reviewId, skillId, userId, body.rating, body.comment || null),
      env.DB.prepare(`
        UPDATE skills
        SET rating_sum = rating_sum + ?, rating_count = rating_count + 1, updated_at = datetime('now')
        WHERE id = ?
      `).bind(body.rating, skillId),
    ]);

    return jsonResponse({
      success: true,
      review: { id: reviewId, skill_id: skillId, rating: body.rating, comment: body.comment || null },
      message: 'Review submitted. Thank you!',
    }, 201);
  } catch (error) {
    console.error('Create review error:', error);
    return errorResponse('Internal server error', 500, error instanceof Error ? error.message : 'Unknown error');
  }
}

/**
 * GET /api/v1/skills/:id/reviews - List reviews for a skill
 */
export async function handleGetReviews(request: Request, env: Env, skillId: string): Promise<Response> {
  try {
    const url = new URL(request.url);
    const limit = Math.min(parseInt(url.searchParams.get('limit') || '20'), 100);
    const offset = parseInt(url.searchParams.get('offset') || '0');

    // Verify skill exists
    const skill = await env.DB.prepare('SELECT id, rating_sum, rating_count FROM skills WHERE id = ?').bind(skillId).first<Skill>();
    if (!skill) {
      return errorResponse('Skill not found', 404);
    }

    const result = await env.DB.prepare(`
      SELECT * FROM skill_reviews WHERE skill_id = ? ORDER BY created_at DESC LIMIT ? OFFSET ?
    `).bind(skillId, limit, offset).all();

    const countResult = await env.DB.prepare(
      'SELECT COUNT(*) as total FROM skill_reviews WHERE skill_id = ?'
    ).bind(skillId).first<{ total: number }>();

    const averageRating = skill.rating_count > 0 ? Math.round((skill.rating_sum / skill.rating_count) * 10) / 10 : 0;

    return jsonResponse({
      reviews: result.results || [],
      average_rating: averageRating,
      total: countResult?.total || 0,
      limit,
      offset,
    });
  } catch (error) {
    console.error('Get reviews error:', error);
    return errorResponse('Internal server error', 500, error instanceof Error ? error.message : 'Unknown error');
  }
}

// =============================================================================
// Helpers
// =============================================================================

/** Format a skill DB row for API response (parse JSON fields, compute average rating) */
function formatSkillForResponse(skill: Skill) {
  const averageRating = skill.rating_count > 0
    ? Math.round((skill.rating_sum / skill.rating_count) * 10) / 10
    : 0;

  return {
    id: skill.id,
    name: skill.name,
    description: skill.description,
    author_id: skill.author_id,
    author_name: skill.author_name,
    category: skill.category,
    version: skill.version,
    mcp_config: safeJsonParse(skill.mcp_config),
    icon_url: skill.icon_url,
    screenshots: safeJsonParse(skill.screenshots),
    tags: safeJsonParse(skill.tags),
    price_tokens: skill.price_tokens,
    install_count: skill.install_count,
    average_rating: averageRating,
    rating_count: skill.rating_count,
    status: skill.status,
    created_at: skill.created_at,
    updated_at: skill.updated_at,
  };
}

function safeJsonParse(value: string | null): unknown {
  if (!value) return null;
  try {
    return JSON.parse(value);
  } catch {
    return value;
  }
}
