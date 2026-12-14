import { NextResponse } from 'next/server'

// Legacy removal could archive and delete academic links without revoking Auth.
// Never fall back to that multi-step operation. Use the scoped lifecycle endpoint.
export async function POST() {
  return NextResponse.json({ok:false,error:'Utilize Suspender acesso na gestão de funcionários.',code:'USE_STAFF_LIFECYCLE'},{status:409,headers:{'Cache-Control':'private, no-store'}})
}
export async function DELETE() { return POST() }
