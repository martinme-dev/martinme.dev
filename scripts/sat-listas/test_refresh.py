"""Tests for refresh.py. Run: python3 -m unittest discover -s scripts/sat-listas -v

The SAT's host is played by a fake that serves made-up files, so nothing leaves this machine.
"""

import base64
import contextlib
import email.message
import hashlib
import io
import json
import tempfile
import unittest
import urllib.error
from pathlib import Path

import build
import refresh
import test_build as fixtures

BASE = 'https://wu1agsprosta001.blob.core.windows.net/agsc-publicaciones/Datos_abiertos/'
URLS = {
    'Exigibles.csv': BASE + 'Documents_AGR/Exigibles.csv',
    'Listado_completo_69-B.csv': BASE + 'Documents_AGAFF/Listado_completo_69-B.csv',
    'Listado_69_B_Bis_Completo.csv': BASE + 'Documents_AGGC/Listado_69_B_Bis_Completo.csv',
}


class Response:
    """What urllib returns: a status, headers in an HTTPMessage, and a body read once."""

    def __init__(self, body, headers, method):
        self.status, self.reason = 200, 'OK'
        self.headers = email.message.Message()
        for name, value in headers.items():
            self.headers[name] = value
        self._body = b'' if method == 'HEAD' else body

    def read(self, limit=-1):
        return self._body if limit < 0 else self._body[:limit]

    def __enter__(self):
        return self

    def __exit__(self, *exc):
        return False


class FakeSAT:
    """The three files, with the headers the real host sends: Content-Length, Content-MD5, Last-Modified."""

    def __init__(self, texts=None, modified=None, md5=None, length=None):
        texts = dict({'Exigibles.csv': fixtures.text69(), 'Listado_completo_69-B.csv': fixtures.text69b(),
                      'Listado_69_B_Bis_Completo.csv': fixtures.textbis()}, **(texts or {}))
        stamps = dict(fixtures.MODIFIED, **(modified or {}))
        self.files = {}
        for name, text in texts.items():
            body = text.encode('cp1252')
            self.files[URLS[name]] = (body, {
                'Content-Length': str((length or {}).get(name, len(body))),
                'Content-Type': 'application/vnd.ms-excel',
                'Content-MD5': (md5 or {}).get(name, base64.b64encode(hashlib.md5(body).digest()).decode()),
                'Last-Modified': stamps[name],
            })
        self.calls = []

    def __call__(self, url, method='GET'):
        self.calls.append((method, url))
        body, headers = self.files[url]
        return Response(body, headers, method)

    def gets(self):
        return [url for method, url in self.calls if method == 'GET']


class Case(unittest.TestCase):
    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp())
        self.root = self.tmp / 'raw'
        self.out = self.tmp / 'site' / 'sat-listas.json'

    def built_now(self):
        """The index as built from the fixtures' files, as if refreshed before."""
        with contextlib.redirect_stdout(io.StringIO()):
            self.assertEqual(build.main([str(fixtures.folder(self.tmp / 'before')), '--out', str(self.out)]), 0)

    def run_refresh(self, sat, *extra, today='2026-12-26'):
        out, err = io.StringIO(), io.StringIO()
        with contextlib.redirect_stdout(out), contextlib.redirect_stderr(err):
            code = refresh.main([str(self.root), '--out', str(self.out), *extra], opener=sat, today=today)
        return code, out.getvalue() + err.getvalue()

    def folders(self):
        return sorted(p.name for p in self.root.iterdir()) if self.root.exists() else []


