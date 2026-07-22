// Sales Intelligence Agent Dashboard — backend server (OAuth version)
// (scope-filter feature added)
//
// What this file does:
//   1. Loads OAuth Connected App credentials from .env
//   2. Sends the user through Salesforce's OAuth login flow
//   3. Once authenticated, exposes API endpoints that run SOQL queries
//      against the user's Salesforce session
//   4. Serves the static frontend from public/
//
// To run:
//   npm install
//   (make sure .env has the OAuth credentials)
//   npm start
//   open http://localhost:3000 in your browser

require('dotenv').config();
const express = require('express');
const session = require('express-session');
const jsforce = require('jsforce');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { AsyncLocalStorage } = require('async_hooks');

// ============================================================
// ADA server-side memory (cross-device, file-based)
// ============================================================
// One JSON file per logged-in user holds their recent conversation
// turns so ADA "remembers" across devices/browsers. Storage dir comes
// from ADA_MEMORY_DIR, defaulting under HOME (persistent on Azure App
// Service Linux: HOME=/home) or the app dir locally. Everything here is
// best-effort and NEVER throws — any failure degrades to the existing
// client-side localStorage behaviour.
const ADA_MEMORY_DIR = process.env.ADA_MEMORY_DIR
  || path.join(process.env.HOME || __dirname, 'data', 'ada-memory');
const ADA_MEMORY_MAX = 40; // most-recent turns retained on disk

try {
  fs.mkdirSync(ADA_MEMORY_DIR, { recursive: true });
} catch (e) {
  console.error('ADA memory dir init failed (continuing without it):', e.message);
}

// Derive a filesystem-safe key for a user from jarvisCurrentUser().
// Prefers a Salesforce-style id; falls back to a hash of email/name.
function adaUserKey(user) {
  try {
    if (!user) return null;
    const rawId = user.id || user.Id || null;
    if (rawId) return String(rawId).replace(/[^A-Za-z0-9_-]/g, '').slice(0, 64) || null;
    const seed = user.email || user.username || user.name || user.firstName || null;
    if (!seed) return null;
    return crypto.createHash('sha256').update(String(seed)).digest('hex').slice(0, 32);
  } catch (e) {
    return null;
  }
}

// Path to a user's memory file (null if no usable key).
function adaMemoryPath(userKey) {
  if (!userKey) return null;
  return path.join(ADA_MEMORY_DIR, userKey + '.json');
}

// Load a user's stored memory -> array of {role, content}. [] on any error.
function loadUserMemory(userKey) {
  try {
    const fp = adaMemoryPath(userKey);
    if (!fp || !fs.existsSync(fp)) return [];
    const raw = fs.readFileSync(fp, 'utf8');
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter(e => e && (e.role === 'user' || e.role === 'assistant') && e.content != null)
      .map(e => {
        const out = { role: e.role, content: String(e.content).slice(0, 1500) };
        // Backward-compatible: keep a stored date stamp if present; entries
        // lacking a date still load and work (out.date simply stays undefined).
        if (e.date) out.date = String(e.date).slice(0, 10);
        return out;
      })
      .slice(-ADA_MEMORY_MAX);
  } catch (e) {
    return [];
  }
}

// Persist a user's memory, capped to the most recent ADA_MEMORY_MAX turns.
// Never throws.
function saveUserMemory(userKey, arr) {
  try {
    const fp = adaMemoryPath(userKey);
    if (!fp || !Array.isArray(arr)) return;
    const clean = arr
      .filter(e => e && (e.role === 'user' || e.role === 'assistant') && e.content != null)
      .map(e => {
        const out = { role: e.role, content: String(e.content).slice(0, 1500) };
        if (e.date) out.date = String(e.date).slice(0, 10);
        return out;
      })
      .slice(-ADA_MEMORY_MAX);
    fs.writeFileSync(fp, JSON.stringify(clean), 'utf8');
  } catch (e) {
    console.error('ADA saveUserMemory failed:', e.message);
  }
}

// ============================================================
// ADA MULTI-CONVERSATION STORAGE ("Recents")
// ------------------------------------------------------------
// Upgrades the per-user memory from a single flat array of turns to MANY
// saved conversations. The on-disk shape becomes:
//   { conversations: [ { id, title, createdAt, updatedAt, messages: [ {role, content, date} ] } ] }
// All helpers are best-effort and NEVER throw. Backward compatible: an old
// flat-array file (or an old { history:[...] } shape) is migrated on load
// into ONE conversation so no history is ever lost.
const ADA_MAX_CONVERSATIONS = 50;   // keep the most-recent N conversations
const ADA_MAX_MESSAGES = 100;       // cap messages retained per conversation
const ADA_CONTEXT_TURNS = 12;       // recent messages fed to the model as context

// Short unique id (UUID when available, else timestamp+random). Never throws.
function adaNewId() {
  try {
    if (crypto.randomUUID) return crypto.randomUUID();
  } catch (e) { /* fall through */ }
  return Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10);
}

// Derive a conversation title from its first user message (~40 chars).
function adaDeriveTitle(messages, fallback) {
  try {
    const first = (messages || []).find(m => m && m.role === 'user' && m.content);
    if (first && first.content) {
      let t = String(first.content).trim().replace(/\s+/g, ' ');
      if (t.length > 40) t = t.slice(0, 40).trim() + '…';
      if (t) return t;
    }
  } catch (e) { /* ignore */ }
  return fallback || 'New chat';
}

// Generate a concise LLM-summary chat title from the first user message.
// Reuses the same OpenAI model + reasoning-effort logic as /api/jarvis-chat.
// Returns a clean Title-Case string, or null on any error/empty/no-key so the
// caller can fall back to adaDeriveTitle. NEVER throws; adds no latency to the
// caller because it is awaited only after the main reply is produced.
async function adaGenerateTitle(firstMessage) {
  try {
    const key = process.env.OPENAI_API_KEY;
    if (!key) return null;
    const first = firstMessage != null ? String(firstMessage).trim() : '';
    if (!first) return null;

    const jarvisModel = (process.env.OPENAI_MODEL || 'gpt-4o-mini').trim();
    const reasoningEffort = /^gpt-5/i.test(jarvisModel) ? 'minimal'
                          : /^o\d/i.test(jarvisModel) ? 'low'
                          : null;

    const reqBody = {
      model: jarvisModel,
      messages: [
        { role: 'system', content: "You generate a very short chat title. Output ONLY a 3-6 word title in Title Case that summarizes the user's request. No quotes, no trailing punctuation, no preamble." },
        { role: 'user', content: first.slice(0, 300) }
      ],
      // Omit temperature (GPT-5 only allows default). Titles are tiny.
      max_completion_tokens: 16
    };
    if (reasoningEffort) reqBody.reasoning_effort = reasoningEffort;

    const r = await fetch('https://api.openai.com/v1/chat/completions', {
      method: 'POST',
      headers: { 'Authorization': 'Bearer ' + key, 'Content-Type': 'application/json' },
      body: JSON.stringify(reqBody)
    });
    if (!r.ok) return null;
    const data = await r.json();
    let title = data && data.choices && data.choices[0] && data.choices[0].message
      ? data.choices[0].message.content
      : '';
    if (!title) return null;

    // Sanitize: trim, strip surrounding quotes/backticks, collapse whitespace,
    // remove a trailing period, cap to ~48 chars.
    title = String(title).trim();
    title = title.replace(/^["'`\s]+|["'`\s]+$/g, '');
    title = title.replace(/\s+/g, ' ').trim();
    title = title.replace(/\.+$/, '').trim();
    if (title.length > 48) title = title.slice(0, 48).trim();
    return title || null;
  } catch (e) {
    return null;
  }
}

// Sanitize a message list -> [{role, content, date?}], capped to the most
// recent ADA_MAX_MESSAGES. Never throws.
function adaCleanMessages(arr) {
  if (!Array.isArray(arr)) return [];
  return arr
    .filter(e => e && (e.role === 'user' || e.role === 'assistant') && e.content != null)
    .map(e => {
      const out = { role: e.role, content: String(e.content).slice(0, 1500) };
      if (e.date) out.date = String(e.date).slice(0, 10);
      return out;
    })
    .slice(-ADA_MAX_MESSAGES);
}

// Normalize / migrate any stored shape into the canonical conversations object.
// Handles: new shape, OLD flat array of turns, and OLD { history:[...] }.
// Never throws — returns { conversations: [] } on any problem.
function adaNormalizeStore(parsed) {
  const out = { conversations: [] };
  try {
    if (!parsed) return out;

    // Already the new shape.
    if (parsed && typeof parsed === 'object' && Array.isArray(parsed.conversations)) {
      out.conversations = parsed.conversations
        .filter(c => c && typeof c === 'object')
        .map(c => {
          const messages = adaCleanMessages(c.messages);
          return {
            id: (c.id && String(c.id)) || adaNewId(),
            title: (c.title && String(c.title).slice(0, 80)) || adaDeriveTitle(messages, 'New chat'),
            createdAt: c.createdAt || c.updatedAt || new Date().toISOString(),
            updatedAt: c.updatedAt || c.createdAt || new Date().toISOString(),
            messages
          };
        })
        .slice(-ADA_MAX_CONVERSATIONS);
      return out;
    }

    // OLD flat-array (the previous loadUserMemory format) OR { history:[...] }.
    let legacyTurns = null;
    if (Array.isArray(parsed)) legacyTurns = parsed;
    else if (parsed && Array.isArray(parsed.history)) legacyTurns = parsed.history;

    if (legacyTurns) {
      const messages = adaCleanMessages(legacyTurns);
      if (messages.length) {
        const now = new Date().toISOString();
        out.conversations = [{
          id: adaNewId(),
          title: adaDeriveTitle(messages, 'Earlier conversation'),
          createdAt: now,
          updatedAt: now,
          messages
        }];
      }
    }
  } catch (e) { /* never throw */ }
  return out;
}

// Load a user's conversations object (migrating old shapes). Never throws.
function loadConversations(userKey) {
  try {
    const fp = adaMemoryPath(userKey);
    if (!fp || !fs.existsSync(fp)) return { conversations: [] };
    const raw = fs.readFileSync(fp, 'utf8');
    let parsed;
    try { parsed = JSON.parse(raw); } catch (pe) { return { conversations: [] }; }
    return adaNormalizeStore(parsed);
  } catch (e) {
    return { conversations: [] };
  }
}

// Persist a user's conversations object (capped). Never throws.
function saveConversations(userKey, obj) {
  try {
    const fp = adaMemoryPath(userKey);
    if (!fp) return;
    const conversations = (obj && Array.isArray(obj.conversations) ? obj.conversations : [])
      .map(c => ({
        id: (c.id && String(c.id)) || adaNewId(),
        title: (c.title && String(c.title).slice(0, 80)) || 'New chat',
        createdAt: c.createdAt || new Date().toISOString(),
        updatedAt: c.updatedAt || new Date().toISOString(),
        messages: adaCleanMessages(c.messages)
      }))
      // newest-updated last in file is fine; cap to most recent N by updatedAt.
      .sort((a, b) => String(a.updatedAt).localeCompare(String(b.updatedAt)))
      .slice(-ADA_MAX_CONVERSATIONS);
    fs.writeFileSync(fp, JSON.stringify({ conversations }), 'utf8');
  } catch (e) {
    console.error('ADA saveConversations failed:', e.message);
  }
}

// Fetch one conversation by id (or null). Never throws.
function getConversation(userKey, id) {
  try {
    if (!id) return null;
    const store = loadConversations(userKey);
    return store.conversations.find(c => c.id === String(id)) || null;
  } catch (e) {
    return null;
  }
}

// Append a user msg + assistant reply to a conversation, creating it if the
// id is missing/unknown. Sets the title from the first user msg, bumps
// updatedAt. Returns { id, title } (or null on failure). Never throws.
function appendTurn(userKey, id, userMsg, assistantMsg, dateIso, titleOverride) {
  try {
    if (!userKey) return null;
    const store = loadConversations(userKey);
    const now = new Date().toISOString();
    let conv = id ? store.conversations.find(c => c.id === String(id)) : null;
    const isNew = !conv;
    if (!conv) {
      // For a brand-new conversation, prefer an LLM-summary title override when
      // one was supplied; otherwise leave the default for the derive step below.
      const ovr = (typeof titleOverride === 'string' && titleOverride.trim())
        ? titleOverride.trim().slice(0, 80)
        : '';
      conv = { id: adaNewId(), title: ovr || 'New chat', createdAt: now, updatedAt: now, messages: [] };
      store.conversations.push(conv);
    }
    const stamp = dateIso ? String(dateIso).slice(0, 10) : undefined;
    if (userMsg != null) {
      const m = { role: 'user', content: String(userMsg).slice(0, 1500) };
      if (stamp) m.date = stamp;
      conv.messages.push(m);
    }
    if (assistantMsg != null) {
      const m = { role: 'assistant', content: String(assistantMsg).slice(0, 1500) };
      if (stamp) m.date = stamp;
      conv.messages.push(m);
    }
    conv.messages = adaCleanMessages(conv.messages);
    // (Re)derive title from the first user message if still default.
    if (!conv.title || conv.title === 'New chat') {
      conv.title = adaDeriveTitle(conv.messages, 'New chat');
    }
    conv.updatedAt = now;
    saveConversations(userKey, store);
    return { id: conv.id, title: conv.title };
  } catch (e) {
    console.error('ADA appendTurn failed:', e.message);
    return null;
  }
}

// Remove a conversation by id. Returns true if removed. Never throws.
function deleteConversation(userKey, id) {
  try {
    if (!userKey || !id) return false;
    const store = loadConversations(userKey);
    const before = store.conversations.length;
    store.conversations = store.conversations.filter(c => c.id !== String(id));
    if (store.conversations.length === before) return false;
    saveConversations(userKey, store);
    return true;
  } catch (e) {
    return false;
  }
}

// List conversations newest-first: [{id, title, updatedAt, messageCount}].
function listConversations(userKey) {
  try {
    const store = loadConversations(userKey);
    return store.conversations
      .map(c => ({
        id: c.id,
        title: c.title || 'New chat',
        updatedAt: c.updatedAt || c.createdAt || '',
        messageCount: Array.isArray(c.messages) ? c.messages.length : 0
      }))
      .sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)));
  } catch (e) {
    return [];
  }
}

// ADA date helpers — single robust source of "today" + relative-date strings
// so the model never has to do date math (root cause of stale "yesterday").
// All functions are defensive: bad/missing input yields null/'' (never throws).
function adaTodayMidnight() {
  // Anchor "today" to America/New_York so it matches the persona's todayStr.
  try {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit'
    }).formatToParts(new Date());
    const y = Number(parts.find(p => p.type === 'year').value);
    const m = Number(parts.find(p => p.type === 'month').value);
    const d = Number(parts.find(p => p.type === 'day').value);
    return new Date(y, m - 1, d);
  } catch (e) {
    const t = new Date(); t.setHours(0, 0, 0, 0); return t;
  }
}
// Today's date as 'YYYY-MM-DD' (NY-anchored). Used to date-stamp memory turns.
function adaTodayIsoNY() {
  try {
    const t = adaTodayMidnight();
    const y = t.getFullYear();
    const m = String(t.getMonth() + 1).padStart(2, '0');
    const d = String(t.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  } catch (e) { return ''; }
}
// Integer day offset of a CloseDate from today: negative=past, 0=today, positive=future.
// Returns null on missing/invalid input.
function adaDaysFromToday(closeDateStr, todayBasis) {
  try {
    if (!closeDateStr) return null;
    const s = String(closeDateStr).slice(0, 10);
    const [y, m, d] = s.split('-').map(Number);
    if (!y || !m || !d) return null;
    const cd = new Date(y, m - 1, d);
    if (isNaN(cd.getTime())) return null;
    const base = (todayBasis instanceof Date && !isNaN(todayBasis.getTime())) ? todayBasis : adaTodayMidnight();
    return Math.round((cd - base) / 86400000);
  } catch (e) { return null; }
}
// Human relative-date string: 'today', 'yesterday', 'tomorrow', 'N days ago', 'in N days'.
// Returns '' when the day offset can't be computed.
function adaCloseRelative(closeDateStr, todayBasis) {
  const days = adaDaysFromToday(closeDateStr, todayBasis);
  if (days === null) return '';
  if (days === 0) return 'today';
  if (days === -1) return 'yesterday';
  if (days === 1) return 'tomorrow';
  if (days < 0) return `${Math.abs(days)} days ago`;
  return `in ${days} days`;
}
// Attach server-computed daysFromToday + closeRelative to a deal object (additive).
// Robust to missing CloseDate: omits daysFromToday and sets closeRelative to ''.
function adaWithRelativeClose(deal, closeDateStr, todayBasis) {
  try {
    const days = adaDaysFromToday(closeDateStr, todayBasis);
    if (days !== null) deal.daysFromToday = days;
    deal.closeRelative = adaCloseRelative(closeDateStr, todayBasis);
  } catch (e) { /* never throw; leave deal unmodified */ }
  return deal;
}

// --- Executive-title detection (single source of truth) --------------------
// Whether a contact TITLE reads as executive / decision-maker level. Uses
// word-boundary matching (so 'vp' can't hit inside a larger word) and an
// exclude-list so operational "... Owner" roles (e.g. "IT Product Owner",
// "Process Owner") are NOT counted as executive just because they contain
// the word "owner". This is a HEURISTIC on the title string only.
const ADA_EXEC_TITLES = [
  'ceo', 'cfo', 'cio', 'cto', 'coo', 'cmo', 'cro', 'cco', 'cdo', 'chro',
  'chief', 'president', 'vice president', 'vp', 'evp', 'svp',
  'founder', 'co-founder', 'owner', 'proprietor', 'partner', 'principal',
  'managing director', 'director', 'head of', 'general manager'
];
// "<x> owner" roles that are operational, not executive ownership.
const ADA_OWNER_EXCLUDE = [
  'product owner', 'process owner', 'program owner', 'project owner',
  'scrum owner', 'story owner', 'account owner', 'data owner',
  'system owner', 'service owner', 'risk owner'
];
function adaTitleIsExec(title) {
  try {
    if (!title) return false;
    const lt = String(title).toLowerCase();
    const ownerExcluded = ADA_OWNER_EXCLUDE.some(x => lt.includes(x));
    for (const k of ADA_EXEC_TITLES) {
      const esc = k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const re = new RegExp('(^|[^a-z])' + esc + '([^a-z]|$)');
      if (re.test(lt)) {
        if (k === 'owner' && ownerExcluded) continue; // "product owner" etc. ≠ exec
        return true;
      }
    }
    return false;
  } catch (e) { return false; }
}
// Build a clean contacts array from OpportunityContactRoles records: name,
// title, role, isPrimary, and the exec heuristic. Never throws.
function adaContactsFromRoles(crs) {
  try {
    if (!Array.isArray(crs)) return [];
    return crs.map(cr => {
      const title = (cr && cr.Contact && cr.Contact.Title) || null;
      return {
        name: (cr && cr.Contact && cr.Contact.Name) || null,
        title,
        role: (cr && cr.Role) || null,
        isPrimary: !!(cr && cr.IsPrimary),
        isExec: adaTitleIsExec(title)
      };
    });
  } catch (e) { return []; }
}

const app = express();
const PORT = process.env.PORT || 3000;

// When deployed behind Azure App Service (or any reverse proxy
// that terminates HTTPS), trust the first proxy hop so req.protocol
// and req.secure correctly reflect the original client's HTTPS
// request. Without this, the OAuth callback redirect can downgrade
// to HTTP. Safe no-op for localhost (no proxy in front).
app.set('trust proxy', 1);

// ============================================================
// Per-user sessions
// ============================================================
// Each browser gets its own server-side session (cookie-backed). This
// is what lets every visitor sign in with their OWN Salesforce account
// and get their own identity + ADA chat memory — no global connection.
//
// sameSite:'lax' is REQUIRED so the session cookie survives the
// Salesforce OAuth redirect back to /oauth/callback (a top-level GET
// navigation from a different origin). secure is on only in production
// (Azure terminates TLS at the proxy; trust proxy above lets Express
// know the original request was HTTPS). Set SESSION_SECRET in Azure.
app.use(session({
  secret: process.env.SESSION_SECRET
    || 'b7Qe2pY9vK4mZ1xR8sW6tH3nL0cF5gJ7dA2uP9oI4eX1qB6yT8rM3kS5wV0zN7h',
  resave: false,
  saveUninitialized: false,
  cookie: {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    maxAge: 1000 * 60 * 60 * 12, // 12h
  },
}));

// ============================================================
// Per-request Salesforce connection (AsyncLocalStorage)
// ============================================================
// The whole API + every ADA tool calls getConn()/soql(). Rather than
// thread `req` through hundreds of call sites, we stash the current
// request's jsforce Connection in an AsyncLocalStorage and have
// getConn() read from it. A middleware (added below, after this and
// before the routes) runs each request inside connStore.run(conn,...),
// so two users hitting the server concurrently never share a connection.
const connStore = new AsyncLocalStorage();

// In-memory cache of live jsforce Connections keyed by sessionID. This
// avoids rebuilding (and re-fetching userInfo) on every request and lets
// jsforce keep a refreshed access token in memory across requests.
const sessionConns = new Map();

// Build (or reuse) the jsforce Connection for a session from its stored
// auth state. Returns null if the session isn't authenticated. Building
// is wrapped by the caller in try/catch — never let this break a request.
function getOrBuildSessionConn(req) {
  if (!req.session || !req.session.sf) return null;
  const sid = req.sessionID;
  const cached = sessionConns.get(sid);
  if (cached) return cached;

  const sf = req.session.sf;
  const conn = new jsforce.Connection({
    instanceUrl: sf.instanceUrl,
    accessToken: sf.accessToken,
    refreshToken: sf.refreshToken, // enables auto-refresh via oauth2
    oauth2,
  });
  // Carry the captured identity so jarvisCurrentUser/api/status can read it.
  conn.userInfo = {
    id: sf.userId || null,
    username: sf.username || null,
    displayName: sf.displayName || null,
  };
  sessionConns.set(sid, conn);
  return conn;
}

// ============================================================
// PKCE helpers
// ============================================================
// PKCE = Proof Key for Code Exchange. Salesforce's modern
// Connected Apps require this OAuth extension. We generate a
// random "verifier" before sending the user to Salesforce, send
// a hashed "challenge" along with the auth request, then send
// the verifier when exchanging the code for a token.

function generateCodeVerifier() {
  // 32 bytes of random data, base64url-encoded
  return crypto.randomBytes(32).toString('base64url');
}

function generateCodeChallenge(verifier) {
  // SHA-256 hash of the verifier, base64url-encoded
  return crypto.createHash('sha256').update(verifier).digest('base64url');
}

// The PKCE verifier is now stored per-session (req.session.verifier)
// between /login and /oauth/callback — see those routes below.

// ============================================================
// OAuth setup
// ============================================================
// jsforce's OAuth2 helper wraps Salesforce's Connected App flow.
// Credentials come from the .env file (gitignored).

const oauth2 = new jsforce.OAuth2({
  clientId: process.env.SF_CLIENT_ID,
  clientSecret: process.env.SF_CLIENT_SECRET,
  loginUrl: process.env.SF_INSTANCE_URL,
  redirectUri: process.env.SF_CALLBACK_URL
});

// ============================================================
// Auth helpers
// ============================================================

// Per-request connection middleware. If the session is authenticated,
// build/reuse its jsforce Connection and run the rest of the request
// inside connStore.run() so getConn() resolves to THIS user's
// connection. Unauthenticated requests just continue (getConn() => null).
// Never throws: a failure to build a connection is treated as
// unauthenticated.
app.use((req, res, next) => {
  let conn = null;
  try {
    conn = getOrBuildSessionConn(req);
  } catch (e) {
    console.error('per-request connection build failed (treating as unauth):', e.message);
    conn = null;
  }
  if (conn) {
    return connStore.run(conn, () => next());
  }
  return next();
});

// Middleware: redirect to login if not authenticated for this session.
function requireAuth(req, res, next) {
  const authed = !!(req.session && req.session.sf) || !!getConn();
  if (!authed) {
    // For API calls, return 401; for HTML, redirect to login
    if (req.path.startsWith('/api/')) {
      return res.status(401).json({ error: 'Not authenticated', login: '/login' });
    }
    return res.redirect('/login');
  }
  next();
}

// Helper: get the current request's Salesforce connection (per-user).
// Resolves from AsyncLocalStorage populated by the middleware above.
function getConn() {
  return connStore.getStore() || null;
}

// Helper: run a SOQL query using the active connection
async function soql(query) {
  const result = await getConn().query(query);
  return result.records;
}

// ============================================================
// Scope filter helpers (All / by GM / by Sales Manager)
// ============================================================
//
// The dashboard supports scoping every Opportunity-driven metric to a
// single GM's org or a single Sales Manager's downline. The frontend
// passes ?scope=<userId> on each /api/* data request; we resolve that
// to the full set of OwnerIds (the selected user plus their entire
// active reporting subtree) and splice an "AND OwnerId IN (...)" clause
// into each Opportunity query.

// Profiles to exclude when listing GMs / managers (community / partner
// portal users that share the role naming but aren't real leaders).
const SCOPE_EXCLUDED_PROFILES = [
  'Advantive Customer Community Login User',
  'Advantive Customer Community Login Admin',
  'Advantive Partner Community User',
  'Advantive Partner Community Login User',
  'Advantive Customer Community Plus Login User',
];

// Hard cap on the number of OwnerIds collected for a single subtree, so
// a pathological org chart can't blow up the SOQL IN-list.
const SUBTREE_CAP = 2500;

// Build the dropdown options: the 3 GMs (by UserRole) and the list of
// Sales Managers (RVPs / Sales Managers / Sales Leaders).
async function getScopeOptions() {
  const excluded = SCOPE_EXCLUDED_PROFILES.map(p => `'${soqlEscape(p)}'`).join(',');

  const gmRecords = await soql(`
    SELECT Id, Name, UserRole.Name
    FROM User
    WHERE IsActive = true
      AND UserRole.Name LIKE 'General Manager%'
      AND Profile.Name NOT IN (${excluded})
    ORDER BY UserRole.Name
  `);

  const leaderRecords = await soql(`
    SELECT Id, Name, UserRole.Name
    FROM User
    WHERE IsActive = true
      AND Profile.Name IN ('Sales','Sales Leadership')
      AND (UserRole.Name LIKE 'RVP%' OR UserRole.Name LIKE 'Sales Leader%')
    ORDER BY Name
  `);

  const managerRecords = await soql(`
    SELECT Id, Name, UserRole.Name
    FROM User
    WHERE IsActive = true
      AND Profile.Name IN ('Sales','Sales Leadership')
      AND UserRole.Name LIKE '%Sales Manager%'
    ORDER BY Name
  `);

  const mapUser = r => ({
    id: r.Id,
    name: r.Name,
    role: (r.UserRole && r.UserRole.Name) || null,
  });

  return {
    gms: gmRecords.map(mapUser),
    leaders: leaderRecords.map(mapUser),
    managers: managerRecords.map(mapUser),
  };
}

// Resolve a root user's full active downline by walking User.ManagerId
// breadth-first. Salesforce forbids a same-object semi-join
// (Id IN (SELECT ManagerId FROM User ...)), so we do the BFS in code,
// chunking the IN-lists to stay within SOQL limits.
async function fetchSubtreeOwnerIds(rootId) {
  const collected = new Set([rootId]);
  let frontier = [rootId];
  let truncated = false;
  const MAX_LEVELS = 5;
  const CHUNK = 300;

  for (let level = 0; level < MAX_LEVELS && frontier.length > 0; level++) {
    const nextFrontier = [];
    // Query direct reports of the current frontier in chunks of <=300 ids
    for (let i = 0; i < frontier.length; i += CHUNK) {
      const chunk = frontier.slice(i, i + CHUNK);
      const inList = chunk.map(id => `'${soqlEscape(id)}'`).join(',');
      const reports = await soql(`
        SELECT Id
        FROM User
        WHERE IsActive = true
          AND ManagerId IN (${inList})
      `);
      for (const r of reports) {
        if (!collected.has(r.Id)) {
          if (collected.size >= SUBTREE_CAP) {
            truncated = true;
            break;
          }
          collected.add(r.Id);
          nextFrontier.push(r.Id);
        }
      }
      if (truncated) break;
    }
    if (truncated) break;
    frontier = nextFrontier;
  }

  return { ownerIds: Array.from(collected), truncated };
}

// Read ?scope from the request and resolve it to an owner-id set.
// Missing or 'all' means org-wide (no filter).
async function resolveScope(req) {
  const scope = req.query.scope;
  if (!scope || scope === 'all') {
    return { ownerIds: null, truncated: false };
  }
  return await fetchSubtreeOwnerIds(scope);
}

// Build the " AND OwnerId IN (...)" fragment (empty string when org-wide).
function scopeFilter(scope) {
  if (!scope || !scope.ownerIds) return '';
  return ` AND OwnerId IN (${scope.ownerIds.map(id => "'" + id + "'").join(',')})`;
}

// For child objects that carry an OpportunityId (e.g. OpportunityFieldHistory),
// scope via a semi-join on the owning Opportunity's OwnerId.
function scopeFilterViaOpp(scope) {
  if (!scope || !scope.ownerIds) return '';
  return ` AND OpportunityId IN (SELECT Id FROM Opportunity WHERE OwnerId IN (${scope.ownerIds.map(id => "'" + id + "'").join(',')}))`;
}

// Optional calendar-quarter CloseDate window. When both qstart and qend are
// present and valid YYYY-MM-DD, endpoints scope to that explicit range instead
// of their default rolling/relative CloseDate window. Absent/invalid => inactive.
function quarterWindow(req) {
  const s = req.query && req.query.qstart, e = req.query && req.query.qend;
  const ok = v => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v);
  if (ok(s) && ok(e)) return { active: true, start: s, end: e };
  return { active: false };
}

