/**
 * server/server.js
 * AI-Helper 内部开发与运维全量监控诊断后端服务 (Node.js + Express + MySQL)
 * 
 * 核心定位：
 * 专供内部开发与运维人员使用，用于收集与分析 AI-Helper 产品所有真实用户的：
 * 1. 真实机器与系统硬件配置档案 (OS, CPU, GPU, 内存, 屏幕精度, 客户端版本)
 * 2. 真实运行时异常与堆栈追查 (调用栈, 崩溃现场机器快照, 操作轨迹)
 * 3. 真实使用频次与活跃趋势 (DAU, 7天走势, 24小时峰值, 核心功能使用频次)
 * 
 * 真实性保障：
 * 杜绝任何假数据或随机数生成，严格根据真实数据库/内存记录做统计聚合。
 */

import express from 'express';
import cors from 'cors';
import dotenv from 'dotenv';
import mysql from 'mysql2/promise';
import path from 'path';
import { fileURLToPath } from 'url';
import rateLimit from 'express-rate-limit';
import crypto from 'crypto';
import { initAnnouncements, registerAnnouncements } from './announcements.js';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const PORT = process.env.PORT || 3001;

// 中间件配置
const corsOrigin = process.env.CORS_ORIGIN || '*';
// 公告跨域策略和监控后台独立。预检和实际请求必须使用同一套规则。
app.use(cors((req, done) => done(null, req.path === '/api/announcements'
  ? { origin: '*', methods: ['GET'], allowedHeaders: ['If-None-Match'], exposedHeaders: ['ETag'] }
  : { origin: corsOrigin }
)));
app.use(express.json({ limit: '10mb' }));
app.use(express.urlencoded({ extended: true, limit: '10mb' }));

// 安全响应头
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('X-XSS-Protection', '1; mode=block');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  if (process.env.NODE_ENV === 'production') {
    res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
    res.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self' https: http:");
  }
  next();
});

// 速率限制：上报接口 (每设备每分钟最多 30 次)
const reportLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 30,
  standardHeaders: true,
  legacyHeaders: false,
  message: { success: false, error: 'Too many requests, please try again later' },
});

// 速率限制：管理接口 (每 IP 每分钟最多 60 次)
const adminLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 60,
  standardHeaders: true,
  legacyHeaders: false,
  message: { success: false, error: 'Too many requests, please try again later' },
});

// 速率限制：登录接口 (每 IP 每分钟最多 15 次，防止暴力破解)
const loginLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 15,
  standardHeaders: true,
  legacyHeaders: false,
  message: { success: false, error: '登录尝试过于频繁，请稍后再试' },
});

// 静态托管 website 目录，便于同一端口直达监控后台 (http://localhost:3001/diagnostics.html)
app.use(express.static(path.join(__dirname, '../website')));

// 数据库连接池
let pool = null;
let isDbConnected = false;
let announcementsReady = false;
let dbMeta = {
  host: process.env.DB_HOST || '127.0.0.1',
  port: Number(process.env.DB_PORT) || 3306,
  database: process.env.DB_NAME || 'ai_helper_telemetry',
  user: process.env.DB_USER || 'root',
  error: null,
};

// 内存暂存兜底 (当 MySQL 尚未启动或本地首次调试时保证服务可用，绝不返回虚构随机数)
const memoryStore = {
  devices: new Map(),
  errorLogs: [],
  usageEvents: [],
  // 管理员配置项（MySQL 不可用时的暂存；重启后丢失，接口会如实告知未持久化）
  settings: new Map(),
};

let isInitializing = false;
/**
 * 自动初始化 MySQL 数据库与数据表 (带自动重试与自愈重连机制)
 */
