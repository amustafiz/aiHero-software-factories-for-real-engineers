import { describe, it, expect, vi, beforeEach } from "vitest";
import { createTestDb, seedBaseData } from "~/test/setup";
import * as schema from "~/db/schema";
import { eq } from "drizzle-orm";

let testDb: ReturnType<typeof createTestDb>;

vi.mock("~/db", () => ({
  get db() {
    return testDb;
  },
}));

import {
  listOpenRefundRequests,
  resolveRefundRequest,
} from "./refund-requests.server";
import { getRefundEligibility } from "./refund-eligibility.server";

const now = new Date(2026, 2, 5, 12, 0);
const purchasedAt = new Date(2026, 2, 1, 10, 0).toISOString();

describe("Refund Requests", () => {
  let base: ReturnType<typeof seedBaseData>;
  let admin: typeof schema.users.$inferSelect;
  let purchase: typeof schema.purchases.$inferSelect;
  let refund: typeof schema.refunds.$inferSelect;

  beforeEach(() => {
    testDb = createTestDb();
    base = seedBaseData(testDb);

    admin = testDb
      .insert(schema.users)
      .values({
        name: "Test Admin",
        email: "admin@example.com",
        role: schema.UserRole.Admin,
      })
      .returning()
      .get();

    purchase = testDb
      .insert(schema.purchases)
      .values({
        userId: base.user.id,
        courseId: base.course.id,
        amountPaid: 3000,
        createdAt: purchasedAt,
      })
      .returning()
      .get();

    refund = testDb
      .insert(schema.refunds)
      .values({ purchaseId: purchase.id, reason: "Not what I expected" })
      .returning()
      .get();
  });

  function getRefund() {
    return testDb
      .select()
      .from(schema.refunds)
      .where(eq(schema.refunds.id, refund.id))
      .get()!;
  }

  describe("listOpenRefundRequests", () => {
    it("lists Requested refunds with Student, course and Refundable Amount", () => {
      expect(listOpenRefundRequests()).toEqual([
        {
          id: refund.id,
          studentName: "Test User",
          studentEmail: "test@example.com",
          courseTitle: "Test Course",
          refundableAmount: 3000,
          reason: "Not what I expected",
          requestedAt: refund.requestedAt,
        },
      ]);
    });

    it("leaves out Refund Requests that are already resolved", () => {
      resolveRefundRequest({
        refundId: refund.id,
        decision: "decline",
        resolvedByUserId: admin.id,
        now,
      });

      expect(listOpenRefundRequests()).toEqual([]);
    });
  });

  describe("resolveRefundRequest", () => {
    it("returns an approved Refund Decision for the Student", () => {
      const result = resolveRefundRequest({
        refundId: refund.id,
        decision: "approve",
        resolvedByUserId: admin.id,
        now,
      });

      if (!result.ok) throw new Error("expected approval to succeed");
      expect(result.decisionEmail.to).toBe("test@example.com");
      expect(result.decisionEmail.subject).toContain("approved");
      expect(result.decisionEmail.body).toContain("$30.00");
      expect(result.decisionEmail.body).toContain(
        "access to the course has now ended"
      );
    });

    it("returns a declined Refund Decision with the last day of the Refund Window", () => {
      const result = resolveRefundRequest({
        refundId: refund.id,
        decision: "decline",
        resolvedByUserId: admin.id,
        now,
      });

      if (!result.ok) throw new Error("expected decline to succeed");
      expect(result.decisionEmail.to).toBe("test@example.com");
      expect(result.decisionEmail.subject).toContain("declined");
      expect(result.decisionEmail.body).toContain(
        "The last day to do so is March 15, 2026."
      );
    });

    it("approves with the full Refundable Amount", () => {
      const result = resolveRefundRequest({
        refundId: refund.id,
        decision: "approve",
        resolvedByUserId: admin.id,
        now,
      });

      expect(result.ok).toBe(true);
      expect(getRefund()).toMatchObject({
        status: schema.RefundStatus.Approved,
        amountRefunded: 3000,
        resolvedAt: now.toISOString(),
        resolvedByUserId: admin.id,
      });
    });

    it("declines without refunding anything", () => {
      const result = resolveRefundRequest({
        refundId: refund.id,
        decision: "decline",
        resolvedByUserId: admin.id,
        now,
      });

      expect(result.ok).toBe(true);
      expect(getRefund()).toMatchObject({
        status: schema.RefundStatus.Declined,
        amountRefunded: null,
        resolvedAt: now.toISOString(),
        resolvedByUserId: admin.id,
      });
    });

    it("refuses to resolve a Refund Request twice", () => {
      resolveRefundRequest({
        refundId: refund.id,
        decision: "decline",
        resolvedByUserId: admin.id,
        now,
      });

      const result = resolveRefundRequest({
        refundId: refund.id,
        decision: "approve",
        resolvedByUserId: admin.id,
        now,
      });

      expect(result).toEqual({ ok: false, reason: "not_requested" });
      expect(getRefund()).toMatchObject({
        status: schema.RefundStatus.Declined,
        amountRefunded: null,
      });
    });

    it("refuses the course's own Instructor", () => {
      const result = resolveRefundRequest({
        refundId: refund.id,
        decision: "approve",
        resolvedByUserId: base.instructor.id,
        now,
      });

      expect(result).toEqual({ ok: false, reason: "not_admin" });
      expect(getRefund().status).toBe(schema.RefundStatus.Requested);
    });

    it("refuses a Student", () => {
      const result = resolveRefundRequest({
        refundId: refund.id,
        decision: "decline",
        resolvedByUserId: base.user.id,
        now,
      });

      expect(result).toEqual({ ok: false, reason: "not_admin" });
      expect(getRefund().status).toBe(schema.RefundStatus.Requested);
    });

    it("reports a Refund Request that does not exist", () => {
      expect(
        resolveRefundRequest({
          refundId: refund.id + 100,
          decision: "approve",
          resolvedByUserId: admin.id,
          now,
        })
      ).toEqual({ ok: false, reason: "not_found" });
    });

    it("lets the Student ask again after a decline, inside the same Refund Window", () => {
      resolveRefundRequest({
        refundId: refund.id,
        decision: "decline",
        resolvedByUserId: admin.id,
        now,
      });

      expect(getRefundEligibility(purchase, now)).toEqual({
        eligible: true,
        lastDayInWindow: "2026-03-15",
      });
    });
  });
});
