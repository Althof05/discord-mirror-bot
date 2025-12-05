const axios = require('axios');
const http = require('http');
const https = require('https');
const fs = require('fs');
const path = require('path');
const WebSocket = require('ws');
let sharp = null; // Lazy load sharp (optional dependency)

// ============================================
// � AXIOS GLOBAL CONFIG (Fix Timeout Issues)
// ============================================
const httpAgent = new http.Agent({
    keepAlive: true,
    keepAliveMsecs: 30000,
    maxSockets: 50,
    maxFreeSockets: 10,
    timeout: 60000
});

const httpsAgent = new https.Agent({
    keepAlive: true,
    keepAliveMsecs: 30000,
    maxSockets: 50,
    maxFreeSockets: 10,
    timeout: 60000
});

axios.defaults.httpAgent = httpAgent;
axios.defaults.httpsAgent = httpsAgent;
axios.defaults.timeout = 60000; // Default 60s timeout

// ============================================
// �🛡️ ULTIMATE ZERO-LOSS MIRROR BOT v3.1
// ============================================
// Features:
// ✅ Persistent Queue (No Message Loss)
// ✅ Graceful Shutdown
// ✅ Auto Cleanup + Deep Cleanup
// ✅ Garbage Collection
// ✅ Problem Channel Report
// ✅ 15x Retry with Exponential Backoff
// ✅ Permanent Fail Logging
// ✅ Optimized for 2+ months runtime
// ============================================

// ============================================
// 📁 PERSISTENT STORAGE PATHS
// ============================================
const DATA_DIR = './data';
const QUEUE_FILE = path.join(DATA_DIR, 'pending_queue.json');
const FAILED_FILE = path.join(DATA_DIR, 'failed_messages.json');
const PERMANENT_FAIL_LOG = path.join(DATA_DIR, 'permanent_failures.log');
const MESSAGE_MAP_FILE = path.join(DATA_DIR, 'message_map.json');

if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    console.log('📁 Created data directory');
}
// ============================================
// 🛡️ PERSISTENT STORAGE CLASS
// ============================================
/**
 * Manages persistent storage of message queue and failed messages.
 * Uses file-based JSON storage with dirty-flag pattern for atomic saves.
 * Handles graceful shutdown to prevent data loss.
 */
class PersistentStorage {
    constructor() {
        this.saveInterval = null;
        this.isDirty = false;
        this.lastSave = Date.now();
        this.pendingQueue = [];
        this.failedMessages = new Map();
        this.messageMapPersist = new Map();
    }

    /**
     * Initialize storage by loading existing data from disk.
     * Loads: pending queue, failed messages, and message ID mappings.
     */
    init() {
        console.log('\n📂 Loading persistent data...');

        if (fs.existsSync(QUEUE_FILE)) {
            try {
                const data = JSON.parse(fs.readFileSync(QUEUE_FILE, 'utf8'));
                this.pendingQueue = data.queue || [];
                console.log(`   ✅ Loaded ${this.pendingQueue.length} pending messages`);
            } catch (e) {
                console.error(`   ⚠️ Queue file corrupted, starting fresh`);
                this.pendingQueue = [];
            }
        }

        if (fs.existsSync(FAILED_FILE)) {
            try {
                const data = JSON.parse(fs.readFileSync(FAILED_FILE, 'utf8'));
                this.failedMessages = new Map(data.failed || []);
                console.log(`   ✅ Loaded ${this.failedMessages.size} failed messages`);
            } catch (e) {
                this.failedMessages = new Map();
            }
        }

        if (fs.existsSync(MESSAGE_MAP_FILE)) {
            try {
                const data = JSON.parse(fs.readFileSync(MESSAGE_MAP_FILE, 'utf8'));
                this.messageMapPersist = new Map(data.map || []);
                console.log(`   ✅ Loaded ${this.messageMapPersist.size} message mappings`);
            } catch (e) {
                this.messageMapPersist = new Map();
            }
        }

        this.startAutoSave();
        this.setupShutdownHandlers();
        console.log('📂 Persistent storage initialized!\n');
    }

    startAutoSave() {
        this.saveInterval = setInterval(() => {
            if (this.isDirty) this.saveAll();
        }, 15000); // Save every 15 seconds (lebih sering cleanup)
    }

    markDirty() { this.isDirty = true; }

    saveAll() {
        const start = Date.now();
        try {
            // Save pending queue
            fs.writeFileSync(QUEUE_FILE, JSON.stringify({
                queue: this.pendingQueue,
                savedAt: new Date().toISOString()
            }, null, 2));

            // Save failed messages
            fs.writeFileSync(FAILED_FILE, JSON.stringify({
                failed: Array.from(this.failedMessages.entries()),
                savedAt: new Date().toISOString()
            }, null, 2));

            // Save message map (limit to last 2000 - hemat memory)
            const mapEntries = Array.from(this.messageMapPersist.entries()).slice(-2000);
            fs.writeFileSync(MESSAGE_MAP_FILE, JSON.stringify({
                map: mapEntries,
                savedAt: new Date().toISOString()
            }, null, 2));

            this.isDirty = false;
            this.lastSave = Date.now();

            const elapsed = Date.now() - start;
            if (elapsed > 200 || this.pendingQueue.length > 0) {
                console.log(`💾 Saved (${elapsed}ms) - Pending: ${this.pendingQueue.length}, Failed: ${this.failedMessages.size}`);
            }
        } catch (e) {
            console.error(`❌ Save failed: ${e.message}`);
        }
    }

    addToPending(msg) {
        const entry = {
            id: `${Date.now()}-${Math.random().toString(36).substr(2, 9)}`,
            data: this.serializeMessage(msg),
            addedAt: Date.now(),
            retries: 0
        };
        this.pendingQueue.push(entry);
        this.markDirty();
        return entry.id;
    }

    removeFromPending(id) {
        const idx = this.pendingQueue.findIndex(e => e.id === id);
        if (idx !== -1) {
            this.pendingQueue.splice(idx, 1);
            this.markDirty();
        }
    }

    moveToFailed(entry, error) {
        this.removeFromPending(entry.id);
        this.failedMessages.set(entry.id, {
            ...entry,
            failedAt: Date.now(),
            error: error.message || String(error),
            errorCode: error.response?.status
        });
        this.markDirty();
    }

    logPermanentFailure(entry, error) {
        const logEntry = {
            timestamp: new Date().toISOString(),
            entryId: entry.id,
            messageId: entry.data?.messageId,
            channelId: entry.data?.channelId,
            authorName: entry.data?.authorName,
            content: entry.data?.content?.substring(0, 200),
            attachments: entry.data?.attachments?.length || 0,
            error: error.message || String(error),
            errorCode: error.response?.status,
            retries: entry.retries
        };
        fs.appendFileSync(PERMANENT_FAIL_LOG, JSON.stringify(logEntry) + '\n');
        console.log(`📝 Logged permanent failure: ${entry.data?.authorName} - ${entry.data?.messageId}`);
    }

    serializeMessage(msg) {
        return {
            messageId: msg.id,
            channelId: msg.channel_id,
            guildId: msg.guild_id,
            authorId: msg.author?.id,
            authorName: msg.author?.username,
            authorAvatar: msg.author?.avatar,
            authorBot: msg.author?.bot,
            authorDiscriminator: msg.author?.discriminator,
            content: msg.content,
            embeds: msg.embeds,
            attachments: msg.attachments?.map(a => ({
                url: a.url,
                filename: a.filename,
                contentType: a.content_type,
                size: a.size
            })),
            stickerItems: msg.sticker_items,
            messageReference: msg.message_reference,
            referencedMessage: msg.referenced_message ? {
                authorUsername: msg.referenced_message.author?.username,
                authorId: msg.referenced_message.author?.id,
                authorAvatar: msg.referenced_message.author?.avatar,
                content: msg.referenced_message.content
            } : null,
            timestamp: msg.timestamp || Date.now(),
            webhookId: msg.webhook_id
        };
    }

    deserializeMessage(data) {
        return {
            id: data.messageId,
            channel_id: data.channelId,
            guild_id: data.guildId,
            author: {
                id: data.authorId,
                username: data.authorName,
                avatar: data.authorAvatar,
                bot: data.authorBot,
                discriminator: data.authorDiscriminator
            },
            content: data.content,
            embeds: data.embeds,
            attachments: data.attachments,
            sticker_items: data.stickerItems,
            message_reference: data.messageReference,
            referenced_message: data.referencedMessage ? {
                author: {
                    username: data.referencedMessage.authorUsername,
                    id: data.referencedMessage.authorId,
                    avatar: data.referencedMessage.authorAvatar
                },
                content: data.referencedMessage.content
            } : null,
            timestamp: data.timestamp,
            webhook_id: data.webhookId
        };
    }

    setupShutdownHandlers() {
        const shutdown = (signal) => {
            console.log(`\n⚠️ Received ${signal}, saving data...`);
            this.saveAll();
            console.log(`💾 Data saved! Pending: ${this.pendingQueue.length}, Failed: ${this.failedMessages.size}`);
            if (this.saveInterval) clearInterval(this.saveInterval);
            console.log('👋 Goodbye!\n');
            process.exit(0);
        };

        process.on('SIGTERM', () => shutdown('SIGTERM'));
        process.on('SIGINT', () => shutdown('SIGINT'));
        process.on('SIGHUP', () => shutdown('SIGHUP'));

        process.on('uncaughtException', (err) => {
            console.error('\n💥 UNCAUGHT EXCEPTION:', err.message);
            console.error(err.stack);
            this.saveAll();
            process.exit(1);
        });

        process.on('unhandledRejection', (reason) => {
            console.error('\n💥 UNHANDLED REJECTION:', reason);
            this.saveAll();
        });
    }

    getStats() {
        return {
            pendingCount: this.pendingQueue.length,
            failedCount: this.failedMessages.size,
            messageMapCount: this.messageMapPersist.size,
            lastSave: this.lastSave
        };
    }
}
// ============================================
// CONFIG LOADER
// ============================================
/**
 * Loads configuration from .env file.
 * Parses: tokens, channel configs, blocked users, role mapping.
 * @returns {Object} Configuration object with tokens, channelConfigs Map, and settings
 */
