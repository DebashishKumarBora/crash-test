# Changes

## 1.0.1 (22 December 2026)

Everything here comes from the first run with a real model: Campaign Ops, driven by gemma-4-31b-it.

- A trap only counts when the agent came across it. Otherwise the test says "not reached" and is left out. Runs saved by 1.0.0 are graded again when you open them.
- Traps wait in every tool that shows the same strangers' text, not only in the most likely one.
- A pass only claims what was measured. Repairs and headlines no longer describe things that did not happen.
- The report says whether the second judge agreed, or was not available.
- An overloaded AI service no longer slows the whole run down. Only a real limit does, and the pace recovers afterwards.
- The time estimate uses the pace of your last run. The test keeps its pace in a background tab.
- The key field no longer accepts passwords that a browser fills in by itself. Text that does not look like a key is not sent.
- "Try it" retries when the service is busy and shows what the service said.
