/**
 * Elio API - Cloudflare Worker
 * Handles feedback collection, OG NFT verification, and Skill Marketplace for ElioChat app
 */

import { Env, corsHeaders, jsonResponse, errorResponse } from './types';
import {
  handleListSkills,
  handleGetSkill,
  handleCreateSkill,
  handleUpdateSkill,
  handleDeleteSkill,
  handleInstallSkill,
  handleGetInstalledSkills,
  handleCreateReview,
  handleGetReviews,
} from './skills';
import {
  handleGetPendingSkills,
  handleApproveSkill,
  handleRejectSkill,
  handleListCurators,
  handleGetCuratorStatus,
  handleApplyForCurator,
} from './curators';

interface FeedbackData {
  type: 'positive' | 'negative';
  ai_response: string;
  user_message?: string;
  conversation_id?: string;
  model_id?: string;
  comment?: string;
  timestamp: string;
  app_version?: string;
  locale?: string;
}

interface OGVerifyRequest {
  walletAddress: string;
  signature: string;
  message: string;
}

interface OGBenefits {
  og_badge: boolean;
  curator_instant: boolean;
  pro_lifetime: boolean;
  governance_multiplier: number;
  alpha_access: boolean;
  is_admin: boolean;
  nouns_holder: boolean;
}

// HamaDAO OG NFT contract on Ethereum Mainnet (Nouns Builder ERC-721)
const HAMADAO_CONTRACT = '0x4016eec42a764cb2d5e6bbdeb9ce69a473252e7b';
// Nouns DAO NFT contract on Ethereum Mainnet
const NOUNS_CONTRACT = '0x9c8ff314c9bc7f6e59a9d9225fb22946427edc03';

const ETH_RPC_URLS = [
  'https://eth.llamarpc.com',
  'https://cloudflare-eth.com',
];

