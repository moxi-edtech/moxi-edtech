import { NextResponse, type NextRequest } from 'next/server'
import { canonicalUrl } from './app/lib/canonical-host'

// Não usar redirects() do next.config para isto: o vinext descarta a query string
// quando o destino é outra origem, e com ela o gclid/UTM dos anúncios.
export function middleware(request: NextRequest) {
  const target = canonicalUrl(request.url, request.headers.get('host'))
  return target ? NextResponse.redirect(target, 308) : NextResponse.next()
}

export const config = {
  matcher: [{ source: '/:path*', has: [{ type: 'host', value: 'www.klasse.ao' }] }],
}
