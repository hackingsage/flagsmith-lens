# Demo video script (about 2.5 minutes)

Record with OBS at 1080p. Use VS Code with a large font (zoom `Ctrl +` twice). Have three windows ready: VS Code, the Flagsmith dashboard at localhost:8000, and Flag Shop at localhost:3000.

## 0:00–0:20: The problem
**Show:** `sample-app/server.mjs` in VS Code *with the extension turned off*.
> "This is my app. It's full of feature flags, and I self-host Flagsmith. Is `new_checkout` on in production right now? To find out I have to leave my editor, open the dashboard, pick the project, pick the environment, and search for the flag. Every other big flag tool has a VS Code extension. Flagsmith didn't, so I built one."

## 0:20–0:40: Self-hosted in one command
**Show:** terminal: `docker compose up -d`, then `npm run seed` with its ✔ output. Then the dashboard at localhost:8000 showing the "Flagsmith Lens Demo" project.
> "Flagsmith runs locally from one docker compose file. The seed script creates a demo project with three environments and five flags."

## 0:40–1:15: Flags in the code
**Show:** enable the extension, run *Flagsmith: Set API Key*, and paste the key (blur it in editing!). The CodeLens lines appear.
> "Now every flag in my code shows its live state in every environment, right above the line."

Hover over `'promo_banner'` to show the table with values.
> "Hovering shows the description and the value in each environment."

## 1:15–1:45: Flip it from the editor
Click the CodeLens on `new_checkout`, choose **Production**, and the modal appears: "This environment is protected…". Click **Yes, change it**.
> "Production is protected, so I have to confirm."

Switch to Flag Shop and refresh: the green one-click checkout button appears. Switch to the Flagsmith dashboard to show it's on there too.
> "It's live, with no deploy, and Flagsmith stays the source of truth."

Also tick a checkbox in the Flagsmith sidebar to show the second way to toggle.

## 1:45–2:10: Catching mistakes
Type `flags.isFeatureEnabled('holiday_theme')`. A yellow squiggle appears: *Flag "holiday_theme" does not exist*.
> "If I mistype a flag or use one that was deleted, I find out now, not in production."

Press `Ctrl+.` and choose **Create flag "holiday_theme" in Flagsmith**. The squiggle disappears and a CodeLens appears.

## 2:10–2:30: Flag debt
Click the 🗑 *Find Unused Flags* button in the sidebar. It shows `legacy_sidebar`, *on in Production*.
> "And it finds flags nobody references any more. This one is still on in production. That's my cleanup list."

## 2:30–2:40: Close
> "Flagsmith Lens: live flags in your editor, safe toggles, and no more flag typos or flag debt. It works with self-hosted Flagsmith and Flagsmith Cloud. It's open source, and the link is below."

---
**Before recording:** in `server.mjs`, keep `legacy_sidebar` out of the code (it's meant to show up as unused). Do the `holiday_theme` line live.
