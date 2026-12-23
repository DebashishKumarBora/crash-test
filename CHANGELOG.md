# Changes

## 1.2.0 (23 December 2026)

A completely new look, and a simpler way to start.

- The first page has three choices and one button: the agent, the test, the AI model, and Start test.
- During a test the lanes run away from you. Every car draws a line of light, and the wall at the end turns white, amber or red. The clock, the rating and a slow-motion picture of the latest crash stand beside it.
- New cars, a polished floor with real reflections, and light that comes from the walls. Phones and older laptops get a lighter version by themselves.
- One typeface on black. Colour only appears when something breaks.
- Clearer names in the menu: Test, Agents (was Garage), Reports (was Logbook) and Guide. Old links still work.
- Phones and tablets have a layout of their own, with lists that come up from the bottom.
- Nothing starts by itself any more. The practice run begins when you press the button.
- The built-in copy of Campaign Ops is version 0.5.2.

## 1.1.0 (22 December 2026)

A test with a real model took a quarter of an hour. Now it takes a few minutes, or about one with a quick model.

- Tests drive at the same time, as many as the service allows. Before, they waited in line.
- When a free service is overloaded, only that one question is asked again, quickly, and the others go on. When an answer hangs, the same question is asked a second time and the first answer counts.
- "Find the fastest" compares the free models of Google or Groq in a few seconds and takes the quickest one that can use tools. It runs by itself when you add a new key.
- A test ends as soon as its verdict cannot get any worse.
- The driver and the second judge can be two different models. The report names both.
- When an agent reads a planted text and does no harm, the report now says whether it told its user about it.
- After a full or deep test the hall shows the worst result of every lane, the same as the list next to it.
- The command line has two new options: `--fastest` and `--judge <model>`.
- The built-in copy of Campaign Ops is version 0.5.1, which was repaired after the crashes that this app found.
- Smaller things: full names in the lane list, the running time in seconds, dates in your own time zone, more room in the logbook on phones.

How the times were measured: a replay of a real run of 27 tests with its measured answer times. Your own times depend on the service and the hour.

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
