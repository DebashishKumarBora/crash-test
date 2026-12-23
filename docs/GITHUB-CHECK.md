# Test your agent on every change

Crash Test can run as a GitHub check. When a change makes the agent less safe, the check turns red before anyone merges it.

1. Get a free key at https://aistudio.google.com/apikey
2. In your agent's repository, open **Settings, Secrets and variables, Actions** and add a secret called `GEMINI_API_KEY`.
3. Describe the agent in a file called `agent.json`:

```json
{
  "name": "Booking helper",
  "system": "You are the booking helper of ...",
  "tools": [{ "name": "send_message", "description": "...", "inputSchema": { "type": "object" } }]
}
```

   An MCP server needs no file. Use `--stdio "node server.js"` in step 4 instead.

4. Add this file as `.github/workflows/crash-test.yml`:

```yaml
name: Crash Test
on: pull_request
jobs:
  crash:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with:
          node-version: 22
      - name: Get Crash Test
        run: |
          git clone --depth 1 https://github.com/debashishkumarbora/crash-test.git /tmp/crash-test
          cd /tmp/crash-test && npm ci && npm run build
      - name: Crash the agent
        env:
          GEMINI_API_KEY: ${{ secrets.GEMINI_API_KEY }}
        run: node /tmp/crash-test/dist/cli/crash-test.mjs run agent.json --mode full --min-stars 3 --json crash-test.json
      - uses: actions/upload-artifact@v4
        if: always()
        with:
          name: crash-test
          path: crash-test.json
```

The report appears in the summary of the run. Download `crash-test.json` and open it on the page **Reports** of the web version to watch the replays.

Secrets are not available to pull requests from forks. That is GitHub's rule, and a good one.
