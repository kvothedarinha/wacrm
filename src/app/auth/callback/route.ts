import { NextResponse, type NextRequest } from "next/server";

import { createClient } from "@/lib/supabase/server";

// Supabase auth links (password recovery, email confirmation, magic
// link) redirect the browser here with a `code` query param. This
// route exchanges it server-side for a session (writing the auth
// cookies via the server client) and forwards the user on to `next`
// — the recovery flow points `next` at `/reset-password`.
export async function GET(request: NextRequest) {
  const { searchParams, origin } = new URL(request.url);
  const code = searchParams.get("code");
  const next = searchParams.get("next") ?? "/dashboard";

  if (code) {
    const supabase = await createClient();
    const { error } = await supabase.auth.exchangeCodeForSession(code);
    if (!error) {
      return NextResponse.redirect(`${origin}${next}`);
    }
  }

  // No code, or the exchange failed (expired/already-used link) —
  // send the user back to login rather than to a broken `next` page.
  return NextResponse.redirect(`${origin}/login`);
}