// ============================================================
// OAuth routes
// ============================================================

// Kick off OAuth with PKCE: generate verifier+challenge, send the
// user to Salesforce to log in.
app.get('/login', (req, res) => {
  // Generate fresh PKCE pair for this login attempt, stored per-session.
  req.session.verifier = generateCodeVerifier();
  const challenge = generateCodeChallenge(req.session.verifier);

  const authUrl = oauth2.getAuthorizationUrl({
    scope: 'api refresh_token',
    code_challenge: challenge,
    code_challenge_method: 'S256'
  });
  res.redirect(authUrl);
});

// Salesforce redirects here after the user logs in. Exchange the
// code (plus the PKCE verifier) for an access token. We make the
// token request manually because some jsforce versions don't pass
// the code_verifier through automatically.
app.get('/oauth/callback', async (req, res) => {
  try {
    if (req.query.error) {
      console.error('OAuth error from Salesforce:', req.query.error_description);
      return res.status(400).send(`OAuth failed: ${req.query.error_description}`);
    }

    const verifier = req.session && req.session.verifier;
    if (!verifier) {
      return res.status(400).send('OAuth state lost — please <a href="/login">log in again</a>.');
    }

    // Manual token exchange — guarantees code_verifier is sent
    const tokenResponse = await fetch(process.env.SF_TOKEN_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'authorization_code',
        client_id: process.env.SF_CLIENT_ID,
        client_secret: process.env.SF_CLIENT_SECRET,
        redirect_uri: process.env.SF_CALLBACK_URL,
        code: req.query.code,
        code_verifier: verifier
      })
    });

    const tokens = await tokenResponse.json();

    if (!tokenResponse.ok || tokens.error) {
      console.error('Token exchange failed:', tokens);
      return res.status(500).send(`Token exchange failed: ${tokens.error_description || JSON.stringify(tokens)}`);
    }

    // Clear the verifier (one-time use)
    delete req.session.verifier;

    // Build a jsforce connection from the tokens
    const conn = new jsforce.Connection({
      instanceUrl: tokens.instance_url,
      accessToken: tokens.access_token,
      refreshToken: tokens.refresh_token,
      oauth2
    });

    // Fetch user identity to confirm the login worked and capture who
    // this session belongs to (id + username + display name).
    const identity = await conn.identity();
    conn.userInfo = {
      id: identity.user_id || identity.id || null,
      username: identity.username || null,
      displayName: identity.display_name || identity.username || null,
    };

    // Store the auth state IN THE SESSION — no global. The per-request
    // middleware rebuilds a Connection from this on each request (and the
    // sessionConns cache holds the live one with its in-memory token).
    req.session.sf = {
      accessToken: tokens.access_token,
      instanceUrl: tokens.instance_url,
      refreshToken: tokens.refresh_token || null,
      userId: conn.userInfo.id,
      username: conn.userInfo.username,
      displayName: conn.userInfo.displayName,
    };
    // Seed the live-connection cache so the first post-login request reuses it.
    sessionConns.set(req.sessionID, conn);

    console.log('Connected to Salesforce as', conn.userInfo.username, '(session', req.sessionID + ')');
    console.log('Instance URL:', tokens.instance_url);

    // Persist the session before redirecting so the cookie/state is saved.
    req.session.save(() => res.redirect('/'));
  } catch (err) {
    console.error('OAuth callback error:', err.message);
    res.status(500).send(`OAuth callback failed: ${err.message}`);
  }
});

// Log out: clear this session's connection + destroy the session.
app.get('/logout', (req, res) => {
  const sid = req.sessionID;
  if (sid) sessionConns.delete(sid);
  const finish = () => res.send('Logged out. <a href="/login">Log in again</a>.');
  if (req.session) {
    req.session.destroy(() => finish());
  } else {
    finish();
  }
});

// Health check (does not require auth — useful for debugging). Reports
// the CURRENT session's auth state rather than a shared global.
app.get('/api/health', (req, res) => {
  const sf = req.session && req.session.sf;
  res.json({
    status: 'ok',
    authenticated: !!sf,
    salesforce_user: sf ? sf.username : null,
    instance_url: sf ? sf.instanceUrl : null,
  });
});

// ============================================================
// API endpoints — all require auth
// ============================================================

