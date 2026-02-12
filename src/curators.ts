/**
 * Elio API - Curator & Curation Handlers
 * Skill review/approval workflow and curator management
 */

import {
  Env,
  Skill,
  Curator,
  VALID_CATEGORIES,
  SkillCategory,
  jsonResponse,
  errorResponse,
  getUserId,
} from './types';

// =============================================================================
// Curation (Curator-only endpoints)
// =============================================================================

/**
 * GET /api/v1/skills/pending - List skills pending review (curator only)
 */
export async function handleGetPendingSkills(request: Request, env: Env): Promise<Response> {
  try {
    const userId = getUserId(request);
    if (!userId) {
      return errorResponse('Authentication required. Set X-User-ID header.', 401);
    }

    // Verify curator status
    const curator = await env.DB.prepare('SELECT * FROM curators WHERE user_id = ?').bind(userId).first<Curator>();
    if (!curator) {
      return errorResponse('Only curators can view pending skills', 403);
    }

    const url = new URL(request.url);
    const limit = Math.min(parseInt(url.searchParams.get('limit') || '20'), 100);
    const offset = parseInt(url.searchParams.get('offset') || '0');

    // Filter by curator's categories
    const curatorCategories: string[] = safeJsonParse(curator.categories) as string[] || [];

    let query = "SELECT * FROM skills WHERE status IN ('pending', 'in_review')";
    const params: (string | number)[] = [];

    if (curatorCategories.length > 0 && !curatorCategories.includes('all')) {
      const placeholders = curatorCategories.map(() => '?').join(', ');
      query += ` AND category IN (${placeholders})`;
      params.push(...curatorCategories);
    }

    query += ' ORDER BY created_at ASC LIMIT ? OFFSET ?';
    params.push(limit, offset);

    const result = await env.DB.prepare(query).bind(...params).all<Skill>();

    return jsonResponse({
      skills: (result.results || []).map(formatSkillBasic),
      total: result.results?.length || 0,
      limit,
      offset,
    });
  } catch (error) {
    console.error('Get pending skills error:', error);
    return errorResponse('Internal server error', 500, error instanceof Error ? error.message : 'Unknown error');
  }
}

/**
 * POST /api/v1/skills/:id/approve - Approve a skill (curator only)
 */
export async function handleApproveSkill(request: Request, env: Env, skillId: string): Promise<Response> {
  try {
    const userId = getUserId(request);
    if (!userId) {
      return errorResponse('Authentication required. Set X-User-ID header.', 401);
    }

    // Verify curator status
    const curator = await env.DB.prepare('SELECT * FROM curators WHERE user_id = ?').bind(userId).first<Curator>();
    if (!curator) {
      return errorResponse('Only curators can approve skills', 403);
    }

    const skill = await env.DB.prepare('SELECT * FROM skills WHERE id = ?').bind(skillId).first<Skill>();
    if (!skill) {
      return errorResponse('Skill not found', 404);
    }
    if (skill.status === 'approved') {
      return errorResponse('Skill is already approved', 409);
    }

    // Curator cannot approve their own skills
    if (skill.author_id === userId) {
      return errorResponse('You cannot approve your own skill', 403);
    }

    // Check if curator can review this category
    const curatorCategories: string[] = safeJsonParse(curator.categories) as string[] || [];
    if (!curatorCategories.includes('all') && !curatorCategories.includes(skill.category)) {
      return errorResponse(`You are not authorized to review skills in the '${skill.category}' category`, 403);
    }

    await env.DB.batch([
      env.DB.prepare(`
        UPDATE skills SET status = 'approved', reviewer_id = ?, updated_at = datetime('now') WHERE id = ?
      `).bind(userId, skillId),
      env.DB.prepare(`
        UPDATE curators SET reviews_completed = reviews_completed + 1 WHERE user_id = ?
      `).bind(userId),
    ]);

    return jsonResponse({ success: true, message: 'Skill approved and published to marketplace.' });
  } catch (error) {
    console.error('Approve skill error:', error);
    return errorResponse('Internal server error', 500, error instanceof Error ? error.message : 'Unknown error');
  }
}

/**
 * POST /api/v1/skills/:id/reject - Reject a skill with comment (curator only)
 */