async function initDatabase(retryCount = 0, maxRetries = 8) {
  if (isDbConnected || isInitializing) return;
  isInitializing = true;

  const dbConfig = {
    host: dbMeta.host,
    port: dbMeta.port,
    user: dbMeta.user,
    password: process.env.DB_PASSWORD || '',
    connectionLimit: Number(process.env.DB_CONNECTION_LIMIT) || 10,
    waitForConnections: true,
    queueLimit: 0,
    charset: 'utf8mb4',
  };

  try {
    // 1. 尝试无数据库连接，检查并创建目标数据库
    let rootConn;
    try {
      rootConn = await mysql.createConnection({
        host: dbConfig.host,
        port: dbConfig.port,
        user: dbConfig.user,
        password: dbConfig.password,
      });
      await rootConn.query(`CREATE DATABASE IF NOT EXISTS \`${dbMeta.database}\` DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;`);
      await rootConn.end();
    } catch (e) {
      // 若权限不足或连接失败，则尝试直连目标数据库
    }

    // 2. 连接目标数据库连接池
    pool = mysql.createPool({
      ...dbConfig,
      database: dbMeta.database,
    });

    const conn = await pool.getConnection();
    await conn.ping();

    // 3. 自动检测并创建 3 张核心表结构 (确保零配置部署)
    await conn.query(`
      CREATE TABLE IF NOT EXISTS \`devices\` (
        \`device_id\` VARCHAR(64) NOT NULL COMMENT '唯一设备指纹 ID',
        \`os_name\` VARCHAR(64) DEFAULT NULL COMMENT '操作系统',
        \`os_platform\` VARCHAR(64) DEFAULT NULL COMMENT '内核平台',
        \`arch\` VARCHAR(32) DEFAULT 'x86_64' COMMENT 'CPU架构',
        \`cpu_cores\` INT DEFAULT 4 COMMENT 'CPU核心数',
        \`device_memory_gb\` VARCHAR(32) DEFAULT NULL COMMENT '内存估计',
        \`gpu_renderer\` VARCHAR(255) DEFAULT NULL COMMENT '显卡型号',
        \`gpu_vendor\` VARCHAR(128) DEFAULT NULL COMMENT '显卡供应商',
        \`screen_resolution\` VARCHAR(64) DEFAULT NULL COMMENT '显示分辨率',
        \`language\` VARCHAR(32) DEFAULT 'zh-CN' COMMENT '语言',
        \`timezone\` VARCHAR(64) DEFAULT 'Asia/Shanghai' COMMENT '时区',
        \`app_version\` VARCHAR(32) DEFAULT NULL COMMENT '客户端版本',
        \`first_seen_at\` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP COMMENT '首次激活',
        \`last_active_at\` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP COMMENT '最后活跃',
        \`total_sessions\` INT NOT NULL DEFAULT 1 COMMENT '累计会话启动次数',
        \`total_invocations\` INT NOT NULL DEFAULT 1 COMMENT '累计上报调用频次',
        PRIMARY KEY (\`device_id\`),
        INDEX \`idx_last_active\` (\`last_active_at\`),
        INDEX \`idx_os_name\` (\`os_name\`)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='终端用户设备与硬件信息表';
    `);

    await conn.query(`
      CREATE TABLE IF NOT EXISTS \`error_logs\` (
        \`id\` BIGINT AUTO_INCREMENT NOT NULL COMMENT '自增主键',
        \`device_id\` VARCHAR(64) NOT NULL COMMENT '关联设备 ID',
        \`session_id\` VARCHAR(64) DEFAULT NULL COMMENT '发生错误时的会话 ID',
        \`app_version\` VARCHAR(32) DEFAULT NULL COMMENT '客户端版本',
        \`error_type\` VARCHAR(64) NOT NULL COMMENT '错误类别',
        \`message\` TEXT NOT NULL COMMENT '错误原因及摘要',
        \`stack\` MEDIUMTEXT DEFAULT NULL COMMENT '调用栈完整信息',
        \`source_file\` VARCHAR(512) DEFAULT NULL COMMENT '报错来源文件与行列号',
        \`machine_snapshot\` JSON DEFAULT NULL COMMENT '崩溃时的设备环境快照',
        \`breadcrumbs\` JSON DEFAULT NULL COMMENT '操作轨迹记录',
        \`occurred_at\` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP COMMENT '发生时间',
        PRIMARY KEY (\`id\`),
        INDEX \`idx_device_id\` (\`device_id\`),
        INDEX \`idx_occurred_at\` (\`occurred_at\`),
        INDEX \`idx_error_type\` (\`error_type\`)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='全局异常与错误日志追踪表';
    `);

    await conn.query(`
      CREATE TABLE IF NOT EXISTS \`usage_events\` (
        \`id\` BIGINT AUTO_INCREMENT NOT NULL COMMENT '自增主键',
        \`device_id\` VARCHAR(64) NOT NULL COMMENT '设备 ID',
        \`session_id\` VARCHAR(64) DEFAULT NULL COMMENT '会话 ID',
        \`event_type\` VARCHAR(32) NOT NULL DEFAULT 'heartbeat' COMMENT '事件类型',
        \`action_name\` VARCHAR(64) DEFAULT NULL COMMENT '具体操作名',
        \`duration_sec\` INT DEFAULT 0 COMMENT '会话停留秒数',
        \`created_at\` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP COMMENT '打点时间',
        PRIMARY KEY (\`id\`),
        INDEX \`idx_created_at\` (\`created_at\`),
        INDEX \`idx_device_created\` (\`device_id\`, \`created_at\`),
        INDEX \`idx_event_type\` (\`event_type\`)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='使用频次与活跃度明细表';
    `);

    // 管理员在后台配置、客户端联网读取的应用设置（如社群二维码）
    await conn.query(`
      CREATE TABLE IF NOT EXISTS \`app_settings\` (
        \`setting_key\` VARCHAR(64) NOT NULL COMMENT '设置项名称',
        \`setting_value\` MEDIUMTEXT NOT NULL COMMENT '设置内容 (JSON)',
        \`updated_at\` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP COMMENT '最后修改时间',
        PRIMARY KEY (\`setting_key\`)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='管理员配置的应用设置';
    `);

    try {
      await initAnnouncements(conn);
      announcementsReady = true;
    } catch (error) {
      console.error('[Announcements] 表初始化失败，请检查建表权限并重启服务', error.code);
    }
    conn.release();
    isDbConnected = true;
    dbMeta.error = null;
    console.log(`[Database] ✓ 成功连接至 MySQL 并完成表结构校验 (${dbMeta.host}:${dbMeta.port}/${dbMeta.database})`);
  } catch (err) {
    isDbConnected = false;
    dbMeta.error = err.message;
    console.warn(`[Database] ⚠️ 无法直连 MySQL (${err.message})`);
    if (retryCount < maxRetries) {
      console.log(`[Database] 🔄 正在重试连接 (${retryCount + 1}/${maxRetries})...`);
      setTimeout(() => {
        isInitializing = false;
        void initDatabase(retryCount + 1, maxRetries);
      }, 3000);
      return;
    }
    console.warn(`[Database] 提示: 请在 server/.env 中设置正确的 DB_USER 与 DB_PASSWORD。当前已安全切换至真实内存存储模式，后台每隔 15 秒自动探测数据库。`);
  } finally {
    isInitializing = false;
  }
}

// 后台定时自愈：若数据库离线，每隔 15 秒重新尝试连接一次
const dbProbeTimer = setInterval(() => {
  if (!isDbConnected && !isInitializing) {
    void initDatabase(0, 1);
  }
}, 15000);
dbProbeTimer.unref?.();

// -----------------------------------------------------------------------------
// 1. 服务健康状态检查 (GET /api/health)
// -----------------------------------------------------------------------------
app.get('/api/health', async (req, res) => {
  // 检查是否携带管理员 Token 或有效登录态凭证
  const token = extractToken(req);
  const auth = verifyAuthToken(token);
  const isAdmin = auth.valid || (Boolean(ADMIN_TOKEN) && token === ADMIN_TOKEN);

  let dbStatus = isDbConnected ? 'connected' : 'disconnected (memory fallback)';
  let detailedInfo = {};

  if (isAdmin && isDbConnected && pool) {
    try {
      const [devRows] = await pool.query('SELECT COUNT(*) as count FROM devices');
      const [errRows] = await pool.query('SELECT COUNT(*) as count FROM error_logs');
      const [eventRows] = await pool.query('SELECT COUNT(*) as count FROM usage_events');
      detailedInfo = {
        total_devices: devRows[0]?.count || 0,
        total_error_logs: errRows[0]?.count || 0,
        total_usage_events: eventRows[0]?.count || 0,
      };
    } catch (e) {
      dbStatus = `query error: ${e.message}`;
    }
  }

  const response = {
    status: 'ok',
    service: 'AI-Helper Telemetry & Diagnostics Backend',
    version: '1.1.0',
    mode: isDbConnected ? 'mysql' : 'memory_fallback',
    uptime_sec: Math.round(process.uptime()),
    database: {
      status: dbStatus,
      ...(isAdmin ? detailedInfo : {}),
    },
    timestamp: new Date().toISOString(),
  };

  res.json(response);
});

