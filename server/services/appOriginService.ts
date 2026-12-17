import fs from 'node:fs';
import path from 'node:path';
import type { Request } from 'express';

const ORIGIN_FILE_PATH = path.resolve(process.cwd(), '.data', 'app-origin.txt');
let cachedPublicOrigin = '';

function normalizeHttpOrigin(raw?: string | null): string {
  const trimmed = String(raw || '').trim();
  if (!trimmed || trimmed.includes('MY_APP_URL')) return '';
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return '';
    return `${parsed.protocol}//${parsed.host}`.replace(/\/$/, '');
  } catch {
    return '';
  }
}

export function isLocalOrPlaceholderOrigin(raw?: string | null): boolean {
  const normalized = normalizeHttpOrigin(raw);
  if (!normalized) return true;
  try {
    const { hostname } = new URL(normalized);
    const lower = hostname.toLowerCase();
    return (
      lower === 'localhost' ||
      lower === '127.0.0.1' ||
      lower === '0.0.0.0' ||
      lower === '[::1]' ||
      lower === '::1'
    );
  } catch {
    return true;
  }
}

function readPersistedOrigin(): string {
  if (cachedPublicOrigin) return cachedPublicOrigin;
  try {
    if (fs.existsSync(ORIGIN_FILE_PATH)) {
      const saved = normalizeHttpOrigin(fs.readFileSync(ORIGIN_FILE_PATH, 'utf8'));
      if (saved && !isLocalOrPlaceholderOrigin(saved)) {
        cachedPublicOrigin = saved;
        return saved;
      }
    }
  } catch {
    // ignore read failure
  }
  return '';
}

function persistPublicOrigin(origin: string): void {
  const normalized = normalizeHttpOrigin(origin);
  if (!normalized || isLocalOrPlaceholderOrigin(normalized)) return;
  if (cachedPublicOrigin === normalized) return;
  cachedPublicOrigin = normalized;
  try {
    const dir = path.dirname(ORIGIN_FILE_PATH);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(ORIGIN_FILE_PATH, normalized, 'utf8');
  } catch {
    // non-fatal disk write
  }
}

export function captureRequestAppOrigin(req?: Pick<Request, 'get' | 'headers' | 'protocol'>): string {
  if (!req) return '';
  const originHeader = normalizeHttpOrigin(req.get?.('origin'));
  if (originHeader && !isLocalOrPlaceholderOrigin(originHeader)) {
    persistPublicOrigin(originHeader);
    return originHeader;
  }

  const forwardedHost = (req.headers?.['x-forwarded-host'] as string | undefined)?.split(',')[0]?.trim();
  const host = forwardedHost || req.get?.('host') || '';
  if (!host) return '';

  const forwardedProto = (req.headers?.['x-forwarded-proto'] as string | undefined)?.split(',')[0]?.trim();
  const proto = forwardedProto || req.protocol || 'https';
  const assembled = normalizeHttpOrigin(`${proto}://${host}`);
  if (assembled && !isLocalOrPlaceholderOrigin(assembled)) {
    persistPublicOrigin(assembled);
  }
  return assembled;
}

export function resolveCanonicalAppOrigin(req?: Pick<Request, 'get' | 'headers' | 'protocol'>): string {
  const envOrigin = normalizeHttpOrigin(process.env.APP_URL);
  if (envOrigin && !isLocalOrPlaceholderOrigin(envOrigin)) {
    return envOrigin;
  }

  const reqOrigin = captureRequestAppOrigin(req);
  if (reqOrigin && !isLocalOrPlaceholderOrigin(reqOrigin)) {
    return reqOrigin;
  }

  const persisted = readPersistedOrigin();
  if (persisted) return persisted;

  return reqOrigin || '';
}
