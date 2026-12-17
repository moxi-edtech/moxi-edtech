import { NextResponse } from "next/server";

// Browsers retain the original URL fragment across redirects without a fragment.
// The recovery credential never reaches this route or its request logs.
export function GET() {
  const response = NextResponse.redirect("https://app.klasse.ao/reset-password", 307);
  response.headers.set("Cache-Control", "private, no-store");
  response.headers.set("Referrer-Policy", "no-referrer");
  return response;
}
