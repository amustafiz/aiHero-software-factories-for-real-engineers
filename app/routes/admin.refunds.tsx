import { useEffect } from "react";
import { data, isRouteErrorResponse, Link, useFetcher } from "react-router";
import { toast } from "sonner";
import { z } from "zod";
import { AlertTriangle, ReceiptText } from "lucide-react";
import type { Route } from "./+types/admin.refunds";
import { getCurrentUserId } from "~/lib/session";
import { parseFormData } from "~/lib/validation";
import { formatPrice } from "~/lib/utils";
import {
  isAdmin,
  listOpenRefundRequests,
  resolveRefundRequest,
  type ResolveRefundFailure,
} from "~/lib/refund-requests.server";
import { Card, CardContent } from "~/components/ui/card";
import { Button } from "~/components/ui/button";

const FAILURE_RESPONSES: Record<
  ResolveRefundFailure,
  { message: string; status: number }
> = {
  not_admin: {
    message: "Only admins can approve or decline Refund Requests.",
    status: 403,
  },
  not_found: { message: "Refund Request not found.", status: 404 },
  not_requested: {
    message: "This Refund Request has already been approved or declined.",
    status: 409,
  },
};

const resolveActionSchema = z.object({
  refundId: z.coerce.number().int(),
  decision: z.enum(["approve", "decline"]),
});

export function meta() {
  return [
    { title: "Refund Requests — Cadence" },
    { name: "description", content: "Approve or decline Refund Requests" },
  ];
}

async function requireAdmin(request: Request) {
  const currentUserId = await getCurrentUserId(request);

  if (!currentUserId) {
    throw data(
      "Select a user from the DevUI panel to review Refund Requests.",
      {
        status: 401,
      }
    );
  }

  if (!isAdmin(currentUserId)) {
    throw data(FAILURE_RESPONSES.not_admin.message, { status: 403 });
  }

  return currentUserId;
}

export async function loader({ request }: Route.LoaderArgs) {
  await requireAdmin(request);
  return { refundRequests: listOpenRefundRequests() };
}

export async function action({ request }: Route.ActionArgs) {
  const currentUserId = await requireAdmin(request);

  const formData = await request.formData();
  const parsed = parseFormData(formData, resolveActionSchema);

  if (!parsed.success) {
    return data({ error: "Invalid input." }, { status: 400 });
  }

  const result = resolveRefundRequest({
    refundId: parsed.data.refundId,
    decision: parsed.data.decision,
    resolvedByUserId: currentUserId,
  });

  if (!result.ok) {
    const { message, status } = FAILURE_RESPONSES[result.reason];
    return data({ error: message }, { status });
  }

  // No mail transport yet: the Refund Decision goes to the server log.
  const email = result.decisionEmail;
  console.log(`[email] to=${email.to} subject=${email.subject}\n${email.body}`);

  return { success: true, decision: parsed.data.decision };
}

function RefundRequestRow({
  refundRequest,
}: {
  refundRequest: ReturnType<typeof listOpenRefundRequests>[number];
}) {
  const fetcher = useFetcher<typeof action>();
  const busy = fetcher.state !== "idle";

  useEffect(() => {
    if (fetcher.state !== "idle" || !fetcher.data) return;
    if ("error" in fetcher.data) toast.error(fetcher.data.error);
    else if (fetcher.data.decision === "approve")
      toast.success("Refund Request approved.");
    else toast.success("Refund Request declined.");
  }, [fetcher.state, fetcher.data]);

  function resolve(decision: "approve" | "decline") {
    fetcher.submit(
      { refundId: String(refundRequest.id), decision },
      { method: "post" }
    );
  }

  return (
    <tr className="border-b border-border align-top last:border-0">
      <td className="px-4 py-3">
        <div className="text-sm font-medium">{refundRequest.studentName}</div>
        <div className="text-xs text-muted-foreground">
          {refundRequest.studentEmail}
        </div>
      </td>
      <td className="px-4 py-3 text-sm">{refundRequest.courseTitle}</td>
      <td className="px-4 py-3 text-sm">
        {formatPrice(refundRequest.refundableAmount)}
      </td>
      <td className="max-w-sm px-4 py-3 text-sm whitespace-pre-wrap text-muted-foreground">
        {refundRequest.reason}
      </td>
      <td className="px-4 py-3 text-sm text-muted-foreground">
        {new Date(refundRequest.requestedAt).toLocaleDateString("en-US", {
          year: "numeric",
          month: "short",
          day: "numeric",
        })}
      </td>
      <td className="px-4 py-3">
        <div className="flex items-center gap-2">
          <Button
            size="sm"
            className="h-7 text-xs"
            disabled={busy}
            onClick={() => resolve("approve")}
          >
            Approve
          </Button>
          <Button
            variant="outline"
            size="sm"
            className="h-7 text-xs"
            disabled={busy}
            onClick={() => resolve("decline")}
          >
            Decline
          </Button>
        </div>
      </td>
    </tr>
  );
}

