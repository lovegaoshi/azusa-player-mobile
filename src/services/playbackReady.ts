// Ready, Playing and Progress can arrive while a native seek is awaiting
// its acknowledgement. Coalesce those events without polling or timers.
export const coalesceReadyEvents = (attempt: () => Promise<void>) => {
  let running = false;
  let notified = false;
  return async () => {
    notified = true;
    if (running) return;
    running = true;
    try {
      do {
        notified = false;
        await attempt();
      } while (notified);
    } finally {
      running = false;
    }
  };
};
