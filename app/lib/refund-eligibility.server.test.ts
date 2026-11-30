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
  checkRefundEligibility,
  getRefundableAmount,
  getRefundEligibility,
  isWithinRefundWindow,
  lastDayOfRefundWindow,
  REFUND_WATCH_LIMIT_SECONDS,
  type RefundEligibilityFacts,
} from "./refund-eligibility.server";

// Local times, so calendar-day maths matches the server's own clock.
const purchasedAt = new Date(2026, 2, 1, 23, 0).toISOString(); // 1 Mar, 23:00

function facts(overrides: Partial<RefundEligibilityFacts> = {}) {
  return {
    purchasedAt,
    hasOpenRequest: false,
    isClaimedSeat: false,
    secondsWatched: 0,
    completedLessons: 0,
    totalLessons: 10,
    ...overrides,
  };
}

describe("Refund Window", () => {
  it("ends fourteen calendar days after the purchase day", () => {
    expect(lastDayOfRefundWindow(purchasedAt)).toBe("2026-03-15");
  });

  it("includes the whole of the last day, even for a late-night purchase", () => {
    expect(
      isWithinRefundWindow(purchasedAt, new Date(2026, 2, 15, 23, 59))
    ).toBe(true);
  });

  it("is closed the day after the last day", () => {
    expect(isWithinRefundWindow(purchasedAt, new Date(2026, 2, 16, 0, 1))).toBe(
      false
    );
  });

  it("is open on the purchase day itself", () => {
    expect(
      isWithinRefundWindow(purchasedAt, new Date(2026, 2, 1, 23, 30))
    ).toBe(true);
  });
});

describe("checkRefundEligibility", () => {
  const now = new Date(2026, 2, 5, 12, 0);

  it("is eligible inside the window with little watched or completed", () => {
    expect(checkRefundEligibility(facts(), now)).toEqual({
      eligible: true,
      lastDayInWindow: "2026-03-15",
    });
  });

  it("refuses while a Refund Request is already open", () => {
    expect(
      checkRefundEligibility(facts({ hasOpenRequest: true }), now)
    ).toEqual({ eligible: false, reason: "open_request" });
  });

  it("refuses a claimed team seat", () => {
    expect(checkRefundEligibility(facts({ isClaimedSeat: true }), now)).toEqual(
      {
        eligible: false,
        reason: "claimed_seat",
      }
    );
  });

  it("refuses once the window has closed", () => {
    expect(checkRefundEligibility(facts(), new Date(2026, 2, 16))).toEqual({
      eligible: false,
      reason: "window_closed",
    });
  });

  it("refuses at the watch-time limit", () => {
    expect(
      checkRefundEligibility(
        facts({ secondsWatched: REFUND_WATCH_LIMIT_SECONDS }),
        now
      )
    ).toEqual({ eligible: false, reason: "watched_too_much" });
  });

  it("refuses once half the lessons are completed", () => {
    expect(
      checkRefundEligibility(
        facts({ completedLessons: 5, totalLessons: 10 }),
        now
      )
    ).toEqual({ eligible: false, reason: "completed_too_much" });
  });

  it("allows just under half the lessons completed", () => {
    expect(
      checkRefundEligibility(
        facts({ completedLessons: 4, totalLessons: 10 }),
        now
      ).eligible
    ).toBe(true);
  });

  it("ignores completion for a course with no lessons", () => {
    expect(
      checkRefundEligibility(
        facts({ completedLessons: 0, totalLessons: 0 }),
        now
      ).eligible
    ).toBe(true);
  });
});

describe("getRefundEligibility", () => {
  const now = new Date(2026, 2, 5, 12, 0);
  let base: ReturnType<typeof seedBaseData>;
  let lessonIds: number[];
  let purchase: typeof schema.purchases.$inferSelect;

  beforeEach(() => {
    testDb = createTestDb();
    base = seedBaseData(testDb);

    const mod = testDb
      .insert(schema.modules)
      .values({ courseId: base.course.id, title: "Module", position: 1 })
      .returning()
      .get();

    lessonIds = [1, 2, 3, 4].map(
      (position) =>
        testDb
          .insert(schema.lessons)
          .values({ moduleId: mod.id, title: `Lesson ${position}`, position })
          .returning()
          .get().id
    );

    purchase = testDb
      .insert(schema.purchases)
      .values({
        userId: base.user.id,
        courseId: base.course.id,
        amountPaid: 5000,
        createdAt: purchasedAt,
      })
      .returning()
      .get();
  });

  it("is eligible for a fresh purchase", () => {
    expect(getRefundEligibility(purchase, now)).toEqual({
      eligible: true,
      lastDayInWindow: "2026-03-15",
    });
  });

  it("sees an open Refund Request", () => {
    testDb
      .insert(schema.refunds)
      .values({ purchaseId: purchase.id, reason: "Not what I expected" })
      .run();

    expect(getRefundEligibility(purchase, now)).toEqual({
      eligible: false,
      reason: "open_request",
    });
  });

  it("allows a new request after a Declined one", () => {
    testDb
      .insert(schema.refunds)
      .values({
        purchaseId: purchase.id,
        reason: "Not what I expected",
        status: schema.RefundStatus.Declined,
      })
      .run();

    expect(getRefundEligibility(purchase, now).eligible).toBe(true);
  });

  it("sees a claimed team seat", () => {
    const team = testDb.insert(schema.teams).values({}).returning().get();

    testDb
      .insert(schema.coupons)
      .values({
        teamId: team.id,
        courseId: base.course.id,
        code: "SEAT-1",
        purchaseId: purchase.id,
        redeemedByUserId: base.user.id,
        redeemedAt: now.toISOString(),
      })
      .run();

    expect(getRefundEligibility(purchase, now)).toEqual({
      eligible: false,
      reason: "claimed_seat",
    });
  });

  it("adds up the furthest point watched in each lesson", () => {
    const watch = (lessonId: number, positionSeconds: number) =>
      testDb
        .insert(schema.videoWatchEvents)
        .values({
          userId: base.user.id,
          lessonId,
          eventType: "progress",
          positionSeconds,
        })
        .run();

    // An hour in one lesson (seen twice), an hour in another: two hours total.
    watch(lessonIds[0], 1800);
    watch(lessonIds[0], 3600);
    watch(lessonIds[1], 3600);

    expect(getRefundEligibility(purchase, now)).toEqual({
      eligible: false,
      reason: "watched_too_much",
    });
  });

  it("counts completed lessons in this course", () => {
    for (const lessonId of lessonIds.slice(0, 2)) {
      testDb
        .insert(schema.lessonProgress)
        .values({
          userId: base.user.id,
          lessonId,
          status: schema.LessonProgressStatus.Completed,
        })
        .run();
    }

    expect(getRefundEligibility(purchase, now)).toEqual({
      eligible: false,
      reason: "completed_too_much",
    });
  });
});

describe("getRefundableAmount", () => {
  it("is what the Student paid, not the course's list price", () => {
    testDb = createTestDb();
    const base = seedBaseData(testDb);
    const listPrice = 5000;

    testDb
      .update(schema.courses)
      .set({ price: listPrice })
      .where(eq(schema.courses.id, base.course.id))
      .run();

    // Paid below list price (say, with a coupon) from a country with no
    // purchasing-power discount.
    const purchase = testDb
      .insert(schema.purchases)
      .values({
        userId: base.user.id,
        courseId: base.course.id,
        amountPaid: 3000,
        country: "US",
      })
      .returning()
      .get();

    expect(getRefundableAmount(purchase)).toBe(3000);
  });
});
