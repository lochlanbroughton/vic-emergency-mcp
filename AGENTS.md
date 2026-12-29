# Agent notes

- People may rely on this in an emergency. Read "Safety rules" in README.md first, and add a test for any change to how failures, stale data or unreadable entries are reported.
- `src/index.ts` may only export handlers and Durable Object classes; logic lives in `src/worker.ts`.
- No dynamic `import()` under `src/`: esbuild then lazy-wraps zod and the Worker fails at startup.
- The feed is undocumented. `src/feed/normalize.ts` must stay tolerant: pass on values it doesn't know rather than rejecting them.
- Durable Object RPC drops custom error classes, so `FeedStore` returns a `Failure` value instead of throwing.
- Public text must not say or suggest that VicEmergency has approved or endorsed this project.
- Keep the data credit, the notice link and the time the data was received in every result. The notice asks for all three.
- Test data is synthetic. Don't put real people's addresses or searches in tests or logs.
