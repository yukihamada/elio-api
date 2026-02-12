/**
 * Elio API - Shared Types
 */

export interface Env {
  DB: D1Database;
  ENVIRONMENT: string;
}

// Admin wallet addresses (private key holders = platform admins)
// yukihamada.eth / yukihamada.sol = platform founder & admin
export const ADMIN_WALLETS: Record<string, { name: string; role: string }> = {
  // Ethereum wallets
  '0x46f3524af3c1f9f7480cf8f8611d95d72361bbfd': { name: 'hamapunk.eth', role: 'founder' },
  // Add yukihamada.eth address when resolved (ENS → address)
};

// Known ENS names that should be treated as admin
export const ADMIN_ENS_NAMES = ['yukihamada.eth', 'hamapunk.eth'];

// Nouns NFT contract (Ethereum Mainnet) for additional verification
export const NOUNS_CONTRACT = '0x9c8ff314c9bc7f6e59a9d9225fb22946427edc03';

// CORS headers for iOS app
export const corsHeaders: Record<string, string> = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-User-ID',
};

// JSON response helper
export function jsonResponse(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  });
}

// Error response helper
export function errorResponse(error: string, status = 400, message?: string): Response {
  return new Response(JSON.stringify({ error, ...(message ? { message } : {}) }), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  });
}

// Extract user ID from request headers (simple auth for now)
export function getUserId(request: Request): string | null {
  return request.headers.get('X-User-ID');
}

// Skill types
export interface Skill {
  id: string;
  name: string;
  description: string;
  author_id: string;
  author_name: string;
  category: SkillCategory;
  version: string;
  mcp_config: string;
  icon_url: string | null;
  screenshots: string | null;
  tags: string | null;
  price_tokens: number;
  install_count: number;
  rating_sum: number;
  rating_count: number;
  status: SkillStatus;
  reviewer_id: string | null;
  review_comment: string | null;
  created_at: string;
  updated_at: string;
}

export type SkillCategory = 'language' | 'safety' | 'code' | 'creative' | 'tools' | 'other';
export type SkillStatus = 'pending' | 'in_review' | 'approved' | 'rejected';

export const VALID_CATEGORIES: SkillCategory[] = ['language', 'safety', 'code', 'creative', 'tools', 'other'];
export const VALID_STATUSES: SkillStatus[] = ['pending', 'in_review', 'approved', 'rejected'];

export interface SkillReview {
  id: string;
  skill_id: string;
  user_id: string;
  rating: number;
  comment: string | null;
  created_at: string;
}

export interface SkillInstall {
  skill_id: string;
  user_id: string;
  installed_at: string;
}

export interface Curator {
  user_id: string;
  display_name: string;
  categories: string;
  skills_published: number;
  total_downloads: number;
  reviews_completed: number;
  is_og: boolean;
  curator_since: string;
}

export interface CreateSkillBody {
  name: string;
  description: string;
  author_name: string;
  category: SkillCategory;
  version?: string;
  mcp_config: object;
  icon_url?: string;
  screenshots?: string[];
  tags?: string[];
  price_tokens?: number;
}

export interface UpdateSkillBody {
  name?: string;
  description?: string;
  category?: SkillCategory;
  version?: string;
  mcp_config?: object;
  icon_url?: string;
  screenshots?: string[];
  tags?: string[];
  price_tokens?: number;
}

export interface CreateReviewBody {
  rating: number;
  comment?: string;
}
