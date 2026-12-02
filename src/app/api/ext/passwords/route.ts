import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { prisma } from "@/lib/prisma";
import { decryptText, encryptText } from "@/lib/crypto";
import { createClient } from "@/utils/supabase/server";
import type { SavedRecordData } from "@/app/actions/passwords";

interface SensitivePayload {
  email: string;
  username?: string;
  password: string;
}

async function getAuthenticatedUser() {
  const cookieStore = await cookies();
  const supabase = createClient(cookieStore);
  const {
    data: { user },
    error,
  } = await supabase.auth.getUser();

  if (error || !user) {
    return null;
  }
  return user;
}

export async function GET() {
  try {
    const user = await getAuthenticatedUser();
    if (!user) {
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

export async function POST(request: Request) {
  try {
    const user = await getAuthenticatedUser();
    if (!user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const body = (await request.json()) as {
      site?: string;
      email?: string;
      username?: string;
      password?: string;
    };

    const site = body.site?.trim() ?? "";
    const email = body.email?.trim() ?? "";
    const username = body.username?.trim() ?? "";
    const password = body.password ?? "";

    if (!site || !password || (!email && !username)) {
      return NextResponse.json(
        { error: "Site, identifier, and password are required." },
        { status: 400 }
      );
    }

    const payload: SensitivePayload = {
      email,
      username,
      password,
    };

    const { ciphertext, iv, tag } = encryptText(JSON.stringify(payload));

    const record = await prisma.passwordRecord.create({
      data: {
        userId: user.id,
        site,
        ciphertext,
        iv,
        tag,
        isPinned: false,
      },
    });

    return NextResponse.json(
      {
        record: {
          id: record.id,
          site: record.site,
          email: payload.email,
          username: payload.username || undefined,
          password: payload.password,
          isPinned: false,
          createdAt: record.createdAt.toISOString(),
          updatedAt: record.updatedAt.toISOString(),
        } satisfies SavedRecordData,
      },
      { status: 201 }
    );
  } catch (err) {
    console.error("POST /api/ext/passwords error:", err);
    return NextResponse.json(
      { error: "Failed to save password." },
      { status: 500 }
    );
  }
}

export async function PATCH(request: Request) {
  try {
    const user = await getAuthenticatedUser();
    if (!user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const body = (await request.json()) as {
      id?: string;
      site?: string;
      email?: string;
      username?: string;
      password?: string;
    };

    const id = body.id?.trim() ?? "";
    const password = body.password ?? "";

    if (!id || !password) {
      return NextResponse.json(
        { error: "Record id and password are required." },
        { status: 400 }
      );
    }

    const existing = await prisma.passwordRecord.findFirst({
      where: { id, userId: user.id },
    });

    if (!existing) {
      return NextResponse.json({ error: "Record not found." }, { status: 404 });
    }

    const prevPayload: SensitivePayload = JSON.parse(
      decryptText({
        ciphertext: existing.ciphertext,
        iv: existing.iv,
        tag: existing.tag,
      })
    );

    const site = body.site?.trim() || existing.site;
    const payload: SensitivePayload = {
      email: body.email?.trim() ?? prevPayload.email,
      username: body.username?.trim() ?? prevPayload.username ?? "",
      password,
    };

    const { ciphertext, iv, tag } = encryptText(JSON.stringify(payload));

    const updated = await prisma.passwordRecord.update({
      where: { id: existing.id },
      data: {
        site,
        ciphertext,
        iv,
        tag,
      },
    });

    return NextResponse.json({
      record: {
        id: updated.id,
        site: updated.site,
        email: payload.email,
        username: payload.username || undefined,
        password: payload.password,
        isPinned: updated.isPinned ?? false,
        createdAt: updated.createdAt.toISOString(),
        updatedAt: updated.updatedAt.toISOString(),
      } satisfies SavedRecordData,
    });
  } catch (err) {
    console.error("PATCH /api/ext/passwords error:", err);
    return NextResponse.json(
      { error: "Failed to update password." },
      { status: 500 }
    );
  }
}
