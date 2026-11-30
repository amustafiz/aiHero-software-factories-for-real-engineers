import { and, asc, eq } from "drizzle-orm";
import { db } from "~/db";
import {
  courses,
  purchases,
  refunds,
  users,
  RefundStatus,
  UserRole,
} from "~/db/schema";
import { getRefundableAmount } from "~/lib/refund-eligibility.server";

// ─── Resolving Refund Requests ───
// Only an Admin moves a Refund Request out of Requested. Approving always
// records the full Refundable Amount; declining refunds nothing.

export type RefundDecision = "approve" | "decline";

export type ResolveRefundFailure = "not_admin" | "not_found" | "not_requested";

export type ResolveRefundResult =
  | { ok: true; refund: typeof refunds.$inferSelect }
  | { ok: false; reason: ResolveRefundFailure };

export type OpenRefundRequest = {
  id: number;
  studentName: string;
  studentEmail: string;
  courseTitle: string;
  refundableAmount: number;
  reason: string;
  requestedAt: string;
};

/** Every Refund Request still Requested, oldest first. */
export function listOpenRefundRequests(): OpenRefundRequest[] {
  return db
    .select({
      id: refunds.id,
      studentName: users.name,
      studentEmail: users.email,
      courseTitle: courses.title,
      amountPaid: purchases.amountPaid,
      reason: refunds.reason,
      requestedAt: refunds.requestedAt,
    })
    .from(refunds)
    .innerJoin(purchases, eq(refunds.purchaseId, purchases.id))
    .innerJoin(users, eq(purchases.userId, users.id))
    .innerJoin(courses, eq(purchases.courseId, courses.id))
    .where(eq(refunds.status, RefundStatus.Requested))
    .orderBy(asc(refunds.requestedAt))
    .all()
    .map(({ amountPaid, ...row }) => ({
      ...row,
      refundableAmount: getRefundableAmount({ amountPaid }),
    }));
}

export function isAdmin(userId: number): boolean {
  const user = db
    .select({ role: users.role })
    .from(users)
    .where(eq(users.id, userId))
    .get();

  return user?.role === UserRole.Admin;
}

export function resolveRefundRequest(input: {
  refundId: number;
  decision: RefundDecision;
  resolvedByUserId: number;
  now?: Date;
}): ResolveRefundResult {
  if (!isAdmin(input.resolvedByUserId)) {
    return { ok: false, reason: "not_admin" };
  }

  const existing = db
    .select({ refund: refunds, amountPaid: purchases.amountPaid })
    .from(refunds)
    .innerJoin(purchases, eq(refunds.purchaseId, purchases.id))
    .where(eq(refunds.id, input.refundId))
    .get();

  if (!existing) return { ok: false, reason: "not_found" };

  const approved = input.decision === "approve";

  // The status guard in the WHERE keeps two Admins from resolving the same
  // request at once: whoever is second updates nothing.
  const updated = db
    .update(refunds)
    .set({
      status: approved ? RefundStatus.Approved : RefundStatus.Declined,
      amountRefunded: approved
        ? getRefundableAmount({ amountPaid: existing.amountPaid })
        : null,
      resolvedAt: (input.now ?? new Date()).toISOString(),
      resolvedByUserId: input.resolvedByUserId,
    })
    .where(
      and(
        eq(refunds.id, input.refundId),
        eq(refunds.status, RefundStatus.Requested)
      )
    )
    .returning()
    .get();

  if (!updated) return { ok: false, reason: "not_requested" };

  return { ok: true, refund: updated };
}
