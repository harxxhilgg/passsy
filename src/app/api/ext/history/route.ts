import { NextResponse } from "next/server";
import { cookies } from "next/headers";

import { isValidActivityAction, toActivityLogDto } from "@/lib/activity-log";
import { prisma } from "@/lib/prisma";
import { createClient } from "@/utils/supabase/server";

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

    const rows = await prisma.activityLog.findMany({
      where: { userId: user.id },
      orderBy: { createdAt: "desc" },
      take: 100,
    });

    return NextResponse.json({
      activities: rows.map(toActivityLogDto),
    });
  } catch (err) {
    console.error("GET /api/ext/history error:", err);
    return NextResponse.json(
      { error: "Failed to fetch activity history." },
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
      id?: string;
      recordId?: string;
      site?: string;
      action?: string;
      passwordLength?: number;
      timestamp?: string;
    };

    const site = body.site?.trim() ?? "";
    if (!site || !isValidActivityAction(body.action)) {
      return NextResponse.json(
        {
          error:
            "Valid site and action (added, updated, deleted) are required.",
        },
        { status: 400 }
      );
    }

    const createdAt =
      body.timestamp && !Number.isNaN(Date.parse(body.timestamp))
        ? new Date(body.timestamp)
        : undefined;

    const created = await prisma.activityLog.create({
      data: {
        ...(body.id?.trim() ? { id: body.id.trim() } : {}),
        userId: user.id,
        recordId: body.recordId?.trim() || null,
        site,
        action: body.action,
        passwordLength:
          typeof body.passwordLength === "number" && body.passwordLength >= 0
            ? body.passwordLength
            : 0,
        ...(createdAt ? { createdAt } : {}),
      },
    });

    return NextResponse.json(
      { activity: toActivityLogDto(created) },
      { status: 201 }
    );
  } catch (err) {
    console.error("POST /api/ext/history error:", err);
    return NextResponse.json(
      { error: "Failed to create activity log." },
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
    const clearAll = url.searchParams.get("all") === "true";

    if (clearAll) {
      await prisma.activityLog.deleteMany({
        where: { userId: user.id },
      });
      return NextResponse.json({ success: true });
    }

    let id = url.searchParams.get("id")?.trim() ?? "";
    if (!id) {
      const body = (await request.json().catch(() => ({}))) as { id?: string };
      id = body.id?.trim() ?? "";
    }

    if (!id) {
      return NextResponse.json(
        { error: "Activity id is required." },
        { status: 400 }
      );
    }

    const existing = await prisma.activityLog.findFirst({
      where: { id, userId: user.id },
    });

    if (!existing) {
      return NextResponse.json(
        { error: "Activity not found." },
        { status: 404 }
      );
    }

    await prisma.activityLog.delete({ where: { id: existing.id } });

    return NextResponse.json({ success: true, id: existing.id });
  } catch (err) {
    console.error("DELETE /api/ext/history error:", err);
    return NextResponse.json(
      { error: "Failed to delete activity." },
      { status: 500 }
    );
  }
}
