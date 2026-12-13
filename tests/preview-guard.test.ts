import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { isPreviewDeployment, previewGuard } from '../src/lib/preview-guard';

describe('isPreviewDeployment', () => {
  const originalEnv = process.env;

  beforeEach(() => {
    process.env = { ...originalEnv };
  });

  afterEach(() => {
    process.env = originalEnv;
  });

  it('returns true when VERCEL_ENV is preview', () => {
    process.env.VERCEL_ENV = 'preview';
    expect(isPreviewDeployment()).toBe(true);
  });

  it('returns false when VERCEL_ENV is production', () => {
    process.env.VERCEL_ENV = 'production';
    expect(isPreviewDeployment()).toBe(false);
  });

  it('returns false when VERCEL_ENV is development', () => {
    process.env.VERCEL_ENV = 'development';
    expect(isPreviewDeployment()).toBe(false);
  });

  it('returns false when VERCEL_ENV is not set', () => {
    delete process.env.VERCEL_ENV;
    expect(isPreviewDeployment()).toBe(false);
  });
});

describe('previewGuard', () => {
  const originalEnv = process.env;

  beforeEach(() => {
    process.env = { ...originalEnv };
  });

  afterEach(() => {
    process.env = originalEnv;
  });

  it('returns null when not in preview', () => {
    process.env.VERCEL_ENV = 'production';
    expect(previewGuard()).toBeNull();
  });

  it('returns 503 Response when in preview', () => {
    process.env.VERCEL_ENV = 'preview';
    const response = previewGuard();
    expect(response).not.toBeNull();
    expect(response!.status).toBe(503);
  });

  it('returns descriptive body in preview', async () => {
    process.env.VERCEL_ENV = 'preview';
    const response = previewGuard();
    const body = await response!.text();
    expect(body).toContain('Preview deployment');
  });
});
