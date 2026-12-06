import { NextResponse, type NextRequest } from 'next/server';
export function middleware(req: NextRequest) {
  if (!req.cookies.get('session')) return NextResponse.redirect(new URL('/spike?login=1', req.url), 307);
  return NextResponse.next();
}
export const config = { matcher: ['/company/:path*'] };