// -----------------------------------------------------------------------------
// 认证与登录态管理体系 (账号密码 + HMAC-SHA256 会话 Token)
// -----------------------------------------------------------------------------
const ADMIN_USERNAME = process.env.ADMIN_USERNAME || 'admin';
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD;
const ADMIN_TOKEN = process.env.ADMIN_TOKEN;
const configuredSecret = process.env.SESSION_SECRET;
const invalidSecret = configuredSecret && (configuredSecret.length < 32 || configuredSecret.startsWith('<CHANGE_ME'));
const SESSION_SECRET = configuredSecret && !invalidSecret ? configuredSecret : crypto.randomBytes(32).toString('hex');

registerAnnouncements(app, () => announcementsReady && isDbConnected ? pool : null, (req, res, next) => {
  const token = req.get('Authorization');
  const auth = token?.startsWith('Bearer ') && verifyAuthToken(token.slice(7));
  if (!auth?.valid) return res.status(401).json({ error: '请先登录' });
  if (auth.user.role !== 'admin' || auth.user.username !== ADMIN_USERNAME) {
    return res.status(403).json({ error: '需要管理员权限' });
  }
  req.user = auth.user;
  next();
}, adminLimiter);

// 已注销 Session Token 黑名单
const revokedTokens = new Set();

/**
 * 安全比较密码 (常数时间防止时序攻击，支持明文及 SHA-256 哈希比对)
 */
function verifyPassword(inputPassword, storedPassword) {
  if (!inputPassword || !storedPassword) return false;
  const inputStr = String(inputPassword);
  const storedStr = String(storedPassword);

  if (/^[a-f0-9]{64}$/i.test(storedStr)) {
    const hash = crypto.createHash('sha256').update(inputStr).digest('hex');
    return crypto.timingSafeEqual(Buffer.from(hash), Buffer.from(storedStr.toLowerCase()));
  }

  const inputBuf = Buffer.from(inputStr);
  const storedBuf = Buffer.from(storedStr);
  if (inputBuf.length !== storedBuf.length) return false;
  return crypto.timingSafeEqual(inputBuf, storedBuf);
}

/**
 * 签发轻量级登录态 Token (HMAC-SHA256 签名)
 */
function createAuthToken(user, expiresInMs) {
  const now = Date.now();
  const payload = {
    u: user.username,
    r: user.role || 'admin',
    iat: now,
    exp: now + expiresInMs,
    jti: crypto.randomBytes(8).toString('hex'),
  };
  const encodedPayload = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const signature = crypto.createHmac('sha256', SESSION_SECRET).update(encodedPayload).digest('base64url');
  return `${encodedPayload}.${signature}`;
}

/**
 * 校验登录态 Token 有效性
 */
function verifyAuthToken(tokenString) {
  if (!tokenString || typeof tokenString !== 'string') return { valid: false };
  if (revokedTokens.has(tokenString)) return { valid: false, error: 'Token has been revoked' };

  const parts = tokenString.split('.');
  if (parts.length !== 2) return { valid: false, error: 'Malformed token' };

  const [encodedPayload, receivedSig] = parts;
  const expectedSig = crypto.createHmac('sha256', SESSION_SECRET).update(encodedPayload).digest('base64url');

  const receivedBuf = Buffer.from(receivedSig);
  const expectedBuf = Buffer.from(expectedSig);
  if (receivedBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(receivedBuf, expectedBuf)) {
    return { valid: false, error: 'Invalid signature' };
  }

  try {
    const payload = JSON.parse(Buffer.from(encodedPayload, 'base64url').toString('utf8'));
    if (!payload.exp || payload.exp <= Date.now()) {
      return { valid: false, error: 'Token expired' };
    }
    return {
      valid: true,
      user: { username: payload.u, role: payload.r },
      exp: payload.exp,
    };
  } catch {
    return { valid: false, error: 'Invalid payload' };
  }
}

/**
 * 撤销/注销登录态 Token
 */
function revokeAuthToken(tokenString) {
  if (tokenString) {
    revokedTokens.add(tokenString);
    if (revokedTokens.size > 10000) {
      const first = revokedTokens.values().next().value;
      revokedTokens.delete(first);
    }
  }
}

/**
 * 提取请求凭据 (支持 Bearer Token、x-admin-token 请求头与 URL token 参数)
 */
function extractToken(req) {
  if (!req) return null;
  const authHeader = req.headers['authorization'];
  if (authHeader && typeof authHeader === 'string' && authHeader.startsWith('Bearer ')) {
    return authHeader.slice(7).trim();
  }
  if (req.headers['x-admin-token']) {
    return String(req.headers['x-admin-token']).trim();
  }
  if (req.query && req.query.token) {
    return String(req.query.token).trim();
  }
  return null;
}

/**
 * 管理员权限拦截中间件 (兼容 Session Token 及静态 ADMIN_TOKEN)
 */
function requireAdminAuth(req, res, next) {
  const token = extractToken(req);
  if (!token) {
    return res.status(401).json({
      success: false,
      error: 'Unauthorized: 未提供登录凭证，请先登录',
    });
  }

  // 1. 优先校验动态 Session Token
  const auth = verifyAuthToken(token);
  if (auth.valid) {
    req.user = auth.user;
    return next();
  }

  // 2. 向下兼容静态 ADMIN_TOKEN (用于脚本自动化维护)
  if (ADMIN_TOKEN && token === ADMIN_TOKEN) {
    req.user = { username: ADMIN_USERNAME, role: 'admin' };
    return next();
  }

  return res.status(401).json({
    success: false,
    error: 'Unauthorized: 登录态已失效或密码口令错误，请重新登录',
  });
}

