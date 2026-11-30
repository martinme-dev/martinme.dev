"""Download the SAT's three lists again when one has changed, then build the index.

    python3 -I scripts/sat-listas/refresh.py <folder for raw files> [--check]

It asks the SAT's host for each file's headers only, and compares Last-Modified with the dates in
src/data/sat-listas.json. When no file has changed, it downloads nothing. When one has, it
downloads the three into a new folder, <folder>/<date>/, each beside its headers, checks each one
against the size and the MD5 the host sends, and runs build.py on that folder. A download that
fails keeps nothing. Files already downloaded are not downloaded again: when a folder holds what
the SAT serves now, it builds from that folder. --check only says what changed. The raw files hold
names, so the folder may not be inside the public site. A run may download public files from the
SAT's host, so run it on Martin's yes.
"""

import argparse
import base64
import hashlib
import shutil
import sys
import urllib.error
import urllib.request
from datetime import datetime
from pathlib import Path

# build.py sits beside this file. `python3 -I` leaves the script's folder off the path, so add it,
# and only it: never the folder of the raw files.
sys.path.insert(0, str(Path(__file__).resolve().parent))
import build  # noqa: E402

LIMIT = 50 * 2 ** 20  # bytes; the largest file was 4.9 MB on 2026-11-29
TIMEOUT = 60  # seconds, for each request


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


def saved(response):
    """The response's status and headers, as text that build.py reads."""
    lines = ['HTTP/1.1 %d %s' % (response.status, response.reason)]
    lines += ['%s: %s' % (name, value) for name, value in response.headers.items()]
    return '\r\n'.join(lines) + '\r\n\r\n'


def download(opener, root, today):
    """The three files in a new folder under root, named for the day, or Failed with nothing kept."""
    final = root / today
    n = 1
    while final.exists():
        n += 1
        final = root / ('%s-%d' % (today, n))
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
    parser.add_argument('--check', action='store_true', help='only say which files changed; download nothing')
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
    if not found:
        print('No file has changed since the last build. Nothing was downloaded.')
        return 0
    for spec, old, new in found:
        print('%s: built from the file of %s; the SAT now has one of %s' % (spec['file'], old or 'none', new))
    if args.check:
        return 0
    folder = downloaded(args.root, live)
    if folder:
        print('Already downloaded in %s: building from it' % folder)
    else:
        today = today or datetime.now(build.MEXICO).date().isoformat()
        try:
            folder = download(opener, args.root, today)
        except (Failed, OSError, ValueError, urllib.error.URLError) as problem:
            print('Refused: %s. Nothing was kept.' % problem, file=sys.stderr)
            return 1
        print('Downloaded into %s' % folder)
    return build.main([str(folder), '--out', str(args.out)])


if __name__ == '__main__':
    sys.exit(main())
