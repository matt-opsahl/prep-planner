# Prep Library

An offline library for preparedness, shared between two households. It works with no internet on phones, tablets and PCs, and syncs through a private GitHub repo.

- **Library:** collections of official guides (FEMA, Ready.gov, NWS, CDC, USDA, US Army, Hesperian, NDSU), maps, your own uploads, and guides you write.
- **Offline:** each device picks which collections it keeps. The app shows how much space they need next to how much space the device has.
- **Sources:** the shared list in `prep-planner-data/library/sources.json`. A GitHub Action fetches every source each week and whenever the list changes. It replaces files that changed and removes dropped ones, and devices pick up the changes automatically. Anyone can add a source from the app.
- **Homelab:** big Kiwix archives (Wikipedia, WikiMed, iFixit, Stack Exchange, maps) on the home server. Choose them in the app. Setup is in [`homelab/`](homelab/README.md).
- The earlier planner (kits, plans, inventory) is still at `planner.html`. Its data is kept.

Open <https://matt-opsahl.github.io/prep-planner/>, then **Add to Home Screen** or **Install**. In **Settings**, paste the key, name the device, pick what to keep, and tap **Download**.

The key is a fine-grained token limited to `prep-planner-data` with **Contents: Read and write**.

When you change anything in `public/`, bump `CACHE` in `public/sw.js`.
