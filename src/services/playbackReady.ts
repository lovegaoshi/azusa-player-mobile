// Ready, Playing and Progress can arrive while a native seek is awaiting
// its acknowledgement. Coalesce those events without polling or timers.
export const coalesceReadyEvents = (attempt: () => Promise<void>) => {
  let running = false;
  let notified = false;
  return async () => {
    notified = true;
    if (running) return;
    running = true;
    let failure: { cause: unknown } | undefined;
    try {
      do {
        notified = false;
        try {
          await attempt();
        } catch (cause) {
          // A later Ready may be the only one while paused.
          failure ??= { cause };
        }
      } while (notified);
    } finally {
      running = false;
    }
    if (failure) throw failure.cause;
  };
};
