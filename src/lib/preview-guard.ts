export function isPreviewDeployment(): boolean {
  return process.env.VERCEL_ENV === 'preview';
}

export function previewGuard(): Response | null {
  if (isPreviewDeployment()) {
    return new Response('Preview deployment — request blocked', { status: 503 });
  }
  return null;
}