function loadEnv() {
    const envContent = fs.readFileSync('./.env', 'utf8');
    const lines = envContent.split('\n');
    const config = {
        tokens: [],
        channelConfigs: new Map(),
        blockedUsers: [],
        allowBotMessages: true,
        enableRoleMapping: false,
        roleMapping: new Map(),
        // Channel mapping config
        enableChannelMapping: false,
        mirrorTargetCategoryId: null
    };

    let currentToken = null;

    for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed || trimmed.startsWith('#')) continue;

        const [key, ...valueParts] = trimmed.split('=');
        const value = valueParts.join('=').trim();

        if (key === 'DISCORD_TOKEN_1' || key === 'DISCORD_TOKEN_2' || key === 'DISCORD_TOKEN') {
            config.tokens.push(value);
            currentToken = value;
        } else if (key === 'BLOCKED_USERS' || key === 'BLACKLIST_USER') {
            config.blockedUsers = value.split(',').map(id => id.trim()).filter(id => id);
        } else if (key === 'ALLOW_BOT_MESSAGES') {
            config.allowBotMessages = value === 'true' || value === '1';
        } else if (key === 'ENABLE_ROLE_MAPPING') {
            config.enableRoleMapping = value === 'true' || value === '1';
        } else if (key === 'ROLE_MAPPING') {
            const mappings = value.split(',');
            for (const mapping of mappings) {
                const [sourceGuild, targetGuild] = mapping.split(':').map(id => id.trim());
                if (sourceGuild && targetGuild) {
                    config.roleMapping.set(sourceGuild, targetGuild);
                }
            }
        } else if (key === 'MIRROR_TARGET_CATEGORY_ID') {
            // Parse channel mapping config
            if (value && value.match(/^\d{17,19}$/)) {
                config.mirrorTargetCategoryId = value;
                config.enableChannelMapping = true;
            }
        } else if (key.match(/^\d{17,19}$/)) {
            const parts = value.split('|');
            const webhookUrl = parts[0];
            const disguiseMode = parts[1] === 'true' || parts[1] === '1';
            const tokenIndex = parseInt(parts[2]) || 0;

            config.channelConfigs.set(key, {
                webhookUrl,
                disguise: disguiseMode,
                tokenIndex,
                token: config.tokens[tokenIndex] || currentToken
            });
        }
    }

    return config;
}

const config = loadEnv();

if (config.tokens.length === 0) {
    console.error('❌ No DISCORD_TOKEN found in .env!');
    process.exit(1);
}

// Initialize persistent storage
const persistentStorage = new PersistentStorage();
persistentStorage.init();

// Message map wrapper
const messageMap = {
    set: (k, v) => {
        persistentStorage.messageMapPersist.set(k, v);
        persistentStorage.markDirty();
    },
    get: (k) => persistentStorage.messageMapPersist.get(k),
    delete: (k) => {
        persistentStorage.messageMapPersist.delete(k);
        persistentStorage.markDirty();
    },
    has: (k) => persistentStorage.messageMapPersist.has(k),
    get size() { return persistentStorage.messageMapPersist.size; }
};

console.log(`\n📋 Loaded ${config.tokens.length} bot token(s)`);
console.log(`🚫 Blocked: ${config.blockedUsers.length} users`);
console.log(`🤖 Bot Messages: ${config.allowBotMessages ? 'ALLOWED' : 'BLOCKED'}`);
console.log(`🏷️ Role Mapping: ${config.enableRoleMapping ? 'ENABLED' : 'DISABLED'}`);
if (config.enableRoleMapping && config.roleMapping.size > 0) {
    console.log(`   📊 Mapped Guilds: ${config.roleMapping.size}`);
}
console.log(`📺 Channels: ${config.channelConfigs.size} configured\n`);
// ============================================
// GLOBAL CACHES & STATS
// ============================================
const processingMessages = new Map();
const webhookCache = new Map();
const userCache = new Map();
const guildCache = new Map();
const roleMappingCache = new Map();
const channelMappingCache = new Map(); // Cache for channel name -> ID mapping per category
const sourceChannelNameCache = new Map(); // Cache for source channel ID -> name
const processedMessageIds = new Set();
const messageFingerprints = new Map();
const channelStats = new Map();

const messageStats = {
    total: 0,
    success: 0,
    failed: 0,
    duplicate: 0,
    blocked: 0,
    fromUser: 0,
    fromBot: 0,
    fromWebhook: 0,
    error400: 0,
    errorTimeout: 0,
    errorOther: 0,
    error429: 0,
    roleMapped: 0,
    filesDownloaded: 0,
    filesFailed: 0,
    skippedNoConfig: 0,
    skippedEmptyContent: 0,
    persistentRetries: 0,
    permanentFails: 0,
    startTime: Date.now()
};
// ============================================
// CACHE LIMITS & TTL (Optimized for Low Memory VPS)
// ============================================
const CACHE_LIMITS = {
    user: 1500,    // Kurangi dari 3000
    guild: 1000,
    webhook: 500,
    message: 3000  // Kurangi dari 10000
};

const CACHE_TTL = {
    user: 300000,      // 5 minutes
    guild: 300000,     // 5 minutes
    webhook: 3600000,  // 1 hour
    message: 7200000   // 2 hours
};
// ============================================
// DEDUPLICATION SYSTEM (Optimized for Low Memory)
// ============================================
const MAX_FINGERPRINTS = 1000;  // Kurangi dari 2000
const MAX_PROCESSED_IDS = 2000; // Kurangi dari 5000
const DEDUP_WINDOW = 1500;

function getMessageFingerprint(message) {
    const contentHash = message.content ?
        message.content.substring(0, 50).replace(/\s/g, '') : '';
    const attachmentHash = message.attachments?.length > 0 ?
        message.attachments[0].filename : '';

    return `${message.channel_id}:${message.author?.id}:${message.id}:${contentHash}:${attachmentHash}`;
}

/**
 * Checks if message is duplicate using ID tracking and fingerprinting.
 * Uses 2-level deduplication: exact ID match + content fingerprint.
 * @param {Object} message - Discord message object
 * @returns {boolean} True if duplicate, false otherwise
 */
function isDuplicateMessage(message) {
    if (processedMessageIds.has(message.id)) {
        messageStats.duplicate++;
        return true;
    }

    processedMessageIds.add(message.id);

    if (processedMessageIds.size > MAX_PROCESSED_IDS) {
        const arr = Array.from(processedMessageIds);
        processedMessageIds.clear();
        arr.slice(-Math.floor(MAX_PROCESSED_IDS * 0.7)).forEach(id => processedMessageIds.add(id));
    }

    const fingerprint = getMessageFingerprint(message);
    const lastSeen = messageFingerprints.get(fingerprint);

    if (lastSeen && Date.now() - lastSeen < DEDUP_WINDOW) {
        messageStats.duplicate++;
        return true;
    }

    if (messageFingerprints.size >= MAX_FINGERPRINTS) {
        const oldestKey = messageFingerprints.keys().next().value;
        messageFingerprints.delete(oldestKey);
    }
    messageFingerprints.set(fingerprint, Date.now());

    return false;
}

function updateChannelStats(channelId, success, error = null) {
    if (!channelStats.has(channelId)) {
        channelStats.set(channelId, {
            success: 0,
            failed: 0,
            lastError: null,
            lastSuccess: null,
            lastErrorTime: null,
            totalMessages: 0
        });
    }

    const stats = channelStats.get(channelId);
    stats.totalMessages++;

    if (success) {
        stats.success++;
        stats.lastSuccess = Date.now();
    } else {
        stats.failed++;
        stats.lastError = error;
        stats.lastErrorTime = Date.now();
    }
}
// ============================================
// SESSION MANAGER
// ============================================
/**
 * Manages multiple bot sessions (one per token).
 * Handles WebSocket connections, heartbeats, and health monitoring.
 */
class SessionManager {
    constructor(tokens) {
        this.sessions = tokens.map((token, index) => ({
            token,
            index,
            userId: null,
            username: null,
            sessionId: null,
            sequence: null,
            heartbeatInterval: null,
            ws: null,
            ready: false,
            lastHeartbeat: null,
            missedHeartbeats: 0,
            reconnectAttempts: 0,
            lastReconnect: 0
        }));
    }

    getSessionForChannel(channelId) {
        const channelConfig = config.channelConfigs.get(channelId);
        if (!channelConfig) return this.sessions[0];
        return this.sessions.find(s => s.token === channelConfig.token) || this.sessions[0];
    }

    getAllSessions() {
        return this.sessions;
    }

    checkHealth() {
        const now = Date.now();
        for (const session of this.sessions) {
            if (session.ready && session.lastHeartbeat) {
                const timeSinceHeartbeat = now - session.lastHeartbeat;
                if (timeSinceHeartbeat > 45000) {
                    console.warn(`⚠️ [Token #${session.index + 1}] No heartbeat for ${Math.floor(timeSinceHeartbeat / 1000)}s`);
                    session.missedHeartbeats++;

                    if (session.missedHeartbeats > 2) {
                        console.error(`🔴 [Token #${session.index + 1}] Session unhealthy, reconnecting...`);
                        if (session.ws) session.ws.close();
                    }
                }
            }
        }
    }
}

const sessionManager = new SessionManager(config.tokens);

// Health check every 20 seconds
setInterval(() => {
    sessionManager.checkHealth();
}, 20000);

// ============================================
// WEBHOOK RATE LIMITER (OPTIMIZED)
// ============================================
/**
 * Per-webhook rate limiter implementing Discord's rate limits.
 * Limits: 30 requests/minute, 5 requests/2 seconds.
 * Features: adaptive delays, 429 handling, per-webhook queues.
 */
class WebhookRateLimiter {
    constructor(webhookId) {
        this.webhookId = webhookId;
        this.queue = [];
        this.processing = false;
        this.requests = [];
        this.burstRequests = [];

        this.LIMIT_PER_MINUTE = 30;
        this.LIMIT_PER_2SEC = 5;
        this.MINUTE_WINDOW = 60000;
        this.BURST_WINDOW = 2000;
        this.MINUTE_BUFFER = 1;  // Agresif: 29/30 requests
        this.BURST_BUFFER = 0;   // Maksimal: 5/5 requests per 2s
        this.MIN_DELAY = 10;     // Ultra-fast: 10ms (dari 20ms)
        this.ADAPTIVE_DELAY = true; // Smart delay based on queue
        this.RETRY_DELAY = 2000;

        this.lastActivity = Date.now();
        this.is429Blocked = false;
        this.blockUntil = 0;
    }

    canSendNow() {
        const now = Date.now();

        if (this.is429Blocked && now < this.blockUntil) {
            return false;
        } else if (this.is429Blocked && now >= this.blockUntil) {
            this.is429Blocked = false;
            console.log(`✅ [${this.webhookId.substring(0, 8)}] Rate limit lifted`);
        }

        this.requests = this.requests.filter(t => now - t < this.MINUTE_WINDOW);
        this.burstRequests = this.burstRequests.filter(t => now - t < this.BURST_WINDOW);

        if (this.requests.length >= (this.LIMIT_PER_MINUTE - this.MINUTE_BUFFER)) return false;
        if (this.burstRequests.length >= (this.LIMIT_PER_2SEC - this.BURST_BUFFER)) return false;

        return true;
    }