export async function handleRejectSkill(request: Request, env: Env, skillId: string): Promise<Response> {
  try {
    const userId = getUserId(request);
    if (!userId) {
      return errorResponse('Authentication required. Set X-User-ID header.', 401);
    }

    // Verify curator status
    const curator = await env.DB.prepare('SELECT * FROM curators WHERE user_id = ?').bind(userId).first<Curator>();
    if (!curator) {
      return errorResponse('Only curators can reject skills', 403);
    }

    const skill = await env.DB.prepare('SELECT * FROM skills WHERE id = ?').bind(skillId).first<Skill>();
    if (!skill) {
      return errorResponse('Skill not found', 404);
    }

    // Curator cannot reject their own skills
    if (skill.author_id === userId) {
      return errorResponse('You cannot reject your own skill', 403);
    }

    const body = await request.json() as { comment?: string };
    if (!body.comment || typeof body.comment !== 'string' || body.comment.trim().length === 0) {
      return errorResponse('A rejection comment is required explaining the reason');
    }

    // Check if curator can review this category
    const curatorCategories: string[] = safeJsonParse(curator.categories) as string[] || [];
    if (!curatorCategories.includes('all') && !curatorCategories.includes(skill.category)) {
      return errorResponse(`You are not authorized to review skills in the '${skill.category}' category`, 403);
    }

    await env.DB.batch([
      env.DB.prepare(`
        UPDATE skills SET status = 'rejected', reviewer_id = ?, review_comment = ?, updated_at = datetime('now') WHERE id = ?
      `).bind(userId, body.comment.trim(), skillId),
      env.DB.prepare(`
        UPDATE curators SET reviews_completed = reviews_completed + 1 WHERE user_id = ?
      `).bind(userId),
    ]);

    return jsonResponse({ success: true, message: 'Skill rejected.', review_comment: body.comment.trim() });
  } catch (error) {
    console.error('Reject skill error:', error);
    return errorResponse('Internal server error', 500, error instanceof Error ? error.message : 'Unknown error');
  }
}

// =============================================================================
// Curator Management
// =============================================================================

/**
 * GET /api/v1/curators - List all curators
 */
export async function handleListCurators(request: Request, env: Env): Promise<Response> {
  try {
    const url = new URL(request.url);
    const limit = Math.min(parseInt(url.searchParams.get('limit') || '20'), 100);
    const offset = parseInt(url.searchParams.get('offset') || '0');

    const result = await env.DB.prepare(`
      SELECT * FROM curators ORDER BY reviews_completed DESC, curator_since ASC LIMIT ? OFFSET ?
    `).bind(limit, offset).all<Curator>();

    const curators = (result.results || []).map(formatCuratorForResponse);

    const countResult = await env.DB.prepare('SELECT COUNT(*) as total FROM curators').first<{ total: number }>();

    return jsonResponse({ curators, total: countResult?.total || 0, limit, offset });
  } catch (error) {
    console.error('List curators error:', error);
    return errorResponse('Internal server error', 500, error instanceof Error ? error.message : 'Unknown error');
  }
}

/**
 * GET /api/v1/curators/:userId/status - Check curator eligibility
 */
export async function handleGetCuratorStatus(request: Request, env: Env, targetUserId: string): Promise<Response> {
  try {
    // Check if already a curator
    const curator = await env.DB.prepare('SELECT * FROM curators WHERE user_id = ?').bind(targetUserId).first<Curator>();
    if (curator) {
      return jsonResponse({
        is_curator: true,
        curator: formatCuratorForResponse(curator),
      });
    }

    // Check eligibility criteria
    const eligibility = await checkCuratorEligibility(env, targetUserId);

    return jsonResponse({
      is_curator: false,
      eligibility,
    });
  } catch (error) {
    console.error('Get curator status error:', error);
    return errorResponse('Internal server error', 500, error instanceof Error ? error.message : 'Unknown error');
  }
}

/**
 * POST /api/v1/curators/apply - Apply to become a curator
 * Auto-check: 3+ published skills, 100+ total installs, OR HamaDAO OG holder
 */