// -----------------------------------------------------------------------------
// 认证接口处理函数 (支持独立导出与单元测试)
// -----------------------------------------------------------------------------
async function loginHandler(req, res) {
  if (!ADMIN_PASSWORD || ADMIN_PASSWORD === 'admin123' || ADMIN_PASSWORD.startsWith('<CHANGE_ME') ||
      invalidSecret) {
    return res.status(503).json({ success: false, error: '请先在服务器配置管理员密码和安全的会话密钥' });
  }
  res.set('Cache-Control', 'no-store');
  const { username, password, rememberMe } = req.body || {};
  if (!username || !password) {
    return res.status(400).json({ success: false, error: '请输入用户名与密码' });
  }

  const u = String(username).trim();
  const p = String(password).trim();

  // 验证用户名与密码
  const isUsernameMatch = u === ADMIN_USERNAME;
  const isPasswordMatch = verifyPassword(p, ADMIN_PASSWORD);

  if (!isUsernameMatch || !isPasswordMatch) {
    return res.status(401).json({ success: false, error: '用户名或密码不正确' });
  }

  // 记住我 30 天，否则 24 小时
  const expiresInMs = rememberMe ? 30 * 24 * 3600 * 1000 : 24 * 3600 * 1000;
  const token = createAuthToken({ username: ADMIN_USERNAME, role: 'admin' }, expiresInMs);
  const expiresAt = Date.now() + expiresInMs;

  return res.json({
    success: true,
    message: '登录成功',
    token,
    user: {
      username: ADMIN_USERNAME,
      role: 'admin',
    },
    expiresAt,
  });
}

async function meHandler(req, res) {
  const token = extractToken(req);
  if (!token) {
    return res.status(401).json({ success: false, error: '未登录' });
  }

  const auth = verifyAuthToken(token);
  if (auth.valid) {
    return res.json({
      success: true,
      user: auth.user,
      expiresAt: auth.exp,
    });
  }

  if (ADMIN_TOKEN && token === ADMIN_TOKEN) {
    return res.json({
      success: true,
      user: { username: ADMIN_USERNAME, role: 'admin' },
      expiresAt: Date.now() + 365 * 24 * 3600 * 1000,
    });
  }

  return res.status(401).json({ success: false, error: '登录态无效或已过期' });
}

async function logoutHandler(req, res) {
  const token = extractToken(req);
  if (token) {
    revokeAuthToken(token);
  }
  return res.json({ success: true, message: '已安全退出登录' });
}

// -----------------------------------------------------------------------------
// 认证路由绑定
// -----------------------------------------------------------------------------
app.post(['/api/auth/login', '/api/telemetry/auth/login'], loginLimiter, loginHandler);
app.get(['/api/auth/me', '/api/telemetry/auth/me'], meHandler);
app.post(['/api/auth/logout', '/api/telemetry/auth/logout'], logoutHandler);

// 自动数据生命周期清理 (定期清理超过 DATA_RETENTION_DAYS 天的历史心跳与旧报错，默认 90 天)
async function cleanOldData() {
  if (isDbConnected && pool) {
    try {
      const retentionDays = Number(process.env.DATA_RETENTION_DAYS) || 90;
      await pool.query('DELETE FROM usage_events WHERE created_at < DATE_SUB(NOW(), INTERVAL ? DAY)', [retentionDays]);
      await pool.query('DELETE FROM error_logs WHERE occurred_at < DATE_SUB(NOW(), INTERVAL ? DAY)', [retentionDays]);
      console.log(`[Retention] ✓ 自动清理任务完成: 已归档超 ${retentionDays} 天的历史心跳与事件`);
    } catch (e) {
      console.warn(`[Retention] 数据清理异常: ${e.message}`);
    }
  }
}
const cleanTimerInitial = setTimeout(cleanOldData, 60000);
cleanTimerInitial.unref?.();
const cleanTimerInterval = setInterval(cleanOldData, 24 * 3600 * 1000);
cleanTimerInterval.unref?.();

