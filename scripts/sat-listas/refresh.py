"""Read the SAT's lists again when one has changed, then build the index.

    python3 -I scripts/sat-listas/refresh.py <folder for raw files> [--check]

It asks the SAT's host for each file's headers only, and compares Last-Modified with the dates in
src/data/sat-listas.json. When no file has changed, it downloads nothing. When one has, it
downloads the three into a new folder, <folder>/<date>/, each beside its headers, checks each one
against the size and the MD5 the host sends, and runs build.py on that folder. A download that
fails keeps nothing. Files already downloaded are not downloaded again: when a folder holds what
the SAT serves now, it builds from that folder.

Article 49 Bis has no file. The SAT names each taxpayer in a notice of its own in the DOF, so this
reads the titles of every day's editions, from the first of those notices to yesterday, through the
DOF's open data service, and saves the notices found in <folder>/dof-49-bis/<date>.json. It reads
them all each time, so a day the service gave late is not lost. An edition that lists no notes, or a
weekday with no edition that is no holiday, stops it: better no refresh than a notice missed in
silence.

When nothing has changed, it builds again only so that the page states the last day of the DOF read.
--check only says what changed. The raw files hold names, so the folder may not be inside the public
site. A run may download public files from the SAT's host, so run it on Martin's yes.
"""

import argparse
import base64
import hashlib
import html
import http.client
import json
import os
import re
import shutil
import sys
import time
import unicodedata
import urllib.error
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from datetime import date, datetime, timedelta
from pathlib import Path

# build.py sits beside this file. `python3 -I` leaves the script's folder off the path, so add it,
# and only it: never the folder of the raw files.
sys.path.insert(0, str(Path(__file__).resolve().parent))
import build  # noqa: E402

LIMIT = 50 * 2 ** 20  # bytes; the largest file was 4.9 MB on 2026-11-29
TIMEOUT = 60  # seconds, for each request

DOF = 'https://sidof.segob.gob.mx/'  # its open data service is described at /datos_abiertos
FIRST = '2026-07-10'  # the first notice of article 49 Bis: from 2026-01-01, when it took effect, there was none before
# Any title with a «49 Bis», of whatever law: build.py stops on one it doesn't know. In 2026 the only ones were the SAT's.
ABOUT = re.compile(r'\b49\W*bis\b', re.IGNORECASE)
EDITIONS = {'MAT': 'NotasMatutinas', 'VES': 'NotasVespertinas', 'EXT': 'NotasExtraordinarias'}
AT_ONCE = 4  # requests to the DOF at a time
WAITS = (2, 6)  # seconds before asking again: on 2026-12-04 the DOF cut some replies short


class Failed(Exception):
    """A download that can't be trusted, so nothing is kept."""


def fetch(url, method='GET'):
    return urllib.request.urlopen(urllib.request.Request(url, method=method), timeout=TIMEOUT)


def live_dates(opener):
    """The date of each list's file on the SAT's host now, from its headers, by list."""
    live = {}
    for spec in build.LISTS:
        with opener(spec['url'], 'HEAD') as response:
            live[spec['key']] = build.mexico_time(response.headers['Last-Modified'])
    return live


def changes(live, out):
    """The lists whose file on the SAT's host differs in date from the one built: (spec, built, live)."""
    built = build.previous(out)
    found = []
    for spec in build.LISTS:
        old = built.get(spec['key'], {}).get('modified')
        if live[spec['key']] != old:
            found.append((spec, old, live[spec['key']]))
    return found


def downloaded(root, live):
    """The newest folder under root that already holds the files the SAT serves now, or None."""
    if not root.is_dir():
        return None
    for folder in sorted((p for p in root.iterdir() if p.is_dir() and not p.name.startswith('.')), reverse=True):
        try:
            if all((folder / spec['file']).is_file() and build.saved_headers(folder / spec['file'])[0] == live[spec['key']]
                   for spec in build.LISTS):
                return folder
        except build.BadFile:
            continue
    return None