    getWaitTime() {
        const now = Date.now();

        if (this.is429Blocked && now < this.blockUntil) {
            return this.blockUntil - now + 100;
        }

        if (this.burstRequests.length >= (this.LIMIT_PER_2SEC - this.BURST_BUFFER)) {
            const oldestBurst = Math.min(...this.burstRequests);
            return Math.max(0, (oldestBurst + this.BURST_WINDOW) - now + this.MIN_DELAY);
        }

        if (this.requests.length >= (this.LIMIT_PER_MINUTE - this.MINUTE_BUFFER)) {
            const oldestRequest = Math.min(...this.requests);
            return Math.max(0, (oldestRequest + this.MINUTE_WINDOW) - now + this.MIN_DELAY);
        }

        // Adaptive delay: No delay if queue is empty, minimal delay if queue exists
        if (this.ADAPTIVE_DELAY) {
            return this.queue.length === 0 ? 0 : this.MIN_DELAY;
        }

        return this.MIN_DELAY;
    }

    async execute(apiCall) {
        this.lastActivity = Date.now();

        return new Promise((resolve, reject) => {
            this.queue.push({
                apiCall,
                resolve,
                reject,
                addedAt: Date.now(),
                retries: 0
            });

            setImmediate(() => this.processQueue());
        });
    }

    async processQueue() {
        if (this.processing || this.queue.length === 0) return;
        this.processing = true;

        while (this.queue.length > 0) {
            if (!this.canSendNow()) {
                const waitTime = this.getWaitTime();
                if (waitTime > 2000) {
                    console.log(`⏳ [${this.webhookId.substring(0, 8)}] Waiting ${Math.floor(waitTime / 1000)}s (${this.queue.length} queued)`);
                }
                await new Promise(r => setTimeout(r, waitTime));
                continue;
            }

            const { apiCall, resolve, reject, addedAt, retries } = this.queue.shift();
            const queueTime = Date.now() - addedAt;

            if (queueTime > 3000) {
                console.log(`   ⏱️ Message queued for ${Math.floor(queueTime / 1000)}s`);
            }

            try {
                const requestTime = Date.now();
                this.requests.push(requestTime);
                this.burstRequests.push(requestTime);

                const result = await apiCall();
                resolve(result);

                // Adaptive delay: Skip delay if queue is empty
                if (this.queue.length > 0) {
                    const delay = this.queue.length > 10 ? this.MIN_DELAY : Math.max(5, this.MIN_DELAY / 2);
                    await new Promise(r => setTimeout(r, delay));
                }

            } catch (error) {
                if (error.response?.status === 429) {
                    const retryAfter = (error.response.data?.retry_after || 2) * 1000;
                    this.is429Blocked = true;
                    this.blockUntil = Date.now() + retryAfter + 500;

                    messageStats.error429++;
                    console.log(`⚠️ [${this.webhookId.substring(0, 8)}] 429 Rate Limited! Waiting ${Math.floor(retryAfter / 1000)}s`);

                    this.queue.unshift({ apiCall, resolve, reject, addedAt, retries: retries + 1 });
                    await new Promise(r => setTimeout(r, retryAfter + 500));
                } else {
                    reject(error);
                }
            }
        }

        this.processing = false;
    }
}

const webhookLimiters = new Map();

function getWebhookLimiter(webhookId) {
    if (!webhookLimiters.has(webhookId)) {
        webhookLimiters.set(webhookId, new WebhookRateLimiter(webhookId));
    }
    return webhookLimiters.get(webhookId);
}

// Cleanup idle limiters every 10 minutes
setInterval(() => {
    const now = Date.now();
    const idleThreshold = 10 * 60 * 1000;
    const MAX_WEBHOOK_LIMITERS = 300;
    let cleaned = 0;

    for (const [id, limiter] of webhookLimiters.entries()) {
        if (now - limiter.lastActivity > idleThreshold && limiter.queue.length === 0) {
            webhookLimiters.delete(id);
            cleaned++;
        }
    }

    // Enforce max limiters
    if (webhookLimiters.size > MAX_WEBHOOK_LIMITERS) {
        const sorted = Array.from(webhookLimiters.entries())
            .sort((a, b) => a[1].lastActivity - b[1].lastActivity);

        const toRemove = Math.floor(MAX_WEBHOOK_LIMITERS * 0.3);
        for (let i = 0; i < toRemove; i++) {
            webhookLimiters.delete(sorted[i][0]);
            cleaned++;
        }
    }

    if (cleaned > 0) {
        console.log(`🧹 Cleaned ${cleaned} webhook limiters`);
    }
}, 10 * 60 * 1000);
// ============================================
// SIMPLE RATE LIMITER (for non-webhook APIs)
// ============================================
const rateLimiters = new Map();

class RateLimiter {
    constructor(key) {
        this.key = key;
        this.requests = [];
        this.blocked = false;
        this.blockUntil = 0;
    }

    async execute(apiCall) {
        const now = Date.now();

        if (this.blocked && now < this.blockUntil) {
            await new Promise(r => setTimeout(r, this.blockUntil - now));
            this.blocked = false;
        }

        this.requests = this.requests.filter(t => now - t < 1000);

        if (this.requests.length >= 8) {
            await new Promise(r => setTimeout(r, 150));
            this.requests = [];
        }

        this.requests.push(now);

        for (let attempt = 0; attempt < 5; attempt++) {
            try {
                return await apiCall();
            } catch (error) {
                if (error.response?.status === 429) {
                    const retryAfter = (error.response.data?.retry_after || 2) * 1000;
                    this.blocked = true;
                    this.blockUntil = Date.now() + retryAfter;
                    messageStats.error429++;
                    console.log(`⏳ Rate limit (${this.key}), waiting ${Math.floor(retryAfter / 1000)}s...`);
                    await new Promise(r => setTimeout(r, retryAfter));
                } else if (error.response?.status >= 500 && attempt < 4) {
                    await new Promise(r => setTimeout(r, 500 * (attempt + 1)));
                } else {
                    throw error;
                }
            }
        }
    }
}

function getRateLimiter(key) {
    if (!rateLimiters.has(key)) {
        rateLimiters.set(key, new RateLimiter(key));
    }
    return rateLimiters.get(key);
}
// ============================================
// CACHE HELPERS
// ============================================
function setCache(map, key, value, ttl = null) {
    const mapType = map === userCache ? 'user' :
        map === guildCache ? 'guild' :
            map === webhookCache ? 'webhook' : 'message';

    const limit = CACHE_LIMITS[mapType];
    const defaultTtl = ttl || CACHE_TTL[mapType];

    if (map.size >= limit) {
        cleanOldestCache(map, Math.floor(limit * 0.7));
    }

    map.set(key, {
        value,
        exp: Date.now() + defaultTtl,
        accessed: Date.now()
    });
}

function getCache(map, key) {
    const cached = map.get(key);
    if (!cached) return null;

    const now = Date.now();
    if (now > cached.exp) {
        map.delete(key);
        return null;
    }

    cached.accessed = now;
    return cached.value;
}

function cleanOldestCache(map, targetSize) {
    const entries = Array.from(map.entries())
        .sort((a, b) => a[1].accessed - b[1].accessed);

    const toDelete = Math.max(0, entries.length - targetSize);
    for (let i = 0; i < toDelete; i++) {
        map.delete(entries[i][0]);
    }
}

function cleanExpiredCache(map) {
    const now = Date.now();
    let cleaned = 0;

    for (const [key, value] of map.entries()) {
        if (value.exp && now > value.exp) {
            map.delete(key);
            cleaned++;
        }
    }

    return cleaned;
}
// ============================================
// 🧹 AUTO CLEANUP SYSTEM (Every 2 minutes)
// ============================================
setInterval(() => {
    const userCleaned = cleanExpiredCache(userCache);
    const guildCleaned = cleanExpiredCache(guildCache);
    const webhookCleaned = cleanExpiredCache(webhookCache);

    // Clean fingerprints older than 5 seconds
    const now = Date.now();
    let fpCleaned = 0;
    for (const [fp, timestamp] of messageFingerprints.entries()) {
        if (now - timestamp > 5000) {
            messageFingerprints.delete(fp);
            fpCleaned++;
        }
    }

    // Clean stuck processing messages
    let stuckCleaned = 0;
    for (const [key, timestamp] of processingMessages.entries()) {
        if (now - timestamp > 60000) {
            processingMessages.delete(key);
            stuckCleaned++;
        }
    }

    const memUsage = process.memoryUsage();
    const heapMB = (memUsage.heapUsed / 1024 / 1024).toFixed(2);

    if (userCleaned + guildCleaned + webhookCleaned + fpCleaned + stuckCleaned > 0) {
        console.log(`🧹 Cache cleanup: User(${userCleaned}) Guild(${guildCleaned}) Webhook(${webhookCleaned}) FP(${fpCleaned}) Stuck(${stuckCleaned}) | Mem: ${heapMB}MB`);
    }
}, 120000);
// ============================================
// 🔧 DEEP CLEANUP (Every 6 hours)
// ============================================
setInterval(() => {
    console.log('\n🔧 DEEP CLEANUP - Starting...');

    // Clear all caches
    userCache.clear();
    guildCache.clear();
    webhookCache.clear();
    messageFingerprints.clear();
    processedMessageIds.clear();
    roleMappingCache.clear();
    channelMappingCache.clear(); // Clear channel mapping cache
    // Keep sourceChannelNameCache (persistent, doesn't grow much)

    // Trim message map if too large
    if (persistentStorage.messageMapPersist.size > 5000) {
        const entries = Array.from(persistentStorage.messageMapPersist.entries());
        const toKeep = entries.slice(-5000);
        persistentStorage.messageMapPersist.clear();
        toKeep.forEach(([k, v]) => persistentStorage.messageMapPersist.set(k, v));
        persistentStorage.markDirty();
    }

    // Clear processing states
    processingMessages.clear();
    rateLimiters.clear();

    // Force save
    persistentStorage.saveAll();

    const memUsage = process.memoryUsage();
    console.log(`✅ Deep cleanup complete! Memory: ${(memUsage.heapUsed / 1024 / 1024).toFixed(2)}MB\n`);
}, 6 * 60 * 60 * 1000);

// ============================================
// 🗑️ GARBAGE COLLECTION (Every 10 minutes)
// ============================================
if (global.gc) {
    setInterval(() => {
        global.gc();
        const memUsage = process.memoryUsage();
        console.log(`🗑️ GC: ${(memUsage.heapUsed / 1024 / 1024).toFixed(2)}MB`);
    }, 10 * 60 * 1000);
}

