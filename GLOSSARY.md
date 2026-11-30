# Cadence

A course platform where students buy courses and can ask for their money back.

## People

**Student**:
A user who buys and takes courses.
_Avoid_: Learner

## Refunds

**Refund Request**:
A Student's ask to get back the money for one purchase. An Admin reviews it and may decline it.
_Avoid_: Reversal, Chargeback, Cancellation, cancel my purchase

**Refund**:
The full Refundable Amount, returned to the Student when an Admin approves their Refund Request.
_Avoid_: Reversal, Chargeback, partial refund

**Requested**:
A Refund Request that no Admin has approved or declined yet. The Student keeps access to the course meanwhile. "Open" is a collective word for Refund Requests in this state.
_Avoid_: Pending, waiting on us

**Approved**:
A Refund Request an Admin has agreed to. It results in a Refund.

**Declined**:
A Refund Request an Admin has turned down. No money is returned, and the Student may raise a new Refund Request if the purchase is still eligible.
_Avoid_: Rejected

**Refunded**:
A purchase whose money has been returned through a Refund. The Student no longer has access to the course.

**Refund Window**:
The period after a purchase during which a Student may raise a Refund Request, counted in calendar days from the purchase date. It does not restart after a decline.
_Avoid_: Cancel window, cancellation period

**Refund Eligibility**:
Whether a purchase may have a Refund Request raised against it right now: inside the Refund Window, not a claimed team seat, under the watch-time limit, and with less than half the course's lessons completed.

**Refundable Amount**:
What the Student actually paid for the purchase.
_Avoid_: List price, refund amount

**Refund Request Confirmation**:
The email a Student gets when they raise a Refund Request.
_Avoid_: Reversal email

**Refund Decision**:
The email a Student gets when an Admin approves or declines their Refund Request.
