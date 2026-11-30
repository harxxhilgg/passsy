import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { createClient } from "@/utils/supabase/server";

export async function GET() {
  const cookieStore = await cookies();
  const supabase = createClient(cookieStore);
  const {
    data: { user },
    error,
  } = await supabase.auth.getUser();

  if (error || !user) {
    return NextResponse.json({ loggedIn: false, user: null });
  }

  return NextResponse.json({
    loggedIn: true,
    user: {
      id: user.id,
      email: user.email ?? null,
      name: user.user_metadata?.full_name ?? user.user_metadata?.name ?? null,
      avatarUrl:
        user.user_metadata?.avatar_url ?? user.user_metadata?.picture ?? null,
    },
  });
}
