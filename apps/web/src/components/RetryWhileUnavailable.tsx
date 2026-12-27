"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState, useTransition } from "react";
import { ErrorNotice, WaitingNotice } from "./Notices";

const WAIT_MS = 5_000;
/** An attempt can also wait for the page's own timeout (API_TIMEOUT_MS), so this covers well over a minute. */
const MAX_ATTEMPTS = 12;

/**
 * Tries the search again by itself while the api is not answering. Small and free hosts switch an
 * idle instance off and need up to a minute to start it, so without this the first visitor meets an
 * error that would have fixed itself.
 *
 * `router.refresh()` re-runs the server component, so the browser still never talks to the api. In a
 * transition the notice stays on screen meanwhile; when results arrive, this unmounts and stops.
 *
 * `starting`: nothing has come from the api itself, so waiting is the likely answer and the notice is calm.
 * It turns into an error when the attempts run out, or at once if the api reports that its stores are down.
 */
export function RetryWhileUnavailable({ starting, message }: { starting: boolean; message: string }) {
  const router = useRouter();
  const [attempts, setAttempts] = useState(0);
  const [refreshing, startRefresh] = useTransition();
  const trying = attempts < MAX_ATTEMPTS;

  useEffect(() => {
    if (refreshing || !trying) return;
    const timer = setTimeout(() => {
      setAttempts((n) => n + 1);
      startRefresh(() => router.refresh());
    }, WAIT_MS);
    return () => clearTimeout(timer);
  }, [attempts, refreshing, router, trying]);

  if (starting && trying) return <WaitingNotice message={message} />;
  return (
    <ErrorNotice title="Search is unavailable" message={message}>
      <p className="mt-0.5">
        {trying ? "This page keeps trying." : "It is still not answering. Please try again later."}
      </p>
    </ErrorNotice>
  );
}
