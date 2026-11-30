import { formatPrice } from "~/lib/utils";

// ─── Refund Decision ───
// The email a Student gets when an Admin approves or declines their Refund
// Request. There is no mail transport wired up yet, so callers log it.

export type RefundDecisionOutcome = "approved" | "declined";

export type RefundDecisionEmailInput = {
  outcome: RefundDecisionOutcome;
  studentName: string;
  studentEmail: string;
  courseTitle: string;
  /** In cents. */
  refundableAmount: number;
  /** The last calendar day of the Refund Window, as `YYYY-MM-DD`. */
  lastDayInWindow: string;
  /** The calendar day the decision was made, as `YYYY-MM-DD`. */
  decidedOn: string;
};

export type Email = { to: string; subject: string; body: string };

/** `2026-03-15` → `March 15, 2026`, without any time-zone shift. */
export function formatCalendarDay(day: string): string {
  const [year, month, date] = day.split("-").map(Number);
  return new Date(Date.UTC(year, month - 1, date)).toLocaleDateString("en-US", {
    year: "numeric",
    month: "long",
    day: "numeric",
    timeZone: "UTC",
  });
}

export function buildRefundDecisionEmail(
  input: RefundDecisionEmailInput
): Email {
  const lines =
    input.outcome === "approved" ? approvedLines(input) : declinedLines(input);

  return {
    to: input.studentEmail,
    subject:
      input.outcome === "approved"
        ? `Your refund is approved — ${input.courseTitle}`
        : `Your refund request was declined — ${input.courseTitle}`,
    body: [
      `Hi ${input.studentName},`,
      "",
      ...lines,
      "",
      "— The Cadence team",
    ].join("\n"),
  };
}

function approvedLines(input: RefundDecisionEmailInput): string[] {
  return [
    `Your refund request for "${input.courseTitle}" has been approved.`,
    `We are refunding ${formatPrice(input.refundableAmount)}, the amount you paid.`,
    "",
    "Your access to the course has now ended.",
  ];
}

function declinedLines(input: RefundDecisionEmailInput): string[] {
  const lastDay = formatCalendarDay(input.lastDayInWindow);
  const windowStillOpen = input.decidedOn <= input.lastDayInWindow;

  return [
    `We have reviewed your refund request for "${input.courseTitle}" and declined it. No money will be returned, and you keep your access to the course.`,
    "",
    windowStillOpen
      ? `You may raise a new refund request while your refund window is still open. The last day to do so is ${lastDay}.`
      : `Your refund window closed on ${lastDay}, so a new refund request cannot be raised for this purchase.`,
  ];
}
