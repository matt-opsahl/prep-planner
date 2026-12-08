#!/usr/bin/env python3
"""Prep Library — keeps /data/zim in step with the archive list chosen in the app.

Every CHECK_MINUTES it reads the list (item "homelab-config" in state.json of the private
data repo, or the ZIMS env var), finds the newest version of each archive on
download.kiwix.org, downloads what is missing or outdated (resumable), removes old
versions and archives that were unselected, and tells the kiwix container to reload.
Only uses the Python standard library.
"""
import json, os, re, shutil, time, urllib.request

DATA = '/data/zim'
BASE = 'https://download.kiwix.org/zim/'
TOKEN = os.environ.get('GITHUB_TOKEN', '').strip()
REPO = os.environ.get('DATA_REPO', 'matt-opsahl/prep-planner-data')
CHECK = max(5, int(os.environ.get('CHECK_MINUTES', '30') or 30))
MANAGED = os.path.join(DATA, '.managed.json')
UA = {'User-Agent': 'prep-library-updater/1.0'}

# archive name -> folder on download.kiwix.org (keep in step with ZIMS in public/index.html)
FOLDERS = {
    'wikipedia_en_all_maxi': 'wikipedia', 'wikipedia_en_all_nopic': 'wikipedia', 'wikipedia_en_all_mini': 'wikipedia',
    'wikipedia_en_medicine_maxi': 'wikipedia', 'wikivoyage_en_all_maxi': 'wikivoyage', 'ifixit_en_all': 'ifixit',
    'mdwiki_en_all_maxi': 'other', 'wikivet.net_en_all_maxi': 'other', 'zimgit-medicine_en': 'other',
    'energypedia_en_all_maxi': 'other', 'appropedia_en_all_maxi': 'other', 'gardenology.org_en_all': 'other',
    'zimgit-food-preparation_en': 'other', 'zimgit-water_en': 'other', 'trueprepper.com_en_all': 'other',
    'zimgit-post-disaster_en': 'other', 'zimgit-knots_en': 'other', 'crashcourse_en_all': 'other',
    'medcoe.army.mil_en_borden': 'zimit', 'solar.lowtechmagazine.com_mul_all': 'zimit', 'ready.gov_en_all': 'zimit',
    'survivorlibrary.com_en_all': 'zimit', 'maps_en_united-states-of-america': 'maps', 'maps_en_north-america': 'maps',
}


def log(*a):
    print(time.strftime('%Y-%m-%d %H:%M:%S'), *a, flush=True)


def folder_for(name):
    if name in FOLDERS:
        return FOLDERS[name]
    if '.stackexchange.com_' in name or name.startswith(('superuser.com', 'askubuntu.com', 'stackoverflow.com')):
        return 'stack_exchange'
    for prefix, folder in (('wikipedia_', 'wikipedia'), ('wiktionary_', 'wiktionary'), ('wikibooks_', 'wikibooks'),
                           ('maps_', 'maps'), ('ifixit_', 'ifixit'), ('wikivoyage_', 'wikivoyage')):
        if name.startswith(prefix):
            return folder
    return 'other'


def http(url, headers=None):
    return urllib.request.urlopen(urllib.request.Request(url, headers={**UA, **(headers or {})}), timeout=120)


def wanted_list():
    if TOKEN:
        req = urllib.request.Request(f'https://api.github.com/repos/{REPO}/contents/state.json',
                                     headers={**UA, 'Authorization': 'Bearer ' + TOKEN,
                                              'Accept': 'application/vnd.github.raw+json'})
        state = json.load(urllib.request.urlopen(req, timeout=60))
        cfg = state.get('items', {}).get('homelab-config')
        if not cfg or cfg.get('zims') is None:
            return None  # nothing chosen yet
        return list(dict.fromkeys(cfg['zims']))
    env = os.environ.get('ZIMS', '').strip()
    return [z.strip() for z in env.split(',') if z.strip()] if env else None