// -----------------------------------------------------------------------------
// 2. 核心上报接口：接收客户端诊断报告 (POST /api/telemetry/report)
// -----------------------------------------------------------------------------
app.post('/api/telemetry/report', reportLimiter, async (req, res) => {
  const payload = req.body;
  if (!payload) {
    return res.status(400).json({ success: false, error: 'Empty payload received' });
  }

  const meta = payload.report_meta || {};
  const m = payload.machine_info || {};
  const recentErrors = payload.recent_error_summary || {};
  const specificError = payload.error_details || null;
  const breadcrumbs = payload.breadcrumbs || [];

  const deviceId = meta.device_id || `dev_${Date.now()}`;
  const sessionId = meta.session_id || `sess_${Date.now()}`;
  const appVersion = meta.app_version || '1.0.69';
  const actionName = meta.custom_note || (specificError ? 'Error Captured' : 'Client Ping');
  const isNewSession = actionName === 'App Launched' || specificError;

  // 1. MySQL 落库
  if (isDbConnected && pool) {
    try {
      // 1.1 更新或插入设备档案 (UPSERT)
      const sqlUpsertDevice = `
        INSERT INTO devices (
          device_id, os_name, os_platform, arch, cpu_cores, device_memory_gb,
          gpu_renderer, gpu_vendor, screen_resolution, language, timezone,
          app_version, first_seen_at, last_active_at, total_sessions, total_invocations
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NOW(), NOW(), 1, 1)
        ON DUPLICATE KEY UPDATE
          os_name = IF(VALUES(os_name) IS NOT NULL AND VALUES(os_name) != '', VALUES(os_name), os_name),
          arch = IF(VALUES(arch) IS NOT NULL AND VALUES(arch) != '', VALUES(arch), arch),
          cpu_cores = IF(VALUES(cpu_cores) > 0, VALUES(cpu_cores), cpu_cores),
          device_memory_gb = IF(VALUES(device_memory_gb) IS NOT NULL, VALUES(device_memory_gb), device_memory_gb),
          gpu_renderer = IF(VALUES(gpu_renderer) IS NOT NULL AND VALUES(gpu_renderer) != '', VALUES(gpu_renderer), gpu_renderer),
          screen_resolution = IF(VALUES(screen_resolution) IS NOT NULL, VALUES(screen_resolution), screen_resolution),
          app_version = IF(VALUES(app_version) IS NOT NULL, VALUES(app_version), app_version),
          last_active_at = NOW(),
          total_sessions = total_sessions + ?,
          total_invocations = total_invocations + 1;
      `;
      await pool.query(sqlUpsertDevice, [
        deviceId,
        m.osName || 'Unknown OS',
        m.platform || m.osName || 'Unknown',
        m.arch || 'x86_64',
        m.cpuCores || 4,
        m.deviceMemoryGb || 'Unknown',
        m.gpuRenderer || 'Generic GPU',
        m.gpuVendor || 'Generic',
        m.screenResolution || 'Unknown',
        m.language || 'zh-CN',
        m.timezone || 'Asia/Shanghai',
        appVersion,
        isNewSession ? 1 : 0,
      ]);

      // 1.2 记录使用频次事件
      const eventType = specificError ? 'error' : (actionName === 'App Launched' ? 'launch' : (actionName === 'Client Heartbeat' ? 'heartbeat' : 'action'));
      const sqlInsertUsage = `
        INSERT INTO usage_events (device_id, session_id, event_type, action_name, duration_sec, created_at)
        VALUES (?, ?, ?, ?, ?, NOW());
      `;
      await pool.query(sqlInsertUsage, [
        deviceId,
        sessionId,
        eventType,
        actionName,
        meta.session_duration_sec || 0,
      ]);

      // 1.3 若有具体异常，落库 error_logs
      const errorsToSave = [];
      if (specificError) {
        errorsToSave.push(specificError);
      } else if (recentErrors.latest_errors && recentErrors.latest_errors.length > 0) {
        errorsToSave.push(...recentErrors.latest_errors);
      }

      if (errorsToSave.length > 0) {
        const sqlInsertError = `
          INSERT INTO error_logs (
            device_id, session_id, app_version, error_type, message, stack,
            source_file, machine_snapshot, breadcrumbs, occurred_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, NOW());
        `;
        for (const err of errorsToSave) {
          await pool.query(sqlInsertError, [
            deviceId,
            sessionId,
            appVersion,
            err.type || err.errorType || 'RuntimeError',
            err.message || '未命名错误',
            err.stack || '',
            err.source || err.source_file || '',
            JSON.stringify(m),
            JSON.stringify(breadcrumbs),
          ]);
        }
      }
    } catch (dbErr) {
      console.error('[Database] 保存上报数据失败:', dbErr);
    }
  } else {
    // 内存安全存储
    const existingDev = memoryStore.devices.get(deviceId) || {
      device_id: deviceId,
      first_seen_at: new Date().toISOString(),
      total_sessions: 0,
      total_invocations: 0,
    };

    memoryStore.devices.set(deviceId, {
      ...existingDev,
      os_name: m.osName || existingDev.os_name || 'Unknown OS',
      arch: m.arch || existingDev.arch || 'x86_64',
      cpu_cores: m.cpuCores || existingDev.cpu_cores || 4,
      device_memory_gb: m.deviceMemoryGb || existingDev.device_memory_gb || 'Unknown',
      gpu_renderer: m.gpuRenderer || existingDev.gpu_renderer || 'Generic GPU',
      screen_resolution: m.screenResolution || existingDev.screen_resolution || 'Unknown',
      app_version: appVersion,
      last_active_at: new Date().toISOString(),
      total_sessions: existingDev.total_sessions + (isNewSession ? 1 : 0),
      total_invocations: existingDev.total_invocations + 1,
    });

    memoryStore.usageEvents.unshift({
      id: memoryStore.usageEvents.length + 1,
      device_id: deviceId,
      session_id: sessionId,
      event_type: specificError ? 'error' : (actionName === 'App Launched' ? 'launch' : 'action'),
      action_name: actionName,
      duration_sec: meta.session_duration_sec || 0,
      created_at: new Date().toISOString(),
    });

    if (specificError) {
      memoryStore.errorLogs.unshift({
        id: memoryStore.errorLogs.length + 1,
        device_id: deviceId,
        session_id: sessionId,
        app_version: appVersion,
        error_type: specificError.type || specificError.errorType || 'Error',
        message: specificError.message || '未命名错误',
        stack: specificError.stack || '',
        source_file: specificError.source || specificError.source_file || '',
        machine_snapshot: m,
        breadcrumbs: breadcrumbs,
        occurred_at: new Date().toISOString(),
      });
    }
  }

  res.json({
    success: true,
    message: 'Report received and recorded',
    device_id: deviceId,
    new_server_url: process.env.SERVER_PUBLIC_URL || null,
    timestamp: Date.now(),
  });
});

