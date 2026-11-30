import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { prisma } from "@/lib/prisma";
import { decryptText } from "@/lib/crypto";
import { createClient } from "@/utils/supabase/server";
import type { SavedRecordData } from "@/app/actions/passwords";

interface SensitivePayload {
  email: string;
  username?: string;
  password: string;
}

export async function GET() {
  try {
    const cookieStore = await cookies();
    const supabase = createClient(cookieStore);
    const {
      data: { user },
      error,
    } = await supabase.auth.getUser();

    if (error || !user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const dbRecords = await prisma.passwordRecord.findMany({
      where: { userId: user.id },
      orderBy: [{ isPinned: "desc" }, { createdAt: "desc" }],
    });

    const records: SavedRecordData[] = [];

    for (const record of dbRecords) {
      try {
        const rawJson = decryptText({
          ciphertext: record.ciphertext,
          iv: record.iv,
          tag: record.tag,
        });
        const payload: SensitivePayload = JSON.parse(rawJson);

        records.push({
          id: record.id,
          site: record.site,
          email: payload.email,
          username: payload.username || undefined,
          password: payload.password,
          isPinned: record.isPinned ?? false,
          createdAt: record.createdAt.toISOString(),
          updatedAt: record.updatedAt.toISOString(),
        });
      } catch (err) {
        console.error(`Failed to decrypt record ${record.id}:`, err);
      }
    }

    return NextResponse.json({ records });
  } catch (err) {
    console.error("GET /api/ext/passwords error:", err);
    return NextResponse.json(
      { error: "Failed to fetch passwords." },
      { status: 500 }
    );
  }
}