_listing = {}
def newest(name):
    folder = folder_for(name)
    if folder not in _listing:
        _listing[folder] = http(BASE + folder + '/').read().decode('utf-8', 'replace')
    rx = re.compile(r'href="(' + re.escape(name) + r'_(\d{4}-\d{2})([a-z]?)\.zim)"')
    found = sorted({(m.group(2), m.group(3), m.group(1)) for m in rx.finditer(_listing[folder])})
    if not found:
        raise RuntimeError(f'no {name} files in /{folder}/')
    return folder, found[-1][2]


def download(folder, fname):
    dest = os.path.join(DATA, fname); part = dest + '.part'
    url = BASE + folder + '/' + fname
    have = os.path.getsize(part) if os.path.exists(part) else 0
    resp = http(url, {'Range': f'bytes={have}-'} if have else None)
    total = int(resp.headers.get('Content-Length', 0)) + (have if resp.status == 206 else 0)
    if have and resp.status != 206:
        have = 0; total = int(resp.headers.get('Content-Length', 0))  # server ignored the range; start over
    free = shutil.disk_usage(DATA).free
    if total and total - have > free - 2e9:
        resp.close()
        raise RuntimeError(f'not enough disk space for {fname}: needs {(total-have)/1e9:.1f} GB, {free/1e9:.1f} GB free')
    log(f'downloading {fname} ({total/1e9:.1f} GB){" resuming" if have else ""}')
    last = time.time()
    with open(part, 'ab' if have else 'wb') as f:
        while True:
            chunk = resp.read(1 << 20)
            if not chunk:
                break
            f.write(chunk); have += len(chunk)
            if time.time() - last > 60:
                log(f'  {fname}: {have/1e9:.1f} of {total/1e9:.1f} GB'); last = time.time()
    if total and have < total:
        raise RuntimeError(f'{fname} stopped early; will resume next check')
    os.replace(part, dest)
    log(f'finished {fname}')


def mark_changed():
    with open(os.path.join(DATA, '.changed'), 'w') as f:
        f.write(str(time.time()))


def run_once():
    os.makedirs(DATA, exist_ok=True)
    wanted = wanted_list()
    if wanted is None:
        log('No archive list saved yet. Pick archives in the app (Homelab tab) and press Save.')
        return
    managed = json.load(open(MANAGED)) if os.path.exists(MANAGED) else {}
    changed = False
    _listing.clear()
    for name in wanted:
        try:
            folder, fname = newest(name)
        except Exception as e:
            log(f'skip {name}: {e}'); continue
        if managed.get(name) == fname and os.path.exists(os.path.join(DATA, fname)):
            continue
        try:
            download(folder, fname)
        except Exception as e:
            log(f'{name}: {e}'); continue
        old = managed.get(name)
        managed[name] = fname
        json.dump(managed, open(MANAGED, 'w'), indent=1)
        mark_changed(); changed = True
        if old and old != fname and os.path.exists(os.path.join(DATA, old)):
            os.remove(os.path.join(DATA, old)); log(f'removed old version {old}')
    for name in [n for n in managed if n not in wanted]:
        fname = managed.pop(name)
        for p in (os.path.join(DATA, fname), os.path.join(DATA, fname + '.part')):
            if os.path.exists(p):
                os.remove(p)
        log(f'removed {fname} (unselected)'); changed = True
        json.dump(managed, open(MANAGED, 'w'), indent=1)
    if changed:
        mark_changed()
    total = sum(os.path.getsize(os.path.join(DATA, f)) for f in os.listdir(DATA) if f.endswith('.zim'))
    log(f'up to date: {len(managed)} archives, {total/1e9:.1f} GB on disk')


if __name__ == '__main__':
    log(f'Prep Library updater: {"following the app list in " + REPO if TOKEN else "using ZIMS"}; checking every {CHECK} min')
    while True:
        try:
            run_once()
        except Exception as e:
            log('check failed:', e)
        time.sleep(CHECK * 60)
