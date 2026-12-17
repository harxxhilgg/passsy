import { prisma } from "@/lib/prisma";

export type ActivityLogAction = "added" | "updated" | "deleted";

export interface ActivityLogDto {
  id: string;
  recordId: string;
  site: string;
  action: ActivityLogAction;
  passwordLength: number;
  timestamp: string;
}

export function isValidActivityAction(
  value: unknown
): value is ActivityLogAction {
  return value === "added" || value === "updated" || value === "deleted";
}

export function toActivityLogDto(row: {
  id: string;
  recordId: string | null;
  site: string;
  action: string;
  passwordLength: number;
  createdAt: Date;
}): ActivityLogDto {
  return {
    id: row.id,
    recordId: row.recordId ?? "",
    site: row.site,
    action: isValidActivityAction(row.action) ? row.action : "added",
    passwordLength: row.passwordLength,
    timestamp: row.createdAt.toISOString(),
  };
}

export async function logServerActivity(input: {
  userId: string;
  recordId?: string | null;
  site: string;
  action: ActivityLogAction;
  passwordLength?: number;
}) {
  try {
    await prisma.activityLog.create({
      data: {
        userId: input.userId,
        recordId: input.recordId ?? null,
        site: input.site.trim(),
        action: input.action,
        passwordLength: input.passwordLength ?? 0,
      },
    });
  } catch (err) {
    console.error("Failed to write ActivityLog:", err);
  }
}