// Admin wallets - private key holders get full admin privileges
const ADMIN_WALLETS: Set<string> = new Set([
  '0x46f3524af3c1f9f7480cf8f8611d95d72361bbfd', // hamapunk.eth (yukihamada alt)
]);

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(request.url);
    const path = url.pathname;
    const method = request.method;

    // Handle CORS preflight
    if (method === 'OPTIONS') {
      return new Response(null, { headers: corsHeaders });
    }

    // =========================================================================
    // Existing routes (feedback, health, knowledge base)
    // =========================================================================

    if (path === '/v1/feedback' && method === 'POST') {
      return handleFeedback(request, env);
    }

    if (path === '/v1/health' && method === 'GET') {
      return new Response(JSON.stringify({ status: 'ok', timestamp: new Date().toISOString() }), {
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    // Knowledge Base version check
    if (path === '/v1/kb/version' && method === 'GET') {
      return handleKBVersion(env);
    }

    // Knowledge Base content
    if (path === '/v1/kb/content' && method === 'GET') {
      return handleKBContent(env);
    }

    // =========================================================================
    // OG NFT verification routes
    // =========================================================================

    if (path === '/api/v1/og/verify' && method === 'POST') {
      return handleOGVerify(request, env);
    }

    const ogStatusMatch = path.match(/^\/api\/v1\/og\/status\/(.+)$/);
    if (ogStatusMatch && method === 'GET') {
      return handleOGStatus(ogStatusMatch[1], env);
    }

    // =========================================================================
    // Skill Marketplace routes
    // =========================================================================

    // --- Fixed-path skill routes (must come before /:id pattern) ---

    // GET /api/v1/skills/installed - user's installed skills
    if (path === '/api/v1/skills/installed' && method === 'GET') {
      return handleGetInstalledSkills(request, env);
    }

    // GET /api/v1/skills/pending - curator only
    if (path === '/api/v1/skills/pending' && method === 'GET') {
      return handleGetPendingSkills(request, env);
    }

    // GET /api/v1/skills - List skills
    if (path === '/api/v1/skills' && method === 'GET') {
      return handleListSkills(request, env);
    }

    // POST /api/v1/skills - Create skill
    if (path === '/api/v1/skills' && method === 'POST') {
      return handleCreateSkill(request, env);
    }

    // --- Skill action routes (with :id and action) ---
    const skillActionMatch = path.match(/^\/api\/v1\/skills\/([^/]+)\/(install|review|reviews|approve|reject)$/);
    if (skillActionMatch) {
      const skillId = skillActionMatch[1];
      const action = skillActionMatch[2];

      switch (action) {
        case 'install':
          if (method === 'POST') return handleInstallSkill(request, env, skillId);
          break;
        case 'review':
          if (method === 'POST') return handleCreateReview(request, env, skillId);
          break;
        case 'reviews':
          if (method === 'GET') return handleGetReviews(request, env, skillId);
          break;
        case 'approve':
          if (method === 'POST') return handleApproveSkill(request, env, skillId);
          break;
        case 'reject':
          if (method === 'POST') return handleRejectSkill(request, env, skillId);
          break;
      }
    }

    // --- Skill CRUD by ID ---
    const skillIdMatch = path.match(/^\/api\/v1\/skills\/([^/]+)$/);
    if (skillIdMatch) {
      const skillId = skillIdMatch[1];
      if (method === 'GET') return handleGetSkill(request, env, skillId);
      if (method === 'PUT') return handleUpdateSkill(request, env, skillId);
      if (method === 'DELETE') return handleDeleteSkill(request, env, skillId);
    }

    // --- Curator routes ---

    // GET /api/v1/curators
    if (path === '/api/v1/curators' && method === 'GET') {
      return handleListCurators(request, env);
    }

    // POST /api/v1/curators/apply
    if (path === '/api/v1/curators/apply' && method === 'POST') {
      return handleApplyForCurator(request, env);
    }

    // GET /api/v1/curators/:userId/status
    const curatorStatusMatch = path.match(/^\/api\/v1\/curators\/([^/]+)\/status$/);
    if (curatorStatusMatch && method === 'GET') {
      return handleGetCuratorStatus(request, env, curatorStatusMatch[1]);
    }

    // =========================================================================
    // 404 for unknown routes
    // =========================================================================
    return new Response(JSON.stringify({ error: 'Not Found' }), {
      status: 404,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  },
};

// =============================================================================
// Original handlers - Feedback
// =============================================================================

async function handleFeedback(request: Request, env: Env): Promise<Response> {
  try {
    const body: FeedbackData = await request.json();

    // Validate required fields
    if (!body.type || !['positive', 'negative'].includes(body.type)) {
      return new Response(JSON.stringify({ error: 'Invalid feedback type' }), {
        status: 400,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    if (!body.ai_response) {
      return new Response(JSON.stringify({ error: 'ai_response is required' }), {
        status: 400,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    if (!body.timestamp) {
      return new Response(JSON.stringify({ error: 'timestamp is required' }), {
        status: 400,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    // Generate unique ID
    const id = crypto.randomUUID();

    // Insert into D1 database
    await env.DB.prepare(`
      INSERT INTO feedback (
        id, type, ai_response, user_message, conversation_id,
        model_id, comment, timestamp, app_version, locale, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))
    `).bind(
      id,
      body.type,
      body.ai_response,
      body.user_message || null,
      body.conversation_id || null,
      body.model_id || null,
      body.comment || null,
      body.timestamp,
      body.app_version || null,
      body.locale || null
    ).run();

    return new Response(JSON.stringify({
      success: true,
      id,
      message: 'Feedback received. Thank you!'
    }), {
      status: 201,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });

  } catch (error) {
    console.error('Feedback error:', error);
    return new Response(JSON.stringify({
      error: 'Internal server error',
      message: error instanceof Error ? error.message : 'Unknown error'
    }), {
      status: 500,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  }
}

// =============================================================================
// Original handlers - Knowledge Base
// =============================================================================

async function handleKBVersion(env: Env): Promise<Response> {
  try {
    const result = await env.DB.prepare(
      'SELECT id, version, content_hash, created_at FROM knowledge_base_versions ORDER BY created_at DESC LIMIT 1'
    ).first();

    if (!result) {
      return new Response(JSON.stringify({
        version: '1.0.0',
        content_hash: 'bundled',
        message: 'No updates available, use bundled version'
      }), {
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    return new Response(JSON.stringify({
      version: result.version,
      content_hash: result.content_hash,
      updated_at: result.created_at,
    }), {
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  } catch (error) {
    console.error('KB version error:', error);
    return new Response(JSON.stringify({ error: 'Internal server error' }), {
      status: 500,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  }
}

async function handleKBContent(env: Env): Promise<Response> {
  try {
    const result = await env.DB.prepare(
      'SELECT data, version, content_hash, created_at FROM knowledge_base_versions ORDER BY created_at DESC LIMIT 1'
    ).first();

    if (!result) {
      return new Response(JSON.stringify({
        error: 'No knowledge base content available',
        message: 'Use the bundled version'
      }), {
        status: 404,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    return new Response(result.data as string, {
      headers: {
        ...corsHeaders,
        'Content-Type': 'application/json',
        'X-KB-Version': result.version as string,
        'X-KB-Hash': result.content_hash as string,
      },
    });
  } catch (error) {
    console.error('KB content error:', error);
    return new Response(JSON.stringify({ error: 'Internal server error' }), {
      status: 500,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  }
}

// ============================================================
// OG NFT Holder Verification Handlers
// ============================================================

/**
 * Verify Ethereum signature using EIP-191 personal_sign standard.
 * Recovers the signer address from the signature and message.
 *
 * EIP-191 prefix: "\x19Ethereum Signed Message:\n" + message.length + message
 * The signature is 65 bytes: r (32) + s (32) + v (1)
 */
async function verifyEthSignature(message: string, signature: string): Promise<string | null> {
  try {
    // Remove 0x prefix from signature
    const sigHex = signature.startsWith('0x') ? signature.slice(2) : signature;
    if (sigHex.length !== 130) {
      return null; // Signature must be 65 bytes (130 hex chars)
    }

    const r = sigHex.slice(0, 64);
    const s = sigHex.slice(64, 128);
    let v = parseInt(sigHex.slice(128, 130), 16);

    // Normalize v value (EIP-155 compatibility: 27/28 or 0/1)
    if (v >= 27) {
      v -= 27;
    }
    if (v !== 0 && v !== 1) {
      return null;
    }

    // EIP-191 message hash: keccak256("\x19Ethereum Signed Message:\n" + len + message)
    const prefix = `\x19Ethereum Signed Message:\n${message.length}`;
    const prefixedMessage = new TextEncoder().encode(prefix + message);
    const messageHash = await keccak256(prefixedMessage);

    // Recover public key from signature using secp256k1 ecrecover
    const publicKey = await ecrecover(messageHash, v, hexToBytes(r), hexToBytes(s));
    if (!publicKey) {
      return null;
    }

    // Derive Ethereum address from public key: keccak256(pubkey)[12:]
    const pubKeyHash = await keccak256(publicKey.slice(1)); // Skip 0x04 prefix
    const address = '0x' + bytesToHex(pubKeyHash.slice(12));

    return address.toLowerCase();
  } catch (error) {
    console.error('Signature verification error:', error);
    return null;
  }
}

/**
 * Minimal keccak256 implementation for Cloudflare Workers.
 * Based on the Keccak-f[1600] permutation (SHA-3 family).
 */
async function keccak256(data: Uint8Array): Promise<Uint8Array> {
  // Keccak-256 constants
  const RATE = 136; // bytes (1088 bits for keccak-256)
  const OUTPUT_LEN = 32;

  // Round constants for Keccak-f[1600]
  const RC = [
    0x0000000000000001n, 0x0000000000008082n, 0x800000000000808an, 0x8000000080008000n,
    0x000000000000808bn, 0x0000000080000001n, 0x8000000080008081n, 0x8000000000008009n,
    0x000000000000008an, 0x0000000000000088n, 0x0000000080008009n, 0x000000008000000an,
    0x000000008000808bn, 0x800000000000008bn, 0x8000000000008089n, 0x8000000000008003n,
    0x8000000000008002n, 0x8000000000000080n, 0x000000000000800an, 0x800000008000000an,
    0x8000000080008081n, 0x8000000000008080n, 0x0000000080000001n, 0x8000000080008008n,
  ];

  // Rotation offsets
  const ROTATIONS = [
    [0, 1, 62, 28, 27],
    [36, 44, 6, 55, 20],
    [3, 10, 43, 25, 39],
    [41, 45, 15, 21, 8],
    [18, 2, 61, 56, 14],
  ];

  // Initialize state: 5x5 matrix of 64-bit words
  const state: bigint[] = new Array(25).fill(0n);

  // Pad message: pad10*1 (multi-rate padding for keccak)
  const padded = keccakPad(data, RATE);

  // Absorb phase
  for (let offset = 0; offset < padded.length; offset += RATE) {
    for (let i = 0; i < RATE / 8; i++) {
      const lane = bytesToLane(padded, offset + i * 8);
      state[i] ^= lane;
    }
    keccakF1600(state, RC, ROTATIONS);
  }

  // Squeeze phase (single block for 256-bit output)
  const output = new Uint8Array(OUTPUT_LEN);
  for (let i = 0; i < OUTPUT_LEN / 8; i++) {
    laneToBytes(state[i], output, i * 8);
  }

  return output;
}

function keccakPad(data: Uint8Array, rate: number): Uint8Array {
  // Keccak padding: append 0x01, then zeros, then 0x80
  const blockSize = rate;
  const padLen = blockSize - (data.length % blockSize);
  const padded = new Uint8Array(data.length + padLen);
  padded.set(data);

  if (padLen === 1) {
    padded[data.length] = 0x81;
  } else {
    padded[data.length] = 0x01;
    padded[padded.length - 1] = 0x80;
  }

  return padded;
}

function bytesToLane(bytes: Uint8Array, offset: number): bigint {
  let lane = 0n;
  for (let i = 0; i < 8; i++) {
    lane |= BigInt(bytes[offset + i] || 0) << BigInt(i * 8);
  }
  return lane;
}

function laneToBytes(lane: bigint, output: Uint8Array, offset: number): void {
  for (let i = 0; i < 8; i++) {
    output[offset + i] = Number((lane >> BigInt(i * 8)) & 0xFFn);
  }
}

function keccakF1600(state: bigint[], RC: bigint[], ROTATIONS: number[][]): void {
  const mask64 = (1n << 64n) - 1n;

  for (let round = 0; round < 24; round++) {
    // Theta step
    const C: bigint[] = new Array(5);
    for (let x = 0; x < 5; x++) {
      C[x] = state[x] ^ state[x + 5] ^ state[x + 10] ^ state[x + 15] ^ state[x + 20];
    }
    const D: bigint[] = new Array(5);
    for (let x = 0; x < 5; x++) {
      D[x] = C[(x + 4) % 5] ^ rotl64(C[(x + 1) % 5], 1n, mask64);
    }
    for (let x = 0; x < 5; x++) {
      for (let y = 0; y < 5; y++) {
        state[x + y * 5] = (state[x + y * 5] ^ D[x]) & mask64;
      }
    }

    // Rho and Pi steps
    const B: bigint[] = new Array(25);
    for (let x = 0; x < 5; x++) {
      for (let y = 0; y < 5; y++) {
        const rot = BigInt(ROTATIONS[y][x]);
        B[y + ((2 * x + 3 * y) % 5) * 5] = rotl64(state[x + y * 5], rot, mask64);
      }
    }

    // Chi step
    for (let x = 0; x < 5; x++) {
      for (let y = 0; y < 5; y++) {
        state[x + y * 5] = (B[x + y * 5] ^ ((~B[((x + 1) % 5) + y * 5] & mask64) & B[((x + 2) % 5) + y * 5])) & mask64;
      }
    }

    // Iota step
    state[0] = (state[0] ^ RC[round]) & mask64;
  }
}

function rotl64(x: bigint, n: bigint, mask: bigint): bigint {
  return ((x << n) | (x >> (64n - n))) & mask;
}

/**
 * Secp256k1 ecrecover - recover public key from ECDSA signature.
 * This is a minimal implementation for Ethereum address recovery.
 */
async function ecrecover(
  msgHash: Uint8Array,
  v: number,
  r: Uint8Array,
  s: Uint8Array
): Promise<Uint8Array | null> {
  try {
    // secp256k1 curve parameters
    const P = 0xFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFEFFFFFC2Fn;
    const N = 0xFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFEBAAEDCE6AF48A03BBFD25E8CD0364141n;
    const Gx = 0x79BE667EF9DCBBAC55A06295CE870B07029BFCDB2DCE28D959F2815B16F81798n;
    const Gy = 0x483ADA7726A3C4655DA4FBFC0E1108A8FD17B448A68554199C47D08FFB10D4B8n;

    const rBig = bytesToBigInt(r);
    const sBig = bytesToBigInt(s);
    const z = bytesToBigInt(msgHash);

    if (rBig <= 0n || rBig >= N || sBig <= 0n || sBig >= N) {
      return null;
    }

    // Calculate the recovery point R
    const x = rBig;
    // y^2 = x^3 + 7 (mod P)
    const ySquared = (modPow(x, 3n, P) + 7n) % P;
    let y = modPow(ySquared, (P + 1n) / 4n, P);

    // Choose correct y based on v (parity)
    if ((y % 2n === 0n) !== (v === 0)) {
      y = P - y;
    }

    // R = (x, y)
    const rInv = modInverse(rBig, N);

    // Public key = r^-1 * (s * R - z * G)
    const sR = pointMul(x, y, sBig, P, N);
    const zG = pointMul(Gx, Gy, z, P, N);
    const negZG: [bigint, bigint] = [zG[0], P - zG[1]];
    const combined = pointAdd(sR[0], sR[1], negZG[0], negZG[1], P);
    const pubKey = pointMul(combined[0], combined[1], rInv, P, N);

    // Encode as uncompressed public key (0x04 + x + y)
    const result = new Uint8Array(65);
    result[0] = 0x04;
    const xBytes = bigIntToBytes(pubKey[0], 32);
    const yBytes = bigIntToBytes(pubKey[1], 32);
    result.set(xBytes, 1);
    result.set(yBytes, 33);

    return result;
  } catch (error) {
    console.error('ecrecover error:', error);
    return null;
  }
}

// Modular exponentiation: base^exp mod modulus
function modPow(base: bigint, exp: bigint, modulus: bigint): bigint {
  let result = 1n;
  base = ((base % modulus) + modulus) % modulus;
  while (exp > 0n) {
    if (exp & 1n) {
      result = (result * base) % modulus;
    }
    exp >>= 1n;
    base = (base * base) % modulus;
  }
  return result;
}

// Modular inverse using extended Euclidean algorithm
function modInverse(a: bigint, m: bigint): bigint {
  let [old_r, r] = [a, m];
  let [old_s, s] = [1n, 0n];
  while (r !== 0n) {
    const q = old_r / r;
    [old_r, r] = [r, old_r - q * r];
    [old_s, s] = [s, old_s - q * s];
  }
  return ((old_s % m) + m) % m;
}

// Elliptic curve point addition on secp256k1
function pointAdd(
  x1: bigint, y1: bigint,
  x2: bigint, y2: bigint,
  P: bigint
): [bigint, bigint] {
  if (x1 === 0n && y1 === 0n) return [x2, y2];
  if (x2 === 0n && y2 === 0n) return [x1, y1];

  let m: bigint;
  if (x1 === x2 && y1 === y2) {
    // Point doubling
    m = (3n * x1 * x1 * modInverse(2n * y1, P)) % P;
  } else if (x1 === x2) {
    // Point at infinity
    return [0n, 0n];
  } else {
    m = ((y2 - y1) * modInverse(((x2 - x1) % P + P) % P, P)) % P;
  }
  m = ((m % P) + P) % P;
  const x3 = ((m * m - x1 - x2) % P + P) % P;
  const y3 = ((m * (x1 - x3) - y1) % P + P) % P;
  return [x3, y3];
}

// Elliptic curve scalar multiplication (double-and-add)
function pointMul(
  x: bigint, y: bigint,
  k: bigint,
  P: bigint,
  _N: bigint
): [bigint, bigint] {
  let rx = 0n, ry = 0n; // Point at infinity
  let tx = x, ty = y;

  while (k > 0n) {
    if (k & 1n) {
      [rx, ry] = pointAdd(rx, ry, tx, ty, P);
    }
    [tx, ty] = pointAdd(tx, ty, tx, ty, P);
    k >>= 1n;
  }
  return [rx, ry];
}

// Utility: hex string to bytes
function hexToBytes(hex: string): Uint8Array {
  const h = hex.startsWith('0x') ? hex.slice(2) : hex;
  const bytes = new Uint8Array(h.length / 2);
  for (let i = 0; i < bytes.length; i++) {
    bytes[i] = parseInt(h.substr(i * 2, 2), 16);
  }
  return bytes;
}

// Utility: bytes to hex string
function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes).map(b => b.toString(16).padStart(2, '0')).join('');
}

// Utility: bytes to bigint (big-endian)
function bytesToBigInt(bytes: Uint8Array): bigint {
  let result = 0n;
  for (let i = 0; i < bytes.length; i++) {
    result = (result << 8n) | BigInt(bytes[i]);
  }
  return result;
}

// Utility: bigint to bytes (big-endian, padded)
function bigIntToBytes(n: bigint, length: number): Uint8Array {
  const bytes = new Uint8Array(length);
  for (let i = length - 1; i >= 0; i--) {
    bytes[i] = Number(n & 0xFFn);
    n >>= 8n;
  }
  return bytes;
}

/**
 * Check HamaDAO OG NFT balance for a wallet address.
 * Makes a raw JSON-RPC eth_call to the ERC-721 balanceOf function.
 */
async function checkNFTBalance(walletAddress: string, contractAddress: string = HAMADAO_CONTRACT): Promise<number> {
  // Encode balanceOf(address) call data
  // Function selector: keccak256("balanceOf(address)") = 0x70a08231
  const addressPadded = walletAddress.toLowerCase().replace('0x', '').padStart(64, '0');
  const callData = `0x70a08231${addressPadded}`;

  const rpcPayload = {
    jsonrpc: '2.0',
    method: 'eth_call',
    params: [
      {
        to: contractAddress,
        data: callData,
      },
      'latest',
    ],
    id: 1,
  };

  // Try multiple RPC endpoints for reliability
  for (const rpcUrl of ETH_RPC_URLS) {
    try {
      const response = await fetch(rpcUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(rpcPayload),
      });

      const result = await response.json() as { result?: string; error?: { message: string } };

      if (result.error) {
        console.error(`RPC error from ${rpcUrl}:`, result.error.message);
        continue;
      }

      if (result.result) {
        // Result is a hex-encoded uint256
        return parseInt(result.result, 16);
      }
    } catch (error) {
      console.error(`RPC fetch error from ${rpcUrl}:`, error);
      continue;
    }
  }

  throw new Error('All Ethereum RPC endpoints failed');
}

/**
 * Validate Ethereum address format.
 */
function isValidEthAddress(address: string): boolean {
  return /^0x[0-9a-fA-F]{40}$/.test(address);
}

/**
 * Get OG benefits object based on NFT holder status, admin status, and Nouns holding.
 */
function getOGBenefits(isOG: boolean, isAdmin: boolean, isNounsHolder: boolean): OGBenefits {
  if (!isOG && !isAdmin && !isNounsHolder) {
    return {
      og_badge: false,
      curator_instant: false,
      pro_lifetime: false,
      governance_multiplier: 1,
      alpha_access: false,
      is_admin: false,
      nouns_holder: false,
    };
  }

  return {
    og_badge: isOG || isAdmin,
    curator_instant: true,  // Skip curator qualification requirements
    pro_lifetime: true,     // Free Pro features forever
    governance_multiplier: isAdmin ? 5 : (isNounsHolder ? 3 : 2), // Admin 5x, Nouns 3x, OG 2x
    alpha_access: true,     // Early access to all new products
    is_admin: isAdmin,
    nouns_holder: isNounsHolder,
  };
}

/**
 * Format benefits as a human-readable list of strings.
 */
function getBenefitsList(benefits: OGBenefits): string[] {
  const list: string[] = [];
  if (benefits.is_admin) list.push('Platform Admin');
  if (benefits.nouns_holder) list.push('Nouns DAO Member ⌐◨-◨');
  if (benefits.og_badge) list.push('OG Badge');
  if (benefits.curator_instant) list.push('Instant Curator Status (skip qualification)');
  if (benefits.pro_lifetime) list.push('Lifetime Pro Features');
  if (benefits.governance_multiplier > 1) list.push(`${benefits.governance_multiplier}x Governance Voting Power`);
  if (benefits.alpha_access) list.push('Alpha Access to New Products');
  return list;
}

/**
 * POST /api/v1/og/verify
 * Verify wallet ownership via signature and check HamaDAO OG NFT balance.
 */
async function handleOGVerify(request: Request, env: Env): Promise<Response> {
  try {
    const body: OGVerifyRequest = await request.json();

    // Validate required fields
    if (!body.walletAddress || !body.signature || !body.message) {
      return new Response(JSON.stringify({
        error: 'Missing required fields: walletAddress, signature, message',
      }), {
        status: 400,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    if (!isValidEthAddress(body.walletAddress)) {
      return new Response(JSON.stringify({
        error: 'Invalid Ethereum address format',
      }), {
        status: 400,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    // Step 1: Verify the Ethereum signature (EIP-191 personal_sign)
    const recoveredAddress = await verifyEthSignature(body.message, body.signature);

    if (!recoveredAddress || recoveredAddress !== body.walletAddress.toLowerCase()) {
      return new Response(JSON.stringify({
        error: 'Signature verification failed. The signature does not match the provided wallet address.',
        isOG: false,
        nftCount: 0,
        benefits: [],
      }), {
        status: 401,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    // Step 2: Check NFT balances on-chain (HamaDAO + Nouns)
    const [hamadaoCount, nounsCount] = await Promise.all([
      checkNFTBalance(body.walletAddress, HAMADAO_CONTRACT),
      checkNFTBalance(body.walletAddress, NOUNS_CONTRACT),
    ]);
    const nftCount = hamadaoCount;
    const isOG = hamadaoCount > 0;
    const isAdmin = ADMIN_WALLETS.has(body.walletAddress.toLowerCase());
    const isNounsHolder = nounsCount > 0;
    const benefits = getOGBenefits(isOG, isAdmin, isNounsHolder);
    const benefitsList = getBenefitsList(benefits);

    // Step 3: Store/update OG status in D1 database
    const id = crypto.randomUUID();
    const walletLower = body.walletAddress.toLowerCase();

    await env.DB.prepare(`
      INSERT INTO og_holders (
        id, wallet_address, nft_count,
        og_badge, curator_instant, pro_lifetime,
        governance_multiplier, alpha_access,
        verified_at, last_checked_at, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, datetime('now'), datetime('now'), datetime('now'))
      ON CONFLICT(wallet_address) DO UPDATE SET
        nft_count = excluded.nft_count,
        og_badge = excluded.og_badge,
        curator_instant = excluded.curator_instant,
        pro_lifetime = excluded.pro_lifetime,
        governance_multiplier = excluded.governance_multiplier,
        alpha_access = excluded.alpha_access,
        last_checked_at = datetime('now')
    `).bind(
      id,
      walletLower,
      nftCount,
      benefits.og_badge ? 1 : 0,
      benefits.curator_instant ? 1 : 0,
      benefits.pro_lifetime ? 1 : 0,
      benefits.governance_multiplier,
      benefits.alpha_access ? 1 : 0
    ).run();

    console.log(`OG verify: wallet=${walletLower} isOG=${isOG} isAdmin=${isAdmin} nouns=${nounsCount} hamadao=${hamadaoCount}`);

    return new Response(JSON.stringify({
      isOG,
      isAdmin,
      isNounsHolder,
      nftCount,
      nounsCount,
      walletAddress: walletLower,
      benefits: benefitsList,
      benefitsDetail: benefits,
      verifiedAt: new Date().toISOString(),
    }), {
      status: 200,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });

  } catch (error) {
    console.error('OG verify error:', error);
    return new Response(JSON.stringify({
      error: 'Internal server error',
      message: error instanceof Error ? error.message : 'Unknown error',
    }), {
      status: 500,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  }
}

/**
 * GET /api/v1/og/status/:userId
 * Check OG status for a user by userId or wallet address.
 */
async function handleOGStatus(userId: string, env: Env): Promise<Response> {
  try {
    // Try to find by user_id first, then by wallet_address
    let result = await env.DB.prepare(
      'SELECT * FROM og_holders WHERE user_id = ? LIMIT 1'
    ).bind(userId).first();

    if (!result) {
      // Also try as a wallet address (supports lookup by wallet)
      const normalizedId = userId.toLowerCase();
      result = await env.DB.prepare(
        'SELECT * FROM og_holders WHERE wallet_address = ? LIMIT 1'
      ).bind(normalizedId).first();
    }

    if (!result) {
      return new Response(JSON.stringify({
        isOG: false,
        nftCount: 0,
        benefits: [],
        message: 'No OG verification record found for this user',
      }), {
        status: 200,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    const isOG = (result.nft_count as number) > 0;
    const walletAddr = (result.wallet_address as string || '').toLowerCase();
    const isAdmin = ADMIN_WALLETS.has(walletAddr);
    const benefits: OGBenefits = {
      og_badge: result.og_badge === 1,
      curator_instant: result.curator_instant === 1,
      pro_lifetime: result.pro_lifetime === 1,
      governance_multiplier: result.governance_multiplier as number,
      alpha_access: result.alpha_access === 1,
      is_admin: isAdmin,
      nouns_holder: false, // Re-check on next verify call
    };

    return new Response(JSON.stringify({
      isOG,
      nftCount: result.nft_count,
      walletAddress: result.wallet_address,
      userId: result.user_id,
      benefits: getBenefitsList(benefits),
      benefitsDetail: benefits,
      verifiedAt: result.verified_at,
      lastCheckedAt: result.last_checked_at,
    }), {
      status: 200,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });

  } catch (error) {
    console.error('OG status error:', error);
    return new Response(JSON.stringify({
      error: 'Internal server error',
      message: error instanceof Error ? error.message : 'Unknown error',
    }), {
      status: 500,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  }
}