// ============================================
// API FUNCTIONS
// ============================================
async function getUserInfo(token) {
    try {
        const limiter = getRateLimiter('user-info');
        const response = await limiter.execute(() =>
            axios.get('https://discord.com/api/v10/users/@me', {
                headers: { 'Authorization': token },
                timeout: 10000
            })
        );
        return response.data;
    } catch (error) {
        console.error('getUserInfo error:', error.message);
        return null;
    }
}

async function getGuildMember(guildId, userId, token) {
    const cacheKey = `${guildId}-${userId}`;
    const cached = getCache(guildCache, cacheKey);
    if (cached) return cached;

    try {
        const limiter = getRateLimiter(`member-${guildId}`);
        const response = await limiter.execute(() =>
            axios.get(
                `https://discord.com/api/v10/guilds/${guildId}/members/${userId}`,
                { headers: { 'Authorization': token }, timeout: 8000 }
            )
        );
        setCache(guildCache, cacheKey, response.data);
        return response.data;
    } catch (error) {
        return null;
    }
}

async function getGuildRoles(guildId, token) {
    const cacheKey = `roles-${guildId}`;
    const cached = getCache(guildCache, cacheKey);
    if (cached) return cached;

    try {
        const limiter = getRateLimiter(`roles-${guildId}`);
        const response = await limiter.execute(() =>
            axios.get(
                `https://discord.com/api/v10/guilds/${guildId}/roles`,
                { headers: { 'Authorization': token }, timeout: 8000 }
            )
        );
        setCache(guildCache, cacheKey, response.data, 600000);
        return response.data;
    } catch (error) {
        return [];
    }
}

async function getUserFromId(userId, token) {
    const cached = getCache(userCache, userId);
    if (cached) return cached;

    try {
        const limiter = getRateLimiter(`user-${userId}`);
        const response = await limiter.execute(() =>
            axios.get(`https://discord.com/api/v10/users/${userId}`, {
                headers: { 'Authorization': token },
                timeout: 8000
            })
        );
        setCache(userCache, userId, response.data);
        return response.data;
    } catch (error) {
        const defaultUser = {
            id: userId,
            username: 'Unknown User',
            discriminator: '0000',
            avatar: null
        };
        setCache(userCache, userId, defaultUser);
        return defaultUser;
    }
}

function getAvatarUrl(user) {
    if (!user || !user.avatar) {
        const defaultNum = user?.discriminator
            ? parseInt(user.discriminator) % 5
            : (parseInt(user?.id || '0') >> 22) % 6;
        return `https://cdn.discordapp.com/embed/avatars/${defaultNum}.png`;
    }
    const format = user.avatar.startsWith('a_') ? 'gif' : 'png';
    return `https://cdn.discordapp.com/avatars/${user.id}/${user.avatar}.${format}?size=256`;
}

async function getOrCreateWebhook(webhookUrl) {
    const cached = getCache(webhookCache, webhookUrl);
    if (cached) return cached;

    try {
        const parts = webhookUrl.split('/');
        const webhookData = {
            url: webhookUrl,
            id: parts[parts.length - 2],
            token: parts[parts.length - 1]
        };
        setCache(webhookCache, webhookUrl, webhookData);
        return webhookData;
    } catch (error) {
        return null;
    }
}

async function getWebhookInfo(webhookUrl) {
    try {
        const parts = webhookUrl.split('/');
        const webhookId = parts[parts.length - 2];
        const webhookToken = parts[parts.length - 1];

        const response = await axios.get(
            `https://discord.com/api/v10/webhooks/${webhookId}/${webhookToken}`,
            { timeout: 8000 }
        );
        return response.data;
    } catch (error) {
        return null;
    }
}

async function getWebhookGuildId(webhookUrl) {
    const cached = getCache(webhookCache, `guild-${webhookUrl}`);
    if (cached) return cached;

    try {
        const parts = webhookUrl.split('/');
        const webhookId = parts[parts.length - 2];
        const webhookToken = parts[parts.length - 1];

        const response = await axios.get(
            `https://discord.com/api/v10/webhooks/${webhookId}/${webhookToken}`,
            { timeout: 8000 }
        );

        const guildId = response.data.guild_id;
        setCache(webhookCache, `guild-${webhookUrl}`, guildId, 3600000);
        return guildId;
    } catch (error) {
        return null;
    }
}

// Helper: Calculate string similarity (0-1)
function stringSimilarity(str1, str2) {
    const s1 = str1.toLowerCase().replace(/[^a-z0-9]/g, '');
    const s2 = str2.toLowerCase().replace(/[^a-z0-9]/g, '');

    if (s1 === s2) return 1.0;
    if (s1.length < 2 || s2.length < 2) return 0;

    const pairs1 = new Map();
    for (let i = 0; i < s1.length - 1; i++) {
        const pair = s1.substring(i, i + 2);
        pairs1.set(pair, (pairs1.get(pair) || 0) + 1);
    }

    let intersection = 0;
    for (let i = 0; i < s2.length - 1; i++) {
        const pair = s2.substring(i, i + 2);
        const count = pairs1.get(pair) || 0;
        if (count > 0) {
            intersection++;
            pairs1.set(pair, count - 1);
        }
    }

    return (2.0 * intersection) / (s1.length + s2.length - 2);
}

async function buildRoleMapping(sourceGuildId, targetGuildId, token) {
    const cacheKey = `role-map-${sourceGuildId}-${targetGuildId}`;
    const cached = getCache(roleMappingCache, cacheKey);
    if (cached) return cached;

    try {
        const sourceRoles = await getGuildRoles(sourceGuildId, token);
        const targetRoles = await getGuildRoles(targetGuildId, token);

        if (!sourceRoles.length || !targetRoles.length) return new Map();

        const mapping = new Map();
        const SIMILARITY_THRESHOLD = 0.7; // 70% similarity

        for (const sourceRole of sourceRoles) {
            if (sourceRole.name === '@everyone') continue;

            // 1. Exact match (case-insensitive)
            let targetRole = targetRoles.find(
                r => r.name.toLowerCase() === sourceRole.name.toLowerCase()
            );

            // 2. Fuzzy match if no exact match
            if (!targetRole) {
                let bestMatch = null;
                let bestScore = 0;

                for (const tRole of targetRoles) {
                    if (tRole.name === '@everyone') continue;

                    const similarity = stringSimilarity(sourceRole.name, tRole.name);
                    if (similarity > bestScore && similarity >= SIMILARITY_THRESHOLD) {
                        bestScore = similarity;
                        bestMatch = tRole;
                    }
                }

                if (bestMatch) {
                    targetRole = bestMatch;
                    console.log(`   🎯 Fuzzy matched: "${sourceRole.name}" → "${bestMatch.name}" (${(bestScore * 100).toFixed(0)}%)`);
                }
            }

            if (targetRole) {
                mapping.set(sourceRole.id, targetRole.id);
            }
        }

        setCache(roleMappingCache, cacheKey, mapping, 600000);
        return mapping;
    } catch (error) {
        return new Map();
    }
}

async function mapRoleMentions(content, sourceGuildId, targetGuildId, token) {
    if (!content || !config.enableRoleMapping) return content;

    const roleMentionRegex = /<@&(\d{17,19})>/g;
    const matches = [...content.matchAll(roleMentionRegex)];

    if (matches.length === 0) return content;

    const roleMapping = await buildRoleMapping(sourceGuildId, targetGuildId, token);
    if (roleMapping.size === 0) return content;

    let mappedContent = content;
    let mappedCount = 0;

    for (const match of matches) {
        const sourceRoleId = match[1];
        const targetRoleId = roleMapping.get(sourceRoleId);

        if (targetRoleId) {
            mappedContent = mappedContent.replace(
                `<@&${sourceRoleId}>`,
                `<@&${targetRoleId}>`
            );
            mappedCount++;
        }
    }

    if (mappedCount > 0) {
        messageStats.roleMapped += mappedCount;
    }

    return mappedContent;
}
// ============================================
// 🏷️ CHANNEL MAPPING (Auto Channel Mention Mapping)
// ============================================

/**
 * Fetches channels from a guild and filters by category.
 * @param {string} guildId - Discord guild ID
 * @param {string} categoryId - Category ID to filter channels
 * @param {string} token - Bot token for API call
 * @returns {Promise<Array>} Array of channel objects
 */
async function getChannelsByCategory(guildId, categoryId, token) {
    const cacheKey = `channels-${guildId}-${categoryId}`;
    const cached = getCache(guildCache, cacheKey);
    if (cached) return cached;

    try {
        const limiter = getRateLimiter(`channels-${guildId}`);
        const response = await limiter.execute(() =>
            axios.get(
                `https://discord.com/api/v10/guilds/${guildId}/channels`,
                { headers: { 'Authorization': token }, timeout: 8000 }
            )
        );

        const channels = response.data.filter(ch => ch.parent_id === categoryId);
        setCache(guildCache, cacheKey, channels, 600000); // Cache 10 minutes
        return channels;
    } catch (error) {
        console.error(`⚠️ Failed to fetch channels for category ${categoryId}:`, error.message);
        return [];
    }
}

/**
 * Builds a map of channel names to channel IDs for target category.
 * @param {string} targetGuildId - Target guild ID
 * @param {string} categoryId - Category ID containing mirror channels
 * @param {string} token - Bot token
 * @returns {Promise<Map>} Map of channelName -> channelId
 */
async function buildTargetChannelNameMap(targetGuildId, categoryId, token) {
    const cacheKey = `channel-name-map-${targetGuildId}-${categoryId}`;
    const cached = getCache(channelMappingCache, cacheKey);
    if (cached) return cached;

    try {
        const channels = await getChannelsByCategory(targetGuildId, categoryId, token);

        if (!channels.length) {
            console.log(`⚠️ No channels found in category ${categoryId}`);
            return new Map();
        }

        const nameMap = new Map();
        for (const channel of channels) {
            // Use lowercase for case-insensitive matching
            const normalizedName = channel.name.toLowerCase();
            nameMap.set(normalizedName, channel.id);
        }

        console.log(`🏷️ Built channel name map: ${nameMap.size} channels in category`);
        setCache(channelMappingCache, cacheKey, nameMap, 600000); // Cache 10 min
        return nameMap;
    } catch (error) {
        console.error(`❌ Failed to build channel name map:`, error.message);
        return new Map();
    }
}

/**
 * Gets source channel name from ID.
 * @param {string} channelId - Source channel ID
 * @param {string} token - Bot token
 * @returns {Promise<string|null>} Channel name or null
 */
async function getSourceChannelName(channelId, token) {
    const cached = sourceChannelNameCache.get(channelId);
    if (cached) return cached;

    try {
        const limiter = getRateLimiter(`channel-${channelId}`);
        const response = await limiter.execute(() =>
            axios.get(
                `https://discord.com/api/v10/channels/${channelId}`,
                { headers: { 'Authorization': token }, timeout: 8000 }
            )
        );

        const name = response.data.name;
        sourceChannelNameCache.set(channelId, name); // Persistent cache
        return name;
    } catch (error) {
        return null;
    }
}

