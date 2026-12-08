# Prep Library — homelab Kiwix server

The big offline archives (Wikipedia, WikiMed, iFixit, Stack Exchange, maps, Ready.gov, and others) are too large for GitHub or a phone's browser. Instead, your home server keeps them, and anything on your network can read them in a browser, even with the internet down.

The server reads the list you choose in the app (**Homelab** tab → **Save server list**). Every 30 minutes it checks that list. It downloads anything new or updated (interrupted downloads pick up where they stopped), deletes old versions, and removes anything you unselected.

## 1. Give it disk space

The recommended picks come to about 80 GB. Everything in the list is several hundred GB.

- Give the Docker host (CT 106) a big mount point, for example a new ZFS dataset on `vmstor` mounted at `/opt/kiwix`.
- When Wikipedia is updated, the new version downloads before the old one is deleted. Leave about 1.5× the size of your largest archive free.

## 2. Make a read-only key for the server

On GitHub, go to **Settings → Developer settings → Fine-grained tokens** and create a token:

- **Repository access:** only `prep-planner-data`
- **Permissions:** **Contents: Read-only**

## 3. Deploy in Portainer

In Portainer, go to **Stacks → Add stack → Repository** and fill in:

- **Repository URL:** `https://github.com/matt-opsahl/prep-planner`
- **Compose path:** `homelab/docker-compose.yml`
- **Environment variables:**
  - `KIWIX_DATA` = `/opt/kiwix` (the folder from step 1)
  - `GITHUB_TOKEN` = the read-only key from step 2
  - `KIWIX_PORT` = `8090` (optional)

Then deploy the stack.

The updater fetches its own script from this repo every time it starts, so you get fixes by restarting it. You never need to copy files onto the Docker host.

## 4. Reach it

- **On the LAN:** `http://10.1.30.10:8090`
- **Nicer:** in Nginx Proxy Manager, add a proxy host (for example `kiwix.yourdomain`) pointing to `10.1.30.10:8090`, with SSL. Then put that address in the app (**Homelab** tab), and the **Open** button goes straight there.

## Watching it work

Open the `prep-kiwix-updater` container's logs in Portainer. It reports each download, its progress, and the total on disk. Until you save a list in the app, it just waits.

## Without the app

Leave `GITHUB_TOKEN` empty and set `ZIMS` to a comma-separated list of names, for example:

`wikipedia_en_medicine_maxi,ifixit_en_all,wikivoyage_en_all_maxi`
