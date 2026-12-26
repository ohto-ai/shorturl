/**
 * 短链服务的本地管理会话 Cookie(`shorturl_sso`)。
 *
 * SSO 握手只负责证明身份;登录成功后由本 Worker 使用 HMAC-SHA256
 * (密钥 SSO_STATE_SECRET)签发自己的会话 Cookie,浏览器中不保存任何 SSO 令牌。
 */

import {
  adminPermission,
  checkSsoUserPermission,
  type SsoEnv,
} from './sso';

export interface SsoSessionEnv extends SsoEnv {
  SSO_STATE_SECRET?: string;
}

export interface SsoIdentity {
  email: string;
  sub: string;
}

interface SsoCookiePayload {
  v: 2;
  sub: string;
  email: string;
  exp: number;
}

const COOKIE_NAME = "shorturl_sso";
const MAX_EMAIL_LENGTH = 320;

/** 签发与 SSO 会话同期的签名 Cookie,返回可直接追加到 Set-Cookie 的字符串。 */
export async function createSsoCookie(
  request: Request,
  env: SsoSessionEnv,
  user: { sub: string; email?: string },
  sessionExpiresAt: number,
): Promise<string> {
  const secret = sessionSecret(env);
  if (!secret) throw new Error("SSO_STATE_SECRET 未配置");

  const normalized = (user.email || '').trim();
  const sub = user.sub.trim();
  if (!normalized || normalized.length > MAX_EMAIL_LENGTH || !sub || sub.length > 320) {
    throw new Error("SSO 用户信息不合法");
  }

  const expiresAtMs = sessionExpiresAt * 1000;
  const payload: SsoCookiePayload = {
    v: 2,
    sub,
    email: normalized,
    exp: expiresAtMs,
  };
  const body = base64UrlEncode(
    new TextEncoder().encode(JSON.stringify(payload)),
  );
  const signature = await hmacBase64Url(secret, body);
  return serializeCookie(
    `${body}.${signature}`,
    Math.max(60, Math.floor((expiresAtMs - Date.now()) / 1000)),
    isSecureRequest(request),
  );
}

/** 校验 Cookie 签名与有效期;无效、过期或未配置密钥时返回 null。 */
export async function readSsoIdentity(
  request: Request,
  env: SsoSessionEnv,
): Promise<SsoIdentity | null> {
  const secret = sessionSecret(env);
  if (!secret) return null;

  const raw = parseCookie(request.headers.get("cookie"), COOKIE_NAME);
  if (!raw) return null;

  const dot = raw.lastIndexOf(".");
  if (dot <= 0 || dot === raw.length - 1) return null;
  const body = raw.slice(0, dot);
  const signature = raw.slice(dot + 1);

  const expected = await hmacBase64Url(secret, body);
  if (!timingSafeEqual(signature, expected)) return null;

  let payload: unknown;
  try {
    payload = JSON.parse(base64UrlDecodeToText(body));
  } catch {
    return null;
  }
  if (payload === null || typeof payload !== "object") return null;

  const record = payload as Record<string, unknown>;
  if (
    record.v !== 2 ||
    typeof record.sub !== "string" ||
    !record.sub ||
    record.sub.length > 320 ||
    typeof record.email !== "string" ||
    !record.email ||
    record.email.length > MAX_EMAIL_LENGTH ||
    typeof record.exp !== "number" ||
    !Number.isFinite(record.exp) ||
    record.exp <= Date.now()
  ) {
    return null;
  }
  if (
    !(await checkSsoUserPermission(
      env,
      record.sub,
      adminPermission(env),
    ))
  ) {
    return null;
  }
  return { email: record.email, sub: record.sub };
}

/** 返回清除会话 Cookie 的 Set-Cookie 字符串。 */
export function clearSsoCookie(request: Request): string {
  return serializeCookie("", 0, isSecureRequest(request));
}

function sessionSecret(env: SsoSessionEnv): string | null {
  const secret = env.SSO_STATE_SECRET?.trim();
  return secret && secret.length >= 16 ? secret : null;
}

function isSecureRequest(request: Request): boolean {
  try {
    return new URL(request.url).protocol === "https:";
  } catch {
    return true;
  }
}

async function hmacBase64Url(secret: string, value: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const signature = await crypto.subtle.sign(
    "HMAC",
    key,
    new TextEncoder().encode(value),
  );
  return base64UrlEncode(new Uint8Array(signature));
}

function base64UrlEncode(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary)
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/g, "");
}

function base64UrlDecodeToText(value: string): string {
  const normalized = value.replace(/-/g, "+").replace(/_/g, "/");
  const padded = normalized.padEnd(
    normalized.length + ((4 - (normalized.length % 4)) % 4),
    "=",
  );
  return new TextDecoder().decode(
    Uint8Array.from(atob(padded), (char) => char.charCodeAt(0)),
  );
}

function timingSafeEqual(a: string, b: string): boolean {
  const aBytes = new TextEncoder().encode(a);
  const bBytes = new TextEncoder().encode(b);
  let diff = aBytes.length ^ bBytes.length;
  const length = Math.max(aBytes.length, bBytes.length);
  for (let i = 0; i < length; i += 1) {
    diff |= (aBytes[i] || 0) ^ (bBytes[i] || 0);
  }
  return diff === 0;
}

function parseCookie(
  header: string | null,
  name: string,
): string | undefined {
  if (!header) return undefined;
  for (const part of header.split(";")) {
    const index = part.indexOf("=");
    if (index === -1) continue;
    if (part.slice(0, index).trim() !== name) continue;
    try {
      return decodeURIComponent(part.slice(index + 1).trim());
    } catch {
      return part.slice(index + 1).trim();
    }
  }
  return undefined;
}

function serializeCookie(
  value: string,
  maxAge: number,
  secure: boolean,
): string {
  const parts = [
    `${COOKIE_NAME}=${encodeURIComponent(value)}`,
    "Path=/",
    `Max-Age=${Math.max(0, Math.floor(maxAge))}`,
    "HttpOnly",
    "SameSite=Lax",
  ];
  if (secure) parts.push("Secure");
  return parts.join("; ");
}