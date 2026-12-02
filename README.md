# Prep Planner

A shared prepping planner for two (or more) households. It works offline on phones, tablets and PCs and syncs through a private GitHub repo.

- **Shared:** brainstorm board with replies, kit and plan templates, a skills tracker, and a library of guides, files and links.
- **Each person:** inventory with expiration dates, kits, goals for water and food days, a shopping list and plans. Everyone can see everyone's; you edit only your own. **Copy to mine** pulls anything over.
- **Library files** (PDFs, images, manuals) are stored in the private data repo. Each device can keep them offline: pin single files, or turn on "Keep all files offline" in Settings.

## Use it

Open <https://matt-opsahl.github.io/prep-planner/> and choose **Add to Home Screen** (iPhone/Android) or **Install** (Chrome/Edge on Windows). After that it opens with no internet.

### First-time setup (each device)

1. **Settings → Sync:** paste the shared key and name the device (e.g. "Matt iPhone"), then tap **Save & sync now**.
2. **Settings → Who's using this device:** pick your name. If it isn't there, tap **Set me up**. Each person does this once.

### The key

On GitHub, go to **Settings → Developer settings → Fine-grained tokens → Generate new token**.

- **Repository access:** Only select repositories → `prep-planner-data`
- **Permissions:** Contents → **Read and write**

One key can be shared by both people. The key is stored only on each device and is never written into the synced data. If a device is lost, revoke the key and make a new one.

## How sync works

All data lives in `state.json` in `prep-planner-data`. Changes merge item by item, with the newest edit winning, so two people editing at the same time don't conflict. Deletes are kept as markers so they spread to every device. Every sync is a commit, which gives you the full history in the data repo.

Library files go to `library/` in the data repo.

GitHub limits:
- **Per file:** 100 MB hard limit. The app stops at 95 MB.
- **Per repo:** recommended to stay under about 1 GB.

Large items like video, map tiles or Kiwix/Wikipedia dumps belong on a USB drive or the homelab. Add a guide in the library that says where they are.

## Publishing

`.github/workflows/pages.yml` publishes `public/` whenever it changes on `main`. In the repo, set **Settings → Pages → Source: GitHub Actions**.

When you change anything in `public/`, bump `CACHE` in `public/sw.js` so installed apps pick up the new version.

## Local development

```
python3 -m http.server 8811 -d public
```
