import {createHash, timingSafeEqual} from 'node:crypto';
import {error} from './core.mjs';

const ROLE_RANK = Object.freeze({reviewer: 1, publisher: 2, admin: 3});

/** 令牌使用定长哈希比较，避免长度与内容的时序泄露；不记录原始值。 */
export function secretEqual(provided, expected) {
  const a = Buffer.from(typeof provided === 'string' ? provided : '');
  const b = Buffer.from(typeof expected === 'string' ? expected : '');
  const ah = createHash('sha256').update(a).digest();
  const bh = createHash('sha256').update(b).digest();
  return timingSafeEqual(ah, bh) && a.length === b.length;
}

/**
 * 从请求头解析服务端身份，绝不读取 body.actor。
 * PRISM_REVIEW_ACTOR 提供审核身份；有效管理令牌提升为 admin/publisher。
 * 公网模式默认允许审核读取、拒绝写入；演示部署可显式设置
 * PRISM_PUBLIC_WRITE=true 开放普通写入，发布与管理仍需管理员令牌。
 * @param {import('node:http').IncomingMessage} req
 * @param {{env?:NodeJS.ProcessEnv}} [options]
 */
export function resolveIdentity(req, {env = process.env} = {}) {
  const headers = req?.headers || {};
  const publicMode = String(env.PRISM_PUBLIC_MODE || '').toLowerCase() === 'true';
  const configuredToken = String(env.PRISM_ADMIN_TOKEN || '');
  const publicWrite = String(env.PRISM_PUBLIC_WRITE || '').toLowerCase() === 'true';
  const suppliedToken = headers['x-prism-admin-token'];
  const adminAuthenticated = Boolean(configuredToken && typeof suppliedToken === 'string' && secretEqual(suppliedToken, configuredToken));
  const actor = adminAuthenticated ? 'admin' : String(env.PRISM_REVIEW_ACTOR || 'local').trim() || 'local';
  const role = adminAuthenticated ? 'admin' : 'reviewer';
  return Object.freeze({
    actor: actor.slice(0, 80), role, authenticated: adminAuthenticated, publicMode, publicWrite,
    hasAdminToken: Boolean(configuredToken), canRead: true,
    canWrite: !publicMode || adminAuthenticated || publicWrite,
  });
}

/**
 * 校验服务端身份权限。reviewer 可读，publisher 可写，admin 可管理。
 * @param {ReturnType<typeof resolveIdentity>} identity
 * @param {'read'|'write'|'publish'|'admin'} permission
 */
export function requirePermission(identity, permission) {
  if (!identity) throw error('缺少服务端身份', 401);
  if (permission === 'read') return identity;
  if (!identity.canWrite || !identity.authenticated && identity.publicMode && !identity.publicWrite) {
    throw error('当前身份无权执行写入操作', identity.authenticated ? 403 : 401);
  }
  if (permission === 'write') return identity;
  if (permission === 'publish') {
    if (!['publisher', 'admin'].includes(identity.role)) throw error('需要 publisher 或 admin 权限', 403);
    return identity;
  }
  if (permission === 'admin') {
    if (identity.role !== 'admin') throw error('需要 admin 权限', 403);
    return identity;
  }
  throw error('未知权限类型', 500);
}

/** 请求级便捷校验；返回解析后的身份。 */
export function authorizeRequest(req, permission, options) {
  return requirePermission(resolveIdentity(req, options), permission);
}

export default resolveIdentity;
