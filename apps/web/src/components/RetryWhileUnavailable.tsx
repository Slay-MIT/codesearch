"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState, useTransition } from "react";

const WAIT_MS = 5_000;
/** An attempt can also wait for the api's own timeout, so this covers well over a minute. */
const MAX_ATTEMPTS = 12;

/**
 * Tries the search again by itself while the api is not answering. Small and free hosts switch an
 * idle instance off and need up to a minute to start it, so without this the first visitor meets an
 * error that would have fixed itself.
 *
 * `router.refresh()` re-runs the server component, so the browser still never talks to the api. In a
 * transition the notice stays on screen meanwhile; when results arrive, this unmounts and stops.
 */
export function RetryWhileUnavailable() {
  const router = useRouter();
  const [attempts, setAttempts] = useState(0);
  const [refreshing, startRefresh] = useTransition();

  useEffect(() => {
    if (refreshing || attempts >= MAX_ATTEMPTS) return;
    const timer = setTimeout(() => {
      setAttempts((n) => n + 1);
      startRefresh(() => router.refresh());
    }, WAIT_MS);
    return () => clearTimeout(timer);
  }, [attempts, refreshing, router]);

  return (
    <p className="mt-0.5">
      {attempts < MAX_ATTEMPTS
        ? "It may be starting up after being idle, which can take a minute. This page keeps trying."
        : "It is still not answering. Please try again later."}
    </p>
  );
}
