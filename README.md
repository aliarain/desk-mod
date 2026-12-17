# desk-mod: an old phone as a live screen for Command Code

Type `/desk`, scan the code with an old phone or tablet, and stand it next to your keyboard. It shows what the agent is doing, and lets you approve its requests with a tap.

## Install

```bash
cmd mods add aliarain/desk-mod
```

Then, in Command Code:

1. Type `/desk`.
2. Scan the code with your phone. It must be on the same Wi-Fi as your computer.
3. Set the phone's auto-lock to "Never", so the screen stays on.

`/desk off` ends it, and the old link stops working. Until then the link stays the same, so you can save it to the phone's home screen.

## What you see

- **Working, Done or Stopped**, large enough to read from across the desk.
- The current step and the last few before it.
- How full the context is, the tokens this run used, the model, and the time.
- **Allow or Deny**, with the full command, when the agent needs permission.

If you don't answer on the phone within 30 seconds, the question appears in the terminal as usual. With no phone connected, it appears there straight away.

## Good to know

- Anyone who has the link and is on your Wi-Fi can see the session and answer its requests. The link holds a long random key, but it is plain HTTP, so use it on a network you trust.
- Safety prompts, and requests too long to show in full, can be denied on the phone but only allowed on the computer.
- Nothing leaves your network. There is no account and no server of ours.
- If the page doesn't load, your firewall may be asking to let Node accept connections, or the Wi-Fi may keep devices apart, as guest networks do.
- Each session has its own screen. A second session running at the same time uses another port, so scan its own code.

## Develop

```bash
npm test
```

No dependencies. `index.ts` is the command, `server.ts` the small web server, `page.html` the screen, `qr.ts` the code.
