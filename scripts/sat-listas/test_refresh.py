"""Tests for refresh.py. Run: python3 -m unittest discover -s scripts/sat-listas -v

The SAT's host and the DOF's are played by fakes that serve made-up files, so nothing leaves this machine.
"""

import base64
import contextlib
import email.message
import hashlib
import html
import io
import json
import tempfile
import unicodedata
import unittest
import urllib.error
from datetime import date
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


class FakeDOF:
    """The DOF's data service: the notes of each day's editions, and the text of each notice."""

    DAY, TEXT = 'https://sidof.segob.gob.mx/dof/sidof/notas/', 'https://sidof.segob.gob.mx/notas/docFuente/'
    HOLIDAYS = {'2026-09-16', '2026-11-16', '2026-12-25'}  # the first two had no edition; the third had not come yet

    def __init__(self, notices=None, quiet=(), hollow=(), broken=(), titles=None, cut=0, down=False):
        self.notices = [fixtures.notice()] if notices is None else notices
        self.quiet, self.hollow, self.broken = set(quiet), set(hollow), set(broken)
        self.titles, self.cut, self.down = titles or {}, cut, down
        self.asked = {}  # how many times each address was asked for

    def __call__(self, url):
        self.asked[url] = self.asked.get(url, 0) + 1
        if self.down:
            raise urllib.error.URLError('timed out')
        if url.startswith(self.TEXT):
            body = next(n['html'] for n in self.notices if n['code'] == int(url[len(self.TEXT):]))
        else:
            day, month, year = url[len(self.DAY):].split('-')
            when = date(int(year), int(month), int(day))
            body = json.dumps(self.edition(when), ensure_ascii=False)
        body = body.encode('utf-8')
        return Response(body[:len(body) // 2] if self.asked[url] <= self.cut else body, {}, 'GET')

    def edition(self, when):
        """An edition each weekday, as in 2026, and in the evening of a weekend day that has a notice."""
        iso = when.isoformat()
        own = [{'codNota': n['code'], 'titulo': n['title']} for n in self.notices if n['date'] == iso]
        weekday = when.weekday() < 5
        notes = [{'codNota': 1, 'titulo': self.titles.get(iso, 'Acuerdo inventado')}, {'codNota': 2}] if weekday else []
        if iso in self.HOLIDAYS | self.quiet | self.broken:
            weekday, notes, own = False, [], []
        if iso in self.hollow:
            notes, own = [], []
        return {'messageCode': 500 if iso in self.broken else 200, 'response': 'OK', 'NotasMatutinas': notes, 'NotasVespertinas': own, 'NotasExtraordinarias': [],
                'imagenesDiario': [{'MAT': True}] * weekday + [{'VES': True}] * bool(own)}

    def days(self):
        return sorted('-'.join(reversed(url[len(self.DAY):].split('-'))) for url in self.asked if url.startswith(self.DAY))


class FakeSAT:
    """The three files, with the headers the real host sends: Content-Length, Content-MD5, Last-Modified."""

    def __init__(self, texts=None, modified=None, md5=None, length=None, dof=None):
        self.dof = dof or FakeDOF()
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
        if url.startswith('https://sidof.segob.gob.mx/'):
            return self.dof(url)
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
        self.addCleanup(setattr, refresh, 'WAITS', refresh.WAITS)
        refresh.WAITS = (0, 0)

    def built_now(self, to='2026-12-25'):
        """The index as built from the fixtures' files, as if refreshed before, with the DOF read to a day."""
        with contextlib.redirect_stdout(io.StringIO()):
            self.assertEqual(build.main([str(fixtures.folder(self.tmp / 'before')), str(fixtures.dof(self.tmp / 'before.json', to=to)),
                                         '--out', str(self.out)]), 0)

    def run_refresh(self, sat, *extra, today='2026-12-26'):
        out, err = io.StringIO(), io.StringIO()
        with contextlib.redirect_stdout(out), contextlib.redirect_stderr(err):
            code = refresh.main([str(self.root), '--out', str(self.out), *extra], opener=sat, today=today)
        return code, out.getvalue() + err.getvalue()

    def folders(self):
        """The folders of the SAT's files."""
        return sorted(p.name for p in self.root.iterdir() if p.name != 'dof-49-bis') if self.root.exists() else []

    def readings(self):
        """The files of the DOF's notices."""
        return sorted(p.name for p in (self.root / 'dof-49-bis').iterdir()) if (self.root / 'dof-49-bis').exists() else []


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


class TheDOF(Case):
    """The notices of article 49 Bis, which come from another host and have no file of their own."""

    NEW = fixtures.notice(code=5810001, when='2026-12-23', rfcs=('NOV030303CC3',))

    def test_the_first_refresh_reads_every_day_since_the_first_notice(self):
        dof = FakeDOF([fixtures.notice(), self.NEW])
        code, said = self.run_refresh(FakeSAT(dof=dof))
        self.assertEqual(code, 0, said)
        days = dof.days()
        self.assertEqual((days[0], days[-1], len(days)), ('2026-07-10', '2026-12-25', 169))
        self.assertEqual(self.readings(), ['2026-12-26.json'])
        saved = json.loads((self.root / 'dof-49-bis' / '2026-12-26.json').read_text(encoding='utf-8'))
        self.assertEqual(saved, {'from': '2026-07-10', 'to': '2026-12-25', 'notices': [fixtures.notice(), self.NEW]})
        self.assertIn('NOV030303CC3', json.loads(self.out.read_text(encoding='utf-8'))['rfc'])

    def test_a_new_notice_alone_is_built_without_downloading_the_files_again(self):
        self.built_now()
        fixtures.folder(self.root / '2026-12-20')
        sat = FakeSAT(dof=FakeDOF([fixtures.notice(), self.NEW]))
        code, said = self.run_refresh(sat)
        self.assertEqual(code, 0, said)
        self.assertIn('49 Bis', said)
        self.assertEqual(sat.gets(), [])
        self.assertIn('NOV030303CC3', json.loads(self.out.read_text(encoding='utf-8'))['rfc'])

    def test_check_counts_the_new_notices_and_keeps_nothing(self):
        self.built_now()
        dof, before = FakeDOF([fixtures.notice(), self.NEW]), self.out.read_bytes()
        code, said = self.run_refresh(FakeSAT(dof=dof), '--check')
        self.assertEqual(code, 0, said)
        self.assertIn('49 Bis: 1 new', said)
        self.assertEqual([url for url in dof.asked if url.startswith(dof.TEXT)], [])
        self.assertEqual((self.folders(), self.readings()), ([], []))
        self.assertEqual(self.out.read_bytes(), before)

    def test_check_finds_a_notice_of_a_day_that_was_read_before_the_dof_gave_it(self):
        self.built_now()
        self.assertIn('No file has changed', self.run_refresh(FakeSAT(), '--check')[1])
        late = fixtures.notice(code=5810000, when='2026-10-09', rfcs=('TAR040404DD4',))
        self.assertIn('49 Bis: 1 new', self.run_refresh(FakeSAT(dof=FakeDOF([fixtures.notice(), late])), '--check')[1])

    def test_the_day_of_the_run_waits_for_the_next_one(self):
        # Its editions may not be out yet, so the page can't say that it was read.
        today = fixtures.notice(code=5810003, when='2026-12-23', rfcs=('HOY060606FF6',))
        dof = FakeDOF([fixtures.notice(), today])
        code, said = self.run_refresh(FakeSAT(dof=dof), today='2026-12-23')
        self.assertEqual(code, 0, said)
        data = json.loads(self.out.read_text(encoding='utf-8'))
        self.assertEqual((dof.days()[-1], data['lists'][3]['stated']), ('2026-12-22', '2026-12-22'))
        self.assertNotIn('HOY060606FF6', data['rfc'])

    def test_a_run_with_nothing_new_moves_the_day_the_page_states(self):
        # What was read and held nothing is news too: without this, the page warns that its reading is old.
        self.built_now(to='2026-12-20')
        fixtures.folder(self.root / '2026-12-20')
        before = json.loads(self.out.read_text(encoding='utf-8'))
        sat = FakeSAT()
        code, said = self.run_refresh(sat)
        self.assertEqual(code, 0, said)
        after = json.loads(self.out.read_text(encoding='utf-8'))
        self.assertEqual((before['lists'][3]['stated'], after['lists'][3]['stated']), ('2026-12-20', '2026-12-25'))
        self.assertEqual((after['rfc'], sat.gets()), (before['rfc'], []))

    def test_check_says_up_to_which_day_the_page_was_read(self):
        self.built_now(to='2026-12-20')
        before = self.out.read_bytes()
        code, said = self.run_refresh(FakeSAT(), '--check')
        self.assertEqual(code, 0, said)
        self.assertTrue(said.startswith('No file has changed since the last build. Nothing was downloaded.\n'), said)
        self.assertIn('the page was built with the DOF read to 2026-12-20', said)
        self.assertEqual((self.folders(), self.readings(), self.out.read_bytes()), ([], [], before))

    def test_a_weekend_edition_is_read(self):
        saturday = fixtures.notice(code=5810002, when='2026-12-19', rfcs=('SAB050505EE5',))
        code, said = self.run_refresh(FakeSAT(dof=FakeDOF([fixtures.notice(), saturday])))
        self.assertEqual(code, 0, said)
        self.assertIn('SAB050505EE5', json.loads(self.out.read_text(encoding='utf-8'))['rfc'])

    def test_no_title_that_names_the_article_is_left_out_in_silence(self):
        usual = fixtures.TITLE_49
        for title in ('Aclaración al Oficio del artículo 49-BIS del Código Fiscal de la Federación',
                      usual.replace('Código Fiscal de la Federación', 'CFF'), usual.replace('ó', 'o'), usual.replace('49 Bis', '49&nbsp;Bis del CFF'),
                      'Oficio 1 sobre el Código Fiscal de la Federación, artículo 49 Bis', 'Acuerdo sobre el artículo 49 Bis de la Ley Inventada'):
            with self.subTest(title):
                code, said = self.run_refresh(FakeSAT(dof=FakeDOF([fixtures.notice(), dict(self.NEW, title=title)])))
                self.assertEqual(code, 1)
                self.assertIn('5810001 is of another kind', said)

    def test_the_usual_title_is_known_however_its_letters_are_written(self):
        for title in (html.escape(fixtures.TITLE_49).replace('ó', '&oacute;'), unicodedata.normalize('NFD', fixtures.TITLE_49)):
            with self.subTest(title):
                self.out.unlink(missing_ok=True)
                code, said = self.run_refresh(FakeSAT(dof=FakeDOF([dict(self.NEW, title=title)])))
                self.assertEqual(code, 0, said)

    def test_a_reply_cut_short_is_asked_for_again(self):
        code, said = self.run_refresh(FakeSAT(dof=FakeDOF(cut=2)))
        self.assertEqual(code, 0, said)
        self.assertIn('AVI010101AA1', json.loads(self.out.read_text(encoding='utf-8'))['rfc'])

    def not_read(self, dof, reason):
        self.built_now()
        fixtures.folder(self.root / '2026-12-20')
        before = self.out.read_bytes()
        code, said = self.run_refresh(FakeSAT(modified={'Exigibles.csv': 'Sat, 26 Dec 2026 02:33:50 GMT'}, dof=dof))
        self.assertEqual(code, 1, said)
        self.assertIn(reason, said)
        self.assertEqual(self.readings(), [])
        self.assertEqual(self.out.read_bytes(), before)

    def test_a_reply_always_cut_short_changes_nothing(self):
        self.not_read(FakeDOF(cut=3), "Couldn't read the DOF")

    def test_no_answer_from_the_dof_changes_nothing(self):
        self.not_read(FakeDOF(down=True), 'timed out')

    def test_an_edition_that_lists_no_notes_changes_nothing(self):
        self.not_read(FakeDOF(hollow=['2026-12-22']), '22-12-2026 doesn')

    def test_an_error_is_not_taken_for_a_day_without_an_edition(self):
        self.not_read(FakeDOF(broken=['2026-12-22']), 'code 500')

    def test_a_weekday_without_an_edition_that_is_no_holiday_changes_nothing(self):
        self.not_read(FakeDOF(quiet=['2026-12-22']), 'no edition on 2026-12-22')

    def test_the_holidays_are_those_on_which_2026_had_no_edition(self):
        had_none = ['2026-01-01', '2026-02-02', '2026-03-16', '2026-05-05', '2026-09-16', '2026-11-16']
        later = ['2026-12-25', '2027-01-01', '2027-02-01', '2027-03-15', '2027-11-15']
        for iso in had_none + later:
            self.assertTrue(refresh.holiday(date.fromisoformat(iso)), iso)
        for iso in ('2026-02-09', '2026-03-09', '2026-04-02', '2026-04-03', '2026-05-01', '2026-11-02', '2026-11-20', '2026-12-24', '2027-02-08'):
            self.assertFalse(refresh.holiday(date.fromisoformat(iso)), iso)

    def test_check_still_tells_of_the_files_when_the_dof_does_not_answer(self):
        self.built_now()
        sat = FakeSAT(modified={'Exigibles.csv': 'Sat, 26 Dec 2026 02:33:50 GMT'}, dof=FakeDOF(down=True))
        code, said = self.run_refresh(sat, '--check')
        self.assertEqual(code, 1)
        self.assertIn('Exigibles.csv: built from', said)
        self.assertIn("Couldn't read the DOF", said)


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