class Refresh(Case):
    def test_nothing_is_downloaded_when_no_file_changed(self):
        self.built_now()
        sat = FakeSAT()
        before = self.out.read_bytes()
        code, said = self.run_refresh(sat)
        self.assertEqual(code, 0, said)
        self.assertEqual(sat.gets(), [])
        self.assertEqual(sorted(method for method, url in sat.calls), ['HEAD'] * 3)
        self.assertEqual(self.folders(), [])
        self.assertEqual(self.out.read_bytes(), before)

    def test_a_changed_file_brings_all_three_and_a_new_build(self):
        self.built_now()
        newer = fixtures.text69([fixtures.row69(), fixtures.row69(RFC='NUE010101AA1')])
        sat = FakeSAT(texts={'Exigibles.csv': newer}, modified={'Exigibles.csv': 'Sat, 26 Dec 2026 02:33:50 GMT'})
        code, said = self.run_refresh(sat)
        self.assertEqual(code, 0, said)
        self.assertEqual(sorted(sat.gets()), sorted(URLS.values()))
        self.assertEqual(self.folders(), ['2026-12-26'])
        kept = sorted(p.name for p in (self.root / '2026-12-26').iterdir())
        self.assertEqual(kept, sorted([*URLS, *(name + '.headers' for name in URLS)]))
        self.assertEqual((self.root / '2026-12-26' / 'Exigibles.csv').read_bytes(), newer.encode('cp1252'))
        data = json.loads(self.out.read_text(encoding='utf-8'))
        self.assertIn('NUE010101AA1', data['rfc'])
        self.assertEqual(data['lists'][0]['modified'], '2026-12-25T20:33:50-06:00')

    def test_the_first_refresh_downloads_and_builds(self):
        code, said = self.run_refresh(FakeSAT())
        self.assertEqual(code, 0, said)
        self.assertIn('PRU850505CD2', json.loads(self.out.read_text(encoding='utf-8'))['rfc'])

    def test_check_says_what_changed_and_downloads_nothing(self):
        self.built_now()
        sat = FakeSAT(modified={'Listado_completo_69-B.csv': 'Fri, 18 Dec 2026 16:20:34 GMT'})
        code, said = self.run_refresh(sat, '--check')
        self.assertEqual(code, 0, said)
        self.assertIn('Listado_completo_69-B.csv', said)
        self.assertNotIn('Exigibles.csv', said)
        self.assertEqual(sat.gets(), [])
        self.assertEqual(self.folders(), [])

    def test_a_folder_left_by_a_killed_download_is_cleared(self):
        stale = self.root / '.part-2026-12-26'
        stale.mkdir(parents=True)
        (stale / 'Exigibles.csv').write_bytes(b'half a file')
        code, said = self.run_refresh(FakeSAT())
        self.assertEqual(code, 0, said)
        self.assertEqual(self.folders(), ['2026-12-26'])

    def test_files_already_downloaded_are_built_without_downloading_them_again(self):
        fixtures.folder(self.root / '2026-12-20')  # the files the fake SAT serves, with their headers
        sat = FakeSAT()
        code, said = self.run_refresh(sat)
        self.assertEqual(code, 0, said)
        self.assertEqual(sat.gets(), [])
        self.assertEqual(self.folders(), ['2026-12-20'])
        self.assertIn('PRU850505CD2', json.loads(self.out.read_text(encoding='utf-8'))['rfc'])

    def test_a_refused_build_is_not_followed_by_another_download(self):
        sat = FakeSAT(texts={'Exigibles.csv': fixtures.text69([fixtures.row69(SUPUESTO='FIRMES')])})
        self.assertEqual(self.run_refresh(sat)[0], 1)
        self.assertEqual(self.run_refresh(sat)[0], 1)
        self.assertEqual(len(sat.gets()), 3)
        self.assertEqual(self.folders(), ['2026-12-26'])

    def test_a_raw_folder_inside_the_public_site_is_refused(self):
        # The site is played by a temporary folder, so that a broken refusal can't write into the real one.
        self.addCleanup(setattr, build, 'REPO', build.REPO)
        build.REPO = self.tmp / 'site'
        inside = build.REPO / 'raw'
        sat = FakeSAT()
        err = io.StringIO()
        with contextlib.redirect_stdout(io.StringIO()), contextlib.redirect_stderr(err):
            code = refresh.main([str(inside), '--out', str(self.out)], opener=sat, today='2026-12-26')
        self.assertEqual(code, 1)
        self.assertIn('inside the site', err.getvalue())
        self.assertEqual(sat.calls, [])
        self.assertFalse(inside.exists())

    def test_a_second_refresh_on_one_day_gets_its_own_folder(self):
        (self.root / '2026-12-26').mkdir(parents=True)
        code, said = self.run_refresh(FakeSAT())
        self.assertEqual(code, 0, said)
        self.assertEqual(self.folders(), ['2026-12-26', '2026-12-26-2'])


class Refusals(Case):
    def refused(self, sat, reason):
        self.built_now()
        before = self.out.read_bytes()
        code, said = self.run_refresh(sat)
        self.assertEqual(code, 1, said)
        self.assertIn(reason, said)
        self.assertEqual(self.folders(), [], 'a refused download left files behind')
        self.assertEqual(self.out.read_bytes(), before)

    def test_a_file_that_does_not_match_its_md5_is_not_kept(self):
        self.refused(FakeSAT(modified={'Exigibles.csv': 'Sat, 26 Dec 2026 02:33:50 GMT'},
                             md5={'Listado_69_B_Bis_Completo.csv': base64.b64encode(b'0' * 16).decode()}), 'MD5')

    def test_a_cut_download_is_not_kept(self):
        self.refused(FakeSAT(modified={'Exigibles.csv': 'Sat, 26 Dec 2026 02:33:50 GMT'},
                             length={'Exigibles.csv': 10 ** 6}), 'bytes')

    def test_a_file_over_the_limit_is_not_kept(self):
        limit, refresh.LIMIT = refresh.LIMIT, 1000
        self.addCleanup(setattr, refresh, 'LIMIT', limit)
        self.refused(FakeSAT(modified={'Exigibles.csv': 'Sat, 26 Dec 2026 02:33:50 GMT'}), 'limit')

    def test_no_answer_from_the_sat_is_said_and_changes_nothing(self):
        def down(url, method='GET'):
            raise urllib.error.URLError('timed out')
        self.refused(down, 'timed out')


if __name__ == '__main__':
    unittest.main()