const COLUMNS = [
  "Student",
  "Course",
  "Refundable Amount",
  "Reason",
  "Requested",
  "Actions",
];

export default function AdminRefunds({ loaderData }: Route.ComponentProps) {
  const { refundRequests } = loaderData;

  return (
    <div className="mx-auto max-w-7xl p-6 lg:p-8">
      <nav className="mb-6 text-sm text-muted-foreground">
        <Link to="/" className="hover:text-foreground">
          Home
        </Link>
        <span className="mx-2">/</span>
        <span className="text-foreground">Refund Requests</span>
      </nav>

      <div className="mb-8">
        <h1 className="text-3xl font-bold">Refund Requests</h1>
        <p className="mt-1 text-muted-foreground">
          Approve or decline open Refund Requests. An approved request refunds
          what the Student paid.
        </p>
      </div>

      <div className="mb-4 flex items-center gap-2 text-sm text-muted-foreground">
        <ReceiptText className="size-4" />
        <span>
          {refundRequests.length} open{" "}
          {refundRequests.length === 1 ? "Refund Request" : "Refund Requests"}
        </span>
      </div>

      {refundRequests.length === 0 ? (
        <Card>
          <CardContent className="py-8 text-center">
            <ReceiptText className="mx-auto mb-3 size-8 text-muted-foreground/50" />
            <p className="text-muted-foreground">No open Refund Requests.</p>
          </CardContent>
        </Card>
      ) : (
        <Card>
          <CardContent className="p-0">
            <div className="overflow-x-auto">
              <table className="w-full">
                <thead>
                  <tr className="border-b border-border bg-muted/50">
                    {COLUMNS.map((column) => (
                      <th
                        key={column}
                        className="px-4 py-3 text-left text-xs font-medium uppercase tracking-wider text-muted-foreground"
                      >
                        {column}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {refundRequests.map((refundRequest) => (
                    <RefundRequestRow
                      key={refundRequest.id}
                      refundRequest={refundRequest}
                    />
                  ))}
                </tbody>
              </table>
            </div>
          </CardContent>
        </Card>
      )}
    </div>
  );
}

export function ErrorBoundary({ error }: Route.ErrorBoundaryProps) {
  let title = "Something went wrong";
  let message = "An unexpected error occurred while loading Refund Requests.";

  if (isRouteErrorResponse(error)) {
    if (error.status === 401) {
      title = "Sign in required";
    } else if (error.status === 403) {
      title = "Access denied";
    } else {
      title = `Error ${error.status}`;
    }
    message = typeof error.data === "string" ? error.data : error.statusText;
  }

  return (
    <div className="flex min-h-[50vh] items-center justify-center p-6">
      <div className="text-center">
        <AlertTriangle className="mx-auto mb-4 size-12 text-muted-foreground" />
        <h1 className="mb-2 text-2xl font-bold">{title}</h1>
        <p className="mb-6 text-muted-foreground">{message}</p>
        <Link to="/">
          <Button>Go Home</Button>
        </Link>
      </div>
    </div>
  );
}