export async function handleApplyForCurator(request: Request, env: Env): Promise<Response> {
  try {
    const userId = getUserId(request);
    if (!userId) {
      return errorResponse('Authentication required. Set X-User-ID header.', 401);
    }

    // Check if already a curator
    const existing = await env.DB.prepare('SELECT user_id FROM curators WHERE user_id = ?').bind(userId).first();
    if (existing) {
      return errorResponse('You are already a curator', 409);
    }

    const body = await request.json() as { display_name: string; categories?: string[] };

    if (!body.display_name || typeof body.display_name !== 'string' || body.display_name.trim().length === 0) {
      return errorResponse('display_name is required');
    }

    // Validate requested categories
    const requestedCategories = body.categories || ['all'];
    for (const cat of requestedCategories) {
      if (cat !== 'all' && !VALID_CATEGORIES.includes(cat as SkillCategory)) {
        return errorResponse('Invalid category: ' + cat + '. Must be one of: all, ' + VALID_CATEGORIES.join(', '));
      }
    }

    // Check eligibility
    const eligibility = await checkCuratorEligibility(env, userId);

    if (!eligibility.eligible) {
      return errorResponse(
        'You do not meet the curator eligibility requirements',
        403,
        `Requirements: ${eligibility.requirements.filter(r => !r.met).map(r => r.description).join('; ')}`,
      );
    }

    // Get stats for the curator record
    const skillsResult = await env.DB.prepare(
      "SELECT COUNT(*) as count FROM skills WHERE author_id = ? AND status = 'approved'"
    ).bind(userId).first<{ count: number }>();

    const installsResult = await env.DB.prepare(`
      SELECT COALESCE(SUM(s.install_count), 0) as total
      FROM skills s WHERE s.author_id = ? AND s.status = 'approved'
    `).bind(userId).first<{ total: number }>();

    await env.DB.prepare(`
      INSERT INTO curators (user_id, display_name, categories, skills_published, total_downloads, is_og, curator_since)
      VALUES (?, ?, ?, ?, ?, ?, datetime('now'))
    `).bind(
      userId,
      body.display_name.trim(),
      JSON.stringify(requestedCategories),
      skillsResult?.count || 0,
      installsResult?.total || 0,
      eligibility.is_og ? 1 : 0,
    ).run();

    const curator = await env.DB.prepare('SELECT * FROM curators WHERE user_id = ?').bind(userId).first<Curator>();

    return jsonResponse({
      success: true,
      curator: curator ? formatCuratorForResponse(curator) : null,
      message: 'Welcome! You are now a curator.',
    }, 201);
  } catch (error) {
    console.error('Apply for curator error:', error);
    return errorResponse('Internal server error', 500, error instanceof Error ? error.message : 'Unknown error');
  }
}

// =============================================================================
// Helpers
// =============================================================================

async function checkCuratorEligibility(env: Env, userId: string) {
  // Check published skills count
  const skillsResult = await env.DB.prepare(
    "SELECT COUNT(*) as count FROM skills WHERE author_id = ? AND status = 'approved'"
  ).bind(userId).first<{ count: number }>();
  const skillsPublished = skillsResult?.count || 0;

  // Check total installs across all author's skills
  const installsResult = await env.DB.prepare(`
    SELECT COALESCE(SUM(s.install_count), 0) as total
    FROM skills s WHERE s.author_id = ? AND s.status = 'approved'
  `).bind(userId).first<{ total: number }>();
  const totalInstalls = installsResult?.total || 0;

  // Check if HamaDAO OG holder
  const ogResult = await env.DB.prepare(
    'SELECT curator_instant FROM og_holders WHERE user_id = ?'
  ).bind(userId).first<{ curator_instant: number }>();
  const isOg = ogResult?.curator_instant === 1;

  const requirements = [
    { name: 'skills_published', description: '3+ published skills', met: skillsPublished >= 3, current: skillsPublished, required: 3 },
    { name: 'total_installs', description: '100+ total installs', met: totalInstalls >= 100, current: totalInstalls, required: 100 },
  ];

  // OG holders bypass requirements
  const eligible = isOg || requirements.every(r => r.met);

  return {
    eligible,
    is_og: isOg,
    requirements,
  };
}

function formatCuratorForResponse(curator: Curator) {
  return {
    user_id: curator.user_id,
    display_name: curator.display_name,
    categories: safeJsonParse(curator.categories),
    skills_published: curator.skills_published,
    total_downloads: curator.total_downloads,
    reviews_completed: curator.reviews_completed,
    is_og: curator.is_og,
    curator_since: curator.curator_since,
  };
}

function formatSkillBasic(skill: Skill) {
  return {
    id: skill.id,
    name: skill.name,
    description: skill.description,
    author_id: skill.author_id,
    author_name: skill.author_name,
    category: skill.category,
    version: skill.version,
    status: skill.status,
    price_tokens: skill.price_tokens,
    created_at: skill.created_at,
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
