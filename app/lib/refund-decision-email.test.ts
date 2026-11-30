import { describe, it, expect } from "vitest";
import {
  buildRefundDecisionEmail,
  formatCalendarDay,
  type RefundDecisionEmailInput,
} from "./refund-decision-email";

const base: RefundDecisionEmailInput = {
  outcome: "approved",
  studentName: "Ada",
  studentEmail: "ada@example.com",
  courseTitle: "Intro to Testing",
  refundableAmount: 3000,
  lastDayInWindow: "2026-03-15",
  decidedOn: "2026-03-05",
};

const AVOIDED_WORDS = [
  /reversal/i,
  /chargeback/i,
  /pending/i,
  /cancel/i,
  /rejected/i,
  /partial refund/i,
  /list price/i,
  /refund amount/i,
];

function expectGlossaryTermsOnly(email: { subject: string; body: string }) {
  for (const word of AVOIDED_WORDS) {
    expect(email.subject).not.toMatch(word);
    expect(email.body).not.toMatch(word);
  }
}

describe("formatCalendarDay", () => {
  it("formats a calendar day without shifting it", () => {
    expect(formatCalendarDay("2026-03-15")).toBe("March 15, 2026");
    expect(formatCalendarDay("2026-01-01")).toBe("January 1, 2026");
  });
});

describe("buildRefundDecisionEmail", () => {
  describe("approved", () => {
    const email = buildRefundDecisionEmail(base);

    it("goes to the Student", () => {
      expect(email.to).toBe("ada@example.com");
      expect(email.body).toContain("Hi Ada,");
    });

    it("says the Refund is approved", () => {
      expect(email.subject).toBe("Your refund is approved — Intro to Testing");
      expect(email.body).toContain(
        'Your refund request for "Intro to Testing" has been approved.'
      );
    });

    it("gives the Refundable Amount", () => {
      expect(email.body).toContain("$30.00, the amount you paid");
    });

    it("says access to the course has ended", () => {
      expect(email.body).toContain("Your access to the course has now ended.");
    });

    it("uses glossary terms only", () => {
      expectGlossaryTermsOnly(email);
    });
  });

  describe("declined", () => {
    const email = buildRefundDecisionEmail({ ...base, outcome: "declined" });

    it("says the request was declined", () => {
      expect(email.subject).toBe(
        "Your refund request was declined — Intro to Testing"
      );
      expect(email.body).toContain("declined it");
      expect(email.body).not.toContain("$30.00");
    });

    it("says a new Refund Request may be raised and gives the last day", () => {
      expect(email.body).toContain(
        "You may raise a new refund request while your refund window is still open. The last day to do so is March 15, 2026."
      );
    });

    it("still offers a new request when decided on the last day", () => {
      const lastDay = buildRefundDecisionEmail({
        ...base,
        outcome: "declined",
        decidedOn: "2026-03-15",
      });
      expect(lastDay.body).toContain(
        "The last day to do so is March 15, 2026."
      );
    });

    it("does not offer a new request once the Refund Window has closed", () => {
      const late = buildRefundDecisionEmail({
        ...base,
        outcome: "declined",
        decidedOn: "2026-03-16",
      });
      expect(late.body).toContain(
        "Your refund window closed on March 15, 2026"
      );
      expect(late.body).not.toContain("You may raise a new refund request");
    });

    it("uses glossary terms only", () => {
      expectGlossaryTermsOnly(email);
    });
  });
});