def ask(opener, url, read):
    """What `read` makes of a reply from the DOF, asked for again after a wait when it fails or comes cut short."""
    for wait in (*WAITS, None):
        try:
            with opener(url, 'GET') as response:
                return read(response.read(LIMIT))
        except (OSError, ValueError, LookupError, TypeError, http.client.HTTPException) as problem:
            if wait is None:
                raise Failed("%s doesn't answer as it should (%s)" % (url, problem)) from None
            time.sleep(wait)


def ask_all(opener, urls, read):
    """The replies to many addresses, a few at a time. The first one that fails for good stops the rest."""
    pool = ThreadPoolExecutor(AT_ONCE)
    try:
        return list(pool.map(lambda url: ask(opener, url, read), urls))
    finally:
        pool.shutdown(cancel_futures=True)


def notes(body):
    """The notes of a day's editions, from the DOF's reply; none for a day without an edition."""
    reply = json.loads(body)
    if reply['messageCode'] != 200:
        raise ValueError('code %s' % reply['messageCode'])
    for mark in reply['imagenesDiario'] or ():
        for edition in mark:
            if not reply[EDITIONS.get(edition, 'NotasExtraordinarias')]:
                raise ValueError('an edition with no notes')
    return [note for part in EDITIONS.values() for note in reply[part] or ()]


def page(body):
    """A notice's page, whole."""
    text = body.decode('utf-8')
    if not text.rstrip().lower().endswith('</html>'):
        raise ValueError('cut short')
    return text


def holiday(day):
    """Whether the DOF has no edition on a weekday: those of 2026, by their rule, and Christmas, which had not come yet."""
    return (day.month, day.day) in ((1, 1), (5, 5), (9, 16), (12, 25)) or day.weekday() == 0 and (
        day.month == 2 and day.day <= 7 or day.month in (3, 11) and 15 <= day.day <= 21)


def notices(opener, first, last):
    """The DOF's notices about article 49 Bis from one day to another, both included, without their text."""
    start = date.fromisoformat(first)
    days = [start + timedelta(n) for n in range((date.fromisoformat(last) - start).days + 1)]
    found = {}
    for day, listed in zip(days, ask_all(opener, [DOF + day.strftime('dof/sidof/notas/%d-%m-%Y') for day in days], notes)):
        if not listed and day.weekday() < 5 and not holiday(day):
            raise Failed("it gives no edition on %s, a weekday: it is late, or that was a holiday that holiday() doesn't know" % day)
        for note in listed:
            title = ' '.join(unicodedata.normalize('NFC', html.unescape(note.get('titulo') or '')).split())
            if ABOUT.search(title):
                found[note['codNota']] = {'code': note['codNota'], 'date': day.isoformat(), 'title': title}
    return list(found.values())


def unused(root, today, suffix=''):
    """The first path for the day, under root, that nothing has yet."""
    path, n = root / (today + suffix), 1
    while path.exists():
        n += 1
        path = root / ('%s-%d%s' % (today, n, suffix))
    return path


def saved(response):
    """The response's status and headers, as text that build.py reads."""
    lines = ['HTTP/1.1 %d %s' % (response.status, response.reason)]
    lines += ['%s: %s' % (name, value) for name, value in response.headers.items()]
    return '\r\n'.join(lines) + '\r\n\r\n'


def download(opener, root, today):
    """The three files in a new folder under root, named for the day, or Failed with nothing kept."""
    final = unused(root, today)
    part = root / ('.part-' + final.name)
    if part.exists():
        shutil.rmtree(part)  # what a killed run left: never a whole download
    part.mkdir(parents=True)
    try:
        for spec in build.LISTS:
            with opener(spec['url'], 'GET') as response:
                body = response.read(LIMIT + 1)
                if len(body) > LIMIT:
                    raise Failed('%s is over the limit of %d bytes' % (spec['file'], LIMIT))
                length = response.headers.get('Content-Length')
                if length is not None and int(length) != len(body):
                    raise Failed('%s came with %d bytes, not the %s announced' % (spec['file'], len(body), length))
                md5 = response.headers.get('Content-MD5')
                if md5 and base64.b64encode(hashlib.md5(body).digest()).decode() != md5:
                    raise Failed("%s doesn't match the MD5 sent with it" % spec['file'])
                (part / spec['file']).write_bytes(body)
                (part / (spec['file'] + '.headers')).write_text(saved(response), encoding='latin-1')
        part.rename(final)
    except BaseException:
        shutil.rmtree(part, ignore_errors=True)
        raise
    return final