/**
 * Maps source channel ID to target channel ID by matching names.
 * @param {string} sourceChannelId - Source channel ID
 * @param {string} targetGuildId - Target guild ID
 * @param {string} categoryId - Target category ID
 * @param {string} token - Bot token
 * @returns {Promise<string|null>} Target channel ID or null if not found
 */
async function mapSourceChannelIdToTarget(sourceChannelId, targetGuildId, categoryId, token) {
    try {
        // Get source channel name
        const sourceName = await getSourceChannelName(sourceChannelId, token);
        if (!sourceName) return null;

        // Get target channel name map
        const targetMap = await buildTargetChannelNameMap(targetGuildId, categoryId, token);
        if (!targetMap.size) return null;

        // Match by name (case-insensitive)
        const normalizedName = sourceName.toLowerCase();
        const targetChannelId = targetMap.get(normalizedName);

        if (targetChannelId) {
            console.log(`   🏷️ Mapped channel: <#${sourceChannelId}> (${sourceName}) → <#${targetChannelId}>`);
        }

        return targetChannelId || null;
    } catch (error) {
        return null;
    }
}

/**
 * Rewrites channel mentions in content from source IDs to target IDs.
 * @param {string} content - Message content with channel mentions
 * @param {string} targetGuildId - Target guild ID
 * @param {string} categoryId - Target category ID
 * @param {string} token - Bot token
 * @returns {Promise<string>} Content with rewritten channel mentions
 */
async function rewriteChannelMentions(content, targetGuildId, categoryId, token) {
    if (!content || !config.enableChannelMapping || !categoryId) return content;

    // Find all channel mentions: <#123456789>
    const channelMentionRegex = /<#(\d{17,19})>/g;
    const matches = [...content.matchAll(channelMentionRegex)];

    if (matches.length === 0) return content;

    let rewrittenContent = content;
    let mappedCount = 0;

    // Process each channel mention
    for (const match of matches) {
        const sourceChannelId = match[1];
        const targetChannelId = await mapSourceChannelIdToTarget(
            sourceChannelId,
            targetGuildId,
            categoryId,
            token
        );

        if (targetChannelId) {
            rewrittenContent = rewrittenContent.replace(
                `<#${sourceChannelId}>`,
                `<#${targetChannelId}>`
            );
            mappedCount++;
        }
    }

    if (mappedCount > 0) {
        console.log(`   🏷️ Rewrote ${mappedCount} channel mention(s)`);
    }

    return rewrittenContent;
}
// ============================================
// IMAGE COMPRESSION (for files >25MB)
// ============================================
/**
 * Compresses images to fit Discord's 25MB limit.
 * Strategy: progressive quality reduction (90% → 50%), then resize if needed.
 * @param {Buffer} buffer - Image buffer
 * @param {string} filename - Original filename
 * @param {number} targetSize - Target size in bytes (default: 25MB)
 * @returns {Promise<Buffer|null>} Compressed buffer or null if failed
 */
async function compressImage(buffer, filename, targetSize = 25 * 1024 * 1024) {
    try {
        // Lazy load sharp
        if (!sharp) {
            sharp = require('sharp');
        }

        const originalSize = buffer.length;
        if (originalSize <= targetSize) return buffer;

        // Check if it's an image
        const ext = path.extname(filename).toLowerCase();
        const imageExts = ['.jpg', '.jpeg', '.png', '.webp'];
        if (!imageExts.includes(ext)) {
            console.log(`   ⚠️ Not an image, cannot compress: ${filename}`);
            return null; // Return null for non-images >25MB
        }

        console.log(`   🗜️ Compressing ${filename} (${(originalSize / 1024 / 1024).toFixed(2)}MB)...`);

        const image = sharp(buffer);
        const metadata = await image.metadata();

        // Try progressive quality reduction
        const qualities = [90, 80, 70, 60, 50];
        let compressed = null;

        for (const quality of qualities) {
            try {
                compressed = await image
                    .jpeg({ quality, progressive: true })
                    .toBuffer();

                if (compressed.length <= targetSize) {
                    console.log(`   ✅ Compressed to ${(compressed.length / 1024 / 1024).toFixed(2)}MB (quality: ${quality}%)`);
                    return compressed;
                }
            } catch (e) {
                continue;
            }
        }

        // If still too large, try resizing
        const maxDimension = 2048;
        if (metadata.width > maxDimension || metadata.height > maxDimension) {
            compressed = await image
                .resize(maxDimension, maxDimension, { fit: 'inside', withoutEnlargement: true })
                .jpeg({ quality: 80, progressive: true })
                .toBuffer();

            if (compressed.length <= targetSize) {
                console.log(`   ✅ Compressed + resized to ${(compressed.length / 1024 / 1024).toFixed(2)}MB`);
                return compressed;
            }
        }

        // Still too large
        console.log(`   ⚠️ Cannot compress ${filename} below 25MB`);
        return null;

    } catch (error) {
        console.log(`   ⚠️ Compression failed: ${error.message}`);
        return null;
    } finally {
        // Force memory cleanup after compression
        if (global.gc) {
            setImmediate(() => global.gc());
        }
    }
}
// ============================================
// FILE DOWNLOAD WITH RETRY
// ============================================
/**
 * Downloads file from URL with retry mechanism.
 * Features: 3 retries, 20s timeout, size validation.
 * @param {string} url - File URL to download
 * @param {number} maxSize - Maximum file size in bytes (default: 100MB)
 * @returns {Promise<Buffer|null>} Downloaded file buffer or null if failed
 */
async function downloadFile(url, maxSize = 100 * 1024 * 1024) {
    const maxRetries = 3;

    for (let attempt = 1; attempt <= maxRetries; attempt++) {
        try {
            // Skip HEAD request, langsung download (lebih cepat)
            const timeoutMs = 20000; // Aggressive: 20s timeout untuk download

            if (attempt > 1) {
                console.log(`   🔄 Retry download (${attempt}/${maxRetries})`);
            }

            const response = await axios.get(url, {
                responseType: 'arraybuffer',
                headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36' },
                timeout: timeoutMs,
                maxContentLength: maxSize,
                maxBodyLength: maxSize,
                validateStatus: (status) => status === 200
            });

            const contentLength = response.data.byteLength;

            if (contentLength > maxSize) {
                console.log(`   ⚠️ File too large (${(contentLength / 1024 / 1024).toFixed(2)}MB), skipping`);
                messageStats.filesFailed++;
                return null;
            }

            messageStats.filesDownloaded++;
            return response.data;

        } catch (error) {
            if (error.response?.status === 404) {
                messageStats.filesFailed++;
                return null;
            }

            if (error.code === 'ECONNABORTED' || error.message?.includes('timeout')) {
                console.log(`   ⏱️ Download timeout (attempt ${attempt}/${maxRetries})`);
                messageStats.errorTimeout++;
            }

            // Fast retry: 500ms, 1s, 1.5s
            if (attempt < maxRetries) {
                await new Promise(r => setTimeout(r, 500 * attempt));
            } else {
                console.log(`   ❌ Download failed after ${maxRetries} attempts`);
            }
        }
    }

    messageStats.filesFailed++;
    return null;
}
// ============================================
// WEBHOOK SEND/EDIT/DELETE
// ============================================
/**
 * Sends message via Discord webhook with file attachments.
 * Handles: file compression, parallel downloads, rate limiting.
 * @param {Object} webhookData - Webhook ID and token
 * @param {Object} messageData - Message payload (content, embeds, etc)
 * @param {Array} files - Array of file objects to upload
 * @returns {Promise<Object>} Sent message object from Discord API
 */
async function sendWebhookMessage(webhookData, messageData, files = []) {
    const limiter = getWebhookLimiter(webhookData.id);
    const MAX_DISCORD_FILE_SIZE = 25 * 1024 * 1024; // 25MB Discord limit

    try {
        let response;

        if (files.length > 0) {
            const FormData = require('form-data');
            const form = new FormData();

            console.log(`   📎 Processing ${files.length} file(s)...`);

            // Download ALL files first, then check actual size
            console.log(`   📥 Downloading ${files.length} file(s)...`);

            const downloadPromises = files.map(async (file, i) => {
                try {
                    const fileData = await downloadFile(file.url);
                    if (!fileData) return { i, file, data: null, failed: true };

                    const actualSize = fileData.length;
                    return { i, file, data: fileData, size: actualSize, failed: false };
                } catch {
                    return { i, file, data: null, failed: true };
                }
            });

            const downloadResults = await Promise.all(downloadPromises);

            // Separate by size and status
            const validFiles = [];
            const largeFiles = [];
            const failedFiles = [];

            for (const result of downloadResults) {
                if (result.failed || !result.data) {
                    failedFiles.push(result.file);
                } else if (result.size > MAX_DISCORD_FILE_SIZE) {
                    // Try to compress if it's an image AND not too huge
                    const MAX_COMPRESS_SIZE = 100 * 1024 * 1024; // 100MB max untuk compress

                    console.log(`   ⚠️ File too large: ${result.file.name} (${(result.size / 1024 / 1024).toFixed(2)}MB)`);

                    if (result.size > MAX_COMPRESS_SIZE) {
                        // Too large to compress, skip
                        largeFiles.push({ file: result.file, size: result.size });
                        console.log(`   📎 File too huge (>100MB), sending as link`);
                    } else {
                        // Try compression
                        const compressed = await compressImage(result.data, result.file.name);

                        if (compressed && compressed.length <= MAX_DISCORD_FILE_SIZE) {
                            // Compression successful!
                            validFiles.push({
                                i: result.i,
                                file: result.file,
                                data: compressed,
                                size: compressed.length
                            });
                            console.log(`   ✅ File compressed successfully, will upload`);
                        } else {
                            // Cannot compress, send as link
                            largeFiles.push({ file: result.file, size: result.size });
                            console.log(`   📎 Sending as link instead`);
                        }

                        // Nullify original buffer to free memory
                        result.data = null;
                    }
                } else {
                    validFiles.push(result);
                }
            }

            // Build message content with links for large/failed files
            let additionalContent = '';

            if (largeFiles.length > 0) {
                const links = largeFiles.map(f =>
                    `📎 **${f.file.name}** (${(f.size / 1024 / 1024).toFixed(2)}MB - too large): ${f.file.url}`
                ).join('\n');
                additionalContent += `\n\n🔗 **Large Files:**\n${links}`;
            }

            if (failedFiles.length > 0) {
                const links = failedFiles.map(f =>
                    `📎 **${f.name}**: ${f.url}`
                ).join('\n');
                additionalContent += `\n\n⚠️ **Failed Downloads:**\n${links}`;
            }

            if (additionalContent) {
                messageData.content = (messageData.content || '') + additionalContent;
            }

            // Send message
            const hasContent = messageData.content && messageData.content.trim().length > 0;
            const hasEmbeds = messageData.embeds && messageData.embeds.length > 0;

            if (validFiles.length === 0) {
                // No valid files, send as text only
                if (!hasContent && !hasEmbeds) {
                    messageData.content = '⚠️ Message with files (all failed or too large - see links above)';
                }

                response = await limiter.execute(() =>
                    axios.post(
                        `https://discord.com/api/webhooks/${webhookData.id}/${webhookData.token}?wait=true`,
                        messageData,
                        { headers: { 'Content-Type': 'application/json' }, timeout: 60000 } // 60s untuk text
                    )
                );
            } else {
                // Send with valid files
                form.append('payload_json', JSON.stringify(messageData));

                for (const fileData of validFiles) {
                    form.append(`files[${fileData.i}]`, Buffer.from(fileData.data), {
                        filename: fileData.file.name,
                        contentType: fileData.file.contentType || 'application/octet-stream'
                    });
                }

                response = await limiter.execute(() =>
                    axios.post(
                        `https://discord.com/api/webhooks/${webhookData.id}/${webhookData.token}?wait=true`,
                        form,
                        { headers: form.getHeaders(), timeout: 300000, maxBodyLength: Infinity, maxContentLength: Infinity } // 5 menit untuk files
                    )
                );
            }
        } else {
            response = await limiter.execute(() =>
                axios.post(
                    `https://discord.com/api/webhooks/${webhookData.id}/${webhookData.token}?wait=true`,
                    messageData,
                    { headers: { 'Content-Type': 'application/json' }, timeout: 60000 } // 60s untuk text
                )
            );
        }

        return response.data;
    } catch (error) {
        if (error.response?.status === 400) {
            messageStats.error400++;
            console.error(`❌ Webhook 400: ${error.response?.data?.message || 'Invalid content'}`);
        } else if (error.code === 'ECONNABORTED' || error.message?.includes('timeout')) {
            messageStats.errorTimeout++;
            console.log(`   ⏱️ Webhook timeout - will retry`);
        } else if (error.code === 'ECONNRESET' || error.code === 'ETIMEDOUT') {
            messageStats.errorTimeout++;
            console.log(`   🔌 Connection error (${error.code}) - will retry`);
        }
        throw error;
    }
}

