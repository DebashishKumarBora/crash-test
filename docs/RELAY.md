# The relay

A web page may only read a server that allows it, and most MCP servers do not. There are three ways around that:

- Paste the tool list under **Agents, Add your own, Any other agent**. This always works.
- Use the command line version. It has no such limit.
- Run the relay in the `relay` folder. It is a small Cloudflare Worker and fits in the free plan.

The relay passes on four questions: hello (two versions of it), "ready", and "list your tools". It refuses everything else, so nobody can call a tool through it. It only reaches public https addresses, only answers the web page you name, follows no redirects and stores nothing.

## Setting it up

1. Open `relay/wrangler.toml` and set `ALLOW_ORIGIN` to the address of your Crash Test page, without a slash at the end.
2. In the `relay` folder, run `npx wrangler deploy` and sign in to Cloudflare when it asks.
3. Copy the `workers.dev` address it prints.
4. In Crash Test, open **Agents, Add your own, MCP server, The browser cannot reach it?** and paste the address.
