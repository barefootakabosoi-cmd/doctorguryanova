import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';
import { isPreviewDeployment } from '@/lib/preview-guard';

const STATE_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

// Admin pages and owner APIs must never be served from a stale browser/CDN cache.
function continueRequest(req: NextRequest): NextResponse {
  const response = NextResponse.next();
  const pathname = req.nextUrl.pathname;
  if (pathname.startsWith('/admin') || pathname.startsWith('/api/admin')) {
    response.headers.set('Cache-Control', 'private, no-store, no-cache, max-age=0, must-revalidate');
    response.headers.set('Pragma', 'no-cache');
    response.headers.set('Expires', '0');
  }
  return response;
}

function csrfDeny(): NextResponse {
  return new NextResponse('CSRF validation failed', { status: 403, headers: { 'Cache-Control': 'no-store' } });
}

function checkCSRF(req: NextRequest, isBasic: boolean): NextResponse | null {
  const origin = req.headers.get('origin');
  const secFetchSite = req.headers.get('sec-fetch-site');

  if (secFetchSite === 'cross-site') return csrfDeny();

  if (origin) {
    try {
      const parsedOrigin = new URL(origin);
      if (parsedOrigin.origin !== req.nextUrl.origin) return csrfDeny();
    } catch {
      return csrfDeny();
    }
  }

  if (isBasic && !origin && secFetchSite !== 'same-origin') return csrfDeny();

  return null;
}

function isAdminAuthorized(req: NextRequest): boolean {
  const adminUser = process.env.ADMIN_USER;
  const adminPass = process.env.ADMIN_PASS;
  const apiSecret = process.env.ADMIN_API_SECRET;

  if (!adminUser || !adminPass) {
    console.error('ADMIN_USER/ADMIN_PASS not configured — protected routes disabled');
    return false;
  }

  const authHeader = req.headers.get('authorization') || '';

  if (apiSecret && authHeader === `Bearer ${apiSecret}`) {
    return true;
  }

  if (!authHeader.startsWith('Basic ')) return false;
  const encoded = authHeader.slice(6);
  let decoded: string;
  try {
    decoded = atob(encoded);
  } catch {
    return false;
  }
  const colonIdx = decoded.indexOf(':');
  if (colonIdx < 0) return false;
  const user = decoded.slice(0, colonIdx);
  const pass = decoded.slice(colonIdx + 1);
  return user === adminUser && pass === adminPass;
}

function deny(req: NextRequest) {
  const auth = req.headers.get('authorization');
  if (!auth || !auth.startsWith('Basic ')) {
    return new NextResponse('Authentication required', {
      status: 401,
      headers: { 'WWW-Authenticate': 'Basic realm="Admin"', 'Cache-Control': 'no-store' },
    });
  }
  return new NextResponse('Invalid credentials', { status: 401, headers: { 'Cache-Control': 'no-store' } });
}

export function middleware(req: NextRequest) {
  const p = req.nextUrl.pathname;

  if (isPreviewDeployment()) {
    if (p.startsWith('/api')) {
      if (STATE_METHODS.has(req.method)) {
        return new NextResponse('Preview deployment — write requests blocked', { status: 503 });
      }
      if (p.startsWith('/api/cron') || p.startsWith('/api/telegram/setup')) {
        return new NextResponse('Preview deployment — request blocked', { status: 503 });
      }
    }
    if (p.startsWith('/admin') && STATE_METHODS.has(req.method)) {
      return new NextResponse('Preview deployment — write requests blocked', { status: 503 });
    }
  }

  if (
    p.startsWith('/api/booking') ||
    p.startsWith('/api/payment/create') ||
    p.startsWith('/api/payment/webhook') ||
    p.startsWith('/api/telegram/webhook')
  ) {
    return continueRequest(req);
  }

  const authHeader = req.headers.get('authorization') || '';
  const cronSecret = process.env.CRON_SECRET;

  if (p.startsWith('/api/cron')) {
    if (cronSecret && authHeader === `Bearer ${cronSecret}`) {
      if (STATE_METHODS.has(req.method)) {
        const csrfRes = checkCSRF(req, false);
        if (csrfRes) return csrfRes;
      }
      return NextResponse.next();
    }
    if (isAdminAuthorized(req)) {
      if (STATE_METHODS.has(req.method)) {
        const auth = req.headers.get('authorization') || '';
        const isBasic = auth.startsWith('Basic ');
        const csrfRes = checkCSRF(req, isBasic);
        if (csrfRes) return csrfRes;
      }
      return NextResponse.next();
    }
    return deny(req);
  }

  const needsAuth =
    p.startsWith('/admin') ||
    p.startsWith('/api/content') ||
    p.startsWith('/api/admin') ||
    p.startsWith('/api/ai') ||
    p.startsWith('/api/telegram/setup') ||
    p.startsWith('/api/marketing');

  if (needsAuth && !isAdminAuthorized(req)) {
    return deny(req);
  }

  if (needsAuth && STATE_METHODS.has(req.method)) {
    const auth = req.headers.get('authorization') || '';
    const isBasic = auth.startsWith('Basic ');
    const csrfRes = checkCSRF(req, isBasic);
    if (csrfRes) return csrfRes;
  }

  return NextResponse.next();
}

export const config = {
  matcher: [
    '/api/:path*',
    '/admin/:path*',
  ],
};