// -----------------------------------------------------------------------------
// 3. 监控大盘聚合数据接口 (GET /api/telemetry/dashboard)
// 供 website/diagnostics.html 一键查询全网所有真实用户的聚合指标
// 严格杜绝任何虚假生成数字，全部来自真实表聚合 (需要内部管理员鉴权)
// -----------------------------------------------------------------------------
app.get('/api/telemetry/dashboard', adminLimiter, requireAdminAuth, async (req, res) => {
  const queryStart = Date.now();

  // 生成连续 7 天标准日期数组 (YYYY-MM-DD)
  const last7Days = [];
  for (let i = 6; i >= 0; i--) {
    const d = new Date();
    d.setDate(d.getDate() - i);
    last7Days.push(d.toISOString().slice(0, 10));
  }

  if (isDbConnected && pool) {
    try {
      // 1. 累计设备总数 & 累计调用总频次
      const [devCountRow] = await pool.query('SELECT COUNT(*) as total_devices, SUM(total_invocations) as total_invocations FROM devices');
      const totalDevices = Number(devCountRow[0]?.total_devices) || 0;
      const totalInvocations = Number(devCountRow[0]?.total_invocations) || 0;

      // 2. 今日活跃设备数 (DAU) & 今日调用频次
      const [todayRow] = await pool.query(`
        SELECT COUNT(DISTINCT device_id) as today_active, COUNT(*) as today_invocations
        FROM usage_events
        WHERE created_at >= CURDATE()
      `);
      const todayActive = Number(todayRow[0]?.today_active) || 0;
      const todayInvocations = Number(todayRow[0]?.today_invocations) || 0;

      // 3. 累计错误总数与今日错误数
      const [errCountRow] = await pool.query('SELECT COUNT(*) as total_errors FROM error_logs');
      const [todayErrRow] = await pool.query('SELECT COUNT(*) as today_errors FROM error_logs WHERE occurred_at >= CURDATE()');
      const totalErrors = Number(errCountRow[0]?.total_errors) || 0;
      const todayErrors = Number(todayErrRow[0]?.today_errors) || 0;
      const errorRate = totalInvocations > 0 ? ((totalErrors / totalInvocations) * 100).toFixed(1) : '0.0';

      // 4. 过去 7 天每天的调用频次走势 (无调用日期准确显示 0，绝不伪造)
      const [trendRows] = await pool.query(`
        SELECT DATE_FORMAT(created_at, '%Y-%m-%d') as date, COUNT(*) as count
        FROM usage_events
        WHERE created_at >= DATE_SUB(CURDATE(), INTERVAL 6 DAY)
        GROUP BY DATE_FORMAT(created_at, '%Y-%m-%d')
      `);
      const trendMap = new Map(trendRows.map(r => [r.date, Number(r.count)]));
      const weeklyTrend = last7Days.map(date => ({
        date,
        count: trendMap.get(date) || 0,
      }));

      // 5. 今日 24 小时活跃分布 (00:00 - 23:00)
      const [hourlyRows] = await pool.query(`
        SELECT HOUR(created_at) as hour, COUNT(*) as count
        FROM usage_events
        WHERE created_at >= CURDATE()
        GROUP BY HOUR(created_at)
      `);
      const hourlyMap = new Map(hourlyRows.map(r => [Number(r.hour), Number(r.count)]));
      const hourlyTrend = Array.from({ length: 24 }, (_, h) => ({
        hour: `${String(h).padStart(2, '0')}:00`,
        count: hourlyMap.get(h) || 0,
      }));

      // 6. 操作系统真实分布
      const [osRows] = await pool.query(`
        SELECT os_name, COUNT(*) as count
        FROM devices
        GROUP BY os_name
        ORDER BY count DESC
        LIMIT 8;
      `);

      // 7. 客户端软件版本真实分布
      const [versionRows] = await pool.query(`
        SELECT app_version, COUNT(*) as count
        FROM devices
        WHERE app_version IS NOT NULL AND app_version != ''
        GROUP BY app_version
        ORDER BY count DESC
        LIMIT 6;
      `);

      // 8. 报错原因类别统计
      const [errCatRows] = await pool.query(`
        SELECT error_type, COUNT(*) as count
        FROM error_logs
        GROUP BY error_type
        ORDER BY count DESC
        LIMIT 8;
      `);

      // 9. 最近报错列表 (包含完整堆栈、机器快照与行为轨迹)
      const [latestErrors] = await pool.query(`
        SELECT id, device_id, session_id, app_version, error_type, message, stack,
               source_file, machine_snapshot, breadcrumbs, occurred_at
        FROM error_logs
        ORDER BY occurred_at DESC
        LIMIT 50;
      `);

      // 10. 最近用户行为动态流 (用于实时了解各用户都在做什么)
      const [latestEvents] = await pool.query(`
        SELECT id, device_id, session_id, event_type, action_name, duration_sec, created_at
        FROM usage_events
        ORDER BY created_at DESC
        LIMIT 30;
      `);

      return res.json({
        success: true,
        source: 'mysql',
        meta: {
          database: dbMeta.database,
          query_duration_ms: Date.now() - queryStart,
          queried_at: new Date().toISOString(),
        },
        summary: {
          total_devices: totalDevices,
          today_active_users: todayActive,
          total_invocations: totalInvocations,
          today_invocations: todayInvocations,
          total_errors: totalErrors,
          today_errors: todayErrors,
          error_rate_percent: Number(errorRate),
        },
        weekly_trend: weeklyTrend,
        hourly_trend: hourlyTrend,
        os_distribution: osRows,
        version_distribution: versionRows,
        error_categories: errCatRows,
        latest_errors: latestErrors,
        latest_events: latestEvents,
      });
    } catch (err) {
      console.error('[Dashboard API] MySQL 查询失败:', err);
    }
  }

  // 内存模式真实返回 (严格根据 memoryStore 实际数据聚合，不注任何伪造数字)
  const totalDev = memoryStore.devices.size;
  const totalErr = memoryStore.errorLogs.length;
  const totalEvents = memoryStore.usageEvents.length;

  // 统计今天
  const todayStr = new Date().toISOString().slice(0, 10);
  const todayEvents = memoryStore.usageEvents.filter(e => String(e.created_at).startsWith(todayStr));
  const todayActiveDevs = new Set(todayEvents.map(e => e.device_id)).size;
  const todayErrors = memoryStore.errorLogs.filter(e => String(e.occurred_at).startsWith(todayStr)).length;

  // 7天走势
  const weeklyTrend = last7Days.map(date => {
    const count = memoryStore.usageEvents.filter(e => String(e.created_at).startsWith(date)).length;
    return { date, count };
  });

  // OS 统计
  const osCountMap = {};
  for (const dev of memoryStore.devices.values()) {
    const os = dev.os_name || 'Unknown';
    osCountMap[os] = (osCountMap[os] || 0) + 1;
  }
  const osRows = Object.entries(osCountMap).map(([os_name, count]) => ({ os_name, count }));

  // 报错类别统计
  const errCatMap = {};
  for (const err of memoryStore.errorLogs) {
    const t = err.error_type || 'Error';
    errCatMap[t] = (errCatMap[t] || 0) + 1;
  }
  const errCatRows = Object.entries(errCatMap).map(([error_type, count]) => ({ error_type, count }));

  res.json({
    success: true,
    source: 'memory_fallback',
    meta: {
      database: 'In-Memory (Awaiting MySQL configuration in server/.env)',
      query_duration_ms: Date.now() - queryStart,
      queried_at: new Date().toISOString(),
    },
    summary: {
      total_devices: totalDev,
      today_active_users: todayActiveDevs,
      total_invocations: totalEvents,
      today_invocations: todayEvents.length,
      total_errors: totalErr,
      today_errors: todayErrors,
      error_rate_percent: totalEvents > 0 ? Number(((totalErr / totalEvents) * 100).toFixed(1)) : 0,
    },
    weekly_trend: weeklyTrend,
    hourly_trend: Array.from({ length: 24 }, (_, h) => ({ hour: `${String(h).padStart(2, '0')}:00`, count: 0 })),
    os_distribution: osRows,
    version_distribution: [],
    error_categories: errCatRows,
    latest_errors: memoryStore.errorLogs.slice(0, 50),
    latest_events: memoryStore.usageEvents.slice(0, 30),
  });
});

