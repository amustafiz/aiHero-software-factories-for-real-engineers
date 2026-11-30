import { and, eq, inArray, isNotNull, sql } from "drizzle-orm";
import { db } from "~/db";
import {
  coupons,
  lessonProgress,
  lessons,
  modules,
  refunds,
  videoWatchEvents,
  LessonProgressStatus,
  RefundStatus,
} from "~/db/schema";

// ─── Refund Eligibility ───
// The one place that decides whether a Student may raise a Refund Request
// against a purchase. The course page uses it to decide whether to offer the
// form; the refund action uses it to enforce the same rules.

export const REFUND_WINDOW_DAYS = 14;
export const REFUND_WATCH_LIMIT_SECONDS = 2 * 60 * 60;
/** Fraction of the course's lessons completed at which a refund is refused. */
export const REFUND_COMPLETION_LIMIT = 0.5;

export type RefundIneligibleReason =
  | "open_request"
  | "claimed_seat"
  | "window_closed"
  | "watched_too_much"
  | "completed_too_much";

export type RefundEligibility =
  | { eligible: true; lastDayInWindow: string }
  | { eligible: false; reason: RefundIneligibleReason };

export type RefundEligibilityFacts = {
  purchasedAt: string;
  hasOpenRequest: boolean;
  isClaimedSeat: boolean;
  secondsWatched: number;
  completedLessons: number;
  totalLessons: number;
};

/** A local calendar day as `YYYY-MM-DD`, so days compare as strings. */
export function toCalendarDay(when: Date): string {
  const year = when.getFullYear();
  const month = String(when.getMonth() + 1).padStart(2, "0");
  const day = String(when.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

// The window is counted in whole calendar days, not hours: a Student who buys
// at 23:00 still gets the whole of their final day.
export function lastDayOfRefundWindow(purchasedAt: string): string {
  const deadline = new Date(purchasedAt);
  deadline.setDate(deadline.getDate() + REFUND_WINDOW_DAYS);
  return toCalendarDay(deadline);
}

export function isWithinRefundWindow(purchasedAt: string, now: Date): boolean {
  const today = toCalendarDay(now);
  return (
    today >= toCalendarDay(new Date(purchasedAt)) &&
    today <= lastDayOfRefundWindow(purchasedAt)
  );
}

/** Applies the Refund Eligibility rules to facts already gathered. */
export function checkRefundEligibility(
  facts: RefundEligibilityFacts,
  now: Date
): RefundEligibility {
  if (facts.hasOpenRequest) return { eligible: false, reason: "open_request" };
  if (facts.isClaimedSeat) return { eligible: false, reason: "claimed_seat" };

  if (!isWithinRefundWindow(facts.purchasedAt, now)) {
    return { eligible: false, reason: "window_closed" };
  }

  if (facts.secondsWatched >= REFUND_WATCH_LIMIT_SECONDS) {
    return { eligible: false, reason: "watched_too_much" };
  }

  if (
    facts.totalLessons > 0 &&
    facts.completedLessons / facts.totalLessons >= REFUND_COMPLETION_LIMIT
  ) {
    return { eligible: false, reason: "completed_too_much" };
  }

  return {
    eligible: true,
    lastDayInWindow: lastDayOfRefundWindow(facts.purchasedAt),
  };
}

/**
 * The Refundable Amount: what the Student actually paid for the purchase,
 * whatever the course's list price is now or was then.
 */
export function getRefundableAmount(purchase: { amountPaid: number }): number {
  return purchase.amountPaid;
}

/** Gathers the facts for a purchase from the database and checks them. */
export function getRefundEligibility(
  purchase: { id: number; userId: number; courseId: number; createdAt: string },
  now: Date = new Date()
): RefundEligibility {
  const lessonIds = getLessonIdsForCourse(purchase.courseId);

  return checkRefundEligibility(
    {
      purchasedAt: purchase.createdAt,
      hasOpenRequest: hasOpenRefundRequest(purchase.id),
      isClaimedSeat: isClaimedTeamSeat(purchase.id),
      secondsWatched: getSecondsWatched(purchase.userId, lessonIds),
      completedLessons: getCompletedLessonCount(purchase.userId, lessonIds),
      totalLessons: lessonIds.length,
    },
    now
  );
}

function getLessonIdsForCourse(courseId: number): number[] {
  return db
    .select({ id: lessons.id })
    .from(lessons)
    .innerJoin(modules, eq(lessons.moduleId, modules.id))
    .where(eq(modules.courseId, courseId))
    .all()
    .map((row) => row.id);
}

function hasOpenRefundRequest(purchaseId: number): boolean {
  const open = db
    .select({ id: refunds.id })
    .from(refunds)
    .where(
      and(
        eq(refunds.purchaseId, purchaseId),
        eq(refunds.status, RefundStatus.Requested)
      )
    )
    .get();

  return open !== undefined;
}

// A seat that came out of a team licence, and has been claimed, belongs to
// the team — the Student cannot hand it back on their own.
function isClaimedTeamSeat(purchaseId: number): boolean {
  const claimed = db
    .select({ id: coupons.id })
    .from(coupons)
    .where(
      and(eq(coupons.purchaseId, purchaseId), isNotNull(coupons.redeemedAt))
    )
    .get();

  return claimed !== undefined;
}

function getSecondsWatched(userId: number, lessonIds: number[]): number {
  if (lessonIds.length === 0) return 0;

  return db
    .select({
      furthest: sql<number>`max(${videoWatchEvents.positionSeconds})`,
    })
    .from(videoWatchEvents)
    .where(
      and(
        eq(videoWatchEvents.userId, userId),
        inArray(videoWatchEvents.lessonId, lessonIds)
      )
    )
    .groupBy(videoWatchEvents.lessonId)
    .all()
    .reduce((total, row) => total + row.furthest, 0);
}

function getCompletedLessonCount(userId: number, lessonIds: number[]): number {
  if (lessonIds.length === 0) return 0;

  const result = db
    .select({ count: sql<number>`count(*)` })
    .from(lessonProgress)
    .where(
      and(
        eq(lessonProgress.userId, userId),
        eq(lessonProgress.status, LessonProgressStatus.Completed),
        inArray(lessonProgress.lessonId, lessonIds)
      )
    )
    .get();

  return result?.count ?? 0;
}
