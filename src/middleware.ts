import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';

const STATE_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

function csrfDeny(): NextResponse {
  return new NextResponse('CSRF validation failed', { status: 403 });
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
      headers: { 'WWW-Authenticate': 'Basic realm="Admin"' },
    });
  }
  return new NextResponse('Invalid credentials', { status: 401 });
}

export function middleware(req: NextRequest) {
  const p = req.nextUrl.pathname;

  if (
    p.startsWith('/api/booking') ||
    p.startsWith('/api/payment/create') ||
    p.startsWith('/api/payment/webhook') ||
    p.startsWith('/api/telegram/webhook')
  ) {
    return NextResponse.next();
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
    '/admin/:path*',
    '/api/content/:path*',
    '/api/ai/:path*',
    '/api/telegram/setup/:path*',
    '/api/telegram/setup-channel/:path*',
    '/api/marketing/:path*',
    '/api/cron/:path*',
  ],
};