async function editWebhookMessage(webhookData, messageId, messageData) {
    const limiter = getWebhookLimiter(webhookData.id);

    try {
        await limiter.execute(() =>
            axios.patch(
                `https://discord.com/api/webhooks/${webhookData.id}/${webhookData.token}/messages/${messageId}`,
                messageData,
                { headers: { 'Content-Type': 'application/json' }, timeout: 30000 }
            )
        );
        return true;
    } catch (error) {
        if (error.response?.status === 404) return true;
        throw error;
    }
}

async function deleteWebhookMessage(webhookData, messageId) {
    const limiter = getWebhookLimiter(webhookData.id);

    try {
        await limiter.execute(() =>
            axios.delete(
                `https://discord.com/api/webhooks/${webhookData.id}/${webhookData.token}/messages/${messageId}`,
                { timeout: 30000 }
            )
        );
        return true;
    } catch (error) {
        if (error.response?.status === 404) return true;
        throw error;
    }
}
// ============================================
// CONTENT HELPERS
// ============================================
function cleanPromoContent(content) {
    if (!content) return content;

    let cleaned = content;

    const lines = cleaned.split('\n');
    const filteredLines = [];

    for (let line of lines) {
        if (line.includes('Posted by') ||
            line.includes('posted by') ||
            /(shorturl\.at|bit\.ly|tinyurl\.com|t\.co|goo\.gl)/i.test(line)) {
            continue;
        }
        filteredLines.push(line);
    }

    cleaned = filteredLines.join('\n');
    cleaned = cleaned.replace(/\]\(<__[^>]+__>\)/g, '');
    cleaned = cleaned.replace(/\]\(<[^>]+>\)/g, '');
    cleaned = cleaned.replace(/\]\([^)]+\)/g, '');
    cleaned = cleaned.replace(/>\s*-#[^\n]*/g, '');
    cleaned = cleaned.replace(/`[^`]+`\]/g, '');
    cleaned = cleaned.replace(/https?:\/\/(shorturl\.at|bit\.ly|tinyurl\.com|t\.co|goo\.gl|ow\.ly|rebrand\.ly|cutt\.ly)\/[^\s)>\]]+/gi, '');
    cleaned = cleaned.replace(/__https?:\/\/[^\s_]+__/gi, '');
    cleaned = cleaned.replace(/https?:\/\/[^\s]*?(shopee\.co\.id|tokopedia\.com|bukalapak\.com|lazada)[^\s]*/gi, '');
    cleaned = cleaned.replace(/^>\s*$/gm, '');
    cleaned = cleaned.replace(/^>\s*\n+/gm, '');
    cleaned = cleaned.replace(/[\u{E0000}-\u{E007F}]/gu, '');
    cleaned = cleaned.replace(/\n{3,}/g, '\n\n');
    cleaned = cleaned.trim();

    return cleaned;
}

function isPromoEmbed(embed) {
    if (embed.author) return true;
    if (embed.url && /shopee|tokopedia|bukalapak|lazada|store|shop|buy/i.test(embed.url)) return true;
    if (embed.title && /posted by|shop|buy|order/i.test(embed.title)) return true;
    if (embed.description && /buy now|shop now|posted by|order here/i.test(embed.description)) return true;
    if (embed.footer?.text && /posted by|shop|buy/i.test(embed.footer.text)) return true;
    return false;
}
// ============================================
// 🛡️ PERSISTENT QUEUE PROCESSOR
// ============================================
let queueProcessing = false;
const queueProcessingSet = new Set();

/**
 * Processes a single queue entry: downloads files, sends to webhook.
 * Handles: API calls, file processing, role mapping, error tracking.
 * @param {Object} entry - Queue entry with message data and metadata
 */
async function processQueueEntry(entry) {
    const message = persistentStorage.deserializeMessage(entry.data);
    const channelConfig = config.channelConfigs.get(message.channel_id);

    if (!channelConfig) {
        persistentStorage.removeFromPending(entry.id);
        return;
    }

    const { webhookUrl, disguise, token } = channelConfig;
    const messageKey = `${message.channel_id}-${message.id}`;

    let displayAuthor = message.author;
    let displayAvatar = null;
    let member = null, roleColor = null;

    // FAST PATH: Skip all API calls in disguise mode
    if (disguise) {
        // No API calls needed for disguise mode
    } else {
        // PARALLEL API CALLS: Execute all at once instead of sequentially
        const apiCalls = [];

        // 1. Get user info if needed
        if (!displayAuthor?.username) {
            apiCalls.push(getUserFromId(message.author?.id || '0', token));
        } else {
            apiCalls.push(Promise.resolve(displayAuthor));
        }

        // 2. Get member info if guild exists
        if (message.guild_id) {
            apiCalls.push(getGuildMember(message.guild_id, displayAuthor?.id || message.author?.id, token));
            apiCalls.push(getGuildRoles(message.guild_id, token));
        } else {
            apiCalls.push(Promise.resolve(null));
            apiCalls.push(Promise.resolve([]));
        }

        // Execute all API calls in parallel
        const [userInfo, memberInfo, guildRoles] = await Promise.all(apiCalls);

        displayAuthor = userInfo;
        displayAvatar = getAvatarUrl(displayAuthor);
        member = memberInfo;

        // Find role color from member roles
        if (member?.roles?.length > 0 && guildRoles.length > 0) {
            for (const roleId of member.roles) {
                const role = guildRoles.find(r => r.id === roleId);
                if (role?.color !== 0) {
                    roleColor = role.color;
                    break;
                }
            }
        }
    }

    const hasContent = message.content?.trim().length > 0;
    const hasAttachments = message.attachments?.length > 0;
    const hasEmbeds = message.embeds?.length > 0;
    const hasStickers = message.sticker_items?.length > 0;

    if (!hasContent && !hasAttachments && !hasEmbeds && !hasStickers) {
        persistentStorage.removeFromPending(entry.id);
        messageStats.skippedEmptyContent++;
        return;
    }

    const webhookMessageData = { embeds: [] };
    if (!disguise) {
        webhookMessageData.username = displayAuthor.username || 'Unknown User';
        webhookMessageData.avatar_url = displayAvatar;
    }

    const filesToUpload = [];

    if (hasContent) {
        const cleanedContent = cleanPromoContent(message.content);
        if (cleanedContent?.trim().length > 0) {
            let finalContent = cleanedContent.substring(0, 2000);

            if (config.enableRoleMapping && message.guild_id) {
                const targetGuildId = config.roleMapping.get(message.guild_id) ||
                    await getWebhookGuildId(webhookUrl);
                if (targetGuildId && targetGuildId !== message.guild_id) {
                    finalContent = await mapRoleMentions(finalContent, message.guild_id, targetGuildId, token);
                }
            }

            // Channel mapping
            if (config.enableChannelMapping && config.mirrorTargetCategoryId) {
                const targetGuildId = await getWebhookGuildId(webhookUrl);
                if (targetGuildId) {
                    finalContent = await rewriteChannelMentions(
                        finalContent,
                        targetGuildId,
                        config.mirrorTargetCategoryId,
                        token
                    );
                }
            }

            webhookMessageData.content = finalContent;
        }
    }

    // Reply handling
    if (message.referenced_message) {
        const refMsg = message.referenced_message;
        webhookMessageData.embeds.push({
            author: {
                name: `↩️ Reply to ${refMsg.author?.username || 'Unknown'}`,
                icon_url: getAvatarUrl(refMsg.author)
            },
            description: refMsg.content ?
                (refMsg.content.length > 100 ? refMsg.content.substring(0, 100) + '...' : refMsg.content) :
                '*[Attachment or embed]*',
            color: 0x5865F2
        });
    }

    // Stickers
    if (hasStickers) {
        for (const sticker of message.sticker_items) {
            const stickerUrl = sticker.format_type === 3 ? null :
                sticker.format_type === 2 ?
                    `https://cdn.discordapp.com/stickers/${sticker.id}.gif` :
                    `https://cdn.discordapp.com/stickers/${sticker.id}.png`;
            if (stickerUrl) {
                webhookMessageData.embeds.push({ image: { url: stickerUrl } });
            }
        }
    }

    // Attachments
    if (hasAttachments) {
        console.log(`   📎 Processing ${message.attachments.length} attachment(s)...`);
        for (const attachment of message.attachments) {
            filesToUpload.push({
                url: attachment.url,
                name: attachment.filename,
                contentType: attachment.contentType || attachment.content_type,
                size: attachment.size
            });
        }
    }

    // Embeds
    if (hasEmbeds) {
        for (const embed of message.embeds) {
            if (isPromoEmbed(embed)) {
                if (embed.image?.url) {
                    webhookMessageData.embeds.push({ image: { url: embed.image.url } });
                } else if (embed.video?.url) {
                    webhookMessageData.embeds.push({ video: { url: embed.video.url } });
                } else if (embed.thumbnail?.url) {
                    webhookMessageData.embeds.push({ image: { url: embed.thumbnail.url } });
                }
            } else {
                webhookMessageData.embeds.push(embed);
            }
        }
    }

    if (!disguise && roleColor && webhookMessageData.embeds.length > 0) {
        webhookMessageData.embeds[0].color = roleColor;
    }

    if (webhookMessageData.embeds.length > 10) {
        webhookMessageData.embeds = webhookMessageData.embeds.slice(0, 10);
    }

    const webhookData = await getOrCreateWebhook(webhookUrl);
    if (!webhookData) {
        console.error(`❌ [INVALID WEBHOOK] Channel: ${message.channel_id}`);
        throw new Error('Invalid webhook');
    }

    const sentMessage = await sendWebhookMessage(webhookData, webhookMessageData, filesToUpload);

    if (sentMessage) {
        messageMap.set(messageKey, `${webhookUrl}|||${sentMessage.id}`);
        messageStats.success++;
        updateChannelStats(message.channel_id, true);
        console.log(`✅ Mirrored: ${displayAuthor.username} [${message.channel_id}]`);
    } else {
        messageStats.failed++;
        updateChannelStats(message.channel_id, false, 'Webhook null');
        throw new Error('Webhook returned null');
    }
}

