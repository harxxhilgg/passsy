import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { logServerActivity } from "@/lib/activity-log";
import { prisma } from "@/lib/prisma";
import { decryptText, encryptText } from "@/lib/crypto";
import { createClient } from "@/utils/supabase/server";
import type { SavedRecordData } from "@/app/actions/passwords";

interface SensitivePayload {
  email: string;
  username?: string;
  password: string;
}

async function getAuthenticatedUser(request?: Request) {
  const cookieStore = await cookies();
  const supabase = createClient(cookieStore);

  const authHeader = request?.headers.get("authorization");
  const token = authHeader?.startsWith("Bearer ")
    ? authHeader.slice(7)
    : undefined;

  const {
    data: { user },
    error,
  } = token
    ? await supabase.auth.getUser(token)
    : await supabase.auth.getUser();

  if (error || !user) {
    return null;
  }
  return user;
}

export async function GET(request: Request) {
  try {
    const user = await getAuthenticatedUser(request);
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
    const user = await getAuthenticatedUser(request);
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

    await logServerActivity({
      userId: user.id,
      recordId: record.id,
      site: record.site,
      action: "added",
      passwordLength: payload.password.length,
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
    const user = await getAuthenticatedUser(request);
    if (!user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const body = (await request.json()) as {
      id?: string;
      site?: string;
      email?: string;
      username?: string;
      password?: string;
      isPinned?: boolean;
    };

    const id = body.id?.trim() ?? "";

    if (!id) {
      return NextResponse.json(
        { error: "Record id is required." },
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

    const password = body.password ?? prevPayload.password;
    if (!password) {
      return NextResponse.json(
        { error: "Password is required." },
        { status: 400 }
      );
    }

    const site = body.site?.trim() || existing.site;
    const isPinned =
      typeof body.isPinned === "boolean" ? body.isPinned : existing.isPinned;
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
        isPinned,
      },
    });

    if (
      body.site !== undefined ||
      body.email !== undefined ||
      body.username !== undefined ||
      body.password !== undefined
    ) {
      await logServerActivity({
        userId: user.id,
        recordId: updated.id,
        site: updated.site,
        action: "updated",
        passwordLength: payload.password.length,
      });
    }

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

export async function DELETE(request: Request) {
  try {
    const user = await getAuthenticatedUser(request);
    if (!user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const url = new URL(request.url);
    let id = url.searchParams.get("id")?.trim() ?? "";
    if (!id) {
      const body = (await request.json().catch(() => ({}))) as { id?: string };
      id = body.id?.trim() ?? "";
    }

    if (!id) {
      return NextResponse.json(
        { error: "Record id is required." },
        { status: 400 }
      );
    }

    const existing = await prisma.passwordRecord.findFirst({
      where: { id, userId: user.id },
    });

    if (!existing) {
      return NextResponse.json({ error: "Record not found." }, { status: 404 });
    }

    await prisma.passwordRecord.delete({ where: { id: existing.id } });

    let passwordLength = 0;
    try {
      const prevPayload: SensitivePayload = JSON.parse(
        decryptText({
          ciphertext: existing.ciphertext,
          iv: existing.iv,
          tag: existing.tag,
        })
      );
      passwordLength = prevPayload.password?.length ?? 0;
    } catch {
      // Ignore decrypt failure when logging deletion
    }

    await logServerActivity({
      userId: user.id,
      recordId: existing.id,
      site: existing.site,
      action: "deleted",
      passwordLength,
    });

    return NextResponse.json({ success: true, id: existing.id });
  } catch (err) {
    console.error("DELETE /api/ext/passwords error:", err);
    return NextResponse.json(
      { error: "Failed to delete password." },
      { status: 500 }
    );
  }
}