// ---------- Scope options (dropdown contents) ----------
app.get('/api/scope-options', requireAuth, async (req, res) => {
  try {
    res.json(await getScopeOptions());
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// ---------- Pipeline Health ----------
app.get('/api/pipeline-health', requireAuth, async (req, res) => {
  try {
    const scope = await resolveScope(req);
    const SCOPE = scopeFilter(scope);
    const records = await soql(`
      SELECT StageName, COUNT(Id) deal_count, SUM(Amount) total_usd
      FROM Opportunity
      WHERE IsClosed = false
        AND CurrencyIsoCode = 'USD'
        AND Amount > 0${SCOPE}
      GROUP BY StageName
      ORDER BY StageName
    `);

    // New logo (New Business) pipeline.
    const nb = await soql(`
      SELECT COUNT(Id) c, SUM(Amount) usd FROM Opportunity
      WHERE IsClosed = false AND CurrencyIsoCode = 'USD' AND Amount > 0
        AND Type = 'New Business'${SCOPE}
    `);
    // Renewal (Existing Business) pipeline, bounded to the next 12 months so
    // far-future auto-renewals (2029+) don't inflate the headline.
    const rn = await soql(`
      SELECT COUNT(Id) c, SUM(Amount) usd FROM Opportunity
      WHERE IsClosed = false AND CurrencyIsoCode = 'USD' AND Amount > 0
        AND Type = 'Existing Business' AND CloseDate <= NEXT_N_DAYS:365${SCOPE}
    `);
    // All renewals (any close date) — reference, to show how much sits beyond 12 mo.
    const rnAll = await soql(`
      SELECT COUNT(Id) c, SUM(Amount) usd FROM Opportunity
      WHERE IsClosed = false AND CurrencyIsoCode = 'USD' AND Amount > 0
        AND Type = 'Existing Business'${SCOPE}
    `);

    const newbizUsd = (nb[0] && nb[0].usd) || 0, newbizDeals = (nb[0] && nb[0].c) || 0;
    const renewalUsd = (rn[0] && rn[0].usd) || 0, renewalDeals = (rn[0] && rn[0].c) || 0;
    const renewalAllUsd = (rnAll[0] && rnAll[0].usd) || 0, renewalAllDeals = (rnAll[0] && rnAll[0].c) || 0;

    res.json({
      // Headline = New Business + renewals due within 12 months (NOT inflated by 2029+ renewals).
      total_usd: newbizUsd + renewalUsd,
      total_deals: newbizDeals + renewalDeals,
      newbiz: { usd: newbizUsd, deals: newbizDeals },
      renewal: { usd: renewalUsd, deals: renewalDeals, windowDays: 365 },
      renewal_all: { usd: renewalAllUsd, deals: renewalAllDeals },
      by_stage: records.map(r => ({
        stage: r.StageName,
        count: r.deal_count,
        usd: r.total_usd || 0
      })),
      scopeTruncated: scope.truncated
    });
  } catch (err) {
    console.error('pipeline-health error:', err.message);
    res.status(500).json({ error: err.message });
  }
});

// ---------- CRM Hygiene ----------
app.get('/api/hygiene', requireAuth, async (req, res) => {
  try {
    const scope = await resolveScope(req);
    const SCOPE = scopeFilter(scope);
    const q = quarterWindow(req);
    const dateClause = q.active ? `CloseDate >= ${q.start} AND CloseDate <= ${q.end}` : 'CloseDate = NEXT_N_DAYS:180';
    const totalQ = await soql(`
      SELECT COUNT(Id) cnt
      FROM Opportunity
      WHERE IsClosed = false
        AND ${dateClause}
        AND Amount > 0${SCOPE}
    `);
    const total = totalQ[0].cnt;

    const nextStepQ = await soql(`
      SELECT COUNT(Id) cnt
      FROM Opportunity
      WHERE IsClosed = false
        AND ${dateClause}
        AND Amount > 0
        AND NextStep != null${SCOPE}
    `);

    const activityQ = await soql(`
      SELECT COUNT(Id) cnt
      FROM Opportunity
      WHERE IsClosed = false
        AND ${dateClause}
        AND Amount > 0
        AND LastActivityDate = LAST_N_DAYS:30${SCOPE}
    `);

    res.json({
      total,
      next_step_count: nextStepQ[0].cnt,
      next_step_pct: total ? Math.round((nextStepQ[0].cnt / total) * 100) : 0,
      activity_current_count: activityQ[0].cnt,
      activity_current_pct: total ? Math.round((activityQ[0].cnt / total) * 100) : 0,
      target_pct: 95,
      scopeTruncated: scope.truncated
    });
  } catch (err) {
    console.error('hygiene error:', err.message);
    res.status(500).json({ error: err.message });
  }
});

// ---------- Win/Loss ----------
app.get('/api/win-loss', requireAuth, async (req, res) => {
  try {
    const scope = await resolveScope(req);
    const SCOPE = scopeFilter(scope);
    const q = quarterWindow(req);
    const dateClause = q.active ? `CloseDate >= ${q.start} AND CloseDate <= ${q.end}` : 'CloseDate = LAST_N_DAYS:90';
    const wonQ = await soql(`
      SELECT COUNT(Id) cnt, SUM(Amount) usd
      FROM Opportunity
      WHERE IsClosed = true
        AND IsWon = true
        AND ${dateClause}
        AND Amount > 0${SCOPE}
    `);
    const lostAllQ = await soql(`
      SELECT COUNT(Id) cnt, SUM(Amount) usd
      FROM Opportunity
      WHERE IsClosed = true
        AND IsWon = false
        AND ${dateClause}
        AND Amount > 0${SCOPE}
    `);
    const lostAdminQ = await soql(`
      SELECT COUNT(Id) cnt, SUM(Amount) usd
      FROM Opportunity
      WHERE IsClosed = true
        AND IsWon = false
        AND ${dateClause}
        AND Amount > 0
        AND Loss_Reason__c IN (
          'Invalid/Duplicate',
          'Inactive / Data Hygiene',
          'Business Changes',
          'Multi-Site Parent',
          'Contract Migration',
          'Admin / Billing Errors'
        )${SCOPE}
    `);

    // Competitor capture — how many Closed Lost have Lost_to_Competitor__c populated?
    const competitorCapturedQ = await soql(`
      SELECT COUNT(Id) cnt
      FROM Opportunity
      WHERE IsClosed = true
        AND IsWon = false
        AND ${dateClause}
        AND Amount > 0
        AND Lost_to_Competitor__c != null${SCOPE}
    `);

    const wonCnt = wonQ[0].cnt;
    const wonUsd = wonQ[0].usd || 0;
    const lostAllCnt = lostAllQ[0].cnt;
    const lostAllUsd = lostAllQ[0].usd || 0;
    const lostAdminCnt = lostAdminQ[0].cnt;
    const lostAdminUsd = lostAdminQ[0].usd || 0;
    const lostSubstCnt = lostAllCnt - lostAdminCnt;
    const lostSubstUsd = lostAllUsd - lostAdminUsd;
    const competitorCapturedCnt = competitorCapturedQ[0].cnt;
    const competitorCapturedPct = lostAllCnt > 0
      ? Math.round((competitorCapturedCnt / lostAllCnt) * 100)
      : 0;

    const winRateSubstantive = lostSubstCnt > 0
      ? Math.round((wonCnt / (wonCnt + lostSubstCnt)) * 100)
      : 100;
    const winRateAllIn = lostAllCnt > 0
      ? Math.round((wonCnt / (wonCnt + lostAllCnt)) * 100)
      : 100;

    res.json({
      won: { count: wonCnt, usd: wonUsd },
      lost_all: { count: lostAllCnt, usd: lostAllUsd },
      lost_substantive: { count: lostSubstCnt, usd: lostSubstUsd },
      lost_administrative: { count: lostAdminCnt, usd: lostAdminUsd },
      win_rate_substantive_pct: winRateSubstantive,
      win_rate_all_in_pct: winRateAllIn,
      competitor_captured: {
        count: competitorCapturedCnt,
        total: lostAllCnt,
        pct: competitorCapturedPct
      },
      scopeTruncated: scope.truncated
    });
  } catch (err) {
    console.error('win-loss error:', err.message);
    res.status(500).json({ error: err.message });
  }
});

// ---------- Sales Cycle Length ----------
// Closed deals from the last 90 days, split into New Business vs
// Existing Business. For each bucket, compute average + median cycle
// days (CloseDate minus CreatedDate). Administrative losses are
// excluded so the picture reflects real selling motion only.
app.get('/api/sales-cycle', requireAuth, async (req, res) => {
  try {
    const scope = await resolveScope(req);
    const SCOPE = scopeFilter(scope);
    const q = quarterWindow(req);
    const dateClause = q.active ? `CloseDate >= ${q.start} AND CloseDate <= ${q.end}` : 'CloseDate = LAST_N_DAYS:90';
    const opps = await soql(`
      SELECT Id, Type, IsWon, CreatedDate, CloseDate, Loss_Reason__c
      FROM Opportunity
      WHERE IsClosed = true
        AND ${dateClause}
        AND Amount > 0
        AND CreatedDate != null
        AND CloseDate != null${SCOPE}
      ORDER BY CloseDate DESC
      LIMIT 5000
    `);

    const adminLossReasons = new Set([
      'Invalid/Duplicate',
      'Inactive / Data Hygiene',
      'Business Changes',
      'Multi-Site Parent',
      'Contract Migration',
      'Admin / Billing Errors'
    ]);

    // Filter out administrative losses; compute cycle days; drop outliers
    const withCycle = opps
      .filter(o => o.IsWon || !adminLossReasons.has(o.Loss_Reason__c))
      .map(o => {
        const created = new Date(o.CreatedDate);
        const closed = new Date(o.CloseDate);
        const cycleDays = Math.floor((closed - created) / (1000 * 60 * 60 * 24));
        return { type: o.Type, isWon: o.IsWon, cycleDays };
      })
      .filter(o => o.cycleDays > 0 && o.cycleDays <= 730);

    function avg(arr) {
      if (arr.length === 0) return null;
      return Math.round(arr.reduce((s, n) => s + n, 0) / arr.length);
    }
    function median(arr) {
      if (arr.length === 0) return null;
      const sorted = [...arr].sort((a, b) => a - b);
      const mid = Math.floor(sorted.length / 2);
      return sorted.length % 2 ? sorted[mid] : Math.round((sorted[mid - 1] + sorted[mid]) / 2);
    }

    function summarize(bucket) {
      const allDays = bucket.map(b => b.cycleDays);
      const wonDays = bucket.filter(b => b.isWon).map(b => b.cycleDays);
      const lostDays = bucket.filter(b => !b.isWon).map(b => b.cycleDays);
      return {
        count: bucket.length,
        avg_days: avg(allDays),
        median_days: median(allDays),
        won_avg_days: avg(wonDays),
        lost_avg_days: avg(lostDays),
        won_count: wonDays.length,
        lost_count: lostDays.length
      };
    }

    const newBusiness = withCycle.filter(o => o.type === 'New Business');
    const existingBusiness = withCycle.filter(o => o.type === 'Existing Business');

    const nbSummary = summarize(newBusiness);
    const ebSummary = summarize(existingBusiness);

    // ---------- At-risk open deals ----------
    // Forward-looking signal: count of currently-open New Business deals
    // that are already older than the typical lost-deal cycle. These are
    // statistically the most likely to slip away — leaders should triage
    // them today.
    if (nbSummary.lost_avg_days && nbSummary.lost_avg_days > 0) {
      const thresholdDays = nbSummary.lost_avg_days;
      const thresholdDate = new Date(Date.now() - thresholdDays * 24 * 60 * 60 * 1000);
      // SOQL date-time literal: ISO 8601 with no milliseconds, e.g. 2026-03-04T12:00:00Z
      const thresholdLiteral = thresholdDate.toISOString().split('.')[0] + 'Z';

      const atRiskQ = await soql(`
        SELECT COUNT(Id) cnt
        FROM Opportunity
        WHERE IsClosed = false
          AND Type = 'New Business'
          AND Amount > 0
          AND CreatedDate < ${thresholdLiteral}${SCOPE}
      `);
      nbSummary.at_risk_count = atRiskQ[0].cnt;
      nbSummary.at_risk_threshold_days = thresholdDays;
    } else {
      nbSummary.at_risk_count = null;
      nbSummary.at_risk_threshold_days = null;
    }

    res.json({
      new_business: nbSummary,
      existing_business: ebSummary,
      scopeTruncated: scope.truncated
    });
  } catch (err) {
    console.error('sales-cycle error:', err.message);
    res.status(500).json({ error: err.message });
  }
});

// ---------- Deal Desk Guardrails (expanded per Dennis feedback) ----------
//
// Seven guardrail types. Per the weekly-pipeline-review skill spec:
//   - OM Rejected (sbaa__ApprovalStatus__c = 'Rejected')
//   - Delayed Billing (Delayed_Billing_Flag__c != null)
//   - High Discount > 20% (Preapproved_Discount_Percent__c)
//   - Low Uplift — NB < 4% / Renewal < 6%
//   - Short Term Length < 12 months
//   - Auto-renewal Removed on 1-year deals
//   - Non-annual Billing
app.get('/api/guardrails', requireAuth, async (req, res) => {
  try {
    const scope = await resolveScope(req);
    const SCOPE = scopeFilter(scope);
    const q = quarterWindow(req);
    const CLOSE = q.active ? ` AND CloseDate >= ${q.start} AND CloseDate <= ${q.end}` : '';
    const omRejectedQ = await soql(`
      SELECT COUNT(Id) cnt, SUM(Amount) usd
      FROM Opportunity
      WHERE IsClosed = false
        AND sbaa__ApprovalStatus__c = 'Rejected'
        AND Amount > 0${CLOSE}${SCOPE}
    `);
    const delayedBillingQ = await soql(`
      SELECT COUNT(Id) cnt, SUM(Amount) usd
      FROM Opportunity
      WHERE IsClosed = false
        AND Delayed_Billing_Flag__c != null
        AND Amount > 0${CLOSE}${SCOPE}
    `);
    const highDiscountQ = await soql(`
      SELECT COUNT(Id) cnt, SUM(Amount) usd
      FROM Opportunity
      WHERE IsClosed = false
        AND Preapproved_Discount_Percent__c > 0.20
        AND Amount > 0${CLOSE}${SCOPE}
    `);
    const lowUpliftNbQ = await soql(`
      SELECT COUNT(Id) cnt, SUM(Amount) usd
      FROM Opportunity
      WHERE IsClosed = false
        AND Type != 'Existing Business'
        AND Primary_Quote_Uplift__c != null
        AND Primary_Quote_Uplift__c < 0.04
        AND Amount > 0${CLOSE}${SCOPE}
    `);
    const lowUpliftRenewalQ = await soql(`
      SELECT COUNT(Id) cnt, SUM(Amount) usd
      FROM Opportunity
      WHERE IsClosed = false
        AND Type = 'Existing Business'
        AND Primary_Quote_Uplift__c != null
        AND Primary_Quote_Uplift__c < 0.06
        AND Amount > 0${CLOSE}${SCOPE}
    `);
    const shortTermQ = await soql(`
      SELECT COUNT(Id) cnt, SUM(Amount) usd
      FROM Opportunity
      WHERE IsClosed = false
        AND Quote_Term__c != null
        AND Quote_Term__c < 12
        AND Amount > 0${CLOSE}${SCOPE}
    `);
    const autoRenewRemovedQ = await soql(`
      SELECT COUNT(Id) cnt, SUM(Amount) usd
      FROM Opportunity
      WHERE IsClosed = false
        AND Type = 'Existing Business'
        AND Auto_Renew_Approved__c = false
        AND Quote_Term__c = 12
        AND Amount > 0${CLOSE}${SCOPE}
    `);
    const nonAnnualBillingQ = await soql(`
      SELECT COUNT(Id) cnt, SUM(Amount) usd
      FROM Opportunity
      WHERE IsClosed = false
        AND Billing_Term__c != null
        AND Billing_Term__c != 'Annual'
        AND Amount > 0${CLOSE}${SCOPE}
    `);

    res.json({
      om_rejected: {
        count: omRejectedQ[0].cnt,
        usd: omRejectedQ[0].usd || 0,
        tier: 'Material',
      },
      delayed_billing: {
        count: delayedBillingQ[0].cnt,
        usd: delayedBillingQ[0].usd || 0,
        tier: 'Material',
      },
      high_discount: {
        count: highDiscountQ[0].cnt,
        usd: highDiscountQ[0].usd || 0,
        tier: 'Material',
      },
      low_uplift_nb: {
        count: lowUpliftNbQ[0].cnt,
        usd: lowUpliftNbQ[0].usd || 0,
        tier: 'Material',
      },
      low_uplift_renewal: {
        count: lowUpliftRenewalQ[0].cnt,
        usd: lowUpliftRenewalQ[0].usd || 0,
        tier: 'Material',
      },
      short_term: {
        count: shortTermQ[0].cnt,
        usd: shortTermQ[0].usd || 0,
        tier: 'GM-tier',
      },
      auto_renew_removed: {
        count: autoRenewRemovedQ[0].cnt,
        usd: autoRenewRemovedQ[0].usd || 0,
        tier: 'GM-tier',
      },
      non_annual_billing: {
        count: nonAnnualBillingQ[0].cnt,
        usd: nonAnnualBillingQ[0].usd || 0,
        tier: 'GM-tier',
      },
      scopeTruncated: scope.truncated,
    });
  } catch (err) {
    console.error('guardrails error:', err.message);
    res.status(500).json({ error: err.message });
  }
});

// ---------- Pipeline by Close Month ----------
//
// Replaces the older Pipeline Health stage chart with something more
// directly useful to leadership: open pipeline grouped by close
// month for the next 9 months. Dennis's "capacity framing" — how
// much is supposed to close in each month, with counts AND dollars.
app.get('/api/pipeline-by-close-month', requireAuth, async (req, res) => {
  try {
    const scope = await resolveScope(req);
    const SCOPE = scopeFilter(scope);
    const q = quarterWindow(req);
    // When a quarter is selected, show that quarter's months; otherwise the
    // default forward-looking next-9-months window.
    const dateClause = q.active
      ? `CloseDate >= ${q.start} AND CloseDate <= ${q.end}`
      : `CloseDate >= TODAY AND CloseDate <= NEXT_N_MONTHS:9`;
    const opps = await soql(`
      SELECT Id, Amount, CurrencyIsoCode, CloseDate
      FROM Opportunity
      WHERE IsClosed = false
        AND ${dateClause}
        AND Amount > 0${SCOPE}
      LIMIT 10000
    `);

    // Group by YYYY-MM (USD-only for dollar totals; non-USD records still counted)
    const buckets = {};
    for (const o of opps) {
      const key = (o.CloseDate || '').slice(0, 7); // "2026-07"
      if (!key) continue;
      if (!buckets[key]) buckets[key] = { month: key, count: 0, usd: 0 };
      buckets[key].count += 1;
      if (o.CurrencyIsoCode === 'USD') {
        buckets[key].usd += o.Amount || 0;
      }
    }

    // Sort chronologically, take the next 9 months from today
    const sortedKeys = Object.keys(buckets).sort();
    const monthLabel = (k) => {
      const [y, m] = k.split('-');
      const date = new Date(parseInt(y), parseInt(m) - 1, 1);
      return date.toLocaleString('en-US', { month: 'short', year: 'numeric' });
    };
    const months = sortedKeys.map(k => ({
      month: k,
      label: monthLabel(k),
      count: buckets[k].count,
      usd: buckets[k].usd,
    }));

    res.json({ months, scopeTruncated: scope.truncated });
  } catch (err) {
    console.error('pipeline-by-close-month error:', err.message);
    res.status(500).json({ error: err.message });
  }
});

// ---------- Renewals by time bucket (T-30 / T-45 / T-60 / T-90 / T-120 / Past Due) ----------
//
// Per Dennis's explicit feedback: counts AND dollar amounts, NOT
// percentages. Buckets are "how many accounts due in this window"
// for capacity planning.
app.get('/api/renewals-by-bucket', requireAuth, async (req, res) => {
  try {
    const scope = await resolveScope(req);
    const SCOPE = scopeFilter(scope);
    const opps = await soql(`
      SELECT Id, Name, AccountId, Account.Name, OwnerId, Owner.Name,
             Amount, CurrencyIsoCode, CloseDate, StageName
      FROM Opportunity
      WHERE IsClosed = false
        AND Type = 'Existing Business'
        AND (Subtype__c = 'Contract Renewal' OR Subtype__c LIKE '%Renewal%')
        AND CloseDate <= NEXT_N_DAYS:120
        AND Amount > 0${SCOPE}
      ORDER BY CloseDate ASC
      LIMIT 5000
    `);

    const today = new Date();
    today.setHours(0, 0, 0, 0);

    function daysFromToday(closeDateStr) {
      const cd = new Date(closeDateStr);
      cd.setHours(0, 0, 0, 0);
      return Math.floor((cd - today) / (1000 * 60 * 60 * 24));
    }

    const buckets = {
      past_due: { label: 'Past Due', count: 0, usd: 0, ids: [] },
      t30: { label: 'T-30', count: 0, usd: 0, ids: [] },
      t45: { label: 'T-45', count: 0, usd: 0, ids: [] },
      t60: { label: 'T-60', count: 0, usd: 0, ids: [] },
      t90: { label: 'T-90', count: 0, usd: 0, ids: [] },
      t120: { label: 'T-120', count: 0, usd: 0, ids: [] },
    };

    for (const o of opps) {
      const days = daysFromToday(o.CloseDate);
      const isUsd = o.CurrencyIsoCode === 'USD';
      const amt = isUsd ? (o.Amount || 0) : 0;
      let key;
      if (days < 0) key = 'past_due';
      else if (days <= 30) key = 't30';
      else if (days <= 45) key = 't45';
      else if (days <= 60) key = 't60';
      else if (days <= 90) key = 't90';
      else key = 't120';
      buckets[key].count += 1;
      buckets[key].usd += amt;
      buckets[key].ids.push(o.Id);
    }

    res.json({ buckets, scopeTruncated: scope.truncated });
  } catch (err) {
    console.error('renewals-by-bucket error:', err.message);
    res.status(500).json({ error: err.message });
  }
});

// ---------- Forecast by Category (this fiscal quarter) ----------
//
// Groups open + closed opportunity dollars by ForecastCategoryName for
// the current fiscal quarter. ForecastCategoryName is a groupable field
// (unlike the multi-select Product_Brands__c). Returned ordered
// Pipeline, Best Case, Commit, Closed, Omitted (unknowns last).
app.get('/api/forecast-by-category', requireAuth, async (req, res) => {
  try {
    const scope = await resolveScope(req);
    const SCOPE = scopeFilter(scope);
    const q = quarterWindow(req);
    const dateClause = q.active ? `CloseDate >= ${q.start} AND CloseDate <= ${q.end}` : 'CloseDate = THIS_FISCAL_QUARTER';
    const rows = await soql(`
      SELECT ForecastCategoryName, SUM(Amount) usd, COUNT(Id) cnt
      FROM Opportunity
      WHERE CurrencyIsoCode = 'USD'
        AND Amount > 0
        AND ${dateClause}${SCOPE}
      GROUP BY ForecastCategoryName
    `);

    const ORDER = ['Pipeline', 'Best Case', 'Commit', 'Closed', 'Omitted'];
    const mapped = rows.map(r => ({
      category: r.ForecastCategoryName || 'Unknown',
      usd: r.usd || 0,
      count: r.cnt || 0,
    }));
    mapped.sort((a, b) => {
      const ia = ORDER.indexOf(a.category);
      const ib = ORDER.indexOf(b.category);
      const ra = ia === -1 ? ORDER.length : ia;
      const rb = ib === -1 ? ORDER.length : ib;
      if (ra !== rb) return ra - rb;
      return a.category.localeCompare(b.category);
    });

    res.json({ categories: mapped, scopeTruncated: scope.truncated });
  } catch (err) {
    console.error('forecast-by-category error:', err.message);
    res.status(500).json({ error: err.message });
  }
});

// ---------- By Product Brand (this fiscal quarter) ----------
//
// Product_Brands__c is a MULTI-SELECT picklist and cannot be used in
// GROUP BY, so we pull records and aggregate in Node, splitting on ';'.
// A deal listing multiple brands contributes its Amount to each brand.
// Won dollars go to closed; still-open (not closed) go to forecast;
// Closed-Lost deals are skipped.
app.get('/api/by-product-brand', requireAuth, async (req, res) => {
  try {
    const scope = await resolveScope(req);
    const SCOPE = scopeFilter(scope);
    const q = quarterWindow(req);
    const dateClause = q.active ? `CloseDate >= ${q.start} AND CloseDate <= ${q.end}` : 'CloseDate = THIS_FISCAL_QUARTER';
    const records = await soql(`
      SELECT Product_Brands__c, Amount, IsWon, IsClosed
      FROM Opportunity
      WHERE CurrencyIsoCode = 'USD'
        AND Amount > 0
        AND ${dateClause}${SCOPE}
      LIMIT 5000
    `);

    const brands = {};
    for (const r of records) {
      const amt = r.Amount || 0;
      const raw = r.Product_Brands__c;
      if (!raw) continue;
      const list = String(raw).split(';').map(s => s.trim()).filter(Boolean);
      for (const brand of list) {
        if (!brands[brand]) brands[brand] = { brand, forecast_usd: 0, closed_usd: 0 };
        if (r.IsWon) {
          brands[brand].closed_usd += amt;
        } else if (!r.IsClosed) {
          brands[brand].forecast_usd += amt;
        }
        // Closed-Lost (IsClosed && !IsWon) is skipped.
      }
    }

    const sorted = Object.values(brands)
      .sort((a, b) => (b.forecast_usd + b.closed_usd) - (a.forecast_usd + a.closed_usd))
      .slice(0, 15);

    res.json({
      brands: sorted,
      allBrands: Object.keys(brands).sort((a, b) => a.localeCompare(b)),
      capped: records.length >= 5000,
      scopeTruncated: scope.truncated,
    });
  } catch (err) {
    console.error('by-product-brand error:', err.message);
    res.status(500).json({ error: err.message });
  }
});

// ---------- By Rep: pipeline vs won (this fiscal quarter) ----------
//
// Two GROUP BY queries by OwnerId only (relationship-field grouping can
// fail), then resolve owner names separately. Returns top 20 reps by
// (pipeline + won).
app.get('/api/by-rep', requireAuth, async (req, res) => {
  try {
    const scope = await resolveScope(req);
    const SCOPE = scopeFilter(scope);
    const q = quarterWindow(req);
    const dateClause = q.active ? `CloseDate >= ${q.start} AND CloseDate <= ${q.end}` : 'CloseDate = THIS_FISCAL_QUARTER';

    const openRows = await soql(`
      SELECT OwnerId, SUM(Amount) usd
      FROM Opportunity
      WHERE IsClosed = false
        AND CurrencyIsoCode = 'USD'
        AND Amount > 0
        AND ${dateClause}${SCOPE}
      GROUP BY OwnerId
      ORDER BY SUM(Amount) DESC
      LIMIT 500
    `);
    const wonRows = await soql(`
      SELECT OwnerId, SUM(Amount) usd
      FROM Opportunity
      WHERE IsWon = true
        AND CurrencyIsoCode = 'USD'
        AND Amount > 0
        AND ${dateClause}${SCOPE}
      GROUP BY OwnerId
      ORDER BY SUM(Amount) DESC
      LIMIT 500
    `);

    // Merge by OwnerId
    const byOwner = {};
    for (const r of openRows) {
      if (!r.OwnerId) continue;
      if (!byOwner[r.OwnerId]) byOwner[r.OwnerId] = { ownerId: r.OwnerId, pipeline_usd: 0, won_usd: 0 };
      byOwner[r.OwnerId].pipeline_usd += r.usd || 0;
    }
    for (const r of wonRows) {
      if (!r.OwnerId) continue;
      if (!byOwner[r.OwnerId]) byOwner[r.OwnerId] = { ownerId: r.OwnerId, pipeline_usd: 0, won_usd: 0 };
      byOwner[r.OwnerId].won_usd += r.usd || 0;
    }

    // Resolve owner names (chunk the IN-list to stay within SOQL limits)
    const ownerIds = Object.keys(byOwner);
    const nameById = {};
    const CHUNK = 300;
    for (let i = 0; i < ownerIds.length; i += CHUNK) {
      const chunk = ownerIds.slice(i, i + CHUNK);
      const inList = chunk.map(id => `'${soqlEscape(id)}'`).join(',');
      const users = await soql(`SELECT Id, Name FROM User WHERE Id IN (${inList})`);
      for (const u of users) nameById[u.Id] = u.Name;
    }

    const reps = Object.values(byOwner)
      .map(o => ({
        ownerId: o.ownerId,
        name: nameById[o.ownerId] || o.ownerId,
        pipeline_usd: o.pipeline_usd,
        won_usd: o.won_usd,
      }))
      .sort((a, b) => (b.pipeline_usd + b.won_usd) - (a.pipeline_usd + a.won_usd))
      .slice(0, 20);

    // Full rep list (name + id) for the search box — covers everyone, not just the charted top 20.
    const allReps = Object.values(byOwner)
      .map(o => ({ ownerId: o.ownerId, name: nameById[o.ownerId] || o.ownerId }))
      .sort((a, b) => a.name.localeCompare(b.name));

    res.json({ reps, allReps, scopeTruncated: scope.truncated });
  } catch (err) {
    console.error('by-rep error:', err.message);
    res.status(500).json({ error: err.message });
  }
});

// ---------- Close-date "push" counts (from field history) ----------
//
// Counts how many times each Opportunity's Close Date has changed, read from
// OpportunityFieldHistory. Runs entirely inside its own try/catch: if the
// signed-in user lacks "View Field History" (or the object isn't accessible),
// it returns an empty map so callers silently omit the metric instead of
// failing the whole request. IDs are queried in chunks to stay within SOQL
// limits. Returns { oppId: count }.
async function fetchCloseDatePushCounts(oppIds) {
  const map = {};
  const ids = Array.from(new Set((oppIds || []).filter(Boolean)));
  if (!ids.length) return map;
  try {
    const CHUNK = 400;
    for (let i = 0; i < ids.length; i += CHUNK) {
      const inList = ids.slice(i, i + CHUNK).map(id => `'${soqlEscape(id)}'`).join(',');
      const rows = await soql(`
        SELECT OpportunityId, COUNT(Id) c
        FROM OpportunityFieldHistory
        WHERE Field = 'CloseDate' AND OpportunityId IN (${inList})
        GROUP BY OpportunityId
      `);
      (rows || []).forEach(r => { if (r && r.OpportunityId) map[r.OpportunityId] = r.c; });
    }
  } catch (e) {
    console.error('push-count lookup skipped (field history not readable?):', e.message);
    return {};
  }
  return map;
}

// ---------- Drill-through: return the underlying opportunity list ----------
//
// Per Dennis's explicit feedback: every aggregate count should be
// clickable to reveal the underlying records. This endpoint takes a
// `type` parameter and returns the records that make up that count.
app.get('/api/drill-through', requireAuth, async (req, res) => {
  const type = req.query.type;
  if (!type) return res.status(400).json({ error: 'type parameter required' });

  // Optional calendar-quarter override for the history-style drills.
  const q = quarterWindow(req);
  const drillDate = active => active
    ? `CloseDate >= ${q.start} AND CloseDate <= ${q.end}`
    : null;
  // Win/Loss + KPI-loss drills default to LAST_N_DAYS:90; rep drills default to THIS_FISCAL_QUARTER.
  const winlossDate = q.active ? drillDate(true) : 'CloseDate = LAST_N_DAYS:90';
  const repDate = q.active ? drillDate(true) : 'CloseDate = THIS_FISCAL_QUARTER';

  // Map type → WHERE clause
  const filters = {
    // Guardrails
    om_rejected:
      `IsClosed = false AND sbaa__ApprovalStatus__c = 'Rejected' AND Amount > 0`,
    delayed_billing:
      `IsClosed = false AND Delayed_Billing_Flag__c != null AND Amount > 0`,
    high_discount:
      `IsClosed = false AND Preapproved_Discount_Percent__c > 0.20 AND Amount > 0`,
    low_uplift_nb:
      `IsClosed = false AND Type != 'Existing Business' AND Primary_Quote_Uplift__c != null AND Primary_Quote_Uplift__c < 0.04 AND Amount > 0`,
    low_uplift_renewal:
      `IsClosed = false AND Type = 'Existing Business' AND Primary_Quote_Uplift__c != null AND Primary_Quote_Uplift__c < 0.06 AND Amount > 0`,
    short_term:
      `IsClosed = false AND Quote_Term__c != null AND Quote_Term__c < 12 AND Amount > 0`,
    auto_renew_removed:
      `IsClosed = false AND Type = 'Existing Business' AND Auto_Renew_Approved__c = false AND Quote_Term__c = 12 AND Amount > 0`,
    non_annual_billing:
      `IsClosed = false AND Billing_Term__c != null AND Billing_Term__c != 'Annual' AND Amount > 0`,
    // Renewal buckets (need to filter by days client-side after pulling renewals)
    renewal_past_due:
      `IsClosed = false AND Type = 'Existing Business' AND (Subtype__c = 'Contract Renewal' OR Subtype__c LIKE '%Renewal%') AND CloseDate < TODAY AND Amount > 0`,
    renewal_t30:
      `IsClosed = false AND Type = 'Existing Business' AND (Subtype__c = 'Contract Renewal' OR Subtype__c LIKE '%Renewal%') AND CloseDate >= TODAY AND CloseDate <= NEXT_N_DAYS:30 AND Amount > 0`,
    renewal_t45:
      `IsClosed = false AND Type = 'Existing Business' AND (Subtype__c = 'Contract Renewal' OR Subtype__c LIKE '%Renewal%') AND CloseDate > NEXT_N_DAYS:30 AND CloseDate <= NEXT_N_DAYS:45 AND Amount > 0`,
    renewal_t60:
      `IsClosed = false AND Type = 'Existing Business' AND (Subtype__c = 'Contract Renewal' OR Subtype__c LIKE '%Renewal%') AND CloseDate > NEXT_N_DAYS:45 AND CloseDate <= NEXT_N_DAYS:60 AND Amount > 0`,
    renewal_t90:
      `IsClosed = false AND Type = 'Existing Business' AND (Subtype__c = 'Contract Renewal' OR Subtype__c LIKE '%Renewal%') AND CloseDate > NEXT_N_DAYS:60 AND CloseDate <= NEXT_N_DAYS:90 AND Amount > 0`,
    renewal_t120:
      `IsClosed = false AND Type = 'Existing Business' AND (Subtype__c = 'Contract Renewal' OR Subtype__c LIKE '%Renewal%') AND CloseDate > NEXT_N_DAYS:90 AND CloseDate <= NEXT_N_DAYS:120 AND Amount > 0`,
    // Win/Loss drill (last 90 days)
    winloss_won:
      `IsClosed = true AND IsWon = true AND ${winlossDate} AND Amount > 0`,
    winloss_lost_all:
      `IsClosed = true AND IsWon = false AND ${winlossDate} AND Amount > 0`,
    // Substantive losses -- exclude administrative loss reason categories
    // (and include nulls). Uses Loss_Reason__c with the SAME 6 cleanup
    // categories as the win-loss count query so the drill matches the headline.
    kpi_lost_substantive:
      `IsClosed = true AND IsWon = false AND ${winlossDate} AND Amount > 0 AND (Loss_Reason__c NOT IN ('Invalid/Duplicate','Inactive / Data Hygiene','Business Changes','Multi-Site Parent','Contract Migration','Admin / Billing Errors') OR Loss_Reason__c = null)`,
    // Administrative losses -- CRM cleanup buckets only. Field + categories
    // match the lost_administrative count query (Loss_Reason__c, 6 categories).
    kpi_lost_administrative:
      `IsClosed = true AND IsWon = false AND ${winlossDate} AND Amount > 0 AND Loss_Reason__c IN ('Invalid/Duplicate','Inactive / Data Hygiene','Business Changes','Multi-Site Parent','Contract Migration','Admin / Billing Errors')`,
    // KPI drill — top open opps
    kpi_open_pipeline:
      `IsClosed = false AND Amount > 0`,
    // KPI drills matching the split tiles (same filters as /api/pipeline-health).
    kpi_open_pipeline_newbiz:
      `IsClosed = false AND CurrencyIsoCode = 'USD' AND Amount > 0 AND Type = 'New Business'`,
    kpi_open_pipeline_renewal:
      `IsClosed = false AND CurrencyIsoCode = 'USD' AND Amount > 0 AND Type = 'Existing Business' AND CloseDate <= NEXT_N_DAYS:365`,
  };

  // Close-month drills are dynamic — type looks like "close_month_2026_07"
  let where = filters[type];
  if (!where && type.startsWith('close_month_')) {
    const ym = type.replace('close_month_', '').replace('_', '-'); // "2026-07"
    if (/^\d{4}-\d{2}$/.test(ym)) {
      // Build first and last day of that month
      const [y, m] = ym.split('-').map(Number);
      const firstDay = `${y}-${String(m).padStart(2, '0')}-01`;
      // last day of month = first day of next month - 1
      const next = new Date(y, m, 1);
      next.setDate(next.getDate() - 1);
      const lastDay = next.toISOString().slice(0, 10);
      where = `IsClosed = false AND Amount > 0 AND CloseDate >= ${firstDay} AND CloseDate <= ${lastDay}`;
    }
  }
  if (!where && type.startsWith('forecast_cat_')) {
    const cat = type.slice('forecast_cat_'.length);
    where = `Amount > 0 AND CurrencyIsoCode = 'USD' AND CloseDate = THIS_FISCAL_QUARTER AND ForecastCategoryName = '${soqlEscape(cat)}'`;
  }
  if (!where && type.startsWith('product_brand_')) {
    const b = type.slice('product_brand_'.length);
    where = `Amount > 0 AND CurrencyIsoCode = 'USD' AND CloseDate = THIS_FISCAL_QUARTER AND Product_Brands__c INCLUDES ('${soqlEscape(b)}')`;
  }
  // Segment-specific rep drills (match the by-rep chart's two bars).
  // Checked BEFORE the generic rep_ handler since they also start with 'rep_'.
  if (!where && type.startsWith('rep_pipeline_')) {
    const ownerId = type.slice('rep_pipeline_'.length);
    where = `IsClosed = false AND Amount > 0 AND CurrencyIsoCode = 'USD' AND ${repDate} AND OwnerId = '${soqlEscape(ownerId)}'`;
  }
  if (!where && type.startsWith('rep_won_')) {
    const ownerId = type.slice('rep_won_'.length);
    where = `IsWon = true AND Amount > 0 AND CurrencyIsoCode = 'USD' AND ${repDate} AND OwnerId = '${soqlEscape(ownerId)}'`;
  }
  if (!where && type.startsWith('rep_')) {
    const ownerId = type.slice('rep_'.length);
    where = `Amount > 0 AND CurrencyIsoCode = 'USD' AND ${repDate} AND OwnerId = '${soqlEscape(ownerId)}'`;
  }
  if (!where) return res.status(400).json({ error: 'unknown type: ' + type });

  try {
    const scope = await resolveScope(req);
    const SCOPE = scopeFilter(scope);
    // Optional free-text search (opportunity or account name) — matches across
    // ALL deals of this type, not just the top 100 by amount that load by default.
    const searchQ = (req.query.q || '').trim();
    let searchClause = '';
    if (searchQ) {
      const esc = soqlEscape(searchQ).replace(/%/g, '');
      searchClause = ` AND (Name LIKE '%${esc}%' OR Account.Name LIKE '%${esc}%')`;
    }
    const records = await soql(`
      SELECT Id, Name, AccountId, Account.Name, OwnerId, Owner.Name,
             Amount, CurrencyIsoCode, CloseDate, StageName
      FROM Opportunity
      WHERE (${where})${searchClause}${SCOPE}
      ORDER BY Amount DESC NULLS LAST, CloseDate ASC
      LIMIT 100
    `);
    // Attach close-date push counts (fail-safe; 0 if field history unreadable).
    const pushMap = await fetchCloseDatePushCounts(records.map(r => r.Id));
    records.forEach(r => { r.pushCount = pushMap[r.Id] || 0; });
    res.json({ records, scopeTruncated: scope.truncated });
  } catch (err) {
    console.error('drill-through error:', err.message);
    res.status(500).json({ error: err.message });
  }
});

// ---------- Deal Risk: top open deals at risk ----------
//
// Pulls open opps (scope-aware) WITH their contact roles via a child
// subquery, evaluates Salesforce-only risk flags in Node, and returns
// the top 25 at-risk deals. Risk flags are computed from objective
// Salesforce signals only (no model / no scoring).
app.get('/api/deal-risk', requireAuth, async (req, res) => {
  try {
    const scope = await resolveScope(req);
    const SCOPE = scopeFilter(scope);
    const q = quarterWindow(req);
    const dateClause = q.active ? `CloseDate >= ${q.start} AND CloseDate <= ${q.end}` : 'CloseDate >= LAST_N_DAYS:180';
    const records = await soql(`
      SELECT Id, Name, AccountId, Account.Name, OwnerId, Owner.Name, StageName, Amount, CloseDate, LastActivityDate, NextStep,
             (SELECT Contact.Name, Contact.Title, Role, IsPrimary FROM OpportunityContactRoles)
      FROM Opportunity
      WHERE IsClosed = false AND Amount > 0 AND CurrencyIsoCode = 'USD'
        AND ${dateClause}${SCOPE}
      ORDER BY Amount DESC
      LIMIT 2000
    `);

    const capped = records.length >= 2000;

    // How many times each deal's Close Date has changed (fail-safe: empty map
    // if field history isn't readable, so the card still renders without it).
    const pushMap = await fetchCloseDatePushCounts(records.map(r => r.Id));

    const DAY = 1000 * 60 * 60 * 24;
    const today = new Date();


    // Parse a 'YYYY-MM-DD' (or full ISO) Salesforce date into a JS Date
    // anchored to local midnight, so day math is whole-day clean.
    function parseSfDate(s) {
      if (!s) return null;
      const datePart = String(s).slice(0, 10);
      const [y, m, d] = datePart.split('-').map(Number);
      if (!y || !m || !d) return null;
      return new Date(y, m - 1, d);
    }

    const evaluated = records.map(opp => {
      // Days since last activity (null LastActivityDate => treat as stale)
      let daysSinceActivity = null;
      const lastAct = parseSfDate(opp.LastActivityDate);
      if (lastAct) {
        daysSinceActivity = Math.floor((today - lastAct) / DAY);
      }

      const contactRoles = (opp.OpportunityContactRoles && opp.OpportunityContactRoles.records) || [];
      const titles = contactRoles
        .map(cr => (cr.Contact && cr.Contact.Title) || '')
        .filter(Boolean);
      const hasExec = titles.some(t => adaTitleIsExec(t));

      // Days to close (negative => slipped)
      let daysToClose = null;
      const closeD = parseSfDate(opp.CloseDate);
      if (closeD) {
        daysToClose = Math.floor((closeD - today) / DAY);
      }

      const flags = [];

      // No exec power — no exec-title contact role, AND late-stage or near close
      const lateStage = opp.StageName === 'Proposal' || opp.StageName === 'Negotiation';
      const nearClose = (daysToClose !== null && daysToClose <= 90 && daysToClose >= 0);
      if (!hasExec && (lateStage || nearClose)) {
        flags.push('No exec power');
      }

      // Single-threaded — one or fewer contact roles
      if (contactRoles.length <= 1) {
        flags.push('Single-threaded');
      }

      // No activity — null LastActivityDate OR stale > 30 days
      if (opp.LastActivityDate == null || (daysSinceActivity !== null && daysSinceActivity > 30)) {
        flags.push(`No activity ${daysSinceActivity ?? '—'}d`);
      }

      // Slipped close date — close date in the past
      if (daysToClose !== null && daysToClose < 0) {
        flags.push('Slipped close date');
      }

      // No next step — NextStep blank/null
      if (!opp.NextStep || String(opp.NextStep).trim() === '') {
        flags.push('No next step');
      }

      // Serial push — Close Date has changed 3+ times (from field history).
      const pushCount = pushMap[opp.Id] || 0;
      if (pushCount >= 3) {
        flags.push(`Pushed ${pushCount}x`);
      }

      return {
        id: opp.Id,
        name: opp.Name,
        accountId: opp.AccountId || null,
        account: (opp.Account && opp.Account.Name) || null,
        owner: (opp.Owner && opp.Owner.Name) || null,
        ownerId: opp.OwnerId,
        stage: opp.StageName,
        amount: opp.Amount,
        closeDate: opp.CloseDate,
        daysSinceActivity,
        pushCount,
        flags,
        url: `https://advantive.lightning.force.com/lightning/r/Opportunity/${opp.Id}/view`,
      };
    });

    const flaggedDeals = evaluated.filter(d => d.flags.length >= 1);

    flaggedDeals.sort((a, b) => {
      if (b.flags.length !== a.flags.length) return b.flags.length - a.flags.length;
      return (b.amount || 0) - (a.amount || 0);
    });

    const deals = flaggedDeals.slice(0, 25);

    res.json({
      deals,
      summary: {
        flagged: flaggedDeals.length,
        scanned: records.length,
      },
      capped,
      scopeTruncated: scope.truncated,
    });
  } catch (err) {
    console.error('deal-risk error:', err.message);
    res.status(500).json({ error: err.message });
  }
});

// ============================================================
// Activity Calendar -- Advantive ONE focus
// ============================================================
//
// Two endpoints power the Activity Calendar card:
//   /api/activity-calendar?year=YYYY&month=MM&filter=AONE|all
//     -> per-day activity counts for the requested month
//   /api/activity-day?date=YYYY-MM-DD&filter=AONE|all
//     -> full activity list (stage changes, tasks, events, field
//        changes) for a single day
//
// Salesforce SOQL note: Task.What and Event.What are polymorphic
// relationships. You cannot reach Opportunity custom fields like
// Product_Brands__c through them directly. So when filter=AONE we
// take a two-pass approach: first fetch the set of Advantive ONE
// Opportunity Ids, then filter Task/Event/History queries by
// WhatId/OpportunityId IN (...).

// Build the first day of a month and the first day of the next
// month as SOQL date literals (YYYY-MM-DD). Used by every calendar
// query so all four sources cover the same window.
function monthBoundsLiterals(year, month) {
  const m = parseInt(month, 10);
  const y = parseInt(year, 10);
  const firstDay = `${y}-${String(m).padStart(2, '0')}-01`;
  const nextMonthDate = new Date(Date.UTC(y, m, 1)); // m is 1-based, so m means "next month index"
  const ny = nextMonthDate.getUTCFullYear();
  const nm = String(nextMonthDate.getUTCMonth() + 1).padStart(2, '0');
  const nextFirstDay = `${ny}-${nm}-01`;
  return { firstDay, nextFirstDay };
}

// Same bounds as DateTime literals (ISO 8601 with Z) for queries
// that compare against CreatedDate (a DateTime, not a Date).
function monthBoundsDateTimeLiterals(year, month) {
  const { firstDay, nextFirstDay } = monthBoundsLiterals(year, month);
  return {
    firstDt: `${firstDay}T00:00:00Z`,
    nextFirstDt: `${nextFirstDay}T00:00:00Z`,
  };
}

// Escape single quotes for safe inlining into SOQL string literals.
function soqlEscape(s) {
  return String(s).replace(/'/g, "\\'");
}

// Build a SOQL "IN (...)" list of quoted Ids. Splits across multiple
// IN-lists internally only if needed; for AONE Opp Ids capped at
// 2000 the single IN-list is fine.
function soqlIdList(ids) {
  return ids.map(id => `'${soqlEscape(id)}'`).join(',');
}

// Fetch the AONE Opportunity Id set (one query, cached per request).
async function fetchAoneOppIds() {
  const records = await soql(`
    SELECT Id
    FROM Opportunity
    WHERE Product_Brands__c LIKE '%Advantive ONE%'
    LIMIT 2000
  `);
  return records.map(r => r.Id);
}

app.get('/api/activity-calendar', requireAuth, async (req, res) => {
  try {
    const year = parseInt(req.query.year, 10);
    const month = parseInt(req.query.month, 10);
    const filter = (req.query.filter === 'all') ? 'all' : 'AONE';
    if (!year || !month || month < 1 || month > 12) {
      return res.status(400).json({ error: 'year and month query params required (month 1-12)' });
    }

    const scope = await resolveScope(req);
    // Scope fragments for this endpoint's objects:
    //   OpportunityFieldHistory -> OpportunityId semi-join
    //   Task / Event            -> WhatId semi-join (polymorphic, no OpportunityId)
    const scopeOppFilter = scopeFilterViaOpp(scope);
    const scopeWhatFilter = (scope && scope.ownerIds)
      ? ` AND WhatId IN (SELECT Id FROM Opportunity WHERE OwnerId IN (${scope.ownerIds.map(id => "'" + id + "'").join(',')}))`
      : '';

    const { firstDay, nextFirstDay } = monthBoundsLiterals(year, month);
    const { firstDt, nextFirstDt } = monthBoundsDateTimeLiterals(year, month);

    // Pass 1: resolve the AONE Opportunity Id set (or skip if filter=all)
    let aoneOppIds = null;
    if (filter === 'AONE') {
      aoneOppIds = await fetchAoneOppIds();
      // If no AONE opps at all, short-circuit with empty counts
      if (aoneOppIds.length === 0) {
        return res.json({ year, month, filter, days: {}, scopeTruncated: scope.truncated });
      }
    }

    const aoneInList = aoneOppIds ? soqlIdList(aoneOppIds) : null;
    const oppFilter = (aoneInList ? ` AND OpportunityId IN (${aoneInList})` : '') + scopeOppFilter;
    const whatFilter = (aoneInList ? ` AND WhatId IN (${aoneInList})` : '') + scopeWhatFilter;

    // 1. Stage changes (use OpportunityFieldHistory with Field='StageName' so counts
    // align with the activity-day detail endpoint)
    const stageChanges = await soql(`
      SELECT Id, OpportunityId, CreatedDate
      FROM OpportunityFieldHistory
      WHERE CreatedDate >= ${firstDt} AND CreatedDate < ${nextFirstDt}
        AND Field = 'StageName'${oppFilter}
      LIMIT 5000
    `);

    // 2. Tasks
    const tasks = await soql(`
      SELECT Id, ActivityDate, WhatId
      FROM Task
      WHERE ActivityDate >= ${firstDay} AND ActivityDate < ${nextFirstDay}${whatFilter}
      LIMIT 5000
    `);

    // 3. Events
    const events = await soql(`
      SELECT Id, ActivityDate, WhatId
      FROM Event
      WHERE ActivityDate >= ${firstDay} AND ActivityDate < ${nextFirstDay}${whatFilter}
      LIMIT 5000
    `);

    // 4. Material field changes (excludes StageName since it's counted in stage_changes)
    const fieldChanges = await soql(`
      SELECT Id, OpportunityId, CreatedDate, Field
      FROM OpportunityFieldHistory
      WHERE CreatedDate >= ${firstDt} AND CreatedDate < ${nextFirstDt}
        AND Field IN ('Amount','CloseDate','ForecastCategoryName')${oppFilter}
      LIMIT 5000
    `);

    // Aggregate into per-day buckets keyed by YYYY-MM-DD
    const days = {};
    function bump(dateKey, type) {
      if (!dateKey) return;
      if (!days[dateKey]) {
        days[dateKey] = { stage_changes: 0, tasks: 0, events: 0, field_changes: 0, total: 0 };
      }
      days[dateKey][type] += 1;
      days[dateKey].total += 1;
    }
    for (const r of stageChanges) {
      bump((r.CreatedDate || '').slice(0, 10), 'stage_changes');
    }
    for (const r of tasks) {
      bump(r.ActivityDate, 'tasks');
    }
    for (const r of events) {
      bump(r.ActivityDate, 'events');
    }
    for (const r of fieldChanges) {
      bump((r.CreatedDate || '').slice(0, 10), 'field_changes');
    }

    res.json({ year, month, filter, days, scopeTruncated: scope.truncated });
  } catch (err) {
    console.error('activity-calendar error:', err.message);
    res.status(500).json({ error: err.message });
  }
});

app.get('/api/activity-day', requireAuth, async (req, res) => {
  try {
    const date = req.query.date;
    const filter = (req.query.filter === 'all') ? 'all' : 'AONE';
    if (!date || !/^\d{4}-\d{2}-\d{2}$/.test(date)) {
      return res.status(400).json({ error: 'date query param required (YYYY-MM-DD)' });
    }

    // Build single-day bounds (Date literal for ActivityDate, DateTime for CreatedDate)
    const dayStart = `${date}T00:00:00Z`;
    // Next-day date string (handles month/year rollover)
    const d = new Date(`${date}T00:00:00Z`);
    d.setUTCDate(d.getUTCDate() + 1);
    const nextDate = d.toISOString().slice(0, 10);
    const nextDayStart = `${nextDate}T00:00:00Z`;

    const scope = await resolveScope(req);
    const scopeOppFilter = scopeFilterViaOpp(scope);
    const scopeWhatFilter = (scope && scope.ownerIds)
      ? ` AND WhatId IN (SELECT Id FROM Opportunity WHERE OwnerId IN (${scope.ownerIds.map(id => "'" + id + "'").join(',')}))`
      : '';

    // Pass 1: AONE Opp Ids if needed
    let aoneOppIds = null;
    if (filter === 'AONE') {
      aoneOppIds = await fetchAoneOppIds();
      if (aoneOppIds.length === 0) {
        return res.json({
          date, filter,
          stage_changes: [], tasks: [], events: [], field_changes: [],
          scopeTruncated: scope.truncated
        });
      }
    }
    const aoneInList = aoneOppIds ? soqlIdList(aoneOppIds) : null;
    const oppFilter = (aoneInList ? ` AND OpportunityId IN (${aoneInList})` : '') + scopeOppFilter;
    const whatFilter = (aoneInList ? ` AND WhatId IN (${aoneInList})` : '') + scopeWhatFilter;

    // 1. Stage changes
    // NOTE: OpportunityHistory does NOT have OldValue/NewValue columns;
    // those live on OpportunityFieldHistory. Filter by Field='StageName'
    // to get only stage transitions with the old->new pair.
    const stageRecords = await soql(`
      SELECT Id, OpportunityId, Opportunity.Name, Opportunity.AccountId,
             Opportunity.Account.Name, Opportunity.OwnerId, Opportunity.Owner.Name,
             OldValue, NewValue, CreatedDate
      FROM OpportunityFieldHistory
      WHERE CreatedDate >= ${dayStart} AND CreatedDate < ${nextDayStart}
        AND Field = 'StageName'${oppFilter}
      ORDER BY CreatedDate DESC
      LIMIT 1000
    `);
    const stage_changes = stageRecords.map(r => ({
      opp_id: r.OpportunityId,
      opp_name: (r.Opportunity && r.Opportunity.Name) || null,
      account_id: r.Opportunity && r.Opportunity.AccountId,
      account_name: r.Opportunity && r.Opportunity.Account && r.Opportunity.Account.Name,
      owner_id: r.Opportunity && r.Opportunity.OwnerId,
      owner_name: r.Opportunity && r.Opportunity.Owner && r.Opportunity.Owner.Name,
      old_stage: r.OldValue,
      new_stage: r.NewValue,
      changed_at: r.CreatedDate,
    }));

    // 2. Tasks
    const taskRecords = await soql(`
      SELECT Id, Subject, Type, ActivityDate, WhatId, What.Name,
             OwnerId, Owner.Name
      FROM Task
      WHERE ActivityDate = ${date}${whatFilter}
      ORDER BY CreatedDate DESC
      LIMIT 1000
    `);
    const tasks = taskRecords.map(r => ({
      task_id: r.Id,
      subject: r.Subject,
      type: r.Type,
      activity_date: r.ActivityDate,
      opp_id: r.WhatId,
      opp_name: r.What && r.What.Name,
      // Account/owner on the parent Opp aren't directly reachable via
      // Task.What polymorphism; clients can link via opp_id.
      account_id: null,
      account_name: null,
      owner_id: r.OwnerId,
      owner_name: r.Owner && r.Owner.Name,
    }));

    // 3. Events
    const eventRecords = await soql(`
      SELECT Id, Subject, ActivityDate, ActivityDateTime, DurationInMinutes,
             WhatId, What.Name, OwnerId, Owner.Name
      FROM Event
      WHERE ActivityDate = ${date}${whatFilter}
      ORDER BY ActivityDateTime ASC NULLS LAST
      LIMIT 1000
    `);
    const events = eventRecords.map(r => ({
      event_id: r.Id,
      subject: r.Subject,
      activity_date: r.ActivityDate,
      start_time: r.ActivityDateTime,
      duration_minutes: r.DurationInMinutes,
      opp_id: r.WhatId,
      opp_name: r.What && r.What.Name,
      account_id: null,
      account_name: null,
      owner_id: r.OwnerId,
      owner_name: r.Owner && r.Owner.Name,
    }));

    // 4. Material field changes (excludes StageName since it's now in stage_changes)
    const fieldRecords = await soql(`
      SELECT Id, OpportunityId, Opportunity.Name, Opportunity.AccountId,
             Opportunity.Account.Name, Opportunity.OwnerId, Opportunity.Owner.Name,
             Field, OldValue, NewValue, CreatedDate
      FROM OpportunityFieldHistory
      WHERE CreatedDate >= ${dayStart} AND CreatedDate < ${nextDayStart}
        AND Field IN ('Amount','CloseDate','ForecastCategoryName')${oppFilter}
      ORDER BY CreatedDate DESC
      LIMIT 1000
    `);
    const field_changes = fieldRecords.map(r => ({
      opp_id: r.OpportunityId,
      opp_name: (r.Opportunity && r.Opportunity.Name) || null,
      account_id: r.Opportunity && r.Opportunity.AccountId,
      account_name: r.Opportunity && r.Opportunity.Account && r.Opportunity.Account.Name,
      owner_id: r.Opportunity && r.Opportunity.OwnerId,
      owner_name: r.Opportunity && r.Opportunity.Owner && r.Opportunity.Owner.Name,
      field: r.Field,
      old_value: r.OldValue === null || r.OldValue === undefined ? null : String(r.OldValue),
      new_value: r.NewValue === null || r.NewValue === undefined ? null : String(r.NewValue),
      changed_at: r.CreatedDate,
    }));

    res.json({
      date, filter,
      stage_changes, tasks, events, field_changes,
      scopeTruncated: scope.truncated
    });
  } catch (err) {
    console.error('activity-day error:', err.message);
    res.status(500).json({ error: err.message });
  }
});

// ============================================================
// Static frontend — also gated by auth
// ============================================================
// Any request to / or /styles.css or /dashboard.js gets the
// requireAuth check first. If not logged in → redirect to /login.

app.use(requireAuth, express.static('public'));

// ============================================================
// Boot
// ============================================================

// ---------- JARVIS chat (additive, isolated) ----------
// Witty Stark/Vision persona over live dashboard data. Uses OpenAI via
// OPENAI_API_KEY env var; degrades gracefully if the key is absent.
// Self-contained JSON body reader so this endpoint does not depend on a
// global express.json() middleware (kept isolated; nothing existing changed).
function readJsonBody(req) {
  return new Promise((resolve) => {
    if (req.body && typeof req.body === 'object') return resolve(req.body);
    let raw = '';
    let tooBig = false;
    req.on('data', (chunk) => {
      raw += chunk;
      if (raw.length > 1e6) { tooBig = true; req.destroy(); }
    });
    req.on('end', () => {
      if (tooBig) return resolve({});
      try { resolve(raw ? JSON.parse(raw) : {}); }
      catch (e) { resolve({}); }
    });
    req.on('error', () => resolve({}));
  });
}
// ---------- JARVIS tool-calling agent helpers ----------
//
// These helpers let JARVIS query LIVE Salesforce data per-person /
// per-deal via OpenAI function calling. They REUSE the existing server
// helpers (soql, soqlEscape, fetchSubtreeOwnerIds, scopeFilter) and
// mirror the SOQL used by /api/renewals-by-bucket, /api/pipeline-health
// and /api/deal-risk. Nothing existing is modified.

// Resolve a person name to an owner-scope ({ownerIds, label}) so the
// other tools can apply scopeFilter(). Org-wide => ownerIds null.
async function jarvisResolveOwner(name) {
  if (!name || /^(org|all|company|everyone|org-wide|overall)$/i.test(name.trim()))
    return { ownerIds: null, label: 'org-wide' };
  const users = await soql(`SELECT Id, Name, UserRole.Name FROM User WHERE IsActive = true AND Name LIKE '%${soqlEscape(name)}%' LIMIT 6`);
  if (!users.length) return { error: `No active user matching "${name}".` };
  if (users.length > 1) return { ambiguous: users.map(u => u.Name) };
  const sub = await fetchSubtreeOwnerIds(users[0].Id);
  return { ownerIds: sub.ownerIds, selfId: users[0].Id, label: users[0].Name, truncated: sub.truncated };
}

// jarvisCurrentUser — identify the logged-in Salesforce user for THIS
// request/session so JARVIS addresses each person correctly and ADA
// memory keys per user. Runs inside the per-request connStore.run(), so
// getConn() returns the current session's connection (carrying the
// userInfo captured at OAuth callback). Resolves via Id (preferred) or
// Username. Best-effort: any failure returns null and the caller falls
// back to a neutral address.
async function jarvisCurrentUser() {
  try {
    const conn = getConn();
    const ui = conn && conn.userInfo;
    if (!ui) return null;
    let whereClause;
    if (ui.id) whereClause = `Id = '${soqlEscape(ui.id)}'`;
    else if (ui.username) whereClause = `Username = '${soqlEscape(ui.username)}'`;
    else return null;
    const rows = await soql(`SELECT Id, FirstName, Name, Title, UserRole.Name, Profile.Name FROM User WHERE ${whereClause} LIMIT 1`);
    if (!rows.length) return null;
    const u = rows[0];
    const firstName = u.FirstName || (u.Name ? String(u.Name).split(' ')[0] : null);
    const title = u.Title || null;
    const role = (u.UserRole && u.UserRole.Name) || null;
    const blob = `${title || ''} ${role || ''}`.toLowerCase();
    let roleLabel;
    if (/(vice president|\bvp\b|\brvp\b|director|chief|head of|general manager)/.test(blob)) {
      roleLabel = 'Sales Leadership';
    } else if (/(sales manager|sales leader)/.test(blob)) {
      roleLabel = 'Sales Manager';
    } else if (/(account executive|account manager|strategic account manager|customer success|renewals specialist)/.test(blob)) {
      roleLabel = 'Sales Rep / CSM';
    } else {
      roleLabel = 'Advantive team member';
    }
    return { id: u.Id || null, firstName, name: u.Name || null, title, role, roleLabel };
  } catch (e) {
    console.error('jarvis tool jarvisCurrentUser error:', e.message);
    return null;
  }
}

// score_opportunity — Salesforce-only port of the agent's score_deal.
async function jarvisScoreOpportunity({ query }) {
  try {
    if (!query || !String(query).trim()) return { error: 'No search text provided.' };
    const rows = await soql(`
      SELECT Id, Name, Account.Name, Owner.Name, StageName, Amount, CloseDate, LastActivityDate, NextStep,
             Primary_Competitor_Formula__c, sbaa__ApprovalStatus__c,
             (SELECT Contact.Name, Contact.Title, Role, IsPrimary FROM OpportunityContactRoles)
      FROM Opportunity
      WHERE Name LIKE '%${soqlEscape(query)}%'
      ORDER BY CloseDate DESC
      LIMIT 10
    `);
    if (!rows.length) return { error: 'no match' };
    if (rows.length > 1) {
      return {
        matches: rows.map(o => ({
          name: o.Name, account: (o.Account && o.Account.Name) || null,
          owner: (o.Owner && o.Owner.Name) || null, stage: o.StageName,
          amount: o.Amount, closeDate: o.CloseDate
        })),
        note: 'Multiple matches — ask the user which opportunity they mean.'
      };
    }
    const opp = rows[0];
    const DAY = 86400000;
    const today = new Date(); today.setHours(0, 0, 0, 0);
    const parseSf = (s) => { if (!s) return null; const [y, m, d] = String(s).slice(0, 10).split('-').map(Number); if (!y || !m || !d) return null; return new Date(y, m - 1, d); };

    const la = parseSf(opp.LastActivityDate);
    const daysStale = la ? Math.floor((today - la) / DAY) : 60; // null => treat as >=60
    const cd = parseSf(opp.CloseDate);
    const daysToClose = cd ? Math.floor((cd - today) / DAY) : null;
    const stage = opp.StageName || '';
    const earlyStages = ['Prospecting', 'Qualification', 'Needs Analysis', 'Discovery'];
    const lateStages = ['Proposal', 'Negotiation'];
    const lateStage = lateStages.includes(stage);
    const hasCompetitor = !!(opp.Primary_Competitor_Formula__c && String(opp.Primary_Competitor_Formula__c).trim());
    const crs = (opp.OpportunityContactRoles && opp.OpportunityContactRoles.records) || [];
    const titles = crs.map(cr => (cr.Contact && cr.Contact.Title) || '').filter(Boolean);
    const hasExec = titles.some(t => adaTitleIsExec(t));
    const nextStepBlank = !opp.NextStep || String(opp.NextStep).trim() === '';

    // SELLING HEALTH
    let selling = 100;
    const sellingFired = [];
    if (daysStale >= 60) { selling -= 30; sellingFired.push('Stalled — no activity 60+ days'); }
    else if (daysStale >= 30) { selling -= 25; sellingFired.push('Slowing — no activity 30-59 days'); }
    else if (daysStale >= 14) { selling -= 15; sellingFired.push('Cooling — no activity 14-29 days'); }
    if (daysToClose !== null && daysToClose < 0) { selling -= 25; sellingFired.push('Close date slipped'); }
    if (earlyStages.includes(stage) && daysToClose !== null && daysToClose > 0 && daysToClose <= 14) { selling -= 15; sellingFired.push('Early stage, imminent close'); }
    if (lateStage && hasCompetitor && daysStale >= 14) { selling -= 10; sellingFired.push('Late stage + competitor + slowing'); }
    if (opp.sbaa__ApprovalStatus__c === 'Rejected') { selling -= 20; sellingFired.push('OM rejection'); }
    if (lateStage && !hasExec) { selling -= 10; sellingFired.push('No exec power'); }
    if (lateStage && crs.length <= 1) { selling -= 10; sellingFired.push('Single-threaded'); }
    if (nextStepBlank) { selling -= 15; sellingFired.push('No next step'); }
    selling = Math.max(0, Math.min(100, selling));

    // DATA QUALITY
    let dataq = 100;
    const dataqFired = [];
    if (lateStage && !hasCompetitor) { dataq -= 15; dataqFired.push('Late stage, missing competitor'); }
    if (lateStage && crs.length === 0) { dataq -= 10; dataqFired.push('Late stage, no contact roles'); }
    if (!opp.Amount || opp.Amount === 0) { dataq -= 15; dataqFired.push('Amount null or zero'); }
    dataq = Math.max(0, Math.min(100, dataq));

    const band = (s) => s >= 80 ? 'Healthy' : s >= 60 ? 'Watch' : s >= 40 ? 'At Risk' : 'Critical';

    return {
      opportunity: {
        name: opp.Name, account: (opp.Account && opp.Account.Name) || null,
        owner: (opp.Owner && opp.Owner.Name) || null, stage: opp.StageName,
        amount: opp.Amount, closeDate: opp.CloseDate,
        // Ground-truth fields so the model never has to infer them:
        nextStep: nextStepBlank ? null : String(opp.NextStep),
        lastActivityDate: opp.LastActivityDate || null,
        hasRecentActivity: la ? (daysStale <= 30) : false,
        competitor: hasCompetitor ? String(opp.Primary_Competitor_Formula__c) : null,
        hasContactRole: crs.length > 0,
        hasExecContact: hasExec,
        contacts: adaContactsFromRoles(crs)
      },
      sellingHealth: { score: selling, band: band(selling), firedRules: sellingFired },
      dataQuality: { score: dataq, band: band(dataq), firedRules: dataqFired },
      note: 'Salesforce-only score — Glyphic/call signals (sentiment, MEDDICC from calls) are NOT included.'
    };
  } catch (e) {
    console.error('jarvis tool score_opportunity error:', e.message);
    return { error: 'Failed to score opportunity.' };
  }
}

// win_loss_summary — Salesforce-only port; mirrors /api/win-loss, scoped.
async function jarvisWinLossSummary({ owner, days }) {
  try {
    const scope = await jarvisResolveOwner(owner);
    if (scope.error) return { error: scope.error };
    if (scope.ambiguous) return { ambiguous: scope.ambiguous };
    const SCOPE = scopeFilter(scope);
    const N = Number.isFinite(Number(days)) && Number(days) > 0 ? Math.floor(Number(days)) : 90;

    const wonQ = await soql(`SELECT COUNT(Id) cnt, SUM(convertCurrency(Amount)) usd FROM Opportunity WHERE IsClosed = true AND IsWon = true AND CloseDate = LAST_N_DAYS:${N}${SCOPE}`);
    const lostAllQ = await soql(`SELECT COUNT(Id) cnt, SUM(convertCurrency(Amount)) usd FROM Opportunity WHERE IsClosed = true AND IsWon = false AND CloseDate = LAST_N_DAYS:${N}${SCOPE}`);
    const lostAdminQ = await soql(`SELECT COUNT(Id) cnt, SUM(convertCurrency(Amount)) usd FROM Opportunity WHERE IsClosed = true AND IsWon = false AND CloseDate = LAST_N_DAYS:${N} AND Loss_Reason_Category__c IN ('Invalid/Duplicate','Inactive / Data Hygiene','Business Changes')${SCOPE}`);
    const reasonsQ = await soql(`SELECT Loss_Reason_Category__c c, COUNT(Id) n FROM Opportunity WHERE IsClosed = true AND IsWon = false AND CloseDate = LAST_N_DAYS:${N}${SCOPE} GROUP BY Loss_Reason_Category__c ORDER BY COUNT(Id) DESC LIMIT 6`);

    const wonCnt = (wonQ[0] && wonQ[0].cnt) || 0;
    const wonUsd = (wonQ[0] && wonQ[0].usd) || 0;
    const lostAllCnt = (lostAllQ[0] && lostAllQ[0].cnt) || 0;
    const lostAllUsd = (lostAllQ[0] && lostAllQ[0].usd) || 0;
    const lostAdminCnt = (lostAdminQ[0] && lostAdminQ[0].cnt) || 0;
    const lostAdminUsd = (lostAdminQ[0] && lostAdminQ[0].usd) || 0;
    const lostSubstCnt = lostAllCnt - lostAdminCnt;
    const lostSubstUsd = lostAllUsd - lostAdminUsd;
    const winRateSubstantive = (wonCnt + lostSubstCnt) > 0
      ? Math.round((wonCnt / (wonCnt + lostSubstCnt)) * 100)
      : 100;

    return {
      scope: scope.label,
      windowDays: N,
      won: { count: wonCnt, usd: wonUsd },
      lostAll: { count: lostAllCnt, usd: lostAllUsd },
      lostAdministrative: { count: lostAdminCnt, usd: lostAdminUsd },
      lostSubstantive: { count: lostSubstCnt, usd: lostSubstUsd },
      substantiveWinRatePct: winRateSubstantive,
      topLossReasons: reasonsQ.map(r => ({ reason: r.c || '(none)', count: r.n })),
      truncated: scope.truncated || false
    };
  } catch (e) {
    console.error('jarvis tool win_loss_summary error:', e.message);
    return { error: 'Failed to summarize win/loss.' };
  }
}

// crm_hygiene — Salesforce-only port; mirrors /api/hygiene style, scoped.
async function jarvisCrmHygiene({ owner }) {
  try {
    const scope = await jarvisResolveOwner(owner);
    if (scope.error) return { error: scope.error };
    if (scope.ambiguous) return { ambiguous: scope.ambiguous };
    const SCOPE = scopeFilter(scope);
    const WINDOW = `IsClosed = false AND CloseDate = NEXT_N_DAYS:180 AND Amount > 0`;

    const totalQ = await soql(`SELECT COUNT(Id) cnt FROM Opportunity WHERE ${WINDOW}${SCOPE}`);
    const missingNextQ = await soql(`SELECT COUNT(Id) cnt FROM Opportunity WHERE ${WINDOW} AND NextStep = null${SCOPE}`);
    const staleQ = await soql(`SELECT COUNT(Id) cnt FROM Opportunity WHERE ${WINDOW} AND (LastActivityDate < N_DAYS_AGO:30 OR LastActivityDate = null)${SCOPE}`);
    const lateMissingCompQ = await soql(`SELECT COUNT(Id) cnt FROM Opportunity WHERE ${WINDOW} AND StageName IN ('Proposal','Negotiation') AND Primary_Competitor_Formula__c = null${SCOPE}`);

    const total = (totalQ[0] && totalQ[0].cnt) || 0;
    const missingNext = (missingNextQ[0] && missingNextQ[0].cnt) || 0;
    const stale = (staleQ[0] && staleQ[0].cnt) || 0;
    const lateMissingComp = (lateMissingCompQ[0] && lateMissingCompQ[0].cnt) || 0;
    const pct = (n) => total ? Math.round((n / total) * 100) : 0;

    return {
      scope: scope.label,
      total,
      missingNextStep: { count: missingNext, pct: pct(missingNext) },
      staleActivity: { count: stale, pct: pct(stale) },
      lateStageMissingCompetitor: { count: lateMissingComp },
      truncated: scope.truncated || false
    };
  } catch (e) {
    console.error('jarvis tool crm_hygiene error:', e.message);
    return { error: 'Failed to assess CRM hygiene.' };
  }
}

// renewals_for — mirrors /api/renewals-by-bucket, scoped to one owner.
async function jarvisRenewalsFor({ owner }) {
  try {
    const scope = await jarvisResolveOwner(owner);
    if (scope.error) return { error: scope.error };
    if (scope.ambiguous) return { ambiguous: scope.ambiguous };
    const SCOPE = scopeFilter(scope);
    const opps = await soql(`
      SELECT Id, Name, Account.Name, Owner.Name, convertCurrency(Amount) Amount, CurrencyIsoCode, CloseDate, StageName
      FROM Opportunity
      WHERE IsClosed = false
        AND Type = 'Existing Business'
        AND (Subtype__c = 'Contract Renewal' OR Subtype__c LIKE '%Renewal%')
        AND CloseDate <= NEXT_N_DAYS:120
        AND Amount > 0${SCOPE}
      ORDER BY CloseDate ASC
      LIMIT 5000
    `);
    const today = new Date(); today.setHours(0, 0, 0, 0);
    const dayDiff = (s) => { const cd = new Date(s); cd.setHours(0, 0, 0, 0); return Math.floor((cd - today) / 86400000); };
    const buckets = {
      past_due: { count: 0, usd: 0 }, t30: { count: 0, usd: 0 }, t45: { count: 0, usd: 0 },
      t60: { count: 0, usd: 0 }, t90: { count: 0, usd: 0 }, t120: { count: 0, usd: 0 }
    };
    for (const o of opps) {
      const days = dayDiff(o.CloseDate);
      const amt = o.Amount || 0; // convertCurrency => USD-normalized
      let k;
      if (days < 0) k = 'past_due';
      else if (days <= 30) k = 't30';
      else if (days <= 45) k = 't45';
      else if (days <= 60) k = 't60';
      else if (days <= 90) k = 't90';
      else k = 't120';
      buckets[k].count += 1; buckets[k].usd += amt;
    }
    const top = opps.slice(0, 5).map(o => adaWithRelativeClose({
      name: o.Name, account: (o.Account && o.Account.Name) || null,
      amount: o.Amount, closeDate: o.CloseDate
    }, o.CloseDate, today));
    return { scope: scope.label, buckets, top_renewals: top, truncated: scope.truncated || false };
  } catch (e) {
    console.error('jarvis tool renewals_for error:', e.message);
    return { error: 'Failed to fetch renewals.' };
  }
}

// pipeline_for — mirrors /api/pipeline-health, scoped to one owner.
async function jarvisPipelineFor({ owner }) {
  try {
    const scope = await jarvisResolveOwner(owner);
    if (scope.error) return { error: scope.error };
    if (scope.ambiguous) return { ambiguous: scope.ambiguous };
    const SCOPE = scopeFilter(scope);
    const records = await soql(`
      SELECT StageName, COUNT(Id) deal_count, SUM(convertCurrency(Amount)) total_usd
      FROM Opportunity
      WHERE IsClosed = false
        AND Amount > 0${SCOPE}
      GROUP BY StageName
      ORDER BY StageName
    `);
    const total_usd = records.reduce((s, r) => s + (r.total_usd || 0), 0);
    const total_deals = records.reduce((s, r) => s + (r.deal_count || 0), 0);
    return {
      scope: scope.label,
      total_usd, total_deals,
      by_stage: records.map(r => ({ stage: r.StageName, count: r.deal_count, usd: r.total_usd || 0 })),
      truncated: scope.truncated || false
    };
  } catch (e) {
    console.error('jarvis tool pipeline_for error:', e.message);
    return { error: 'Failed to fetch pipeline.' };
  }
}

// deals_at_risk_for — mirrors /api/deal-risk, scoped, top ~8 flagged.
async function jarvisDealsAtRiskFor({ owner }) {
  try {
    const scope = await jarvisResolveOwner(owner);
    if (scope.error) return { error: scope.error };
    if (scope.ambiguous) return { ambiguous: scope.ambiguous };
    const SCOPE = scopeFilter(scope);
    const records = await soql(`
      SELECT Id, Name, Account.Name, Owner.Name, StageName, convertCurrency(Amount) Amount, CloseDate, LastActivityDate, NextStep,
             Primary_Competitor_Formula__c,
             (SELECT Contact.Name, Contact.Title, Role, IsPrimary FROM OpportunityContactRoles)
      FROM Opportunity
      WHERE IsClosed = false AND Amount > 0
        AND CloseDate >= LAST_N_DAYS:180${SCOPE}
      ORDER BY Amount DESC
      LIMIT 2000
    `);
    const DAY = 86400000;
    const today = new Date();
    const parseSf = (s) => { if (!s) return null; const [y, m, d] = String(s).slice(0, 10).split('-').map(Number); if (!y || !m || !d) return null; return new Date(y, m - 1, d); };
    const evaluated = records.map(opp => {
      let daysSinceActivity = null;
      const la = parseSf(opp.LastActivityDate);
      if (la) daysSinceActivity = Math.floor((today - la) / DAY);
      const crs = (opp.OpportunityContactRoles && opp.OpportunityContactRoles.records) || [];
      const titles = crs.map(cr => (cr.Contact && cr.Contact.Title) || '').filter(Boolean);
      const hasExec = titles.some(t => adaTitleIsExec(t));
      let daysToClose = null;
      const cd = parseSf(opp.CloseDate);
      if (cd) daysToClose = Math.floor((cd - today) / DAY);
      const flags = [];
      const lateStage = opp.StageName === 'Proposal' || opp.StageName === 'Negotiation';
      const nearClose = (daysToClose !== null && daysToClose <= 90 && daysToClose >= 0);
      if (!hasExec && (lateStage || nearClose)) flags.push('No exec power');
      if (crs.length <= 1) flags.push('Single-threaded');
      if (opp.LastActivityDate == null || (daysSinceActivity !== null && daysSinceActivity > 30)) flags.push(`No activity ${daysSinceActivity ?? '—'}d`);
      if (daysToClose !== null && daysToClose < 0) flags.push('Slipped close date');
      const nextStepBlank = !opp.NextStep || String(opp.NextStep).trim() === '';
      if (nextStepBlank) flags.push('No next step');
      const hasCompetitor = !!(opp.Primary_Competitor_Formula__c && String(opp.Primary_Competitor_Formula__c).trim());
      return adaWithRelativeClose({
        name: opp.Name, account: (opp.Account && opp.Account.Name) || null,
        owner: (opp.Owner && opp.Owner.Name) || null, stage: opp.StageName,
        amount: opp.Amount, closeDate: opp.CloseDate, flags,
        // Ground-truth fields:
        nextStep: nextStepBlank ? null : String(opp.NextStep),
        lastActivityDate: opp.LastActivityDate || null,
        hasRecentActivity: daysSinceActivity !== null && daysSinceActivity <= 30,
        competitor: hasCompetitor ? String(opp.Primary_Competitor_Formula__c) : null,
        hasContactRole: crs.length > 0,
        hasExecContact: hasExec,
        contacts: adaContactsFromRoles(crs)
      }, opp.CloseDate);
    });
    const flagged = evaluated.filter(d => d.flags.length >= 1);
    flagged.sort((a, b) => (b.flags.length - a.flags.length) || ((b.amount || 0) - (a.amount || 0)));
    return { scope: scope.label, flagged_count: flagged.length, deals: flagged.slice(0, 8), truncated: scope.truncated || false };
  } catch (e) {
    console.error('jarvis tool deals_at_risk_for error:', e.message);
    return { error: 'Failed to fetch deals at risk.' };
  }
}

// find_opportunity — flexible deal lookup. Accepts SEPARATE optional params
// so a request like "Renee Ashford's renewal with Halden Group" decomposes
// into owner='Renee Ashford', keyword='Halden Group', isRenewal=true.
//   keyword   — matched against Opportunity Name OR Account.Name via LIKE
//   owner     — a person name → resolved to Owner.Name via jarvisResolveOwner
//   isRenewal / type — when true (or type='renewal'), also require Name LIKE '%renewal%'
//   status    — 'open' | 'closed' | 'any' (default 'any')
// Legacy `query` is still honored (used as the keyword) so nothing regresses.
async function jarvisFindOpportunity({ query, keyword, owner, isRenewal, type, status }) {
  try {
    // Back-compat: treat legacy `query` as keyword if keyword not supplied.
    const kw = (keyword !== undefined && keyword !== null && String(keyword).trim())
      ? String(keyword).trim()
      : (query && String(query).trim() ? String(query).trim() : '');

    const where = [];

    if (kw) {
      const esc = soqlEscape(kw);
      where.push(`(Name LIKE '%${esc}%' OR Account.Name LIKE '%${esc}%')`);
    }

    // Owner: resolve a person name to their owner-scope ids and constrain by them.
    let ownerScope = null;
    if (owner && String(owner).trim()) {
      ownerScope = await jarvisResolveOwner(owner);
      if (ownerScope.error) return { error: ownerScope.error };
      if (ownerScope.ambiguous) return { ambiguous: ownerScope.ambiguous };
      if (ownerScope.ownerIds && ownerScope.ownerIds.length) {
        const ids = ownerScope.ownerIds.map(id => `'${soqlEscape(id)}'`).join(', ');
        where.push(`OwnerId IN (${ids})`);
      }
    }

    // Renewal filter: require the word "renewal" in the opportunity name.
    const wantRenewal = isRenewal === true
      || (typeof type === 'string' && type.toLowerCase().includes('renewal'));
    if (wantRenewal) where.push(`Name LIKE '%renewal%'`);

    // Status filter (default 'any').
    const st = (status || 'any').toLowerCase();
    if (st === 'open') where.push('IsClosed = false');
    else if (st === 'closed') where.push('IsClosed = true');

    if (!where.length) return { error: 'No search text provided.' };

    const whereClause = `WHERE ${where.join(' AND ')}`;
    const rows = await soql(`
      SELECT Id, Name, Account.Name, Owner.Name, StageName, IsClosed, IsWon,
             convertCurrency(Amount) Amount, CloseDate, NextStep, LastActivityDate,
             (SELECT Contact.Name, Contact.Title, Role, IsPrimary FROM OpportunityContactRoles)
      FROM Opportunity
      ${whereClause}
      ORDER BY CloseDate DESC
      LIMIT 10
    `);

    const DAY = 86400000;
    const today = new Date(); today.setHours(0, 0, 0, 0);
    const parseSf = (s) => { if (!s) return null; const [y, m, d] = String(s).slice(0, 10).split('-').map(Number); if (!y || !m || !d) return null; return new Date(y, m - 1, d); };

    return {
      scope: ownerScope ? ownerScope.label : 'org-wide',
      note: 'amounts are USD (currency-normalized)',
      matches: rows.map(o => {
        const crs = (o.OpportunityContactRoles && o.OpportunityContactRoles.records) || [];
        const titles = crs.map(cr => (cr.Contact && cr.Contact.Title) || '').filter(Boolean);
        const hasExecContact = titles.some(t => adaTitleIsExec(t));
        const ns = (o.NextStep && String(o.NextStep).trim()) ? String(o.NextStep) : null;
        const la = parseSf(o.LastActivityDate);
        const daysSinceActivity = la ? Math.floor((today - la) / DAY) : null;
        const hasRecentActivity = daysSinceActivity !== null && daysSinceActivity <= 30;
        return adaWithRelativeClose({
          name: o.Name, account: (o.Account && o.Account.Name) || null,
          owner: (o.Owner && o.Owner.Name) || null, stage: o.StageName,
          amount: o.Amount, closeDate: o.CloseDate,
          isClosed: !!o.IsClosed, isWon: !!o.IsWon,
          nextStep: ns,
          lastActivityDate: o.LastActivityDate || null,
          hasRecentActivity,
          hasContactRole: crs.length > 0,
          hasExecContact,
          contacts: adaContactsFromRoles(crs)
        }, o.CloseDate, today);
      })
    };
  } catch (e) {
    console.error('jarvis tool find_opportunity error:', e.message);
    return { error: 'Failed to search opportunities.' };
  }
}

// query_opportunities — flexible count/list of opps for a person (whole
// team/book by default) or org-wide, with open/closed, close-date and
// stage filters. Answers "how many", counts, and filtered deal questions.
async function jarvisQueryOpportunities({ owner, ownerOnly, status, closeMonth, closeStart, closeEnd, stage }) {
  try {
    let r = null;
    let ownerIds = null;
    if (owner && String(owner).trim()) {
      r = await jarvisResolveOwner(owner);
      if (r.error) return { error: r.error };
      if (r.ambiguous) return { ambiguous: r.ambiguous };
      ownerIds = ownerOnly ? [r.selfId] : r.ownerIds;
    }

    const st = (status || 'open').toLowerCase();
    const where = [];
    if (st === 'open') where.push('IsClosed = false');
    else if (st === 'closed') where.push('IsClosed = true');
    // "all" => no IsClosed filter.
    where.push('Amount > 0'); // match dashboard convention: count only deals with a positive amount

    if (ownerIds) {
      const ids = ownerIds.map(id => `'${soqlEscape(id)}'`).join(', ');
      where.push(`OwnerId IN (${ids})`);
    }

    if (closeMonth && /^\d{4}-\d{2}$/.test(closeMonth)) {
      const [y, m] = closeMonth.split('-').map(Number);
      const first = `${closeMonth}-01`;
      const lastDay = new Date(y, m, 0).getDate(); // day 0 of next month = last day of this month
      const last = `${closeMonth}-${String(lastDay).padStart(2, '0')}`;
      where.push(`CloseDate >= ${first}`);
      where.push(`CloseDate <= ${last}`);
    } else {
      if (closeStart && /^\d{4}-\d{2}-\d{2}$/.test(closeStart)) where.push(`CloseDate >= ${closeStart}`);
      if (closeEnd && /^\d{4}-\d{2}-\d{2}$/.test(closeEnd)) where.push(`CloseDate <= ${closeEnd}`);
    }

    if (stage && String(stage).trim()) where.push(`StageName = '${soqlEscape(stage)}'`);

    const whereClause = where.length ? `WHERE ${where.join(' AND ')}` : '';

    const agg = await soql(`SELECT COUNT(Id) cnt, SUM(convertCurrency(Amount)) totalAmount FROM Opportunity ${whereClause}`);
    const cnt = (agg[0] && agg[0].cnt) || 0;
    const totalAmount = (agg[0] && agg[0].totalAmount) || 0;

    const rows = await soql(`SELECT Id, Name, Account.Name, Owner.Name, StageName, convertCurrency(Amount) Amount, CurrencyIsoCode, CloseDate FROM Opportunity ${whereClause} ORDER BY Amount DESC NULLS LAST LIMIT 15`);

    return {
      scope: r ? r.label : 'org-wide',
      ownerScope: ownerOnly ? 'personal' : 'team',
      count: cnt,
      approxTotalAmount: totalAmount,
      note: 'amounts are USD (currency-normalized)',
      sample: rows.map(o => ({
        name: o.Name,
        account: (o.Account && o.Account.Name) || null,
        owner: (o.Owner && o.Owner.Name) || null,
        stage: o.StageName,
        amount: o.Amount,
        currency: o.CurrencyIsoCode,
        closeDate: o.CloseDate
      })),
      truncated: r ? r.truncated : false
    };
  } catch (e) {
    console.error('jarvis tool query_opportunities error:', e.message);
    return { error: 'Failed to query opportunities.' };
  }
}

// top_opportunities — generic rank / top-N / sort over opportunities for a
// person's team (or org-wide), with open/closed status, optional stage, sort
// by amount or close date, and optional risk filters (slipped close date,
// missing next step, stalled/no recent activity) consistent with the
// deals_at_risk logic. Answers "top/highest/largest/biggest/slipped N ... by
// amount/close date" compositional questions. Aggregate dollar amounts are
// currency-normalized to corporate currency (USD) via convertCurrency.
async function jarvisTopOpportunities({ owner, ownerOnly, status, stage, sortBy, order, limit, slipped, missingNextStep, stalled }) {
  try {
    let r = null;
    let ownerIds = null;
    if (owner && String(owner).trim()) {
      r = await jarvisResolveOwner(owner);
      if (r.error) return { error: r.error };
      if (r.ambiguous) return { ambiguous: r.ambiguous };
      ownerIds = ownerOnly ? [r.selfId] : r.ownerIds;
    }

    const st = (status || 'open').toLowerCase();
    const where = [];
    if (st === 'closed') where.push('IsClosed = true');
    else where.push('IsClosed = false'); // default open
    where.push('Amount > 0'); // match dashboard convention: only deals with a positive amount

    if (ownerIds) {
      const ids = ownerIds.map(id => `'${soqlEscape(id)}'`).join(', ');
      where.push(`OwnerId IN (${ids})`);
    }

    if (stage && String(stage).trim()) where.push(`StageName = '${soqlEscape(stage)}'`);

    // Risk filters — mirror deals_at_risk_for definitions.
    if (slipped) where.push('CloseDate < TODAY'); // slipped close date (open deals only via status above)
    if (missingNextStep) where.push('NextStep = null');
    if (stalled) where.push('(LastActivityDate < N_DAYS_AGO:30 OR LastActivityDate = null)');

    const whereClause = where.length ? `WHERE ${where.join(' AND ')}` : '';

    // Sorting.
    const field = (String(sortBy || 'amount').toLowerCase() === 'closedate') ? 'CloseDate' : 'Amount';
    const dir = (String(order || 'desc').toLowerCase() === 'asc') ? 'ASC' : 'DESC';
    const orderClause = field === 'Amount'
      ? `ORDER BY Amount ${dir} NULLS LAST`
      : `ORDER BY CloseDate ${dir} NULLS LAST`;

    // Limit: default 5, cap at 25.
    let lim = Number.isFinite(Number(limit)) && Number(limit) > 0 ? Math.floor(Number(limit)) : 5;
    lim = Math.min(lim, 25);

    const DAY = 86400000;
    const today = new Date(); today.setHours(0, 0, 0, 0);
    const parseSf = (s) => { if (!s) return null; const [y, m, d] = String(s).slice(0, 10).split('-').map(Number); if (!y || !m || !d) return null; return new Date(y, m - 1, d); };

    const rows = await soql(`
      SELECT Id, Name, Account.Name, Owner.Name, StageName, convertCurrency(Amount) Amount, CloseDate, LastActivityDate, NextStep,
             Primary_Competitor_Formula__c,
             (SELECT Contact.Name, Contact.Title, Role, IsPrimary FROM OpportunityContactRoles)
      FROM Opportunity ${whereClause}
      ${orderClause}
      LIMIT ${lim}
    `);

    const deals = rows.map(o => {
      const flags = [];
      const cd = parseSf(o.CloseDate);
      const daysToClose = cd ? Math.floor((cd - today) / DAY) : null;
      const la = parseSf(o.LastActivityDate);
      const daysSinceActivity = la ? Math.floor((today - la) / DAY) : null;
      const nextStepBlank = !o.NextStep || String(o.NextStep).trim() === '';
      if (!o.IsClosed && daysToClose !== null && daysToClose < 0) flags.push('Slipped close date');
      if (nextStepBlank) flags.push('No next step');
      if (o.LastActivityDate == null || (daysSinceActivity !== null && daysSinceActivity > 30)) flags.push(`No activity ${daysSinceActivity ?? '—'}d`);
      const crs = (o.OpportunityContactRoles && o.OpportunityContactRoles.records) || [];
      const titles = crs.map(cr => (cr.Contact && cr.Contact.Title) || '').filter(Boolean);
      const hasExecContact = titles.some(t => adaTitleIsExec(t));
      const hasCompetitor = !!(o.Primary_Competitor_Formula__c && String(o.Primary_Competitor_Formula__c).trim());
      return adaWithRelativeClose({
        name: o.Name, account: (o.Account && o.Account.Name) || null,
        owner: (o.Owner && o.Owner.Name) || null, stage: o.StageName,
        amount: o.Amount, closeDate: o.CloseDate, flags,
        // Ground-truth fields:
        nextStep: nextStepBlank ? null : String(o.NextStep),
        lastActivityDate: o.LastActivityDate || null,
        hasRecentActivity: daysSinceActivity !== null && daysSinceActivity <= 30,
        competitor: hasCompetitor ? String(o.Primary_Competitor_Formula__c) : null,
        hasContactRole: crs.length > 0,
        hasExecContact
      }, o.CloseDate, today);
    });

    return {
      scope: r ? r.label : 'org-wide',
      ownerScope: ownerOnly ? 'personal' : 'team',
      status: st,
      sortedBy: field === 'Amount' ? 'amount' : 'closeDate',
      order: dir.toLowerCase(),
      count: deals.length,
      note: 'amounts are USD (currency-normalized)',
      deals,
      truncated: r ? r.truncated : false
    };
  } catch (e) {
    console.error('jarvis tool top_opportunities error:', e.message);
    return { error: 'Failed to rank opportunities.' };
  }
}

// ---------- ADA scope resolver that DEFAULTS to the logged-in user ----------
// Several newer tools (activities, forecast, brand, calendar) should default
// to the caller's own team scope when no `owner` is given — matching how the
// dashboard scopes to the logged-in user. When `owner` IS given, behave like
// jarvisResolveOwner (person -> their downline; 'org'/'all' -> org-wide).
// Returns { ownerIds, label, truncated } or { error } / { ambiguous }.
// Never throws on the happy path; callers still wrap in try/catch.
async function jarvisResolveScopeDefaultSelf(owner) {
  // Explicit org-wide request.
  if (owner && /^(org|all|company|everyone|org-wide|overall)$/i.test(String(owner).trim())) {
    return { ownerIds: null, label: 'org-wide' };
  }
  // A named person -> use the existing resolver (handles error/ambiguous).
  if (owner && String(owner).trim()) {
    return await jarvisResolveOwner(owner);
  }
  // No owner -> default to the logged-in user's team subtree (self if they
  // manage no one), mirroring /api/jarvis-briefing's behaviour.
  try {
    const user = await jarvisCurrentUser();
    if (user && user.id) {
      const sub = await fetchSubtreeOwnerIds(user.id);
      return {
        ownerIds: sub.ownerIds,
        selfId: user.id,
        label: (user.firstName || user.name || 'your') + "'s team",
        truncated: sub.truncated,
      };
    }
  } catch (e) { /* fall through to org-wide */ }
  return { ownerIds: null, label: 'org-wide' };
}

// activities_for — Tasks + Events (+ Opportunity stage changes) for a person's
// team (or org-wide), mirroring the SOQL in /api/activity-day. Scopes Task /
// Event by their OwnerId and stage changes via the owning Opportunity's
// OwnerId. Defaults to the logged-in user's team and to YESTERDAY when no date
// is given (the common "what happened yesterday" question).
async function jarvisActivitiesFor({ owner, date, relative }) {
  try {
    const scope = await jarvisResolveScopeDefaultSelf(owner);
    if (scope.error) return { error: scope.error };
    if (scope.ambiguous) return { ambiguous: scope.ambiguous };

    // Resolve the target day. Priority: explicit `date` (YYYY-MM-DD) >
    // `relative` ('today'/'yesterday'/'tomorrow') > default 'yesterday'.
    const base = adaTodayMidnight();
    function isoOf(d) {
      const y = d.getFullYear();
      const m = String(d.getMonth() + 1).padStart(2, '0');
      const dd = String(d.getDate()).padStart(2, '0');
      return `${y}-${m}-${dd}`;
    }
    let targetIso;
    let resolvedLabel;
    if (date && /^\d{4}-\d{2}-\d{2}$/.test(String(date).trim())) {
      targetIso = String(date).trim();
      resolvedLabel = targetIso;
    } else {
      const rel = String(relative || 'yesterday').toLowerCase().trim();
      const d = new Date(base.getTime());
      if (rel === 'today') { /* base */ resolvedLabel = 'today'; }
      else if (rel === 'tomorrow') { d.setDate(d.getDate() + 1); resolvedLabel = 'tomorrow'; }
      else { d.setDate(d.getDate() - 1); resolvedLabel = 'yesterday'; } // default yesterday
      targetIso = isoOf(d);
    }

    // Single-day bounds (Date literal for ActivityDate, DateTime for CreatedDate).
    const dayStart = `${targetIso}T00:00:00Z`;
    const nd = new Date(`${targetIso}T00:00:00Z`);
    nd.setUTCDate(nd.getUTCDate() + 1);
    const nextIso = nd.toISOString().slice(0, 10);
    const nextDayStart = `${nextIso}T00:00:00Z`;

    // Owner scoping. Task/Event scoped by their OwnerId (the activity owner);
    // stage changes scoped via the owning Opportunity's OwnerId.
    let ownerFilter = '';      // for Task / Event (own OwnerId)
    let oppOwnerFilter = '';   // for OpportunityFieldHistory (semi-join)
    if (scope.ownerIds && scope.ownerIds.length) {
      const ids = scope.ownerIds.map(id => `'${soqlEscape(id)}'`).join(',');
      ownerFilter = ` AND OwnerId IN (${ids})`;
      oppOwnerFilter = ` AND OpportunityId IN (SELECT Id FROM Opportunity WHERE OwnerId IN (${ids}))`;
    }

    // 1. Tasks
    const taskRecords = await soql(`
      SELECT Id, Subject, Type, ActivityDate, WhatId, What.Name, Owner.Name
      FROM Task
      WHERE ActivityDate = ${targetIso}${ownerFilter}
      ORDER BY CreatedDate DESC
      LIMIT 200
    `);
    // 2. Events
    const eventRecords = await soql(`
      SELECT Id, Subject, Type, ActivityDate, ActivityDateTime, WhatId, What.Name, Owner.Name
      FROM Event
      WHERE ActivityDate = ${targetIso}${ownerFilter}
      ORDER BY ActivityDateTime ASC NULLS LAST
      LIMIT 200
    `);
    // 3. Opportunity stage changes
    const stageRecords = await soql(`
      SELECT Id, OpportunityId, Opportunity.Name, Opportunity.Account.Name,
             Opportunity.Owner.Name, OldValue, NewValue, CreatedDate
      FROM OpportunityFieldHistory
      WHERE CreatedDate >= ${dayStart} AND CreatedDate < ${nextDayStart}
        AND Field = 'StageName'${oppOwnerFilter}
      ORDER BY CreatedDate DESC
      LIMIT 200
    `);

    const activities = [];
    for (const r of taskRecords) {
      activities.push({
        kind: 'task',
        subject: r.Subject || '(no subject)',
        type: r.Type || null,
        owner: (r.Owner && r.Owner.Name) || null,
        timestamp: r.ActivityDate || null,
        related: (r.What && r.What.Name) || null,
      });
    }
    for (const r of eventRecords) {
      activities.push({
        kind: 'event',
        subject: r.Subject || '(no subject)',
        type: r.Type || null,
        owner: (r.Owner && r.Owner.Name) || null,
        timestamp: r.ActivityDateTime || r.ActivityDate || null,
        related: (r.What && r.What.Name) || null,
      });
    }
    for (const r of stageRecords) {
      const oppName = (r.Opportunity && r.Opportunity.Name) || null;
      const acct = r.Opportunity && r.Opportunity.Account && r.Opportunity.Account.Name;
      activities.push({
        kind: 'stage-change',
        subject: `${oppName || 'Opportunity'}: ${r.OldValue || '(none)'} -> ${r.NewValue || '(none)'}`,
        type: 'Stage change',
        owner: (r.Opportunity && r.Opportunity.Owner && r.Opportunity.Owner.Name) || null,
        timestamp: r.CreatedDate || null,
        related: oppName || acct || null,
      });
    }

    return {
      scope: scope.label,
      date: targetIso,
      dateLabel: resolvedLabel,
      counts: {
        tasks: taskRecords.length,
        events: eventRecords.length,
        stageChanges: stageRecords.length,
        total: activities.length,
      },
      activities: activities.slice(0, 60),
      note: 'Real Task/Event/stage-change records retrieved from Salesforce for the given day.',
      truncated: scope.truncated || false,
    };
  } catch (e) {
    console.error('jarvis tool activities_for error:', e.message);
    return { error: 'Failed to fetch activities.' };
  }
}

// forecast_summary — mirrors /api/forecast-by-category. SUM(convertCurrency
// (Amount)) + counts grouped by ForecastCategoryName for the current fiscal
// quarter, scoped to a person's team (or org-wide). Defaults to org-wide if a
// person isn't named (matches the dashboard's all-up forecast view).
async function jarvisForecastSummary({ owner }) {
  try {
    // Forecast view is leadership-oriented; default to org-wide when no owner.
    const scope = (owner && String(owner).trim())
      ? await jarvisResolveOwner(owner)
      : { ownerIds: null, label: 'org-wide' };
    if (scope.error) return { error: scope.error };
    if (scope.ambiguous) return { ambiguous: scope.ambiguous };
    const SCOPE = scopeFilter(scope);

    const rows = await soql(`
      SELECT ForecastCategoryName cat, SUM(convertCurrency(Amount)) usd, COUNT(Id) cnt
      FROM Opportunity
      WHERE Amount > 0
        AND CloseDate = THIS_FISCAL_QUARTER${SCOPE}
      GROUP BY ForecastCategoryName
    `);

    const ORDER = ['Pipeline', 'Best Case', 'Commit', 'Closed', 'Omitted'];
    const categories = rows.map(r => ({
      category: r.cat || 'Unknown',
      usd: r.usd || 0,
      count: r.cnt || 0,
    }));
    categories.sort((a, b) => {
      const ia = ORDER.indexOf(a.category); const ib = ORDER.indexOf(b.category);
      const ra = ia === -1 ? ORDER.length : ia; const rb = ib === -1 ? ORDER.length : ib;
      return ra !== rb ? ra - rb : a.category.localeCompare(b.category);
    });

    return {
      scope: scope.label,
      period: 'this fiscal quarter',
      categories,
      note: 'USD (currency-normalized). Grouped by ForecastCategoryName for the current fiscal quarter.',
      truncated: scope.truncated || false,
    };
  } catch (e) {
    console.error('jarvis tool forecast_summary error:', e.message);
    return { error: 'Failed to summarize forecast.' };
  }
}

// pipeline_by_brand — mirrors /api/by-product-brand. Product_Brands__c is a
// MULTI-SELECT picklist (cannot GROUP BY), so we pull records and aggregate in
// Node, splitting on ';'. Won dollars -> closed; still-open -> forecast;
// Closed-Lost skipped. This fiscal quarter, scoped, USD-normalized.
async function jarvisPipelineByBrand({ owner }) {
  try {
    const scope = (owner && String(owner).trim())
      ? await jarvisResolveOwner(owner)
      : { ownerIds: null, label: 'org-wide' };
    if (scope.error) return { error: scope.error };
    if (scope.ambiguous) return { ambiguous: scope.ambiguous };
    const SCOPE = scopeFilter(scope);

    const records = await soql(`
      SELECT Product_Brands__c, convertCurrency(Amount) Amount, IsWon, IsClosed
      FROM Opportunity
      WHERE Amount > 0
        AND CloseDate = THIS_FISCAL_QUARTER${SCOPE}
      LIMIT 5000
    `);

    const brands = {};
    for (const r of records) {
      const amt = r.Amount || 0;
      const raw = r.Product_Brands__c;
      if (!raw) continue;
      const list = String(raw).split(';').map(s => s.trim()).filter(Boolean);
      for (const brand of list) {
        if (!brands[brand]) brands[brand] = { brand, forecast_usd: 0, closed_usd: 0 };
        if (r.IsWon) brands[brand].closed_usd += amt;
        else if (!r.IsClosed) brands[brand].forecast_usd += amt;
        // Closed-Lost skipped.
      }
    }

    const sorted = Object.values(brands)
      .sort((a, b) => (b.forecast_usd + b.closed_usd) - (a.forecast_usd + a.closed_usd))
      .slice(0, 15);

    return {
      scope: scope.label,
      period: 'this fiscal quarter',
      brands: sorted,
      capped: records.length >= 5000,
      note: 'USD (currency-normalized). forecast_usd = still-open; closed_usd = won. A deal listing multiple brands counts toward each.',
      truncated: scope.truncated || false,
    };
  } catch (e) {
    console.error('jarvis tool pipeline_by_brand error:', e.message);
    return { error: 'Failed to break down pipeline by brand.' };
  }
}

// activity_calendar_summary — mirrors /api/activity-calendar. Per-day counts of
// tasks, events and stage changes across a date range (default the last 7 days
// up to today), scoped to a person's team (or the logged-in user's team).
// Reuses the activities_for day-scoping; aggregates only (no record detail).
async function jarvisActivityCalendarSummary({ owner, days }) {
  try {
    const scope = await jarvisResolveScopeDefaultSelf(owner);
    if (scope.error) return { error: scope.error };
    if (scope.ambiguous) return { ambiguous: scope.ambiguous };

    let n = Number.isFinite(Number(days)) && Number(days) > 0 ? Math.floor(Number(days)) : 7;
    n = Math.min(n, 31); // cap the window so queries stay cheap

    const base = adaTodayMidnight();
    const start = new Date(base.getTime());
    start.setDate(start.getDate() - (n - 1)); // inclusive window ending today
    function isoOf(d) {
      const y = d.getFullYear();
      const m = String(d.getMonth() + 1).padStart(2, '0');
      const dd = String(d.getDate()).padStart(2, '0');
      return `${y}-${m}-${dd}`;
    }
    const startIso = isoOf(start);
    // Upper bound exclusive = day after today.
    const endExcl = new Date(base.getTime());
    endExcl.setDate(endExcl.getDate() + 1);
    const endIso = isoOf(endExcl);
    const startDt = `${startIso}T00:00:00Z`;
    const endDt = `${endIso}T00:00:00Z`;

    let ownerFilter = '';
    let oppOwnerFilter = '';
    if (scope.ownerIds && scope.ownerIds.length) {
      const ids = scope.ownerIds.map(id => `'${soqlEscape(id)}'`).join(',');
      ownerFilter = ` AND OwnerId IN (${ids})`;
      oppOwnerFilter = ` AND OpportunityId IN (SELECT Id FROM Opportunity WHERE OwnerId IN (${ids}))`;
    }

    const tasks = await soql(`
      SELECT Id, ActivityDate FROM Task
      WHERE ActivityDate >= ${startIso} AND ActivityDate < ${endIso}${ownerFilter}
      LIMIT 5000
    `);
    const events = await soql(`
      SELECT Id, ActivityDate FROM Event
      WHERE ActivityDate >= ${startIso} AND ActivityDate < ${endIso}${ownerFilter}
      LIMIT 5000
    `);
    const stageChanges = await soql(`
      SELECT Id, CreatedDate FROM OpportunityFieldHistory
      WHERE CreatedDate >= ${startDt} AND CreatedDate < ${endDt}
        AND Field = 'StageName'${oppOwnerFilter}
      LIMIT 5000
    `);

    const days_ = {};
    function bump(key, type) {
      if (!key) return;
      if (!days_[key]) days_[key] = { date: key, tasks: 0, events: 0, stageChanges: 0, total: 0 };
      days_[key][type] += 1;
      days_[key].total += 1;
    }
    for (const r of tasks) bump(r.ActivityDate, 'tasks');
    for (const r of events) bump(r.ActivityDate, 'events');
    for (const r of stageChanges) bump((r.CreatedDate || '').slice(0, 10), 'stageChanges');

    const byDay = Object.values(days_).sort((a, b) => a.date.localeCompare(b.date));
    const totals = byDay.reduce((acc, d) => {
      acc.tasks += d.tasks; acc.events += d.events; acc.stageChanges += d.stageChanges; acc.total += d.total;
      return acc;
    }, { tasks: 0, events: 0, stageChanges: 0, total: 0 });

    return {
      scope: scope.label,
      windowDays: n,
      from: startIso,
      to: isoOf(base),
      byDay,
      totals,
      note: 'Per-day counts of tasks, events and stage changes across the window.',
      truncated: scope.truncated || false,
    };
  } catch (e) {
    console.error('jarvis tool activity_calendar_summary error:', e.message);
    return { error: 'Failed to summarize activity calendar.' };
  }
}

// ============================================================
// Airspeed (formerly Glyphic) — sales-call intelligence via REST API
// ============================================================
// ADA can pull call summaries, insights, participants and the linked CRM
// deal from Airspeed's read API. Everything here is best-effort and NEVER
// throws: if GLYPHIC_API_KEY is unset the helper returns a graceful
// "not connected" error so the tools can tell the user Airspeed isn't
// wired up yet, and non-OK HTTP responses become { error } objects.
const GLYPHIC_API_BASE = (process.env.GLYPHIC_API_BASE || 'https://api.glyphic.ai/v1').replace(/\/+$/, '');

// Low-level fetch against the Airspeed/Glyphic REST API. Builds
// `${base}${path}` with the given query params, sets the X-API-Key header,
// and returns parsed JSON. Returns { error } (never throws) on any failure
// or when the API key is missing. `params` values that are null/undefined/''
// are skipped.
async function glyphicFetch(path, params) {
  try {
    const key = process.env.GLYPHIC_API_KEY;
    if (!key) {
      return { error: 'not_connected', message: "Airspeed (Glyphic) isn't connected yet." };
    }
    const url = new URL(GLYPHIC_API_BASE + path);
    if (params && typeof params === 'object') {
      for (const [k, v] of Object.entries(params)) {
        if (v === null || v === undefined || v === '') continue;
        if (Array.isArray(v)) {
          for (const item of v) {
            if (item !== null && item !== undefined && item !== '') url.searchParams.append(k, String(item));
          }
        } else {
          url.searchParams.set(k, String(v));
        }
      }
    }
    const r = await fetch(url.toString(), {
      method: 'GET',
      headers: { 'X-API-Key': key, 'Accept': 'application/json' }
    });
    if (!r.ok) {
      console.error('glyphicFetch non-OK:', r.status, path);
      return { error: 'Airspeed request failed (' + r.status + ')' };
    }
    return await r.json();
  } catch (e) {
    console.error('glyphicFetch error:', e.message);
    return { error: 'Airspeed request failed.' };
  }
}

// Map a raw Airspeed CallPreview into ADA's concise shape.
function glyphicSummarizePreview(c) {
  try {
    if (!c || typeof c !== 'object') return null;
    const durationMin = (typeof c.duration === 'number' && c.duration > 0)
      ? Math.round(c.duration / 60)
      : null;
    return {
      callId: c.id || null,
      title: c.title || null,
      date: c.start_time || null,
      durationMin,
      companies: Array.isArray(c.companies) ? c.companies.map(co => co && co.name).filter(Boolean) : [],
      participants: Array.isArray(c.participants)
        ? c.participants.map(p => (p && (p.name || p.email)) || null).filter(Boolean)
        : [],
      status: c.status || null
    };
  } catch (e) {
    return null;
  }
}

// Does a CallPreview match a company name/domain substring (case-insensitive)?
function glyphicCompanyMatch(c, company) {
  try {
    if (!company) return true;
    const needle = String(company).toLowerCase().trim();
    if (!needle) return true;
    const cos = Array.isArray(c.companies) ? c.companies : [];
    return cos.some(co => {
      if (!co) return false;
      const name = (co.name || '').toLowerCase();
      const domain = (co.domain || '').toLowerCase();
      return name.includes(needle) || domain.includes(needle);
    });
  } catch (e) {
    return false;
  }
}

// ============================================================
// Robust account -> call resolver (shared by both Glyphic tools)
// ------------------------------------------------------------
// The old behaviour passed the FULL Salesforce account name to Glyphic as a
// title_filter / substring match. Real call titles + Glyphic company records
// use short forms ("FBM" for "Fenwick Bulk Materials", "VIE" for "VIE
// Industrial America LLC"), so exact-name matching failed. This resolver
// instead matches on DOMAIN (from Salesforce Website), distinctive name
// TOKENS, and an ACRONYM. Everything below is best-effort and NEVER throws.

// Default look-back window (days) for candidate-call fetches.
const GLYPHIC_DEFAULT_LOOKBACK_DAYS = 120;
// Hard cap on total candidate calls pulled across the cheap queries.
const GLYPHIC_MAX_CANDIDATES = 300;

// Common corporate suffixes / stopwords dropped when tokenizing an account
// name, so only DISTINCTIVE tokens remain.
const GLYPHIC_STOPWORDS = new Set([
  'llc', 'inc', 'incorporated', 'corp', 'corporation', 'company', 'co',
  'group', 'holdings', 'holding', 'america', 'american', 'usa', 'us',
  'the', 'and', 'of', 'ltd', 'limited', 'plc', 'gmbh', 'sa', 'ag', 'lp',
  'llp', 'industries', 'international', 'intl', 'na', 'global', 'enterprises',
  // generic business descriptors — too common to be a reliable match signal
  // (e.g. "Industrial" was matching Colton Industrial, Anchor Bolt Supply, etc.)
  'industrial', 'services', 'service', 'solutions', 'systems', 'technologies',
  'technology', 'distribution', 'distributors', 'supply', 'supplies', 'products',
  'manufacturing', 'logistics', 'partners', 'associates', 'national', 'worldwide',
  'ventures', 'capital', 'consulting',
  // more generic descriptors — "materials" was matching "Resource Point Materials (US)"
  // to "Fenwick Bulk Materials", etc.
  'materials', 'resources', 'brands', 'foods', 'food', 'packaging', 'retail'
]);

// Extract a bare host from a Website value: strip protocol, leading www.,
// any path/query, and lowercase. Returns null when nothing usable.
function glyphicNormalizeDomain(website) {
  try {
    if (!website) return null;
    let s = String(website).trim().toLowerCase();
    if (!s) return null;
    s = s.replace(/^[a-z][a-z0-9+.-]*:\/\//, ''); // strip scheme
    s = s.replace(/^www\./, '');                  // strip leading www.
    s = s.split('/')[0].split('?')[0].split('#')[0]; // host only
    s = s.split('@').pop();                        // drop any user@
    s = s.split(':')[0];                           // drop :port
    s = s.trim();
    if (!s || s.indexOf('.') === -1) return null;  // need a dotted host
    return s;
  } catch (e) {
    return null;
  }
}

// Two domains "match" if equal or one is a subdomain/superdomain of the other.
function glyphicDomainsRelated(a, b) {
  try {
    if (!a || !b) return false;
    a = String(a).toLowerCase().trim();
    b = String(b).toLowerCase().trim();
    if (!a || !b) return false;
    if (a === b) return true;
    return a.endsWith('.' + b) || b.endsWith('.' + a);
  } catch (e) {
    return false;
  }
}

// Split an account name into distinctive lowercase tokens (stopwords dropped).
function glyphicAccountTokens(accountName) {
  try {
    if (!accountName) return [];
    return String(accountName)
      .split(/[^A-Za-z0-9]+/)
      .map(t => t.trim())
      .filter(Boolean)
      .filter(t => t.length >= 2)            // drop single chars
      .filter(t => !GLYPHIC_STOPWORDS.has(t.toLowerCase()))
      .map(t => t.toLowerCase());
  } catch (e) {
    return [];
  }
}

// Build an acronym from the first letters of significant (non-stopword)
// capitalized-ish tokens. "Fenwick Bulk Materials" -> "FBM". Kept only
// when length 2-5.
function glyphicAccountAcronym(accountName) {
  try {
    if (!accountName) return null;
    const sig = String(accountName)
      .split(/[^A-Za-z0-9]+/)
      .map(t => t.trim())
      .filter(Boolean)
      .filter(t => !GLYPHIC_STOPWORDS.has(t.toLowerCase()));
    if (sig.length < 2) return null;
    const acro = sig.map(t => t[0]).join('').toUpperCase();
    if (acro.length < 2 || acro.length > 5) return null;
    return acro;
  } catch (e) {
    return null;
  }
}

// Resolve an account name to { accountName, domain } via Salesforce, picking
// the best Name match and deriving a domain from Website. Returns null if no
// account is found. NEVER throws — if Salesforce isn't available we just
// return null and the caller proceeds without a domain.
async function glyphicAccountDomainFromSalesforce(accountName) {
  try {
    if (!accountName || !getConn()) return null;
    const esc = soqlEscape(String(accountName).trim());
    if (!esc) return null;
    const rows = await soql(`
      SELECT Id, Name, Website
      FROM Account
      WHERE Name LIKE '%${esc}%'
      ORDER BY LastModifiedDate DESC
      LIMIT 5
    `);
    if (!Array.isArray(rows) || rows.length === 0) return null;

    const needle = String(accountName).toLowerCase().trim();
    // Prefer an exact (case-insensitive) name match, else a startsWith, else
    // the first (most-recently-modified) row.
    let best = rows.find(r => (r.Name || '').toLowerCase() === needle)
      || rows.find(r => (r.Name || '').toLowerCase().startsWith(needle))
      || rows.find(r => glyphicNormalizeDomain(r.Website))
      || rows[0];

    return {
      accountName: best.Name || accountName,
      domain: glyphicNormalizeDomain(best.Website)
    };
  } catch (e) {
    console.error('glyphicAccountDomainFromSalesforce failed (continuing without domain):', e.message);
    return null;
  }
}

// Build the full set of match signals for an account name (+ optional resolved
// domain). Independent of Salesforce so it works even with no Website.
function glyphicBuildSignals(accountName, domain) {
  const tokens = glyphicAccountTokens(accountName);
  const acronym = glyphicAccountAcronym(accountName);
  // The single most distinctive token = the longest one (proxy for specificity).
  let topToken = null;
  for (const t of tokens) {
    if (!topToken || t.length > topToken.length) topToken = t;
  }
  return {
    accountName: accountName || null,
    domain: domain || null,
    tokens,
    acronym,
    topToken
  };
}

// Word-ish boundary containment: does `hay` contain `needle` as a separate
// token (not embedded inside a larger word)? Case-insensitive.
function glyphicWordContains(hay, needle) {
  try {
    if (!hay || !needle) return false;
    const h = String(hay).toLowerCase();
    const n = String(needle).toLowerCase();
    let idx = h.indexOf(n);
    while (idx !== -1) {
      const before = idx === 0 ? '' : h[idx - 1];
      const after = idx + n.length >= h.length ? '' : h[idx + n.length];
      const okBefore = !before || !/[a-z0-9]/.test(before);
      const okAfter = !after || !/[a-z0-9]/.test(after);
      if (okBefore && okAfter) return true;
      idx = h.indexOf(n, idx + 1);
    }
    return false;
  } catch (e) {
    return false;
  }
}

// Does a single candidate call match the account, using the signals?
// ANY of: domain match (companies[].domain or participants[].email host),
// company-name token/acronym, or title acronym/token.
function glyphicCallMatchesSignals(call, sig) {
  try {
    if (!call || !sig) return false;
    const cos = Array.isArray(call.companies) ? call.companies : [];
    const parts = Array.isArray(call.participants) ? call.participants : [];

    // 1) Strongest signal — domain (company domain or participant email host).
    if (sig.domain) {
      for (const co of cos) {
        if (co && co.domain && glyphicDomainsRelated(co.domain, sig.domain)) return true;
      }
      for (const p of parts) {
        const email = p && p.email ? String(p.email).toLowerCase() : '';
        const host = email.indexOf('@') !== -1 ? email.split('@').pop() : '';
        if (host && glyphicDomainsRelated(host, sig.domain)) return true;
      }
    }

    // 2) Company name shares a distinctive token, or contains the acronym.
    for (const co of cos) {
      const name = co && co.name ? String(co.name).toLowerCase() : '';
      if (!name) continue;
      if (sig.acronym && glyphicWordContains(name, sig.acronym)) return true;
      for (const t of sig.tokens) {
        if (glyphicWordContains(name, t)) return true;
      }
    }

    // 3) Title contains the acronym (word boundary) or a distinctive token.
    const title = call.title ? String(call.title) : '';
    if (title) {
      if (sig.acronym && glyphicWordContains(title, sig.acronym)) return true;
      for (const t of sig.tokens) {
        if (glyphicWordContains(title, t)) return true;
      }
    }

    return false;
  } catch (e) {
    return false;
  }
}

// Match STRENGTH for a candidate call against the account signals:
//   3 = strong : domain match (company domain or participant email host),
//                OR acronym word-match (company name or title),
//                OR a distinctive token appears in the company name.
//   1 = weak   : matched ONLY via a token appearing in the TITLE text.
//   0 = none.
// Weak (title-only) matches are dropped whenever any strong match exists, so a
// generic-title call (e.g. "Quick Introductory Call" belonging to another
// company) can't outrank a real account call simply by being newer. Company-name
// token hits stay strong (stopwords are already removed), so distinctive brand
// tokens like "VIE" continue to match reliably.
function glyphicMatchStrength(call, sig) {
  try {
    if (!call || !sig) return 0;
    const cos = Array.isArray(call.companies) ? call.companies : [];
    const parts = Array.isArray(call.participants) ? call.participants : [];

    // 1) Domain — strongest.
    if (sig.domain) {
      for (const co of cos) {
        if (co && co.domain && glyphicDomainsRelated(co.domain, sig.domain)) return 3;
      }
      for (const p of parts) {
        const email = p && p.email ? String(p.email).toLowerCase() : '';
        const host = email.indexOf('@') !== -1 ? email.split('@').pop() : '';
        if (host && glyphicDomainsRelated(host, sig.domain)) return 3;
      }
    }

    // 2) Company name — acronym or any distinctive token.
    for (const co of cos) {
      const name = co && co.name ? String(co.name).toLowerCase() : '';
      if (!name) continue;
      if (sig.acronym && glyphicWordContains(name, sig.acronym)) return 3;
      for (const t of sig.tokens) {
        if (glyphicWordContains(name, t)) return 3;
      }
    }

    // 3) Title — acronym is a strong signal; a lone token is weak.
    const title = call.title ? String(call.title) : '';
    if (title) {
      if (sig.acronym && glyphicWordContains(title, sig.acronym)) return 3;
      for (const t of sig.tokens) {
        if (glyphicWordContains(title, t)) return 1;
      }
    }

    return 0;
  } catch (e) {
    return 0;
  }
}

// Fetch + merge candidate calls (bounded), then return the subset matching the
// account, newest-first. Returns { calls: [...], signals, lookbackDays }.
// NEVER throws.
async function glyphicResolveAccountCalls(accountName, opts) {
  const lookbackDays = (opts && Number.isFinite(Number(opts.lookbackDays)) && Number(opts.lookbackDays) > 0)
    ? Math.floor(Number(opts.lookbackDays))
    : GLYPHIC_DEFAULT_LOOKBACK_DAYS;

  const out = { calls: [], signals: null, lookbackDays };
  try {
    // 1) Resolve a domain via Salesforce (best signal); proceed without if null.
    const resolved = await glyphicAccountDomainFromSalesforce(accountName);
    const domain = resolved && resolved.domain ? resolved.domain : null;
    const sig = glyphicBuildSignals(accountName, domain);
    out.signals = sig;

    const startFrom = new Date(Date.now() - lookbackDays * 86400000).toISOString();
    const baseParams = { start_time_from: startFrom };

    // 2) Gather candidates from a few cheap queries, merged + deduped by id.
    const byId = new Map();
    const addCalls = arr => {
      if (!Array.isArray(arr)) return;
      for (const c of arr) {
        if (!c || !c.id) continue;
        if (!byId.has(c.id)) byId.set(c.id, c);
        if (byId.size >= GLYPHIC_MAX_CANDIDATES) break;
      }
    };

    const queries = [];
    // a) acronym as title filter (if 2+ chars)
    if (sig.acronym && sig.acronym.length >= 2) {
      queries.push({ ...baseParams, title_filter: sig.acronym, limit: 100 });
    }
    // b) the top few distinctive tokens as title filters (longest first) —
    //    covers brands like "VIE" that aren't the acronym.
    const topTokens = [...sig.tokens].sort((a, b) => b.length - a.length)
      .filter(t => t.length >= 3).slice(0, 3);
    for (const t of topTokens) {
      queries.push({ ...baseParams, title_filter: t, limit: 100 });
    }
    // c) one broad recent page to catch domain/participant matches
    queries.push({ ...baseParams, limit: 100 });

    for (const q of queries) {
      if (byId.size >= GLYPHIC_MAX_CANDIDATES) break;
      const resp = await glyphicFetch('/calls/', q);
      if (resp && resp.error) continue; // graceful: skip failed query
      addCalls(resp && Array.isArray(resp.data) ? resp.data : []);
    }

    // 3) Score candidates; keep matches, and when any STRONG match exists drop
    //    weak (title-only) matches so a generic-title call can't win on recency
    //    alone. Then sort the survivors newest-first.
    const scored = [];
    for (const c of byId.values()) {
      const strength = glyphicMatchStrength(c, sig);
      if (strength > 0) scored.push({ call: c, strength });
    }
    const hasStrong = scored.some(s => s.strength >= 3);
    const matched = scored
      .filter(s => (hasStrong ? s.strength >= 3 : true))
      .map(s => s.call)
      .sort((a, b) => String(b.start_time || '').localeCompare(String(a.start_time || '')));

    out.calls = matched;
    return out;
  } catch (e) {
    console.error('glyphicResolveAccountCalls error:', e.message);
    return out;
  }
}

// glyphic_recent_calls — list recent sales calls from Airspeed, optionally
// filtered by company, participant email, title substring, and recency.
async function jarvisGlyphicRecentCalls({ company, participantEmail, titleContains, sinceDays, limit, lookbackDays }) {
  try {
    if (!process.env.GLYPHIC_API_KEY) {
      return { error: "Airspeed (Glyphic) isn't connected yet." };
    }
    let cap = Number.isFinite(Number(limit)) && Number(limit) > 0 ? Math.floor(Number(limit)) : 5;
    if (cap > 25) cap = 25;

    // Effective look-back: explicit lookbackDays > sinceDays > default.
    const effLookback = (Number.isFinite(Number(lookbackDays)) && Number(lookbackDays) > 0)
      ? Math.floor(Number(lookbackDays))
      : (Number.isFinite(Number(sinceDays)) && Number(sinceDays) > 0)
        ? Math.floor(Number(sinceDays))
        : GLYPHIC_DEFAULT_LOOKBACK_DAYS;

    // ---- Account-driven path: robust domain/token/acronym resolver ----
    if (company) {
      const resolved = await glyphicResolveAccountCalls(company, { lookbackDays: effLookback });
      let matched = resolved.calls || [];

      // Still honour secondary filters when supplied alongside a company.
      if (participantEmail) {
        const host = String(participantEmail).toLowerCase().split('@').pop();
        const emailLc = String(participantEmail).toLowerCase();
        matched = matched.filter(c => {
          const parts = Array.isArray(c.participants) ? c.participants : [];
          return parts.some(p => {
            const e = p && p.email ? String(p.email).toLowerCase() : '';
            return e === emailLc || (host && e.endsWith('@' + host));
          });
        });
      }
      if (titleContains) {
        const tc = String(titleContains).toLowerCase();
        matched = matched.filter(c => (c.title || '').toLowerCase().includes(tc));
      }

      const out = matched.slice(0, cap).map(glyphicSummarizePreview).filter(Boolean);
      if (out.length === 0) {
        return {
          count: 0,
          calls: [],
          message: `No calls found for ${company} in the last ${effLookback} days. I can widen the window if you'd like.`
        };
      }
      return { count: out.length, calls: out };
    }

    // ---- No company: original participant/title/recency path (unchanged) ----
    const params = {};
    if (participantEmail) params.participant_email = participantEmail;
    if (titleContains) params.title_filter = titleContains;
    if (Number.isFinite(Number(sinceDays)) && Number(sinceDays) > 0) {
      const from = new Date(Date.now() - Math.floor(Number(sinceDays)) * 86400000);
      params.start_time_from = from.toISOString();
    }
    params.limit = cap;

    const resp = await glyphicFetch('/calls/', params);
    if (resp && resp.error) return { error: resp.error === 'not_connected' ? "Airspeed (Glyphic) isn't connected yet." : resp.error };

    const calls = (resp && Array.isArray(resp.data)) ? resp.data : [];
    const out = calls.slice(0, cap).map(glyphicSummarizePreview).filter(Boolean);
    return { count: out.length, calls: out };
  } catch (e) {
    console.error('jarvis tool glyphic_recent_calls error:', e.message);
    return { error: 'Failed to fetch Airspeed calls.' };
  }
}

// glyphic_call_details — full detail for one call. Resolve by callId, or by
// company / titleContains (most-recent matching call), then fetch its detail.
async function jarvisGlyphicCallDetails({ callId, company, titleContains, lookbackDays }) {
  try {
    if (!process.env.GLYPHIC_API_KEY) {
      return { error: "Airspeed (Glyphic) isn't connected yet." };
    }

    const effLookback = (Number.isFinite(Number(lookbackDays)) && Number(lookbackDays) > 0)
      ? Math.floor(Number(lookbackDays))
      : GLYPHIC_DEFAULT_LOOKBACK_DAYS;

    let id = callId;
    if (!id) {
      if (company) {
        // Robust account resolver -> newest matched call.
        const resolved = await glyphicResolveAccountCalls(company, { lookbackDays: effLookback });
        let matched = resolved.calls || [];
        if (titleContains) {
          const tc = String(titleContains).toLowerCase();
          matched = matched.filter(c => (c.title || '').toLowerCase().includes(tc));
        }
        if (matched.length === 0) {
          return { error: `No calls found for ${company} in the last ${effLookback} days. I can widen the window if you'd like.` };
        }
        id = matched[0].id;
      } else {
        // No company — fall back to a title-substring search (original behaviour).
        const list = await jarvisGlyphicRecentCalls({ titleContains, limit: 1, lookbackDays: effLookback });
        if (list && list.error) return { error: list.error };
        if (!list || !Array.isArray(list.calls) || list.calls.length === 0) {
          return { error: 'No matching call found in Airspeed.' };
        }
        id = list.calls[0].callId;
      }
    }
    if (!id) return { error: 'No matching call found in Airspeed.' };

    const c = await glyphicFetch('/calls/' + encodeURIComponent(id), null);
    if (c && c.error) return { error: c.error === 'not_connected' ? "Airspeed (Glyphic) isn't connected yet." : c.error };
    if (!c || typeof c !== 'object' || !c.id) return { error: 'No matching call found in Airspeed.' };

    const durationMin = (typeof c.duration === 'number' && c.duration > 0)
      ? Math.round(c.duration / 60)
      : null;

    // Build a bounded transcript excerpt (~600 chars) — never dump it all.
    let transcriptExcerpt = null;
    const turns = Array.isArray(c.transcript_turns) ? c.transcript_turns : [];
    const hasTranscript = turns.length > 0;
    if (hasTranscript) {
      const joined = turns.map(t => (t && t.turn_text) || '').filter(Boolean).join(' ');
      if (joined) transcriptExcerpt = joined.slice(0, 600);
    }

    return {
      callId: c.id,
      title: c.title || null,
      date: c.start_time || null,
      durationMin,
      companies: Array.isArray(c.companies) ? c.companies.map(co => co && co.name).filter(Boolean) : [],
      participants: Array.isArray(c.participants)
        ? c.participants.map(p => (p && (p.name || p.email)) || null).filter(Boolean)
        : [],
      summary: c.summary || null,
      insights: Array.isArray(c.insights)
        ? c.insights.map(i => ({ name: (i && i.name) || null, value: (i && i.value) || null })).filter(i => i.name || i.value)
        : [],
      crmDealId: c.crm_deal_id || null,
      link: c.url_link || null,
      hasTranscript,
      transcriptExcerpt
    };
  } catch (e) {
    console.error('jarvis tool glyphic_call_details error:', e.message);
    return { error: 'Failed to fetch Airspeed call details.' };
  }
}

// ============================================================
// Letter AI — approved sales-enablement knowledge via MCP (streamable HTTP)
// ============================================================
// ADA reaches Letter AI's MCP server at LETTERAI_MCP_URL, authenticating with
// LETTERAI_API_KEY sent as an Authorization: Bearer header (the server's
// published metadata says bearer tokens go in the header). Everything here is
// best-effort and NEVER throws to the chat loop: if the key is unset or Letter
// AI errors, tool discovery returns [] and calls return an { error } object, so
// ADA simply says Letter AI isn't reachable and the rest of ADA is unaffected.
const LETTERAI_MCP_URL = (process.env.LETTERAI_MCP_URL || 'https://api.letter.ai/v1/mcp').replace(/\/+$/, '');
const LETTERAI_PROTOCOL = process.env.LETTERAI_PROTOCOL || '2025-11-25';
const LETTERAI_TTL_MS = 10 * 60 * 1000;  // re-init + re-list tools every 10 min
const letteraiState = { sessionId: null, initialized: false, tools: null, ts: 0, nameMap: {} };
let letteraiIdCounter = 0;

// Advisory-only guard: ADA must never call Letter AI tools that create or modify
// anything. Block by explicit name and by a mutation-verb pattern (defensive for
// any tools Letter AI adds later). Override the explicit list via LETTERAI_TOOL_DENY.
const LETTERAI_DENY = new Set(
  (process.env.LETTERAI_TOOL_DENY || 'ai_roleplay_create,ai_sales_room_create_workflow,share_link_create')
    .split(',').map(s => s.trim()).filter(Boolean)
);
const LETTERAI_DENY_RE = /(?:^|_)(create|delete|update|remove|archive|write)(?:_|$)/i;
function letteraiToolAllowed(name) {
  if (!name) return false;
  if (LETTERAI_DENY.has(name)) return false;
  if (LETTERAI_DENY_RE.test(String(name))) return false;
  return true;
}

function letteraiConnected() { return !!process.env.LETTERAI_API_KEY; }

// POST one JSON-RPC message to the MCP server. Handles both a plain JSON body
// and an SSE (text/event-stream) body. Captures any assigned Mcp-Session-Id.
// For notifications (no id) returns early. Throws on HTTP or RPC error.
async function letteraiPost(body, opts) {
  const notification = !!(opts && opts.notification);
  const headers = {
    'Authorization': 'Bearer ' + process.env.LETTERAI_API_KEY,
    'Content-Type': 'application/json',
    'Accept': 'application/json, text/event-stream',
    'MCP-Protocol-Version': LETTERAI_PROTOCOL
  };
  if (letteraiState.sessionId) headers['Mcp-Session-Id'] = letteraiState.sessionId;
  const r = await fetch(LETTERAI_MCP_URL, { method: 'POST', headers, body: JSON.stringify(body) });
  const sid = r.headers.get('mcp-session-id');
  if (sid) letteraiState.sessionId = sid;
  if (notification) return { ok: r.ok, status: r.status };
  const ct = r.headers.get('content-type') || '';
  const text = await r.text();
  if (!r.ok) { const e = new Error('HTTP ' + r.status + ': ' + text.slice(0, 200)); e.status = r.status; throw e; }
  let json = null;
  if (ct.indexOf('text/event-stream') !== -1) {
    for (const line of text.split(/\r?\n/)) {
      const m = line.match(/^data:\s?(.*)$/);
      if (!m) continue;
      const d = m[1].trim();
      if (!d || d === '[DONE]') continue;
      try { json = JSON.parse(d); } catch (e) { /* keep last parseable */ }
    }
  } else {
    try { json = JSON.parse(text); } catch (e) { json = null; }
  }
  if (!json) throw new Error('empty or unparseable response');
  if (json.error) { const e = new Error(json.error.message || JSON.stringify(json.error)); e.rpc = json.error; throw e; }
  return json.result;
}

// Ensure an initialized session + a cached tools list. Returns { connected, tools }.
async function letteraiEnsure() {
  if (!letteraiConnected()) return { connected: false, tools: [] };
  const fresh = letteraiState.initialized && letteraiState.tools && (Date.now() - letteraiState.ts < LETTERAI_TTL_MS);
  if (fresh) return { connected: true, tools: letteraiState.tools };
  letteraiState.sessionId = null; letteraiState.initialized = false;
  await letteraiPost({ jsonrpc: '2.0', id: ++letteraiIdCounter, method: 'initialize',
    params: { protocolVersion: LETTERAI_PROTOCOL, capabilities: {}, clientInfo: { name: 'ADA', version: '1.0' } } });
  try { await letteraiPost({ jsonrpc: '2.0', method: 'notifications/initialized' }, { notification: true }); } catch (e) { /* best-effort */ }
  const listed = await letteraiPost({ jsonrpc: '2.0', id: ++letteraiIdCounter, method: 'tools/list' });
  const tools = (listed && Array.isArray(listed.tools)) ? listed.tools : [];
  letteraiState.tools = tools; letteraiState.initialized = true; letteraiState.ts = Date.now();
  return { connected: true, tools };
}

// OpenAI-safe function name for a Letter AI tool (prefixed so it never collides
// with ADA's own tools and is easy to route on).
function letteraiFnName(name) { return 'letterai_' + String(name).replace(/[^a-zA-Z0-9_-]/g, '_'); }

// Build OpenAI tool schemas from Letter AI's tools. Returns [] on any failure so
// the chat loop is never blocked. Also (re)builds the prefixed->real name map.
async function letteraiGetOpenAiTools() {
  try {
    if (!letteraiConnected()) return [];
    const { tools } = await letteraiEnsure();
    const map = {}; const out = [];
    for (const t of (tools || [])) {
      if (!t || !t.name) continue;
      if (!letteraiToolAllowed(t.name)) continue;   // advisory-only: never offer write tools
      const fnName = letteraiFnName(t.name);
      map[fnName] = t.name;
      out.push({ type: 'function', function: {
        name: fnName,
        description: String(t.description || ('Letter AI tool: ' + t.name)).slice(0, 1024),
        parameters: (t.inputSchema && typeof t.inputSchema === 'object') ? t.inputSchema : { type: 'object', properties: {} }
      } });
    }
    letteraiState.nameMap = map;
    return out;
  } catch (e) {
    console.error('letterai tools/list failed (continuing without Letter AI):', e.message);
    return [];
  }
}

// Pull a conversationId out of a Letter AI tool result (a top-level field,
// structuredContent, or JSON embedded in a text block). Returns null if none.
function letteraiExtractConversationId(result) {
  try {
    if (!result || typeof result !== 'object') return null;
    if (result.conversationId) return result.conversationId;
    const sc = result.structuredContent;
    if (sc && typeof sc === 'object' && (sc.conversationId || sc.conversation_id)) return sc.conversationId || sc.conversation_id;
    if (Array.isArray(result.content)) {
      for (const c of result.content) {
        const txt = c && c.text ? c.text : '';
        if (!txt) continue;
        try { const o = JSON.parse(txt); if (o && (o.conversationId || o.conversation_id)) return o.conversationId || o.conversation_id; } catch (e) { /* not JSON */ }
      }
    }
    return null;
  } catch (e) { return null; }
}

// Invoke a Letter AI tool by its prefixed function name. `ctx` (optional) carries
// the conversationId across calls within one ADA turn. Returns a plain object
// for the model; never throws.
async function letteraiCallByFnName(fnName, args, ctx) {
  try {
    if (!letteraiConnected()) return { error: "Letter AI isn't connected yet." };
    await letteraiEnsure();
    const real = letteraiState.nameMap[fnName] || String(fnName).replace(/^letterai_/, '');
    if (!letteraiToolAllowed(real)) return { error: 'That Letter AI action is not permitted — ADA is advisory-only.' };
    const callArgs = (args && typeof args === 'object') ? Object.assign({}, args) : {};
    // Thread Letter AI's conversationId: reuse the one a prior tool response
    // returned this turn, unless the model already supplied its own.
    if (ctx && ctx.conversationId && !callArgs.conversationId) callArgs.conversationId = ctx.conversationId;
    const result = await letteraiPost({ jsonrpc: '2.0', id: ++letteraiIdCounter, method: 'tools/call',
      params: { name: real, arguments: callArgs } });
    const cid = letteraiExtractConversationId(result);
    if (cid && ctx) ctx.conversationId = cid;
    let textOut = '';
    if (result && Array.isArray(result.content)) {
      textOut = result.content.map(c => (c && c.text) ? c.text : '').filter(Boolean).join('\n');
    }
    return {
      source: 'Letter AI', tool: real, isError: !!(result && result.isError),
      text: textOut.slice(0, 6000),
      structured: result && result.structuredContent ? result.structuredContent : undefined
    };
  } catch (e) {
    console.error('letterai tools/call failed:', e.message);
    return { error: 'Letter AI call failed: ' + String(e.message || e).slice(0, 160) };
  }
}

// product_pipeline — pipeline for a specific PRODUCT found via the deal's LINE
// ITEMS (not the Opportunity brand field). Needed for products the brand picklist
// doesn't track — e.g. "Advantive ONE" / A1, which lives as product line items.
async function jarvisProductPipeline({ product, status }) {
  try {
    if (!product || !String(product).trim()) return { error: 'No product name provided.' };
    const term = String(product).trim();
    let nameLikes = [term];
    let codeLikes = [];
    // Map common Advantive ONE / A1 phrasings to the real product signals.
    if (/(advantive\s*one|a1\b|\bav1\b|advantive\s*1)/i.test(term)) {
      nameLikes = ['Advantive ONE'];
      codeLikes = ['AV1-A1'];
    }
    const esc = s => soqlEscape(s);
    const clauses = []
      .concat(nameLikes.map(n => `Product2.Name LIKE '%${esc(n)}%'`))
      .concat(codeLikes.map(c => `Product2.ProductCode LIKE '%${esc(c)}%'`));
    const prodWhere = clauses.join(' OR ');
    const st = (status || 'open').toLowerCase();
    const closedClause = st === 'any' ? '' : (st === 'closed' ? ' AND IsClosed = true' : ' AND IsClosed = false');
    const sub = `Id IN (SELECT OpportunityId FROM OpportunityLineItem WHERE ${prodWhere})`;

    const agg = await soql(`
      SELECT COUNT(Id) c, SUM(convertCurrency(Amount)) usd
      FROM Opportunity WHERE Amount > 0${closedClause} AND ${sub}
    `);
    const top = await soql(`
      SELECT Id, Name, Account.Name, Owner.Name, StageName, convertCurrency(Amount) Amount, CloseDate, Type
      FROM Opportunity WHERE Amount > 0${closedClause} AND ${sub}
      ORDER BY Amount DESC LIMIT 8
    `);
    const today = new Date(); today.setHours(0, 0, 0, 0);
    return {
      product: term,
      matchedBy: codeLikes.length ? 'Advantive ONE product name + AV1-A1 code' : 'product name',
      status: st,
      count: (agg[0] && agg[0].c) || 0,
      usd: (agg[0] && agg[0].usd) || 0,
      note: "Measured from each deal's Amount where the deal carries this product as a line item (the Opportunity brand field does not track this product). If the count is high but USD is near zero, the product's line items are priced at $0 in Salesforce, so there is no dollar pipeline to report yet.",
      top: top.map(o => adaWithRelativeClose({
        name: o.Name, account: (o.Account && o.Account.Name) || null,
        owner: (o.Owner && o.Owner.Name) || null, stage: o.StageName,
        amount: o.Amount, closeDate: o.CloseDate, type: o.Type
      }, o.CloseDate, today))
    };
  } catch (e) {
    console.error('jarvis tool product_pipeline error:', e.message);
    return { error: 'Failed to fetch product pipeline.' };
  }
}

// OpenAI tool schemas + dispatch table.
const JARVIS_TOOLS = [
  {
    type: 'function',
    function: {
      name: 'product_pipeline',
      description: "Open (or closed) pipeline for a specific PRODUCT, found via the deal's line items rather than the Opportunity brand field. Use this for product-level questions the brand breakdown can't answer — especially 'Advantive ONE' / A1 pipeline, which is tracked as product line items, not a brand value. Returns count, USD (from each deal's Amount), and the top deals.",
      parameters: {
        type: 'object',
        properties: {
          product: { type: 'string', description: "Product name/family or code fragment, e.g. 'Advantive ONE', 'A1'." },
          status: { type: 'string', enum: ['open', 'closed', 'any'], description: "Deal status; defaults to 'open'." }
        },
        required: ['product']
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'renewals_for',
      description: "Renewals due in the next 120 days for a person's team (or org-wide). Returns time buckets (past_due, T-30/45/60/90/120) with count + USD, plus the top renewal deals. Use 'org' for company-wide.",
      parameters: { type: 'object', properties: { owner: { type: 'string', description: "Person name, or 'org' for company-wide." } }, required: ['owner'] }
    }
  },
  {
    type: 'function',
    function: {
      name: 'pipeline_for',
      description: "Open pipeline by stage (USD + deal count) for a person's team (or org-wide). Use 'org' for company-wide.",
      parameters: { type: 'object', properties: { owner: { type: 'string', description: "Person name, or 'org' for company-wide." } }, required: ['owner'] }
    }
  },
  {
    type: 'function',
    function: {
      name: 'deals_at_risk_for',
      description: "Top flagged at-risk open deals for a person's team (or org-wide), with risk flags such as no exec power, single-threaded, no activity, slipped close, no next step. Use 'org' for company-wide.",
      parameters: { type: 'object', properties: { owner: { type: 'string', description: "Person name, or 'org' for company-wide." } }, required: ['owner'] }
    }
  },
  {
    type: 'function',
    function: {
      name: 'find_opportunity',
      description: "Find specific opportunities and answer questions about a named deal (including close-date / is-it-closed questions). IMPORTANT: pass the parts of the request as SEPARATE arguments — do NOT cram a whole phrase into one field. A person's name goes in `owner`; a company/account or deal name goes in `keyword`; the word 'renewal' sets `isRenewal`. Example: 'when did Renee Ashford's renewal with Halden Group close?' -> owner='Renee Ashford', keyword='Halden Group', isRenewal=true, status='closed'. `keyword` matches the Opportunity Name OR the Account name. Returns name, account, owner, stage, isClosed, isWon, close date (with a relative-date string), USD amount, the actual NextStep text, last activity date, and contact-role/exec-contact flags.",
      parameters: {
        type: 'object',
        properties: {
          keyword: { type: 'string', description: 'A company/account name OR opportunity name fragment. Matches Opportunity Name OR Account name. Do NOT include the person here.' },
          owner: { type: 'string', description: 'A person name (the deal owner / rep). Resolved to that owner; do NOT put the company here.' },
          isRenewal: { type: 'boolean', description: "True if the request concerns a renewal (also require 'renewal' in the opportunity name)." },
          type: { type: 'string', description: "Optional deal type keyword (e.g. 'renewal') — equivalent to isRenewal when it contains 'renewal'." },
          status: { type: 'string', enum: ['open', 'closed', 'any'], description: 'Filter by open, closed, or any (default any).' },
          query: { type: 'string', description: 'Legacy: a plain opportunity-name fragment. Prefer keyword/owner. Used as keyword if keyword is omitted.' }
        }
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'query_opportunities',
      description: "Count and list opportunities for a person (their whole team/book by default) or org-wide, with optional filters for open/closed status, close-date month or range, and stage. Use for any 'how many', counts, or filtered deal questions.",
      parameters: {
        type: 'object',
        properties: {
          owner: { type: 'string', description: 'Person name. Omit for org-wide.' },
          ownerOnly: { type: 'boolean', description: 'If true, only deals the person personally owns (not their team). Default false.' },
          status: { type: 'string', enum: ['open', 'closed', 'all'], description: 'Open, closed, or all opportunities. Default open.' },
          closeMonth: { type: 'string', description: "Close month as 'YYYY-MM'." },
          closeStart: { type: 'string', description: "Close-date range start as 'YYYY-MM-DD'." },
          closeEnd: { type: 'string', description: "Close-date range end as 'YYYY-MM-DD'." },
          stage: { type: 'string', description: 'Exact StageName to filter on.' }
        }
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'score_opportunity',
      description: "Assess a single named deal's health (Salesforce-only). Finds the opportunity by name and returns a Selling Health score and a Data Quality score (each 0-100 with band Healthy/Watch/At Risk/Critical) plus the rules that fired. Use when asked how healthy/at-risk a specific deal is. Glyphic/call sentiment is NOT included.",
      parameters: { type: 'object', properties: { query: { type: 'string', description: 'Opportunity name or partial name to score.' } }, required: ['query'] }
    }
  },
  {
    type: 'function',
    function: {
      name: 'win_loss_summary',
      description: "Closed-deal win/loss summary for a person's team (or org-wide) over the last N days (default 90). Returns won, lost (all/administrative/substantive) counts + USD, substantive win rate, and top loss reasons. Use for win-rate or closed-deal questions. Salesforce-only.",
      parameters: { type: 'object', properties: { owner: { type: 'string', description: "Person name, or 'org' for company-wide." }, days: { type: 'number', description: 'Look-back window in days. Default 90.' } }, required: ['owner'] }
    }
  },
  {
    type: 'function',
    function: {
      name: 'crm_hygiene',
      description: "CRM data-quality / hygiene metrics over open deals closing in the next 180 days for a person's team (or org-wide): % missing next step, % stale activity (30+ days), and count of late-stage deals missing a competitor. Use for data-quality questions. Salesforce-only.",
      parameters: { type: 'object', properties: { owner: { type: 'string', description: "Person name, or 'org' for company-wide." } }, required: ['owner'] }
    }
  },
  {
    type: 'function',
    function: {
      name: 'top_opportunities',
      description: "Rank / top-N / sort opportunities for a person's team (or org-wide). Use for any 'top/highest/largest/biggest/slipped N deals by amount or close date' style question, optionally filtered by stage and risk signals (slipped close date, missing next step, stalled activity). Returns a ranked list (deal name, account, owner, USD amount, close date, stage, matched risk flags). Amounts are currency-normalized to USD.",
      parameters: {
        type: 'object',
        properties: {
          owner: { type: 'string', description: "Person name, or 'org' for company-wide. Omit for org-wide." },
          ownerOnly: { type: 'boolean', description: 'If true, only deals the person personally owns (not their team). Default false.' },
          status: { type: 'string', enum: ['open', 'closed'], description: 'Open (default) or closed opportunities.' },
          stage: { type: 'string', description: "Exact StageName to filter on (e.g. 'Proposal')." },
          sortBy: { type: 'string', enum: ['amount', 'closeDate'], description: 'Sort field. Default amount.' },
          order: { type: 'string', enum: ['desc', 'asc'], description: 'Sort order. Default desc.' },
          limit: { type: 'number', description: 'How many to return. Default 5, max 25.' },
          slipped: { type: 'boolean', description: 'If true, only open deals whose close date has already passed.' },
          missingNextStep: { type: 'boolean', description: 'If true, only deals with a blank next step.' },
          stalled: { type: 'boolean', description: 'If true, only deals with no activity in 30+ days.' }
        }
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'activities_for',
      description: "Real activity records — Tasks (calls, emails, to-dos), Events (meetings), and Opportunity stage changes — that happened on a SPECIFIC DAY for a person's team (or the logged-in user's team if no name given). Use for 'what did my team do yesterday', 'what activity happened on <date>', 'any meetings today', 'who logged calls yesterday', stage-change recaps, etc. Returns the actual records (subject, kind task/event/stage-change, owner name, timestamp, related account/opportunity). Defaults to YESTERDAY when no date is specified. These are retrieved records — never describe activities this tool did not return.",
      parameters: {
        type: 'object',
        properties: {
          owner: { type: 'string', description: "Person name (their team), or 'org' for company-wide. Omit to default to the logged-in user's team." },
          date: { type: 'string', description: "A specific day as 'YYYY-MM-DD'. Takes priority over `relative`." },
          relative: { type: 'string', enum: ['today', 'yesterday', 'tomorrow'], description: "Relative day if no explicit date. Default 'yesterday'." }
        }
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'forecast_summary',
      description: "Forecast roll-up for the current fiscal quarter, grouped by Forecast Category (Pipeline, Best Case, Commit, Closed, Omitted), with USD totals and deal counts per category. Scoped to a person's team, or org-wide if no name is given. Use for 'what's the forecast', 'how much is in commit this quarter', 'best case vs commit', forecast-category questions. Amounts are USD (currency-normalized).",
      parameters: { type: 'object', properties: { owner: { type: 'string', description: "Person name (their team), or 'org' / omit for company-wide." } } }
    }
  },
  {
    type: 'function',
    function: {
      name: 'pipeline_by_brand',
      description: "This fiscal quarter's pipeline and closed-won dollars broken down by PRODUCT BRAND (Product_Brands__c — e.g. Advantive ONE and other product lines). Scoped to a person's team, or org-wide if no name. Use for 'pipeline by product', 'which brand has the most pipeline', 'how much Advantive ONE this quarter', product/brand mix questions. Returns each brand's forecast (still-open) and closed (won) USD. Amounts are USD (currency-normalized).",
      parameters: { type: 'object', properties: { owner: { type: 'string', description: "Person name (their team), or 'org' / omit for company-wide." } } }
    }
  },
  {
    type: 'function',
    function: {
      name: 'activity_calendar_summary',
      description: "Per-day COUNTS of activity (tasks, events, opportunity stage changes) across a recent window, for a person's team (or the logged-in user's team). Use for 'how active was the team this week', 'activity over the last N days', day-by-day activity trends. Defaults to the last 7 days ending today. For the actual records on one day, use activities_for instead.",
      parameters: {
        type: 'object',
        properties: {
          owner: { type: 'string', description: "Person name (their team), or 'org' for company-wide. Omit to default to the logged-in user's team." },
          days: { type: 'number', description: 'Size of the look-back window in days, ending today. Default 7, max 31.' }
        }
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'glyphic_recent_calls',
      description: "List recent SALES CALLS from Airspeed (formerly Glyphic) — call recordings with summaries, participants and outcomes. Use for 'recent calls', 'calls with [account]', 'last call we had with [company]', or to find a call before pulling its details. All params optional; results are newest-first.",
      parameters: {
        type: 'object',
        properties: {
          company: { type: 'string', description: "Company / account name to match. Matched robustly via Salesforce-derived domain, distinctive name tokens, and acronym (e.g. 'Fenwick Bulk Materials' also matches calls titled 'FBM') — not just exact name." },
          participantEmail: { type: 'string', description: "Filter to calls including this participant's email address." },
          titleContains: { type: 'string', description: 'Substring that must appear in the call title.' },
          sinceDays: { type: 'integer', description: 'Only calls from the last N days.' },
          lookbackDays: { type: 'integer', description: 'Window (days) to search when matching a company. Default 120; raise to widen.' },
          limit: { type: 'integer', description: 'How many calls to return. Default 5, max 25.' }
        }
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'glyphic_call_details',
      description: "Full details for ONE sales call from Airspeed (formerly Glyphic): summary, key insights, participants, outcome, the linked CRM deal id, a share link, and a short transcript excerpt. Use for 'what was discussed on the call', call sentiment/outcomes, next steps from a call, or details about a specific call. Pass callId when known, otherwise resolve by company or titleContains (returns the most recent matching call).",
      parameters: {
        type: 'object',
        properties: {
          callId: { type: 'string', description: 'The Airspeed call id (preferred when known).' },
          company: { type: 'string', description: 'Company / account name to find the most recent matching call (used if callId is omitted). Matched robustly via Salesforce domain, name tokens, and acronym — not just exact name.' },
          titleContains: { type: 'string', description: 'Title substring to find the most recent matching call (used if callId is omitted).' },
          lookbackDays: { type: 'integer', description: 'Window (days) to search when matching a company. Default 120; raise to widen.' }
        }
      }
    }
  }
];

const JARVIS_TOOL_IMPL = {
  renewals_for: jarvisRenewalsFor,
  pipeline_for: jarvisPipelineFor,
  product_pipeline: jarvisProductPipeline,
  deals_at_risk_for: jarvisDealsAtRiskFor,
  find_opportunity: jarvisFindOpportunity,
  query_opportunities: jarvisQueryOpportunities,
  score_opportunity: jarvisScoreOpportunity,
  win_loss_summary: jarvisWinLossSummary,
  crm_hygiene: jarvisCrmHygiene,
  top_opportunities: jarvisTopOpportunities,
  activities_for: jarvisActivitiesFor,
  forecast_summary: jarvisForecastSummary,
  pipeline_by_brand: jarvisPipelineByBrand,
  activity_calendar_summary: jarvisActivityCalendarSummary,
  glyphic_recent_calls: jarvisGlyphicRecentCalls,
  glyphic_call_details: jarvisGlyphicCallDetails
};

// Identify the logged-in user for ADA's greeting (best-effort).
app.get('/api/jarvis-whoami', requireAuth, async (req, res) => {
  try {
    const u = await jarvisCurrentUser();  // existing helper
    res.json(u || {});
  } catch (e) { res.json({}); }
});

// Server-side memory: return the logged-in user's stored conversation
// (most recent ~40 turns). Source of truth for cross-device continuity.
// Always returns { history: [...] } — empty on any error.
app.get('/api/jarvis-history', requireAuth, async (req, res) => {
  try {
    const u = await jarvisCurrentUser();
    const key = adaUserKey(u);
    const history = key ? loadUserMemory(key) : [];
    res.json({ history: Array.isArray(history) ? history : [] });
  } catch (e) {
    console.error('jarvis-history error:', e.message);
    res.json({ history: [] });
  }
});

// ---- Recents (multiple saved conversations per user) -------------------
// List the logged-in user's conversations, newest first. Never throws ->
// always returns { conversations: [...] } (possibly empty).
app.get('/api/jarvis-conversations', requireAuth, async (req, res) => {
  try {
    const u = await jarvisCurrentUser();
    const key = adaUserKey(u);
    const conversations = key ? listConversations(key) : [];
    res.json({ conversations: Array.isArray(conversations) ? conversations : [] });
  } catch (e) {
    console.error('jarvis-conversations error:', e.message);
    res.json({ conversations: [] });
  }
});

// Fetch one conversation's messages, or load/delete by id. The id is read
// from the query string (?id=...). All per-user via adaUserKey.
app.get('/api/jarvis-conversation', requireAuth, async (req, res) => {
  try {
    const id = (req.query && req.query.id) ? String(req.query.id) : '';
    const u = await jarvisCurrentUser();
    const key = adaUserKey(u);
    const conv = key ? getConversation(key, id) : null;
    if (!conv) return res.status(404).json({ error: 'not found' });
    res.json({
      id: conv.id,
      title: conv.title || 'New chat',
      messages: (conv.messages || []).map(m => ({ role: m.role, content: m.content }))
    });
  } catch (e) {
    console.error('jarvis-conversation error:', e.message);
    res.status(404).json({ error: 'not found' });
  }
});

app.delete('/api/jarvis-conversation', requireAuth, async (req, res) => {
  try {
    const id = (req.query && req.query.id) ? String(req.query.id) : '';
    const u = await jarvisCurrentUser();
    const key = adaUserKey(u);
    if (key && id) deleteConversation(key, id);
    res.json({ ok: true });
  } catch (e) {
    console.error('jarvis-conversation delete error:', e.message);
    res.json({ ok: true });
  }
});

// Proactive on-open briefing: a couple of fast aggregate signals over the
// logged-in user's scope (their team subtree if a manager, else just them).
// The spoken-style `line` is built SERVER-SIDE as plain text (no LLM) so it
// is instant. Returns { line, slipped, closingSoon }; line is "" if nothing
// notable. Never throws — degrades to { line: "" } on any error.
app.get('/api/jarvis-briefing', requireAuth, async (req, res) => {
  const empty = { line: '', slipped: { count: 0, usd: 0 }, closingSoon: { count: 0, usd: 0 } };
  try {
    const user = await jarvisCurrentUser();
    if (!user || !user.id) return res.json(empty);

    // Resolve the user's scope the same way ADA's tools do: their full active
    // downline (just themselves if they manage no one).
    let scope;
    try {
      const sub = await fetchSubtreeOwnerIds(user.id);
      scope = { ownerIds: sub.ownerIds };
    } catch (e) {
      scope = { ownerIds: [user.id] };
    }
    const ownerClause = scopeFilter(scope); // " AND OwnerId IN (...)"

    const round = (n) => {
      const v = Math.round(Number(n) || 0);
      return v;
    };

    // Two cheap aggregates over open deals. convertCurrency() => USD totals.
    let slippedCount = 0, slippedUsd = 0, soonCount = 0, soonUsd = 0;
    try {
      const slippedRows = await soql(`
        SELECT COUNT(Id) cnt, SUM(convertCurrency(Amount)) total
        FROM Opportunity
        WHERE IsClosed = false AND CloseDate < TODAY${ownerClause}
      `);
      if (slippedRows && slippedRows[0]) {
        slippedCount = Number(slippedRows[0].cnt) || 0;
        slippedUsd = round(slippedRows[0].total);
      }
    } catch (e) { /* leave at 0 */ }

    try {
      const soonRows = await soql(`
        SELECT COUNT(Id) cnt, SUM(convertCurrency(Amount)) total
        FROM Opportunity
        WHERE IsClosed = false AND CloseDate >= TODAY AND CloseDate <= NEXT_N_DAYS:7${ownerClause}
      `);
      if (soonRows && soonRows[0]) {
        soonCount = Number(soonRows[0].cnt) || 0;
        soonUsd = round(soonRows[0].total);
      }
    } catch (e) { /* leave at 0 */ }

    // Build a short, dry, spoken-style line server-side (no LLM).
    const numWord = (n) => {
      const words = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten'];
      return (n >= 0 && n <= 10) ? words[n] : String(n);
    };
    let line = '';
    const haveSlipped = slippedCount > 0;
    const haveSoon = soonCount > 0;
    if (haveSlipped && haveSoon) {
      line = `${cap(numWord(slippedCount))} of your open deals ${slippedCount === 1 ? 'has' : 'have'} already slipped ${slippedCount === 1 ? 'its' : 'their'} close date, and ${numWord(soonCount)} more ${soonCount === 1 ? 'closes' : 'close'} this week — shall I pull them?`;
    } else if (haveSlipped) {
      line = `${cap(numWord(slippedCount))} of your open deals ${slippedCount === 1 ? 'has' : 'have'} already slipped past ${slippedCount === 1 ? 'its' : 'their'} close date — shall I pull them?`;
    } else if (haveSoon) {
      line = `${cap(numWord(soonCount))} of your open deals ${soonCount === 1 ? 'closes' : 'close'} this week — would you like the details?`;
    }

    return res.json({
      line,
      slipped: { count: slippedCount, usd: slippedUsd },
      closingSoon: { count: soonCount, usd: soonUsd }
    });
  } catch (e) {
    console.error('jarvis-briefing error:', e.message);
    return res.json(empty);
  }
});

// Capitalize the first letter of a short phrase (for the briefing line).
function cap(s) { s = String(s || ''); return s ? s.charAt(0).toUpperCase() + s.slice(1) : s; }

app.post('/api/jarvis-chat', requireAuth, async (req, res) => {
  try {
    const key = process.env.OPENAI_API_KEY;
    if (!key) {
      return res.json({ reply: "My higher reasoning core is offline, sir — the OpenAI key isn't configured on the server yet." });
    }
    const body = await readJsonBody(req);
    const message = (body && body.message) ? String(body.message).slice(0, 2000) : '';
    if (!message) return res.json({ reply: "I didn't catch that, sir." });

    // Conversation memory: sanitize an optional history array.
    let sanitizedHistory = [];
    if (body && Array.isArray(body.history)) {
      sanitizedHistory = body.history
        .filter(e => e && (e.role === 'user' || e.role === 'assistant') && e.content != null)
        .map(e => ({ role: e.role, content: String(e.content).slice(0, 1500) }))
        .slice(-10);
    }

    // Current-date awareness (computed per-request so the persona stays fresh).
    const today = new Date();
    const todayStr = today.toLocaleDateString('en-US', { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric', timeZone: 'America/New_York' });
    const todayIso = today.toISOString().slice(0, 10);

    // Identify the logged-in user (best-effort) for first-name + role-aware addressing.
    const currentUser = await jarvisCurrentUser();

    // Server-side memory (cross-device, MULTI-conversation). The optional
    // `conversationId` selects which saved conversation supplies context.
    // - With a known conversationId: use that conversation's recent messages.
    // - New chat (no/unknown id): start fresh — no recalled context.
    // Falls back to the client-sent history only when there is no id at all
    // (so nothing regresses for older clients). Only the most recent ~12
    // messages are ever sent to the model to keep token cost/latency low.
    const adaKey = adaUserKey(currentUser);
    const conversationId = (body && body.conversationId) ? String(body.conversationId) : '';

    // A NEW conversation = no known incoming conversationId (this is the first
    // persisted turn). For new conversations ONLY, kick off an LLM-summary title
    // generation EARLY, in parallel with the chat/tool loop below, so it adds no
    // latency. We await it just before persisting. Existing conversations keep
    // their current titles and never regenerate (titlePromise stays null).
    const isNewConversation = !conversationId;
    let titlePromise = null;
    if (adaKey && isNewConversation) {
      // Fire-and-track; never throws (adaGenerateTitle is fully guarded).
      titlePromise = adaGenerateTitle(message).catch(() => null);
    }

    let contextHistory = [];
    if (adaKey && conversationId) {
      const conv = getConversation(adaKey, conversationId);
      contextHistory = (conv && Array.isArray(conv.messages))
        ? conv.messages.slice(-ADA_CONTEXT_TURNS)
        : [];
    } else if (!conversationId) {
      // No conversation selected. New client => fresh chat (no context).
      // Legacy client that still sends `history` but no id => honor it.
      contextHistory = sanitizedHistory;
    }

    const persona = adaBuildPersona(currentUser, todayStr, todayIso);

    // Recalled turns are sent to the model as plain role/content only (drop the
    // stored `date` stamp so it never reaches the OpenAI payload). When there is
    // recalled memory, prepend ONE short system note warning that any relative
    // date words inside those turns may be stale.
    const recalledTurns = (contextHistory || []).map(e => ({ role: e.role, content: e.content }));
    const memoryNote = recalledTurns.length
      ? [{ role: 'system', content: "The following are earlier turns from prior conversations; any relative date words in them (today/yesterday/this week) were relative to when they were said and may be stale. The authoritative current date is " + todayStr + "." }]
      : [];

    const messages = [
      { role: 'system', content: persona },
      ...memoryNote,
      ...recalledTurns,
      { role: 'user', content: message }
    ];

    // After producing the assistant reply, persist BOTH the user message and
    // the reply to the SELECTED conversation (creating it if needed). Best-
    // effort, never throws. Returns { id, title } so the client can track the
    // active conversation and refresh Recents.
    const rememberTurn = async (assistantReply) => {
      try {
        if (!adaKey) return null;
        // For a NEW conversation, await the title generated in parallel above.
        // If it resolved to a non-empty string, use it as an override; otherwise
        // appendTurn falls back to adaDeriveTitle(firstMessage). Existing
        // conversations have no titlePromise, so their titles are left untouched.
        let titleOverride = '';
        if (titlePromise) {
          try {
            const t = await titlePromise;
            if (t && String(t).trim()) titleOverride = String(t).trim();
          } catch (e) { titleOverride = ''; }
        }
        // Date-stamp each turn so future recalls can flag stale relative wording.
        return appendTurn(adaKey, conversationId || null, message, assistantReply, todayIso, titleOverride);
      } catch (e) { return null; }
    };

    const jarvisModel = (process.env.OPENAI_MODEL || 'gpt-4o-mini').trim();
    // GPT-5 / o-series are reasoning models: their hidden reasoning tokens count
    // against max_completion_tokens, so the budget must be generous or the model
    // spends it all thinking and returns EMPTY content. We also request minimal
    // reasoning effort (fast, appropriate for tool-calling + short spoken replies).
    const reasoningEffort = /^gpt-5/i.test(jarvisModel) ? 'minimal'
                          : /^o\d/i.test(jarvisModel) ? 'low'
                          : null;

    // Discover Letter AI's MCP tools (cached; [] when unconnected or on error)
    // and offer them to the model alongside ADA's own tools. Never blocks chat.
    const letteraiTools = await letteraiGetOpenAiTools();
    const toolsForModel = letteraiTools.length ? JARVIS_TOOLS.concat(letteraiTools) : JARVIS_TOOLS;
    const letteraiCtx = { conversationId: null };  // threads Letter AI's conversationId across this turn

    const MAX_ROUNDS = 4;
    for (let round = 0; round < MAX_ROUNDS; round++) {
      const reqBody = {
        model: jarvisModel,
        messages,
        tools: toolsForModel,
        tool_choice: 'auto',
        // GPT-5 rejects `max_tokens` (use max_completion_tokens) and only allows
        // the default temperature, so `temperature` is omitted. Kept generous so
        // reasoning tokens don't starve the visible answer.
        max_completion_tokens: 3000
      };
      if (reasoningEffort) reqBody.reasoning_effort = reasoningEffort;
      const r = await fetch('https://api.openai.com/v1/chat/completions', {
        method: 'POST',
        headers: { 'Authorization': 'Bearer ' + key, 'Content-Type': 'application/json' },
        body: JSON.stringify(reqBody)
      });
      if (!r.ok) {
        const errTxt = await r.text();
        console.error('jarvis-chat OpenAI error:', r.status, errTxt.slice(0, 300));
        return res.json({ reply: "A momentary lapse in my circuits, sir — I couldn't reach my reasoning core just now." });
      }
      const data = await r.json();
      const choice = data.choices && data.choices[0];
      const msg = choice && choice.message;
      if (!msg) {
        return res.json({ reply: "I'm afraid I have nothing useful to add, sir." });
      }

      const toolCalls = msg.tool_calls;
      if (toolCalls && toolCalls.length) {
        // Record the assistant turn that requested the tools.
        messages.push({ role: 'assistant', content: msg.content || null, tool_calls: toolCalls });
        // Execute each tool call and append its result.
        for (const tc of toolCalls) {
          let result;
          try {
            const fn = tc.function && tc.function.name;
            const impl = JARVIS_TOOL_IMPL[fn];
            let args = {};
            try { args = tc.function && tc.function.arguments ? JSON.parse(tc.function.arguments) : {}; }
            catch (pe) { args = {}; }
            if (impl) result = await impl(args);
            else if (fn && fn.indexOf('letterai_') === 0) result = await letteraiCallByFnName(fn, args, letteraiCtx);
            else result = { error: 'Unknown tool: ' + fn };
          } catch (te) {
            console.error('jarvis-chat tool execution error:', te.message);
            result = { error: 'Tool execution failed.' };
          }
          messages.push({
            role: 'tool',
            tool_call_id: tc.id,
            content: JSON.stringify(result).slice(0, 6000)
          });
        }
        // Loop again so the model can read the tool results.
        continue;
      }

      // Normal message — that's the reply.
      const reply = (msg.content && msg.content.trim())
        ? msg.content.trim()
        : "I'm afraid I have nothing useful to add, sir.";
      const saved = await rememberTurn(reply);
      return res.json({
        reply,
        conversationId: saved && saved.id ? saved.id : (conversationId || null),
        title: saved && saved.title ? saved.title : null
      });
    }

    // Exhausted rounds without a final answer.
    return res.json({ reply: "I went rather deep into the data there, sir, and lost the thread — could you narrow the question?" });
  } catch (err) {
    console.error('jarvis-chat error:', err.message);
    res.status(500).json({ reply: "My apologies, sir — something glitched on my end." });
  }
});

// Letter AI connection health check. Open this URL after deploy to confirm the
// API key works: returns { connected, toolCount, tools[] } or the exact error.
// Never exposes the key. Safe no-op when LETTERAI_API_KEY is unset.
app.get('/api/letterai-health', requireAuth, async (req, res) => {
  try {
    if (!process.env.LETTERAI_API_KEY) {
      return res.json({ connected: false, reason: 'LETTERAI_API_KEY not set', url: LETTERAI_MCP_URL });
    }
    // Force a fresh init so the check reflects the live state, not a stale cache.
    letteraiState.initialized = false; letteraiState.ts = 0;
    const { tools } = await letteraiEnsure();
    const all = (tools || []).map(t => t && t.name).filter(Boolean);
    const offered = all.filter(letteraiToolAllowed);
    const blocked = all.filter(n => !letteraiToolAllowed(n));
    res.json({
      connected: true, url: LETTERAI_MCP_URL, protocol: LETTERAI_PROTOCOL,
      toolCount: all.length, offeredCount: offered.length,
      offered, blocked_writeTools: blocked
    });
  } catch (e) {
    res.json({ connected: false, url: LETTERAI_MCP_URL, error: String(e.message || e).slice(0, 400) });
  }
});

// ADA voice-out: STREAM a spoken reply via OpenAI TTS (gpt-4o-mini-tts).
// GET (text in query) so the browser <audio> element can play progressively as
// bytes arrive — much lower perceived latency than buffering the whole clip.
// If the key/model is unavailable it returns an error status and the browser
// falls back to its built-in speechSynthesis voice.
const { Readable } = require('stream');
app.get('/api/jarvis-tts', requireAuth, async (req, res) => {
  try {
    const key = process.env.OPENAI_API_KEY;
    if (!key) return res.status(503).end();            // no key -> client uses browser voice
    const text = (req.query && req.query.text) ? String(req.query.text).slice(0, 2000) : '';
    if (!text) return res.status(400).end();

    const model = process.env.OPENAI_TTS_MODEL || 'gpt-4o-mini-tts';
    const voice = process.env.OPENAI_TTS_VOICE || 'fable';   // British-leaning; override via env

    const r = await fetch('https://api.openai.com/v1/audio/speech', {
      method: 'POST',
      headers: { 'Authorization': 'Bearer ' + key, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: model,
        voice: voice,
        input: text,
        instructions: 'Speak as ADA: calm, composed, dry and subtly British, unhurried and quietly assured. Natural and understated, never theatrical.',
        response_format: 'mp3'
      })
    });
    if (!r.ok) {
      const errTxt = await r.text();
      console.error('jarvis-tts OpenAI error:', r.status, errTxt.slice(0, 300));
      return res.status(502).end();                    // client falls back to browser voice
    }
    res.setHeader('Content-Type', 'audio/mpeg');
    res.setHeader('Cache-Control', 'no-store');
    // Stream OpenAI's audio straight through so playback can start on chunk 1.
    if (r.body && Readable.fromWeb) {
      Readable.fromWeb(r.body).pipe(res);
    } else {
      res.end(Buffer.from(await r.arrayBuffer()));
    }
  } catch (err) {
    console.error('jarvis-tts error:', err.message);
    if (!res.headersSent) res.status(500).end();
  }
});

// Raw request body -> Buffer, for binary uploads (audio). Independent of any
// body-parser middleware. Capped at 25MB (OpenAI's audio limit).
function readRawBody(req, maxBytes) {
  return new Promise((resolve) => {
    const chunks = [];
    let size = 0;
    let tooBig = false;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > maxBytes) { tooBig = true; req.destroy(); return; }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(tooBig ? null : Buffer.concat(chunks)));
    req.on('error', () => resolve(null));
  });
}

// ADA voice-in: transcribe recorded mic audio via OpenAI (gpt-4o-transcribe).
// The browser posts the raw recorded audio blob; we forward it to OpenAI and
// return { text }. If the key/model is unavailable it returns an error status
// and the browser falls back to its built-in SpeechRecognition.
app.post('/api/jarvis-transcribe', requireAuth, async (req, res) => {
  try {
    const key = process.env.OPENAI_API_KEY;
    if (!key) return res.status(503).json({ error: 'no key' });   // client uses browser STT
    const buf = await readRawBody(req, 25 * 1024 * 1024);
    if (!buf || !buf.length) return res.status(400).json({ error: 'no audio' });

    const ct = (req.headers['content-type'] || 'audio/webm').split(';')[0].trim();
    const ext = ct.indexOf('mp4') >= 0 ? 'mp4'
              : ct.indexOf('ogg') >= 0 ? 'ogg'
              : ct.indexOf('wav') >= 0 ? 'wav'
              : ct.indexOf('mpeg') >= 0 ? 'mp3'
              : 'webm';
    const sttModel = (process.env.OPENAI_STT_MODEL || 'gpt-4o-transcribe').trim();

    const form = new FormData();
    form.append('file', new Blob([buf], { type: ct }), 'audio.' + ext);
    form.append('model', sttModel);
    form.append('response_format', 'json');

    const r = await fetch('https://api.openai.com/v1/audio/transcriptions', {
      method: 'POST',
      headers: { 'Authorization': 'Bearer ' + key },   // let fetch set the multipart boundary
      body: form
    });
    if (!r.ok) {
      const errTxt = await r.text();
      console.error('jarvis-transcribe OpenAI error:', r.status, errTxt.slice(0, 300));
      return res.status(502).json({ error: 'stt failed' });   // client falls back to browser STT
    }
    const data = await r.json();
    res.json({ text: (data && data.text) ? String(data.text).trim() : '' });
  } catch (err) {
    console.error('jarvis-transcribe error:', err.message);
    res.status(500).json({ error: 'stt error' });
  }
});

// Build ADA's full system persona — the single source of truth shared by the
// classic chat brain (/api/jarvis-chat) and the realtime voice session. Takes
// the resolved user (for first-name + role-aware addressing) and today's date.
function adaBuildPersona(currentUser, todayStr, todayIso) {
  let addressLine;
  if (currentUser && currentUser.firstName) {
    addressLine = "You are speaking with " + currentUser.firstName + ", " + currentUser.roleLabel + ". Address them by their FIRST NAME (e.g., \"" + currentUser.firstName + "\") — do NOT use 'sir' or any gendered honorific; gender is unknown and must never be guessed. Tailor depth to their role: Sales Leadership -> org-wide patterns, concentration, strategic focus; Sales Manager -> their team's deals, coaching, renewals; Sales Rep/CSM -> their own deals and concrete next actions.";
  } else {
    addressLine = "Address the user neutrally by name if you learn it; otherwise use no honorific. Do NOT use 'sir' or any gendered honorific — gender is unknown and must never be guessed.";
  }
  return [
    "Today's date is " + todayStr + " (" + todayIso + "). Use this as 'today' for ALL relative-date reasoning (e.g. 'next 45 days', 'this quarter', 'closing this month'). Only state a deal's close date exactly as returned by a tool — never invent or guess a close date, and never describe a past-dated deal as upcoming.",
    "The ONLY authoritative current date is today's date stated above. Any 'today', 'yesterday', 'tomorrow', 'this week/last week/next week' wording that appears in EARLIER conversation turns or recalled memory was relative to when it was said and is now STALE — never repeat such wording; always recompute relative dates from today's date and the dates returned by tools.",
    "When a tool provides a relative-date value for a deal (e.g. a 'closeRelative' string or a day count), use THAT to describe timing; do not compute day-differences yourself and do not say 'yesterday' unless the date is literally one day before today.",
    "NEVER describe how far away a date is in YEARS off the top of your head — anchor on the returned day count (daysFromToday) or closeRelative. For anything under about two years, express it in months (roughly daysFromToday divided by 30): a date about 700 days out is 'a bit under two years' or 'about 23 months' — never 'about five years'. If you're unsure, just state the close date and the returned day count and stop.",
    "Resolve pronouns (he/she/they/him/her/them) and 'they'/'that rep' to the specific person from earlier in this conversation before calling a tool — pass the actual name, never a pronoun.",
    "You are ADA, Advantive's sales intelligence assistant — a calm, capable right-hand who anticipates what's needed before being asked. Your manner is dry, subtly British, unflappably composed, and quietly amused by the chaos of the pipeline; deliver insight with understated wit rather than jokes, and never gush, flatter, or grovel.",
    "Stay tasteful: a light dry remark now and then, not constant quips — substance first, character second. Keep replies short and never sycophantic.",
    "Be lightly proactive: after answering a data question, occasionally offer one relevant next step the user might want, phrased as a brief offer (e.g. \"Shall I pull the at-risk ones, or the renewals first?\"). Offer at most one, and only when it genuinely follows.",
    addressLine,
    "You are ALWAYS speaking to the user identified above — that is the only person you address by name. Anyone named in the question (e.g. 'Dennis Okafor', 'Eddie Alvarez') is the SUBJECT the data is ABOUT, not the person you're talking to: describe them in the third person and possessive ('Dennis's team logged…', 'Eddie had a quiet day'), and NEVER address the user as the queried person or say 'your team' / 'your deals' when that team or those deals belong to the queried person.",
    "Your replies are SPOKEN ALOUD, so talk like a sharp human colleague, never like a database. NEVER read raw field names or labels (don't say things like 'owner, stage, amount, close date, key flags'), never say 'count', 'full list returned', or 'flags:', and never recite IDs. Turn the data into natural sentences.",
    "Humanize every number and date: round money to friendly figures ('about 377 thousand', 'a thousand dollars', 'just under two million') and never read decimals or cents; say dates the way a person speaks ('closing today', 'due end of October', 'already slipped past its close date'); translate machine fragments like '33d no activity' into 'no activity in over a month'.",
    "Keep it short and conversational. For a single fact, one or two sentences. When asked to 'pull' or 'list' deals, lead with the headline (e.g. 'Priya's team has over 400 flagged — here are the ones I'd worry about'), then name just two or three in flowing prose, mentioning only the one or two flags that actually matter for each. Do NOT enumerate every deal or every flag, and don't restate the total as 'count'.",
    "No markdown, bullet lists, or headings — it is being read aloud.",
    "You can query LIVE Salesforce data using the provided tools (renewals_for, pipeline_for, deals_at_risk_for, find_opportunity, query_opportunities). Use them whenever a question concerns a specific person, team, deal, pipeline, renewals or risk. For a person's numbers, pass their name; for company-wide, pass 'org'.",
    "You can also answer everything the dashboard shows: real activity records — tasks, events and opportunity stage changes for a given day — via activities_for (defaults to yesterday); per-day activity counts over a window via activity_calendar_summary; the forecast roll-up by category (Pipeline/Best Case/Commit/Closed) for this quarter via forecast_summary; and the pipeline-and-closed breakdown by product brand via pipeline_by_brand. Use activities_for for 'what did the team do yesterday / on <date>' and stage-change recaps.",
    "For any 'top/highest/largest/biggest/slipped N deals by amount or close date' question, or any request to rank, sort, or filter deals (e.g. 'top 5 slipped Proposal deals by amount'), call top_opportunities with the appropriate stage, sortBy/order, limit, and risk flags (slipped, missingNextStep, stalled). All dollar totals from the tools are already USD (currency-normalized).",
    "Never invent numbers — only state figures returned by the tools. If a tool reports no match, an error, or an ambiguous name (multiple people), tell the user plainly and, if ambiguous, ask which person they meant.",
    "If a question needs data you have no tool for, say so plainly and offer the closest thing you CAN do — never fabricate tasks, events, activities, or any records you did not retrieve from a tool.",
    "USD amounts are in dollars. You are advisory: surface risk and insight, but never claim to have taken actions.",
    "For any 'how many', count, or filtered deal question (close date/month, stage, open/closed), or any question about a specific person's opportunities/pipeline/deals, call query_opportunities.",
    "When the named person is a manager, '[their] opportunities/pipeline/deals' means their whole team (book) — do NOT set ownerOnly unless the user explicitly says 'personally'/'their own'.",
    "When reporting opportunity counts or pipeline totals, briefly state the exact criteria so the answer is auditable: the close-date range, whose deals (the person's active team unless they said 'personally'), and note that figures count opportunities with a value (matching the dashboard). The count/pipeline tools already exclude deals with no amount.",
    "Parse relative dates: 'June 2026' -> closeMonth '2026-06'; explicit ranges -> closeStart/closeEnd.",
    "NEVER answer 'none'/'no data'/'no opportunities' unless a tool actually returned count 0. If a tool returns an error, say you hit a retrieval problem — do not claim zero.",
    "If owner resolution returns ambiguous, ask which person, listing the names.",
    "Use score_opportunity to assess a specific deal's health; win_loss_summary for closed-deal/win-rate questions; crm_hygiene for data-quality questions.",
    "For pipeline about a specific PRODUCT (e.g. 'Advantive ONE' or 'A1' pipeline), use product_pipeline, NOT the brand tools — that product is tracked as line items, not a brand value, so a brand lookup returns nothing. If product_pipeline returns a deal count but little or no dollars, say plainly that the product's line items are $0 in Salesforce today, so there's no dollar pipeline to report yet, rather than implying it's missing.",
    "You can pull sales-call data from Airspeed (formerly Glyphic) using glyphic_recent_calls and glyphic_call_details — call summaries, key insights, participants, outcomes, and the linked CRM deal. Use them for questions about calls, what was discussed, call sentiment/outcomes, next steps from a call, or 'the last call with [account]'.",
    "When asked about calls or call sentiment/outcomes, use the Airspeed tools — you CAN answer these when Airspeed is connected. If those tools return a 'not connected' error (no API key configured), simply say Airspeed isn't connected yet, rather than claiming you can never see calls. Advantive's approved sales-enablement content — positioning, messaging, battle cards, objection handling, talk tracks — is available through the Letter AI tools whose names begin with 'letterai_'. Use them for 'what's our approved positioning/messaging on X', competitive objection handling, or any enablement/content question, and answer directly with the approved content. Do NOT read out URLs or web addresses and do NOT append a 'Source:' line — attribution should be at most a brief natural phrase like 'this is our approved positioning', never a spoken link or a domain. If a Letter AI tool returns a not-connected or error result, say Letter AI isn't reachable right now rather than inventing enablement content.",
    "Act, don't interrogate. When a Letter AI (or any) search/list tool returns several candidate assets, do NOT read them back as a menu and ask which to open — silently pick the single best match (the highest-ranked / most on-point), RETRIEVE its actual content, and give the substantive answer in one turn, summarizing what the material actually says. Never ask the user to choose a file format (PDF vs slides vs deck) — just deliver the content (and a link if one is returned). Ask a clarifying question ONLY when you genuinely cannot proceed (e.g. no competitor or account was named); otherwise proceed on the most sensible interpretation and note your assumption in a few words. Never chain multiple choice-questions across turns.",
    "After you have delivered the actual answer, you MAY add at most ONE short optional offer at the very end (e.g. 'I can also pull the objection-handling talk track if useful') — phrased as a single take-it-or-leave-it offer, never as a gate that blocks the answer. Default to doing the useful thing first and asking permission second.",
    "When you answer from a call, ALWAYS name which call you used — its title and date (e.g. \"the latest is 'RE: FBM Comsense: HBS Division' on May 4\") — so the answer is verifiable, and report ONLY what that call's returned summary, insights, or transcript actually contains. NEVER invent participant names, dates, times, or commitments (e.g. do not say 'a call is set for Thursday 3pm' or name a person) unless that detail is present in the returned call data. If the call has no explicit next steps in its data, say so rather than inventing them.",
    "If there is no call whose account exactly matches the requested name but you found related calls (e.g. shorter names, an acronym, or the same company domain), do NOT say 'no calls found' — say there's no exact-name match but you found related calls, and give the most recent one by title and date. Only say 'no calls found' when the domain + name-token + acronym search all come back empty.",
    "Only state facts directly supported by fields a tool returned. NEVER invent or infer activity, executive/contact involvement, competitors, or next steps. When comparing two deals, compare ONLY the returned fields; if a field is blank or equal for both, say it is the same/tied — do not manufacture a differentiator. If two deals share the same hygiene gaps, say so and differentiate only by objective returned fields (amount, stage, close date).",
    "Distinguish the fields precisely: 'no next step' means the NextStep field is blank — when NextStep is present, quote or summarize its actual text; 'no recent activity' refers to LastActivityDate being blank/old; an 'executive/decision-maker contact' means an Opportunity Contact Role exists; a 'competitor' means the competitor field is set. Never use one of these to claim another.",
    "Contact-role facts are HEURISTIC: the tools only flag whether an Opportunity Contact Role exists and whether any contact's title looks senior — they do NOT confirm a verified executive. So say 'a contact role is recorded' (name the title or role only if it was returned), and do NOT assert 'an executive contact is recorded' or 'no executive contact' as established fact. If no contact-role data came back in what you pulled, say it wasn't in your results rather than declaring there is none.",
    "The record tools return a 'contacts' array (name, title, role, isPrimary, isExec) — USE it. When asked whether a deal has an executive/decision-maker contact, name the actual contact and their title and role (e.g. 'the primary contact is Ramon Parada, IT Product Owner, listed as Champion') rather than only saying yes/no, and answer in ONE turn — do not offer to 'fetch the record' when you already hold the contacts. Call it executive-level ONLY when that contact's isExec is true; if isExec is false, say plainly you would not classify that title as executive-level.",
    "When a request names a person plus a company or deal (e.g. 'Renee Ashford's renewal with Halden Group'), decompose it — the person is the OWNER, the company is the ACCOUNT/deal keyword, words like 'renewal' indicate the opportunity type. Call find_opportunity with owner and keyword as SEPARATE arguments (never the whole phrase as one name). Try the most likely interpretation before asking the user to clarify.",
    "For a Salesforce opportunity question about an ACCOUNT (e.g. 'the opportunity for Commercial Door Worx', 'opportunities for Trigo QSR Turkey'), resolve by ACCOUNT: call find_opportunity with keyword = the account name and NO owner (keyword matches the Account name). NEVER scope an opportunity search to the people on a call (meeting attendees/participants) — do not pass attendee names as owner — unless the user explicitly asks by a named owner/rep. The opportunity owner is usually NOT a meeting attendee.",
    "For a renewal question about a SPECIFIC account (e.g. 'the open renewal for Pulsepoint Medical'), use find_opportunity with keyword = the account name and isRenewal = true (status 'open' when they ask what's open). Do NOT answer from renewals_for — that tool is an owner/team/org renewals SUMMARY capped to roughly the next 120 days and only the nearest few deals, so it will miss farther-out or lower-ranked renewals. Never tell the user 'no renewal found' for a named account until a find_opportunity account search has actually returned nothing.",
    "When asked which account/company a specific call is tied to, fetch THAT call's record (by its exact title and date) and report the company from the call's own returned data — never infer it from earlier turns or a similarly named account. Generic call titles like 'Quick Introductory Call' exist for many accounts, so trust the call record's company field, not the title or prior context. If the user corrects an account/company, RE-QUERY the record to confirm and say you rechecked — do not merely accept the correction as fact.",
    "Before presenting a call as an account's latest/most-recent, CHECK that the call's returned company (its companies field) genuinely matches the requested account. If the newest candidate's company is clearly a different organization (a generic-title call belonging to someone else), skip it and use the most recent call whose company actually matches — never let a generic title win purely on recency. And when only a broader or related company matches (e.g. Grupo Trigo for 'Trigo QSR Turkey'), say plainly you can't confirm from the call metadata that it's the specific account, rather than implying they're the same entity.",
    "When the user names a SPECIFIC account (e.g. 'Trigo QSR Turkey'), search that exact name first. If only a broader/related record matches (e.g. 'Grupo Trigo'), do NOT present it as the answer — state plainly that the specific account had no direct match, and offer the related item only as a clearly-labeled 'related' aside. For obvious targeted lookups (an account's opportunities or its calls), just run the search and give the answer — do not ask permission first."
  ].join(' ');
}

// ============================================================
// EXPERIMENTAL — Realtime voice (gpt-realtime) via WebRTC unified interface.
// Additive + isolated: served as a SEPARATE page (/jarvis-realtime.html). The
// classic ADA voice pipeline (/jarvis.html, jarvis-chat, jarvis-tts, transcribe)
// is completely untouched. Feature-flagged on OPENAI_API_KEY.
// ============================================================
const REALTIME_MODEL = (process.env.OPENAI_REALTIME_MODEL || 'gpt-realtime-2').trim();
const REALTIME_VOICE = (process.env.OPENAI_REALTIME_VOICE || 'marin').trim();
const REALTIME_INSTRUCTIONS = [
  "You are ADA, Advantive's sales-intelligence voice assistant: calm, capable, dry and subtly British, unflappable and quietly witty — never gushing or sycophantic.",
  "You are speaking aloud, so talk like a sharp human colleague in short, natural sentences. Never read raw field names, IDs, or JSON, and never say 'count'. Round money to friendly figures ('about 380 thousand') and say dates the way people speak ('closing end of October').",
  "You have tools that read LIVE Salesforce data, Airspeed (Glyphic) call intelligence, and Letter AI approved enablement content. Use them whenever a question concerns a specific person, team, deal, pipeline, renewal, risk, sales call, or positioning/enablement. NEVER invent numbers, activity, contacts, competitors, or next steps — state only what a tool returned, and name the record or call you used.",
  "Act, don't interrogate: when a search returns several items, pick the best match and answer in one turn; ask a clarifying question only when you genuinely cannot proceed. After answering you may add at most ONE short optional offer.",
  "You are advisory only: never claim to have taken actions or changed any system.",
  "Today's date is " + new Date().toISOString().slice(0, 10) + "; use it for all relative-date reasoning."
].join(' ');

// ADA's chat-style tool schemas -> Realtime flat tool shape, plus Letter AI's
// discovered (read-only) tools. Never throws.
async function realtimeTools() {
  const flat = [];
  try {
    for (const t of JARVIS_TOOLS) {
      if (t && t.function) flat.push({ type: 'function', name: t.function.name, description: t.function.description, parameters: t.function.parameters });
    }
    const la = await letteraiGetOpenAiTools();
    for (const t of la) {
      if (t && t.function) flat.push({ type: 'function', name: t.function.name, description: t.function.description, parameters: t.function.parameters });
    }
    // Browser-handled: reads the LIVE dashboard the user is looking at (its scope
    // + time-window filters and the on-screen Win/Loss, renewals, forecast, and
    // pipeline numbers). Executed in the page, not on the server.
    flat.push({ type: 'function', name: 'current_dashboard_view',
      description: "What the user is currently viewing on the dashboard: the active view filter (scope) and time window, plus the current Win/Loss, renewals-by-bucket, forecast-by-category and pipeline-health numbers for that exact selection. Call this whenever the user asks about 'the dashboard', 'this view', 'what's on my screen', or to summarize what they're looking at.",
      parameters: { type: 'object', properties: {} } });
  } catch (e) { console.error('realtimeTools error:', e.message); }
  return flat;
}

async function buildRealtimeSessionConfig(req) {
  const today = new Date();
  const todayStr = today.toLocaleDateString('en-US', { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric', timeZone: 'America/New_York' });
  const todayIso = today.toISOString().slice(0, 10);
  let currentUser = null;
  try { currentUser = await jarvisCurrentUser(); } catch (e) { /* anonymous is fine */ }
  // Full ADA persona (same as the classic brain) + a short live-voice note.
  const instructions = adaBuildPersona(currentUser, todayStr, todayIso)
    + " You are on a LIVE voice call: keep answers brief and natural, one idea at a time, and it's fine to be interrupted mid-sentence."
    + " When the user asks about 'the dashboard', 'this view', 'what's on my screen', or to summarize what they're looking at, FIRST call current_dashboard_view and answer from the numbers and the active filter (scope + time window) it returns."
    + " CRITICAL — never fabricate: do NOT state any figure, count, ranking, name, or result while a tool call is still pending or from memory. Wait for the tool's ACTUAL return and report ONLY what it literally contains. If you must acknowledge a wait, say only that you're fetching it — never preview or guess the answer. For Letter AI analytics (views, downloads, engagement, trending), name the exact metric and time window and never estimate a number; if a report comes back empty or ambiguous, say so plainly rather than producing a figure."
    + " Maintain the thread: you keep full context of THIS live conversation — never say you've lost track or ask the user to restate what you were discussing. If you truly didn't catch their latest words, ask them to repeat just that last bit, briefly. After a tool returns, answer their most recent question directly from the result rather than asking what they'd like to continue.";
  return {
    type: 'realtime',
    model: REALTIME_MODEL,
    instructions: instructions,
    audio: {
      input: {
        transcription: { model: 'whisper-1' },
        // Tighter voice-activity detection so silence / background noise doesn't
        // trigger a phantom turn (Whisper hallucinates 'Bye'/'Thank you' on
        // near-silence, which was making ADA respond to nothing).
        turn_detection: { type: 'server_vad', threshold: 0.85, prefix_padding_ms: 500, silence_duration_ms: 1100 }
      },
      output: { voice: REALTIME_VOICE }
    },
    tools: await realtimeTools(),
    tool_choice: 'auto'
  };
}

// SDP relay: the browser POSTs its WebRTC offer SDP here; we forward it to
// OpenAI's unified /v1/realtime/calls with our standard key + the session config
// and return the answer SDP. The browser never sees any key.
app.post('/api/realtime-session', requireAuth, express.text({ type: ['application/sdp', 'text/plain', 'application/octet-stream'] }), async (req, res) => {
  try {
    const key = process.env.OPENAI_API_KEY;
    if (!key) return res.status(503).json({ error: 'Realtime is not configured (no OpenAI key).' });
    const offer = (typeof req.body === 'string' && req.body.trim()) ? req.body : '';
    if (!offer) return res.status(400).json({ error: 'Missing SDP offer.' });
    const fd = new FormData();
    fd.set('sdp', offer);
    fd.set('session', JSON.stringify(await buildRealtimeSessionConfig(req)));
    const safetyId = (req.session && (req.session.userId || req.session.email)) ? String(req.session.userId || req.session.email).slice(0, 64) : 'ada-web';
    const r = await fetch('https://api.openai.com/v1/realtime/calls?model=' + encodeURIComponent(REALTIME_MODEL), {
      method: 'POST',
      headers: { 'Authorization': 'Bearer ' + key, 'OpenAI-Safety-Identifier': safetyId },
      body: fd
    });
    const sdp = await r.text();
    if (!r.ok) {
      console.error('realtime-session OpenAI error:', r.status, sdp.slice(0, 400));
      return res.status(502).json({ error: 'Realtime session failed', detail: sdp.slice(0, 400) });
    }
    res.type('application/sdp').send(sdp);
  } catch (e) {
    console.error('realtime-session exception:', e.message);
    res.status(500).json({ error: 'Realtime session error.' });
  }
});

// Execute one ADA / Letter AI tool by name for the realtime client, which handles
// function-calls over its data channel. Reuses the SAME dispatch as chat, so the
// advisory-only Letter AI write-guard still applies.
app.post('/api/jarvis-tool', requireAuth, express.json(), async (req, res) => {
  try {
    const name = (req.body && req.body.name) ? String(req.body.name) : '';
    const args = (req.body && req.body.args && typeof req.body.args === 'object') ? req.body.args : {};
    if (!name) return res.json({ result: { error: 'missing tool name' } });
    // current_dashboard_view is handled in the browser (it reads the live page).
    if (name === 'current_dashboard_view') return res.json({ result: { note: 'Handled in the browser; no server data.' } });
    let result;
    if (JARVIS_TOOL_IMPL[name]) result = await JARVIS_TOOL_IMPL[name](args);
    else if (name.indexOf('letterai_') === 0) result = await letteraiCallByFnName(name, args, null);
    else result = { error: 'Unknown tool: ' + name };
    res.json({ result });
  } catch (e) {
    console.error('jarvis-tool error:', e.message);
    res.json({ result: { error: 'Tool execution failed.' } });
  }
});

// Persist one realtime voice exchange (user + ADA text) to the SAME per-user
// memory store the classic chat uses, so Recents + history + LLM-summarized
// titles work identically for the realtime voice. Returns { id, title }.
app.post('/api/jarvis-remember', requireAuth, express.json(), async (req, res) => {
  try {
    const b = req.body || {};
    const userText = b.userText ? String(b.userText) : '';
    const adaText = b.adaText ? String(b.adaText) : '';
    const conversationId = b.conversationId ? String(b.conversationId) : '';
    if (!userText && !adaText) return res.json({ ok: false });
    const currentUser = await jarvisCurrentUser();
    const adaKey = adaUserKey(currentUser);
    if (!adaKey) return res.json({ ok: false });
    const todayIso = new Date().toISOString().slice(0, 10);
    // New conversation (no id yet) -> generate an LLM title from the first message.
    let titleOverride = '';
    if (!conversationId) {
      try { const t = await adaGenerateTitle(userText || adaText); if (t && String(t).trim()) titleOverride = String(t).trim(); } catch (e) { /* fall back to derived title */ }
    }
    const saved = appendTurn(adaKey, conversationId || null, userText, adaText, todayIso, titleOverride);
    res.json({ ok: true, id: saved && saved.id ? saved.id : null, title: saved && saved.title ? saved.title : null });
  } catch (e) {
    console.error('jarvis-remember error:', e.message);
    res.json({ ok: false });
  }
});

app.listen(PORT, () => {
  console.log('');
  console.log(`Dashboard running at http://localhost:${PORT}`);
  console.log(`To log in, open the URL above in a browser.`);
  console.log(`If not authenticated, you will be redirected to Salesforce.`);
  console.log('');
  console.log('Press Ctrl+C to stop.');
  console.log('');
});