// -----------------------------------------------------------------------------
// 4. 用户设备档案列表接口 (GET /api/telemetry/devices)
// 供内部开发人员查看全网所有用户的真实机器硬件配置与活跃档案
// -----------------------------------------------------------------------------
app.get('/api/telemetry/devices', adminLimiter, requireAdminAuth, async (req, res) => {
  const searchQuery = (req.query.q || '').trim().toLowerCase();
  const osFilter = (req.query.os || '').trim();

  if (isDbConnected && pool) {
    try {
      let sql = `
        SELECT 
          d.device_id, d.os_name, d.os_platform, d.arch, d.cpu_cores, d.device_memory_gb,
          d.gpu_renderer, d.gpu_vendor, d.screen_resolution, d.language, d.timezone,
          d.app_version, d.first_seen_at, d.last_active_at, d.total_sessions, d.total_invocations,
          (SELECT COUNT(*) FROM error_logs e WHERE e.device_id = d.device_id) as error_count
        FROM devices d
        WHERE 1 = 1
      `;
      const params = [];

      if (searchQuery) {
        sql += ` AND (d.device_id LIKE ? OR d.os_name LIKE ? OR d.gpu_renderer LIKE ?)`;
        params.push(`%${searchQuery}%`, `%${searchQuery}%`, `%${searchQuery}%`);
      }
      if (osFilter && osFilter !== 'ALL') {
        sql += ` AND d.os_name LIKE ?`;
        params.push(`%${osFilter}%`);
      }

      sql += ` ORDER BY d.last_active_at DESC LIMIT 100;`;

      const [rows] = await pool.query(sql, params);
      return res.json({ success: true, count: rows.length, devices: rows });
    } catch (err) {
      console.error('[Devices API] 查设备失败:', err);
    }
  }

  // 内存模式返回
  let devs = Array.from(memoryStore.devices.values());
  if (searchQuery) {
    devs = devs.filter(d => 
      (d.device_id || '').toLowerCase().includes(searchQuery) ||
      (d.os_name || '').toLowerCase().includes(searchQuery) ||
      (d.gpu_renderer || '').toLowerCase().includes(searchQuery)
    );
  }
  if (osFilter && osFilter !== 'ALL') {
    devs = devs.filter(d => (d.os_name || '').toLowerCase().includes(osFilter.toLowerCase()));
  }

  devs = devs.map(d => ({
    ...d,
    error_count: memoryStore.errorLogs.filter(e => e.device_id === d.device_id).length,
  }));

  res.json({
    success: true,
    count: devs.length,
    devices: devs,
  });
});

// -----------------------------------------------------------------------------
// 5. 单个设备全景诊断档案接口 (GET /api/telemetry/device/:deviceId)
// 供点击某个特定用户时，深入查看该用户的所有硬件参数、报错历史与活跃轨迹
// -----------------------------------------------------------------------------
app.get('/api/telemetry/device/:deviceId', adminLimiter, requireAdminAuth, async (req, res) => {
  const { deviceId } = req.params;

  if (isDbConnected && pool) {
    try {
      const [devRows] = await pool.query('SELECT * FROM devices WHERE device_id = ?', [deviceId]);
      if (devRows.length === 0) {
        return res.status(404).json({ success: false, error: 'Device not found' });
      }

      const [errRows] = await pool.query(
        'SELECT id, app_version, error_type, message, stack, source_file, machine_snapshot, breadcrumbs, occurred_at FROM error_logs WHERE device_id = ? ORDER BY occurred_at DESC LIMIT 20',
        [deviceId]
      );

      const [eventRows] = await pool.query(
        'SELECT id, session_id, event_type, action_name, duration_sec, created_at FROM usage_events WHERE device_id = ? ORDER BY created_at DESC LIMIT 30',
        [deviceId]
      );

      return res.json({
        success: true,
        device: devRows[0],
        errors: errRows,
        events: eventRows,
      });
    } catch (err) {
      console.error('[Device Detail API] 查询失败:', err);
    }
  }

  const dev = memoryStore.devices.get(deviceId);
  if (!dev) {
    return res.status(404).json({ success: false, error: 'Device not found in memory' });
  }

  res.json({
    success: true,
    device: dev,
    errors: memoryStore.errorLogs.filter(e => e.device_id === deviceId).slice(0, 20),
    events: memoryStore.usageEvents.filter(e => e.device_id === deviceId).slice(0, 30),
  });
});

// -----------------------------------------------------------------------------
// 6. 开发者维护辅助接口：清理测试日志 (POST /api/telemetry/clear-test-data)
// -----------------------------------------------------------------------------
app.post('/api/telemetry/clear-test-data', adminLimiter, requireAdminAuth, async (req, res) => {
  if (isDbConnected && pool) {
    try {
      await pool.query('DELETE FROM error_logs WHERE message LIKE ? OR message LIKE ?', ['%Simulated%', '%测试%']);
      await pool.query('DELETE FROM usage_events WHERE action_name LIKE ?', ['%manual_test%']);
      return res.json({ success: true, message: 'Test errors purged from MySQL database' });
    } catch (err) {
      return res.status(500).json({ success: false, error: err.message });
    }
  }

  memoryStore.errorLogs = memoryStore.errorLogs.filter(e => !e.message.includes('Simulated') && !e.message.includes('测试'));
  res.json({ success: true, message: 'Test errors purged from memory' });
});

// -----------------------------------------------------------------------------
// 社群入口配置：QQ 群 / 微信群 / 抖音 的名称、账号与二维码
//   GET  /api/app-config/community  公开，客户端联网读取
//   PUT  /api/app-config/community  仅管理员，后台页面保存
// 客户端只把这些内容当作文字和图片展示，所以这里只接受纯文本和内嵌图片，
// 不接受外链图片地址（避免把用户的访问暴露给第三方）。
// -----------------------------------------------------------------------------
const COMMUNITY_SETTING_KEY = 'community';
const COMMUNITY_CHANNEL_IDS = ['qq', 'wechat', 'douyin'];
const COMMUNITY_TEXT_LIMITS = { name: 40, account: 60, hint: 80 };
// 约 450KB 的图片；三张合计仍远低于请求体上限
const COMMUNITY_IMAGE_MAX_CHARS = 600_000;
const COMMUNITY_IMAGE_PATTERN = /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/]+={0,2}$/;

function defaultCommunityConfig() {
  return {
    channels: COMMUNITY_CHANNEL_IDS.map((id) => ({
      id,
      enabled: false,
      name: '',
      account: '',
      hint: '',
      qr_image: '',
    })),
    updated_at: null,
  };
}