def main(argv=None, opener=fetch, today=None):
    parser = argparse.ArgumentParser(description=__doc__.split('\n')[0])
    parser.add_argument('root', type=Path, help='the folder for raw files, such as repos/sat-listas/raw')
    parser.add_argument('--out', type=Path, default=build.DATA, help='the index to compare with and rebuild (default: %(default)s)')
    parser.add_argument('--check', action='store_true', help='only say what changed; download nothing')
    args = parser.parse_args(argv)
    if args.root.resolve().is_relative_to(build.REPO.resolve()):
        print('Refused: %s is inside the site, which is public, and the raw files hold names. '
              'Use a folder outside it, such as repos/sat-listas/raw.' % args.root, file=sys.stderr)
        return 1
    try:
        live = live_dates(opener)
        found = changes(live, args.out)
    except (OSError, ValueError, KeyError, urllib.error.URLError) as problem:
        print("Couldn't ask the SAT's host: %s. Nothing changed." % problem, file=sys.stderr)
        return 1
    for spec, old, new in found:
        print('%s: built from the file of %s; the SAT now has one of %s' % (spec['file'], old or 'none', new))
    today = today or datetime.now(build.MEXICO).date().isoformat()
    built = build.previous(args.out).get('49 Bis', {})
    try:
        # Up to yesterday: today's editions may not all be out, and the page would say that it was read.
        last = (date.fromisoformat(today) - timedelta(1)).isoformat()
        listed = notices(opener, FIRST, last)
        fresh = [notice for notice in listed if notice['code'] not in built.get('notices', ())]
        if fresh:
            print('49 Bis: %d new notice%s in the DOF' % (len(fresh), '' if len(fresh) == 1 else 's'))
        if not found and not fresh:
            print('No file has changed since the last build. Nothing was downloaded.')
            print('49 Bis: no new notice to %s; the page was built with the DOF read to %s.' % (last, built['stated']))
            if built['stated'] == last:
                return 0
        # A run with nothing new still builds, so that the page states the last day read.
        if args.check:
            return 0
        texts = ask_all(opener, [DOF + 'notas/docFuente/%d' % notice['code'] for notice in listed], page)
    except Failed as problem:
        print("Couldn't read the DOF: %s. Nothing changed." % problem, file=sys.stderr)
        return 1
    folder = downloaded(args.root, live)
    if folder:
        print('Already downloaded in %s: building from it' % folder)
    else:
        try:
            folder = download(opener, args.root, today)
        except (Failed, OSError, ValueError, urllib.error.URLError) as problem:
            print('Refused: %s. Nothing was kept.' % problem, file=sys.stderr)
            return 1
        print('Downloaded into %s' % folder)
    path = unused(args.root / 'dof-49-bis', today, '.json')
    path.parent.mkdir(parents=True, exist_ok=True)
    half = path.with_name('.part-' + path.name)
    half.write_text(json.dumps({'from': FIRST, 'to': last, 'notices': [dict(notice, html=text) for notice, text in zip(listed, texts)]},
                               ensure_ascii=False, indent=1), encoding='utf-8')
    os.replace(half, path)
    print('Read %d notices of article 49 Bis in the DOF, kept in %s' % (len(listed), path))
    return build.main([str(folder), str(path), '--out', str(args.out)])


if __name__ == '__main__':
    sys.exit(main())