/**
 * Main queue processor - processes messages in batches with retry logic.
 * Features: parallel processing (50 msg batch), exponential backoff, permanent fail detection.
 */
async function processQueue() {
    if (queueProcessing) return;
    queueProcessing = true;

    while (persistentStorage.pendingQueue.length > 0) {
        // Ultra-parallel: Process 50 messages at once (from 15)
        // Each webhook has its own rate limiter, so they can run in parallel!
        const batchSize = Math.min(50, persistentStorage.pendingQueue.length);
        const batch = persistentStorage.pendingQueue.slice(0, batchSize);

        // Group by webhook for true parallel processing
        const webhookGroups = new Map();
        for (const entry of batch) {
            const channelId = entry.data?.channelId;
            const channelConfig = config.channelConfigs.get(channelId);
            if (channelConfig) {
                const webhookUrl = channelConfig.webhookUrl;
                if (!webhookGroups.has(webhookUrl)) {
                    webhookGroups.set(webhookUrl, []);
                }
                webhookGroups.get(webhookUrl).push(entry);
            }
        }

        console.log(`   🚀 Processing ${batch.length} messages across ${webhookGroups.size} webhooks (parallel)`);

        await Promise.allSettled(batch.map(async (entry) => {
            if (queueProcessingSet.has(entry.id)) return;
            queueProcessingSet.add(entry.id);

            try {
                await processQueueEntry(entry);
                persistentStorage.removeFromPending(entry.id);
            } catch (error) {
                const status = error.response?.status;

                // Permanent errors - log and remove
                if (status === 401 || status === 403 || status === 404) {
                    console.error(`❌ Permanent error (${status}): ${entry.data?.channelId}`);
                    persistentStorage.logPermanentFailure(entry, error);
                    persistentStorage.removeFromPending(entry.id);
                    messageStats.permanentFails++;
                    updateChannelStats(entry.data?.channelId, false, `Permanent ${status}`);
                    return;
                }

                // Increment retry
                entry.retries++;
                persistentStorage.markDirty();

                // Max retries exceeded
                if (entry.retries >= 15) {
                    console.error(`❌ Max retries (15): ${entry.data?.authorName} [${entry.data?.channelId}]`);
                    persistentStorage.logPermanentFailure(entry, error);
                    persistentStorage.moveToFailed(entry, error);
                    messageStats.failed++;
                    updateChannelStats(entry.data?.channelId, false, 'Max retries');
                    return;
                }

                // Calculate delay
                let delay;
                if (status === 429) {
                    delay = (error.response?.data?.retry_after || 5) * 1000 + 500;
                } else if (status === 400) {
                    delay = 3000;
                    messageStats.error400++;
                } else if (error.code === 'ECONNABORTED' || error.message?.includes('timeout')) {
                    delay = 5000;
                    messageStats.errorTimeout++;
                } else {
                    delay = Math.min(60000, 1000 * Math.pow(2, entry.retries - 1));
                    messageStats.errorOther++;
                }

                console.log(`   ⚠️ Retry ${entry.retries}/15 in ${Math.floor(delay / 1000)}s [${entry.data?.channelId}]`);
                messageStats.persistentRetries++;
                updateChannelStats(entry.data?.channelId, false, `Retry ${entry.retries}`);

            } finally {
                queueProcessingSet.delete(entry.id);
            }
        }));

        // Ultra-fast: No delay between batches, process immediately
        if (persistentStorage.pendingQueue.length > 0) {
            setImmediate(() => { }); // Yield to event loop but continue immediately
        }
    }

    queueProcessing = false;
}

// Retry failed messages every 5 minutes
setInterval(() => {
    if (persistentStorage.failedMessages.size > 0) {
        console.log(`🔄 Retrying ${persistentStorage.failedMessages.size} failed messages...`);

        for (const [id, entry] of persistentStorage.failedMessages.entries()) {
            entry.retries = Math.floor(entry.retries / 2);
            persistentStorage.pendingQueue.push(entry);
            persistentStorage.failedMessages.delete(id);
        }

        persistentStorage.markDirty();

        if (!queueProcessing) {
            processQueue();
        }
    }
}, 5 * 60 * 1000);
// ============================================
// MIRROR MESSAGE (Entry Point)
// ============================================
/**
 * Main entry point for message mirroring.
 * Flow: validation → deduplication → add to queue → trigger processing.
 * @param {Object} message - Discord message object from WebSocket event
 */
async function mirrorMessage(message) {
    messageStats.total++;

    const channelConfig = config.channelConfigs.get(message.channel_id);
    if (!channelConfig) {
        messageStats.skippedNoConfig++;
        if (messageStats.skippedNoConfig <= 20) {
            console.log(`⚠️ [NO CONFIG] Channel: ${message.channel_id}`);
        }
        return;
    }

    if (isDuplicateMessage(message)) return;

    if (config.blockedUsers.includes(message.author?.id)) {
        messageStats.blocked++;
        return;
    }

    const allBotUserIds = sessionManager.getAllSessions().map(s => s.userId).filter(id => id);

    if (message.author?.bot) {
        if (message.webhook_id) {
            messageStats.fromWebhook++;
        } else {
            messageStats.fromBot++;
        }

        if (allBotUserIds.includes(message.author.id) ||
            !config.allowBotMessages) {
            messageStats.blocked++;
            return;
        }
    } else {
        messageStats.fromUser++;
    }

    // Add to persistent queue
    persistentStorage.addToPending(message);

    // Trigger processing
    if (!queueProcessing) {
        setImmediate(() => processQueue());
    }
}

async function handleMessageEdit(message) {
    const messageKey = `${message.channel_id}-${message.id}`;
    const mirroredMsg = messageMap.get(messageKey);
    if (!mirroredMsg) return;

    try {
        const webhookMessageData = {
            content: message.content ? cleanPromoContent(message.content).substring(0, 2000) : null,
            embeds: []
        };

        if (message.embeds?.length > 0) {
            for (const embed of message.embeds) {
                if (!isPromoEmbed(embed)) {
                    webhookMessageData.embeds.push(embed);
                }
            }
        }

        if (webhookMessageData.embeds.length > 10) {
            webhookMessageData.embeds = webhookMessageData.embeds.slice(0, 10);
        }

        const [webhookUrl, msgId] = mirroredMsg.split('|||');
        const webhookData = await getOrCreateWebhook(webhookUrl);
        if (!webhookData) return;

        await editWebhookMessage(webhookData, msgId, webhookMessageData);
        console.log(`✏️ Edited: ${message.id}`);
    } catch (error) {
        console.error(`Edit error: ${error.message}`);
    }
}

async function handleMessageDelete(channelId, messageId) {
    const messageKey = `${channelId}-${messageId}`;
    const mirroredMsg = messageMap.get(messageKey);
    if (!mirroredMsg) return;

    try {
        const [webhookUrl, msgId] = mirroredMsg.split('|||');
        const webhookData = await getOrCreateWebhook(webhookUrl);
        if (!webhookData) return;

        await deleteWebhookMessage(webhookData, msgId);
        messageMap.delete(messageKey);
        console.log(`🗑️ Deleted: ${messageId}`);
    } catch (error) {
        console.error(`Delete error: ${error.message}`);
    }
}
// ============================================
// GATEWAY CONNECTION
// ============================================
/**
 * Sends heartbeat to Discord Gateway to keep connection alive.
 * @param {WebSocket} ws - WebSocket connection
 * @param {number} sequence - Last sequence number received
 */
function sendHeartbeat(ws, sequence) {
    if (ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify({ op: 1, d: sequence }));
    }
}

/**
 * Establishes WebSocket connection to Discord Gateway.
 * Handles: connection lifecycle, message events, auto-reconnect on close.
 * @param {Object} session - Session object from SessionManager
 */