/**
 * 校验并规整管理员提交的社群配置。返回 { config } 或 { error }。
 * 未知渠道、未知字段一律丢弃。没有二维码的渠道可以保存，只是应用里不会显示。
 */
function sanitizeCommunityConfig(input) {
  if (!input || typeof input !== 'object' || !Array.isArray(input.channels)) {
    return { error: '配置格式无效：缺少 channels' };
  }
  const channels = [];
  for (const id of COMMUNITY_CHANNEL_IDS) {
    const raw = input.channels.find((item) => item && item.id === id) || {};
    const channel = { id, enabled: raw.enabled === true };
    for (const [field, limit] of Object.entries(COMMUNITY_TEXT_LIMITS)) {
      const value = raw[field] === undefined || raw[field] === null ? '' : raw[field];
      if (typeof value !== 'string') return { error: `${id}.${field} 必须是文字` };
      const text = value.trim();
      if (text.length > limit) return { error: `${id}.${field} 不能超过 ${limit} 个字` };
      // 控制字符没有展示意义，直接拒绝
      if (/[\u0000-\u001f\u007f]/.test(text)) return { error: `${id}.${field} 含有不可见字符` };
      channel[field] = text;
    }
    const image = raw.qr_image === undefined || raw.qr_image === null ? '' : raw.qr_image;
    if (typeof image !== 'string') return { error: `${id}.qr_image 必须是图片数据` };
    if (image) {
      if (image.length > COMMUNITY_IMAGE_MAX_CHARS) return { error: `${id} 的二维码图片过大，请压缩到 400KB 以内` };
      if (!COMMUNITY_IMAGE_PATTERN.test(image)) return { error: `${id} 的二维码必须是 PNG、JPEG 或 WebP 图片` };
    }
    channel.qr_image = image;
    channels.push(channel);
  }
  return { config: { channels } };
}

async function readCommunityConfig() {
  let stored = null;
  if (isDbConnected && pool) {
    const [rows] = await pool.query(
      'SELECT setting_value, updated_at FROM app_settings WHERE setting_key = ? LIMIT 1',
      [COMMUNITY_SETTING_KEY],
    );
    if (rows.length > 0) {
      stored = { value: rows[0].setting_value, updated_at: rows[0].updated_at };
    }
  } else {
    stored = memoryStore.settings.get(COMMUNITY_SETTING_KEY) || null;
  }
  if (!stored) return defaultCommunityConfig();
  try {
    // 读出时再校验一次：库里的内容被手工改坏时，退回默认值而不是下发坏数据
    const checked = sanitizeCommunityConfig(JSON.parse(stored.value));
    if (checked.error) return defaultCommunityConfig();
    return {
      ...checked.config,
      updated_at: stored.updated_at ? new Date(stored.updated_at).toISOString() : null,
    };
  } catch {
    return defaultCommunityConfig();
  }
}

// 速率限制：公开配置读取 (每 IP 每分钟最多 60 次)
const publicConfigLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 60,
  standardHeaders: true,
  legacyHeaders: false,
  message: { success: false, error: 'Too many requests, please try again later' },
});

app.get('/api/app-config/community', publicConfigLimiter, async (req, res) => {
  try {
    const config = await readCommunityConfig();
    // 允许客户端与中间缓存短暂复用，管理员改动后几分钟内生效
    res.setHeader('Cache-Control', 'public, max-age=300');
    return res.json({ success: true, config });
  } catch (err) {
    console.error('[Community Config Read Error]', err.message);
    return res.status(500).json({ success: false, error: '读取社群配置失败' });
  }
});

app.put('/api/app-config/community', adminLimiter, requireAdminAuth, async (req, res) => {
  const checked = sanitizeCommunityConfig(req.body);
  if (checked.error) {
    return res.status(400).json({ success: false, error: checked.error });
  }
  const value = JSON.stringify(checked.config);
  try {
    let persisted = false;
    if (isDbConnected && pool) {
      await pool.query(
        `INSERT INTO app_settings (setting_key, setting_value) VALUES (?, ?)
         ON DUPLICATE KEY UPDATE setting_value = VALUES(setting_value)`,
        [COMMUNITY_SETTING_KEY, value],
      );
      persisted = true;
    } else {
      memoryStore.settings.set(COMMUNITY_SETTING_KEY, { value, updated_at: new Date() });
    }
    const config = await readCommunityConfig();
    return res.json({
      success: true,
      config,
      persisted,
      ...(persisted ? {} : { warning: '数据库未连接：配置只保存在内存里，服务重启后会丢失' }),
    });
  } catch (err) {
    console.error('[Community Config Save Error]', err.message);
    return res.status(500).json({ success: false, error: '保存社群配置失败' });
  }
});

// -----------------------------------------------------------------------------
// 启动服务并尝试连接数据库 (直接运行模式)
// -----------------------------------------------------------------------------
const isDirectRun = Boolean(process.argv[1]) && path.resolve(fileURLToPath(import.meta.url)) === path.resolve(process.argv[1]);

if (isDirectRun) {
  initDatabase().finally(() => {
    app.listen(PORT, process.env.HOST || '0.0.0.0', () => {
      console.log(`====================================================`);
      console.log(`🚀 AI-Helper 内部开发全量诊断监控服务已启动!`);
      console.log(`📡 服务监听端口: http://localhost:${PORT}`);
      console.log(`💻 监控控制台网页: http://localhost:${PORT}/diagnostics.html`);
      console.log(`🔐 开发者登录认证口: http://localhost:${PORT}/api/auth/login (账号: ${ADMIN_USERNAME})`);
      console.log(`📊 全网大盘数据接口: http://localhost:${PORT}/api/telemetry/dashboard`);
      console.log(`💻 用户设备档案列表: http://localhost:${PORT}/api/telemetry/devices`);
      console.log(`📥 客户端诊断上报口: http://localhost:${PORT}/api/telemetry/report`);
      console.log(`🏥 数据库健康检测端点: http://localhost:${PORT}/api/health`);
      console.log(`====================================================`);
    });
  });
}

export {
  app,
  initDatabase,
  createAuthToken,
  verifyAuthToken,
  revokeAuthToken,
  verifyPassword,
  extractToken,
  requireAdminAuth,
  sanitizeCommunityConfig,
  defaultCommunityConfig,
  loginHandler,
  meHandler,
  logoutHandler,
};