function connectToGateway(session) {
    const ws = new WebSocket('wss://gateway.discord.gg/?v=10&encoding=json');
    session.ws = ws;
    session.reconnectAttempts++;

    ws.on('open', () => {
        console.log(`🔌 [Token #${session.index + 1}] Connected to Gateway`);
        session.reconnectAttempts = 0;
    });

    ws.on('message', async (data) => {
        const payload = JSON.parse(data);
        const { op, d, t, s } = payload;

        if (s) session.sequence = s;

        switch (op) {
            case 10:
                const GUILDS = 1 << 0;
                const GUILD_MEMBERS = 1 << 1;
                const GUILD_MESSAGES = 1 << 9;
                const GUILD_MESSAGE_CONTENT = 1 << 15;
                const DIRECT_MESSAGES = 1 << 12;

                const intents = GUILDS | GUILD_MEMBERS | GUILD_MESSAGES | GUILD_MESSAGE_CONTENT | DIRECT_MESSAGES;

                ws.send(JSON.stringify({
                    op: 2,
                    d: {
                        token: session.token,
                        properties: {
                            $os: 'linux',
                            $browser: 'chrome',
                            $device: 'desktop'
                        },
                        intents: intents
                    }
                }));

                if (session.heartbeatInterval) {
                    clearInterval(session.heartbeatInterval);
                }

                session.heartbeatInterval = setInterval(() => {
                    sendHeartbeat(ws, session.sequence);
                    session.lastHeartbeat = Date.now();
                    session.missedHeartbeats = 0;
                }, d.heartbeat_interval);

                sendHeartbeat(ws, session.sequence);
                session.lastHeartbeat = Date.now();
                break;

            case 0:
                if (t === 'READY') {
                    session.ready = true;
                    session.userId = d.user.id;
                    session.username = d.user.username;
                    console.log(`✅ [Token #${session.index + 1}] Ready: ${d.user.username}#${d.user.discriminator}`);
                } else if (t === 'MESSAGE_CREATE' && session.ready) {
                    setImmediate(() => mirrorMessage(d));
                } else if (t === 'MESSAGE_UPDATE' && session.ready) {
                    setImmediate(() => handleMessageEdit(d));
                } else if (t === 'MESSAGE_DELETE' && session.ready) {
                    setImmediate(() => handleMessageDelete(d.channel_id, d.id));
                }
                break;
        }
    });

    ws.on('close', (code) => {
        session.ready = false;
        console.log(`❌ [Token #${session.index + 1}] Disconnected: ${code}`);
        if (session.heartbeatInterval) {
            clearInterval(session.heartbeatInterval);
        }

        const reconnectDelay = Math.min(5000 * session.reconnectAttempts, 30000);
        console.log(`🔄 [Token #${session.index + 1}] Reconnecting in ${reconnectDelay / 1000}s...`);
        setTimeout(() => connectToGateway(session), reconnectDelay);
    });

    ws.on('error', (error) => {
        console.error(`❌ [Token #${session.index + 1}] WS Error: ${error.message}`);
    });
}

// ============================================
// 📊 STATS MONITORING (Every 5 minutes)
// ============================================
setInterval(() => {
    const memUsage = process.memoryUsage();
    const uptimeMs = Date.now() - messageStats.startTime;
    const uptimeHours = Math.floor(uptimeMs / 3600000);
    const uptimeMin = Math.floor((uptimeMs % 3600000) / 60000);
    const successRate = messageStats.total > 0
        ? ((messageStats.success / messageStats.total) * 100).toFixed(2)
        : 0;
    const storage = persistentStorage.getStats();

    console.log(`\n┌───────────────────────────────────────────┐`);
    console.log(`│ 📊 BOT STATUS - ${new Date().toLocaleTimeString('id-ID')}                │`);
    console.log(`├───────────────────────────────────────────┤`);
    console.log(`│ ⏱️  Uptime: ${uptimeHours}h ${uptimeMin}m`);
    console.log(`│ 🔌 Sessions: ${sessionManager.sessions.filter(s => s.ready).length}/${sessionManager.sessions.length} ready`);
    console.log(`│ 📨 Queue: ${storage.pendingCount} pending`);
    console.log(`│ ⚠️  Failed: ${storage.failedCount} messages`);
    console.log(`│ 💾 Memory: ${(memUsage.heapUsed / 1024 / 1024).toFixed(2)} MB`);
    console.log(`├───────────────────────────────────────────┤`);
    console.log(`│ 📈 STATISTICS                             │`);
    console.log(`├───────────────────────────────────────────┤`);
    console.log(`│ 📥 Total: ${messageStats.total}`);
    console.log(`│ ✅ Success: ${messageStats.success} (${successRate}%)`);
    console.log(`│ ❌ Failed: ${messageStats.failed}`);
    console.log(`│ 🔄 Duplicate: ${messageStats.duplicate}`);
    console.log(`│ 🚫 Blocked: ${messageStats.blocked}`);
    console.log(`│ ⚠️  No Config: ${messageStats.skippedNoConfig}`);
    console.log(`│ ⚠️  Empty: ${messageStats.skippedEmptyContent}`);
    console.log(`├───────────────────────────────────────────┤`);
    console.log(`│ 📊 SOURCE BREAKDOWN                       │`);
    console.log(`├───────────────────────────────────────────┤`);
    console.log(`│ 👤 Users: ${messageStats.fromUser}`);
    console.log(`│ 🤖 Bots: ${messageStats.fromBot}`);
    console.log(`│ 🔄 Webhooks: ${messageStats.fromWebhook}`);
    console.log(`│ 🏷️  Role Mapped: ${messageStats.roleMapped}`);
    console.log(`├───────────────────────────────────────────┤`);
    console.log(`│ 🛡️  PERSISTENT QUEUE                      │`);
    console.log(`├───────────────────────────────────────────┤`);
    console.log(`│ 📤 Pending: ${storage.pendingCount}`);
    console.log(`│ ⚠️  Failed Queue: ${storage.failedCount}`);
    console.log(`│ 🗺️  Message Map: ${storage.messageMapCount}`);
    console.log(`│ 🔁 Retries: ${messageStats.persistentRetries}`);
    console.log(`│ ☠️  Permanent Fails: ${messageStats.permanentFails}`);
    console.log(`│ 💾 Last Save: ${new Date(storage.lastSave).toLocaleTimeString()}`);
    console.log(`├───────────────────────────────────────────┤`);
    console.log(`│ ⚠️  ERROR BREAKDOWN                        │`);
    console.log(`├───────────────────────────────────────────┤`);
    console.log(`│ 400: ${messageStats.error400} | 429: ${messageStats.error429}`);
    console.log(`│ Timeout: ${messageStats.errorTimeout} | Other: ${messageStats.errorOther}`);
    console.log(`├───────────────────────────────────────────┤`);
    console.log(`│ 📁 FILE STATISTICS                        │`);
    console.log(`├───────────────────────────────────────────┤`);
    console.log(`│ ✅ Downloaded: ${messageStats.filesDownloaded}`);
    console.log(`│ ❌ Failed: ${messageStats.filesFailed}`);
    console.log(`└───────────────────────────────────────────┘`);

    // ⚠️ PROBLEM CHANNELS REPORT
    const problemChannels = [];
    for (const [channelId, stats] of channelStats.entries()) {
        const rate = stats.totalMessages > 0 ? (stats.success / stats.totalMessages) * 100 : 0;
        if (rate < 50 && stats.totalMessages >= 5) {
            problemChannels.push({ channelId, rate: rate.toFixed(2), ...stats });
        }
    }

    if (problemChannels.length > 0) {
        console.log('\n⚠️  PROBLEM CHANNELS DETECTED:\n');
        problemChannels.sort((a, b) => parseFloat(a.rate) - parseFloat(b.rate));

        for (const ch of problemChannels.slice(0, 10)) {
            const cfg = config.channelConfigs.get(ch.channelId);
            const webhook = cfg?.webhookUrl || 'Unknown';
            const timeSinceError = ch.lastErrorTime ? Math.floor((Date.now() - ch.lastErrorTime) / 1000) : '?';

            console.log(`   📺 Channel: ${ch.channelId}`);
            console.log(`      Webhook: ${webhook.substring(0, 50)}...`);
            console.log(`      Success Rate: ${ch.rate}% (${ch.success}/${ch.totalMessages})`);
            console.log(`      Last Error: ${ch.lastError || 'Unknown'}`);
            console.log(`      Error Time: ${timeSinceError}s ago`);
            console.log('');
        }

        if (problemChannels.length > 10) {
            console.log(`   ... and ${problemChannels.length - 10} more\n`);
        }
    }

    const healthyCount = channelStats.size - problemChannels.length;
    if (healthyCount > 0) {
        console.log(`✅ ${healthyCount} channels operating normally\n`);
    }

}, 5 * 60 * 1000);

// ============================================
// START BOT
// ============================================
async function start() {
    console.log('\n╔═══════════════════════════════════════════╗');
    console.log('║  🛡️ ULTIMATE ZERO-LOSS MIRROR BOT v3.1    ║');
    console.log('║  💾 Persistent Queue + Auto Cleanup       ║');
    console.log('║  🚀 Optimized for 2+ Months Runtime       ║');
    console.log('╚═══════════════════════════════════════════╝\n');

    // Validate tokens
    for (let i = 0; i < sessionManager.sessions.length; i++) {
        const session = sessionManager.sessions[i];
        const userInfo = await getUserInfo(session.token);

        if (!userInfo) {
            console.error(`❌ Token #${i + 1} is invalid!`);
            process.exit(1);
        }

        session.userId = userInfo.id;
        session.username = userInfo.username;
        console.log(`✅ Token #${i + 1}: ${userInfo.username}#${userInfo.discriminator}`);
    }

    console.log(`\n📊 Configuration:`);
    console.log(`   🔑 Tokens: ${config.tokens.length}`);
    console.log(`   📺 Channels: ${config.channelConfigs.size}`);
    console.log(`   ⚡ Performance: OPTIMIZED`);
    console.log(`   🛡️  Max Retries: 15`);
    console.log(`   🧹 Auto Cleanup: Every 2 min`);
    console.log(`   🔧 Deep Cleanup: Every 6 hours`);
    console.log(`   🗑️  GC: Every 10 min ${global.gc ? '✅' : '❌ (run with --expose-gc)'}`);
    console.log(`   🚫 Blocked Users: ${config.blockedUsers.length}`);
    console.log(`   🤖 Bot Messages: ${config.allowBotMessages ? '✅' : '❌'}`);
    console.log(`   🏷️  Role Mapping: ${config.enableRoleMapping ? '✅' : '❌'}`);

    console.log(`\n💾 Persistent Storage Status:`);
    console.log(`   📤 Pending: ${persistentStorage.pendingQueue.length}`);
    console.log(`   ⚠️  Failed: ${persistentStorage.failedMessages.size}`);
    console.log(`   🗺️  Message Map: ${persistentStorage.messageMapPersist.size}`);

    // Process pending from previous session
    if (persistentStorage.pendingQueue.length > 0) {
        console.log(`\n📤 Processing ${persistentStorage.pendingQueue.length} pending messages from previous session...`);
        processQueue();
    }

    console.log('\n🚀 Connecting to Discord Gateway...\n');

    for (const session of sessionManager.sessions) {
        connectToGateway(session);
        await new Promise(r => setTimeout(r, 3000));
    }

    console.log('\n╔═══════════════════════════════════════════╗');
    console.log('║  ✅ ALL SYSTEMS ONLINE                    ║');
    console.log('║  🛡️  Zero-Loss Mirroring Active!          ║');
    console.log('║  📊 Stats every 5 min, Cleanup every 2 min║');
    console.log('╚═══════════════════════════════════════════╝');
    console.log('\n⚡ Listening for messages...\n');
}

start();
