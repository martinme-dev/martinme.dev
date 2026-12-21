"""Tests for build.py. Run: python3 -m unittest discover -s scripts/sat-listas -v

Every RFC, name and number here is made up.
"""

import base64
import contextlib
import csv
import hashlib
import html
import io
import json
import re
import tempfile
import unittest
from datetime import date
from pathlib import Path

import build

# The headers of the SAT's three files, as they were on 2026-11-29.
C69 = ('RFC', 'RAZON SOCIAL', 'TIPO PERSONA', 'SUPUESTO', 'FECHA DE PRIMERA PUBLICACION', 'ENTIDAD FEDERATIVA')
C69B = (
    'No', 'RFC', 'Nombre del Contribuyente', 'Situación del contribuyente',
    'Número y fecha de oficio global de presunción SAT', 'Publicación página SAT presuntos',
    'Número y fecha de oficio global de presunción DOF', 'Publicación DOF presuntos',
    'Número y fecha de oficio global de contribuyentes que desvirtuaron SAT', 'Publicación página SAT desvirtuados',
    'Número y fecha de oficio global de contribuyentes que desvirtuaron DOF', 'Publicación DOF desvirtuados',
    'Número y fecha de oficio global de definitivos SAT', 'Publicación página SAT definitivos',
    'Número y fecha de oficio global de definitivos DOF', 'Publicación DOF definitivos',
    'Número y fecha de oficio global de sentencia favorable SAT', 'Publicación página SAT sentencia favorable',
    'Número y fecha de oficio global de sentencia favorable DOF', 'Publicación DOF sentencia favorable',
)
CBIS = (
    'No.', 'RFC', 'Nombre del Contribuyente', 'Situación del contribuyente',
    'Número y fecha de oficio global definitivo SAT', 'Publicación página SAT definitivo',
    'Número y fecha de oficio global definitivo DOF', 'Publicación DOF definitivo',
    'Número y fecha de oficio global de sentencia favorable SAT', 'Publicación página SAT sentencia favorable',
    'Número y fecha de oficio global de sentencia favorable DOF', 'Publicación DOF sentencia favorable',
)

NAMES = ('EMPRESA FICTICIA, S.A. DE C.V.', 'PERSONA INVENTADA DE PRUEBA', 'OTRA SOCIEDAD SIMULADA SC')
TITLE_69B = 'Listado completo de contribuyentes (Artículo 69-B del CFF)'
TITLE_BIS = 'Listado completo de contribuyentes (Artículo 69-B Bis del CFF)'
LONG = '; los listados a que se hace mención, son de carácter público, y pueden ser consultados en el Portal del SAT'


def row69(**over):
    rec = {'RFC': 'EMP010101AB1', 'RAZON SOCIAL': NAMES[0], 'TIPO PERSONA': 'M', 'SUPUESTO': 'EXIGIBLES',
           'FECHA DE PRIMERA PUBLICACION': '15/03/2024', 'ENTIDAD FEDERATIVA': 'NUEVO LEON'}
    rec.update(over)
    return [rec[c] for c in C69]


def row69b(**over):
    rec = dict.fromkeys(C69B, '')
    rec.update({
        'No': '1', 'RFC': 'PRU850505CD2', 'Nombre del Contribuyente': NAMES[1], 'Situación del contribuyente': 'Definitivo',
        'Número y fecha de oficio global de presunción SAT': '500-39-00-02-02-2019-1111 de fecha 01 de marzo de 2019',
        'Publicación página SAT presuntos': '12/03/2019',
        'Número y fecha de oficio global de presunción DOF': '500-39-00-02-02-2019-1111 de fecha 01 de marzo de 2019',
        'Publicación DOF presuntos': '25/03/2019',
        'Número y fecha de oficio global de definitivos SAT': '500-39-00-02-02-2019-2222 de fecha 01 de julio de 2019',
        'Publicación página SAT definitivos': '05/07/2019',
        'Número y fecha de oficio global de definitivos DOF': '500-39-00-02-02-2019-2222 de fecha 01 de julio de 2019',
        'Publicación DOF definitivos': '25/07/2019',
    })
    rec.update(over)
    return [rec[c] for c in C69B]


def rowbis(**over):
    rec = dict.fromkeys(CBIS, '')
    rec.update({
        'No.': '1', 'RFC': 'FIC991231EF3', 'Nombre del Contribuyente': NAMES[2], 'Situación del contribuyente': 'Definitivo',
        'Número y fecha de oficio global definitivo SAT': '900-04-00-00-00-2025-1 de 14 de mayo de 2025',
        'Publicación página SAT definitivo': '14/05/2025',
        'Número y fecha de oficio global definitivo DOF': '900-04-00-00-00-2025-1 de 14 de mayo de 2025',
        'Publicación DOF definitivo': '30/05/2025',
    })
    rec.update(over)
    return [rec[c] for c in CBIS]


def table(width, preamble, header, rows):
    out = io.StringIO()
    writer = csv.writer(out, lineterminator='\r\n')
    for line in preamble:
        writer.writerow([line] + [''] * (width - 1))
    writer.writerow(header)
    writer.writerows(rows)
    return out.getvalue()


def text69(rows=None):
    return table(len(C69), [], C69, [row69()] if rows is None else rows)


def text69b(rows=None, stated='31 de octubre de 2026', title=TITLE_69B):
    first = 'Información actualizada al %s%s' % (stated, LONG)
    return table(len(C69B), [first, title], C69B, [row69b()] if rows is None else rows)


def textbis(rows=None, stated='09 de octubre de 2026', title=TITLE_BIS):
    return table(len(CBIS), ['Información actualizada al %s' % stated, title], CBIS, [rowbis()] if rows is None else rows)


MODIFIED = {
    'Exigibles.csv': 'Thu, 26 Nov 2026 02:33:50 GMT',
    'Listado_completo_69-B.csv': 'Wed, 18 Nov 2026 16:20:34 GMT',
    'Listado_69_B_Bis_Completo.csv': 'Mon, 12 Oct 2026 17:18:20 GMT',
}


def headers(body, modified, md5=None):
    """Response headers as `curl -D` saves them behind this Mac's proxy."""
    md5 = md5 or base64.b64encode(hashlib.md5(body).digest()).decode()
    return ('HTTP/1.1 200 Connection Established\r\n\r\nHTTP/1.1 200 OK\r\nContent-Length: %d\r\n'
            'Content-Type: application/vnd.ms-excel\r\nContent-MD5: %s\r\nLast-Modified: %s\r\n'
            'ETag: 0x8DF0000000000\r\n\r\n' % (len(body), md5, modified))


def folder(root, e69=None, b69=None, bis=None, encoding='cp1252', modified=None, md5=None, skip_headers=()):
    """A folder like repos/sat-listas/raw/<date>/: the three files and their saved headers."""
    root = Path(root)
    root.mkdir(parents=True, exist_ok=True)
    texts = {
        'Exigibles.csv': text69() if e69 is None else e69,
        'Listado_completo_69-B.csv': text69b() if b69 is None else b69,
        'Listado_69_B_Bis_Completo.csv': textbis() if bis is None else bis,
    }
    stamps = dict(MODIFIED, **(modified or {}))
    for name, text in texts.items():
        body = text.encode(encoding)
        (root / name).write_bytes(body)
        if name not in skip_headers:
            (root / (name + '.headers')).write_bytes(headers(body, stamps[name], (md5 or {}).get(name)).encode('ascii'))
    return root


NAME_49 = 'COMERCIALIZADORA IMAGINARIA, A.C.'
TITLE_49 = ('Oficio 500-05-00-00-00-2026-99999 mediante el cual se comunica el nombre y la clave en el Registro Federal de '
            'Contribuyentes a que se refiere la fracción X del artículo 49 Bis del Código Fiscal de la Federación.')
HEAD_49 = ('<tr><td>R.F.C.</td><td>Nombre, denominación o razón social del Contribuyente</td>'
           '<td>Número y fecha de oficio de resolución</td><td>Medio de notificación al contribuyente</td></tr>'
           '<tr><td>Estrados de la autoridad</td><td>Buzón tributario</td></tr>'
           '<tr><td>Fecha de fijación</td><td>Fecha en que surtió efectos la notificación</td>'
           '<td>Fecha de notificación</td><td>Fecha en que surtió efectos la notificación</td></tr>')


def notice(code=5793257, when='2026-07-10', rfcs=('AVI010101AA1',), title=TITLE_49, body=None, number='500-05-00-00-00-2026-99999'):
    """A notice of article 49 Bis as refresh.py saves it, its HTML in the shape of the 16 read on 2026-12-20."""
    rows = ''.join('<tr><td><p><span>%s</span></p></td><td>%s</td><td>500-39-00-2026-1 de fecha 1 de junio de 2026</td><td></td>'
                   '<td></td><td>2 de junio de 2026</td><td>5 de junio de 2026</td></tr>' % (html.escape(rfc), NAME_49) for rfc in rfcs)
    table_ = '<table>%s%s</table>' % (HEAD_49, rows) if body is None else body
    return {'code': code, 'date': when, 'title': title, 'html': '<html><body><p>OFICIO: %s</p><p>Anexo 1</p>%s</body></html>' % (number, table_)}


def dof(path, items=None, to='2026-12-20'):
    """The file of the DOF's notices, as refresh.py writes it."""
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    saved = {'from': '2026-07-10', 'to': to, 'notices': [notice()] if items is None else items}
    path.write_text(json.dumps(saved, ensure_ascii=False), encoding='utf-8')
    return path


class Case(unittest.TestCase):
    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp())
        self.out = self.tmp / 'out' / 'sat-listas.json'

    def run_build(self, raw, *extra, notices=None):
        notices = notices or dof(self.tmp / 'dof.json')
        err = io.StringIO()
        with contextlib.redirect_stdout(io.StringIO()), contextlib.redirect_stderr(err):
            code = build.main([str(raw), str(notices), '--out', str(self.out), *extra])
        return code, err.getvalue()

    def built(self, raw, *extra, notices=None):
        code, err = self.run_build(raw, *extra, notices=notices)
        self.assertEqual(code, 0, err)
        return json.loads(self.out.read_text(encoding='utf-8'))

    def refused(self, raw, reason, *extra, notices=None):
        before = self.out.read_bytes() if self.out.exists() else None
        code, err = self.run_build(raw, *extra, notices=notices)
        self.assertEqual(code, 1)
        self.assertIn('Refused', err)
        self.assertIn(reason, err)
        self.assertEqual(self.out.read_bytes() if self.out.exists() else None, before, 'a refused build wrote')
        return err


class TheIndex(Case):
    def test_each_list_gives_its_status_and_dated_stages(self):
        data = self.built(folder(self.tmp / 'raw'))
        self.assertEqual(data['rfc'], {
            'AVI010101AA1': [['49 Bis', 'Comprobantes falsos', [['Publicación', '', '2026-07-10']], 5793257]],
            'EMP010101AB1': [['69', 'Exigible', [['Primera publicación', '2024-03-15', '']]]],
            'FIC991231EF3': [['69-B Bis', 'Definitivo', [['Definitivo', '2025-05-14', '2025-05-30']]]],
            'PRU850505CD2': [['69-B', 'Definitivo', [['Presunto', '2019-03-12', '2019-03-25'],
                                                     ['Definitivo', '2019-07-05', '2019-07-25']]]],
        })

    def test_the_lists_say_where_and_when_they_come_from(self):
        raw = folder(self.tmp / 'raw')
        lists = {item['key']: item for item in self.built(raw)['lists']}
        self.assertEqual([item['key'] for item in self.built(raw)['lists']], ['69', '69-B', '69-B Bis', '49 Bis'])
        b = lists['69-B']
        self.assertEqual(b['file'], 'Listado_completo_69-B.csv')
        self.assertEqual(b['url'], 'https://wu1agsprosta001.blob.core.windows.net/agsc-publicaciones/Datos_abiertos/Documents_AGAFF/Listado_completo_69-B.csv')
        self.assertEqual(b['modified'], '2026-11-18T10:20:34-06:00')
        self.assertEqual(b['stated'], '2026-10-31')
        self.assertEqual(b['sha256'], hashlib.sha256((raw / 'Listado_completo_69-B.csv').read_bytes()).hexdigest())
        self.assertEqual((b['rows'], b['rfcs'], b['skipped'], b['unreadable']), (1, 1, 0, 0))
        self.assertEqual(b['statuses'], {'Definitivo': 1})
        # The SAT's time is UTC; the page shows central Mexico's, which is six hours behind all year.
        self.assertEqual(lists['69']['modified'], '2026-11-25T20:33:50-06:00')
        self.assertIsNone(lists['69']['stated'])
        self.assertEqual(lists['69-B Bis']['stated'], '2026-10-09')

    def test_no_name_reaches_the_output(self):
        self.built(folder(self.tmp / 'raw'))
        text = self.out.read_text(encoding='utf-8')
        for name in (*NAMES, NAME_49):
            self.assertNotIn(name, text)
        self.assertNotIn('FICTICIA', text)
        self.assertNotIn('500-39-00', text)  # nor the numbers of the SAT's notices

    def test_the_same_files_give_the_same_bytes(self):
        raw = folder(self.tmp / 'raw')
        self.built(raw)
        first = self.out.read_bytes()
        self.out.unlink()
        self.built(raw)
        self.assertEqual(self.out.read_bytes(), first)

    def test_one_rfc_per_line_so_a_refresh_diffs_by_rfc(self):
        self.built(folder(self.tmp / 'raw'))
        lines = self.out.read_text(encoding='utf-8').splitlines()
        self.assertEqual(sum(1 for line in lines if line.lstrip().startswith('"PRU850505CD2"')), 1)
        self.assertEqual(sum(1 for line in lines if line.lstrip().startswith('"EMP010101AB1"')), 1)

    def test_an_rfc_on_two_lists_keeps_both_entries(self):
        raw = folder(self.tmp / 'raw', e69=text69([row69(RFC='PRU850505CD2')]))
        self.assertEqual([entry[0] for entry in self.built(raw)['rfc']['PRU850505CD2']], ['69', '69-B'])

    def test_two_rows_of_one_rfc_keep_both_entries(self):
        second = row69b(**{'Situación del contribuyente': 'Sentencia Favorable',
                           'Publicación página SAT sentencia favorable': '09/08/2023',
                           'Publicación DOF sentencia favorable': '20/10/2023'})
        raw = folder(self.tmp / 'raw', b69=text69b([row69b(), second]))
        entries = self.built(raw)['rfc']['PRU850505CD2']
        self.assertEqual([entry[1] for entry in entries], ['Definitivo', 'Sentencia favorable'])
        self.assertEqual(entries[1][2][-1], ['Sentencia favorable', '2023-08-09', '2023-10-20'])

    def test_rows_that_differ_only_in_what_is_dropped_give_one_entry(self):
        twin = row69b(**{'No': '2', 'Nombre del Contribuyente': 'OTRO NOMBRE INVENTADO',
                         'Número y fecha de oficio global de definitivos SAT': '500-39-00-02-02-2019-3333'})
        raw = folder(self.tmp / 'raw', b69=text69b([row69b(), twin]))
        data = self.built(raw)
        self.assertEqual(len(data['rfc']['PRU850505CD2']), 1)
        self.assertEqual(data['lists'][1]['rows'], 2)

    def test_a_stage_with_no_date_is_left_out(self):
        raw = folder(self.tmp / 'raw', b69=text69b([row69b(**{
            'Situación del contribuyente': 'Presunto', 'Publicación página SAT definitivos': '',
            'Publicación DOF definitivos': ''})]))
        self.assertEqual(self.built(raw)['rfc']['PRU850505CD2'],
                         [['69-B', 'Presunto', [['Presunto', '2019-03-12', '2019-03-25']]]])

    def test_statuses_are_counted_with_the_label_shown(self):
        rows = [row69b(), row69b(RFC='AAA010101AA1', **{'Situación del contribuyente': 'Sentencia Favorable'}),
                row69b(RFC='BBB010101BB2', **{'Situación del contribuyente': 'Desvirtuado'}),
                row69b(RFC='CCC010101CC3', **{'Situación del contribuyente': 'Presunto'})]
        data = self.built(folder(self.tmp / 'raw', b69=text69b(rows)))
        self.assertEqual(data['lists'][1]['statuses'],
                         {'Definitivo': 1, 'Desvirtuado': 1, 'Presunto': 1, 'Sentencia favorable': 1})

    def test_rfcs_with_enye_and_ampersand_survive_both_encodings(self):
        rows = [row69(RFC='ÑAÑ010101AA1'), row69(RFC='A&B010101AA2')]
        for encoding in ('cp1252', 'utf-8'):
            with self.subTest(encoding=encoding):
                raw = folder(self.tmp / encoding, e69=text69(rows), encoding=encoding)
                self.assertEqual(sorted(self.built(raw)['rfc']), ['A&B010101AA2', 'AVI010101AA1', 'FIC991231EF3', 'PRU850505CD2', 'ÑAÑ010101AA1'])

    def test_spaces_around_an_rfc_are_dropped(self):
        raw = folder(self.tmp / 'raw', e69=text69([row69(RFC=' EMP010101AB1 ')]))
        self.assertIn('EMP010101AB1', self.built(raw)['rfc'])

    def test_an_rfc_in_lowercase_or_with_a_space_or_hyphen_inside_is_read(self):
        raw = folder(self.tmp / 'raw', e69=text69([row69(RFC='emp010101ab1'), row69(RFC='AAA 010101-AA1')]))
        self.assertEqual(sorted(self.built(raw)['rfc']), ['AAA010101AA1', 'AVI010101AA1', 'EMP010101AB1', 'FIC991231EF3', 'PRU850505CD2'])


class RowsWithoutRfc(Case):
    def test_a_row_without_a_real_rfc_is_skipped_and_counted(self):
        rows = [row69b(RFC='AAA0%02d101AA1' % n) for n in range(1, 25)] + [row69b(RFC='XXXXXXXXXXXX')]
        data = self.built(folder(self.tmp / 'raw', b69=text69b(rows)))
        self.assertNotIn('XXXXXXXXXXXX', data['rfc'])
        self.assertEqual((data['lists'][1]['rows'], data['lists'][1]['skipped'], data['lists'][1]['rfcs']), (25, 1, 24))

    def test_many_rows_without_an_rfc_stop_the_build(self):
        rows = [row69b(RFC='AAA0%02d101AA1' % n) for n in range(1, 10)] + [row69b(RFC='XXXXXXXXXXX')]
        self.refused(folder(self.tmp / 'raw', b69=text69b(rows)), 'no RFC')

    def test_anything_else_in_place_of_an_rfc_stops_the_build_without_printing_it(self):
        rows = [row69b(RFC='AAA0%02d101AA1' % n) for n in range(1, 30)] + [row69b(RFC='NOMBRE EN LUGAR DE RFC')]
        err = self.refused(folder(self.tmp / 'raw', b69=text69b(rows)), 'row 33')
        self.assertNotIn('NOMBRE EN LUGAR DE RFC', err)


class Dates(unittest.TestCase):
    def test_how_each_cell_of_the_files_is_read(self):
        table_ = {
            '': '',
            '25/01/2024': '2024-01-25',
            ' 05/07/2024 ': '2024-07-05',
            # Two publications in one cell, in either order: both kept, oldest first.
            '25/05/2022 - 26/04/2021': '2021-04-26 2022-05-25',
            '17/10/2019    27/08/2018': '2018-08-27 2019-10-17',
            '01-12-2023- 23/05/2023': '2023-05-23 2023-12-01',
            '14/05/19 - 21/11/2017': '2017-11-21 2019-05-14',
            '25/01/2024 - 25/01/2024': '2024-01-25',
            # What can't be read for sure is not guessed.
            '13-03-206': '?',
            '44014': '?',
            '31/02/2024': '?',
            '25/01/2024 - 31/02/2024': '?',  # half a cell is not the cell
            '25/01/2024 (corregida)': '?',
            '1/1/24': '2024-01-01',
            # A year outside the lists' life: none began before 2014, and no date follows the file.
            '05/07/99': '?',
            '13/03/2106': '?',
            '31/12/2013': '?',
            '19/11/2026': '?',
            '18/11/2026': '2026-11-18',
        }
        for cell, want in table_.items():
            with self.subTest(cell=cell):
                self.assertEqual(build.dates(cell, date(2026, 11, 18)), want)


class UnreadableDates(Case):
    def test_an_unreadable_date_is_marked_and_counted_not_fatal(self):
        raw = folder(self.tmp / 'raw', b69=text69b([row69b(**{'Publicación DOF presuntos': '44014'})]))
        data = self.built(raw)
        self.assertEqual(data['rfc']['PRU850505CD2'][0][2][0], ['Presunto', '2019-03-12', '?'])
        self.assertEqual(data['lists'][1]['unreadable'], 1)


class Refusals(Case):
    def test_a_new_status_stops_the_build(self):
        raw = folder(self.tmp / 'raw', b69=text69b([row69b(**{'Situación del contribuyente': 'Cancelado'})]))
        self.refused(raw, "'Cancelado'")

    def test_a_changed_column_stops_the_build(self):
        changed = text69b().replace('Publicación DOF presuntos', 'Publicación en el DOF presuntos')
        self.refused(folder(self.tmp / 'raw', b69=changed), 'Publicación DOF presuntos')

    def test_a_short_row_stops_the_build(self):
        short = text69b() + '2,AAA010101AA1,NOMBRE,Definitivo\r\n'
        self.refused(folder(self.tmp / 'raw', b69=short), 'fields')

    def test_a_file_with_another_list_under_its_name_stops_the_build(self):
        self.refused(folder(self.tmp / 'raw', b69=text69b(title=TITLE_BIS)), 'Artículo 69-B del CFF')

    def test_a_file_without_its_date_line_stops_the_build(self):
        undated = text69b(stated='').replace('Información actualizada al ', 'Información del listado')
        self.refused(folder(self.tmp / 'raw', b69=undated), 'Información actualizada al')

    def test_exigibles_with_another_supuesto_stops_the_build(self):
        self.refused(folder(self.tmp / 'raw', e69=text69([row69(SUPUESTO='FIRMES')])), "'FIRMES'")

    def test_a_file_that_does_not_match_its_md5_stops_the_build(self):
        raw = folder(self.tmp / 'raw', md5={'Exigibles.csv': base64.b64encode(b'0' * 16).decode()})
        self.refused(raw, 'MD5')

    def test_a_file_without_its_headers_stops_the_build(self):
        self.refused(folder(self.tmp / 'raw', skip_headers=('Exigibles.csv',)), 'Exigibles.csv.headers')

    def test_a_missing_file_stops_the_build(self):
        raw = folder(self.tmp / 'raw')
        (raw / 'Listado_69_B_Bis_Completo.csv').unlink()
        self.refused(raw, 'Listado_69_B_Bis_Completo.csv')

    def test_a_file_without_its_header_is_refused_without_printing_a_row(self):
        headless = text69([row69(), row69(RFC='AAA010101AA1')]).split('\r\n', 1)[1]
        err = self.refused(folder(self.tmp / 'raw', e69=headless), 'columns')
        for cell in (NAMES[0], 'EMP010101AB1', 'NUEVO LEON'):
            self.assertNotIn(cell, err)

    def test_a_file_that_starts_with_a_row_is_refused_without_printing_it(self):
        rowfirst = table(len(C69B), [], row69b(), [row69b()])
        err = self.refused(folder(self.tmp / 'raw', b69=rowfirst), 'Información actualizada al')
        self.assertNotIn(NAMES[1], err)
        self.assertNotIn('PRU850505CD2', err)

    def test_many_unreadable_dates_stop_the_build(self):
        rows = [row69b(RFC='AAA0%02d101AA1' % n, **{'Publicación DOF desvirtuados': 'N/A'}) for n in range(1, 21)]
        self.refused(folder(self.tmp / 'raw', b69=text69b(rows)), 'unreadable')

    def test_a_list_with_no_rfc_stops_the_build(self):
        self.refused(folder(self.tmp / 'raw', bis=textbis([])), 'no rows')


class Article49Bis(Case):
    """The taxpayers whose invoices the SAT found false, each named in its own notice in the DOF."""

    def test_the_list_says_how_many_notices_it_read_and_up_to_which_day(self):
        items = [notice(), notice(code=5803162, when='2026-11-06', rfcs=('OTR020202BB2',))]
        path = dof(self.tmp / 'two.json', items)
        listed = self.built(folder(self.tmp / 'raw'), notices=path)['lists'][3]
        self.assertEqual((listed['rows'], listed['rfcs'], listed['stated'], listed['modified']), (2, 2, '2026-12-20', None))
        self.assertEqual(listed['notices'], [5793257, 5803162])
        self.assertEqual(listed['statuses'], {'Comprobantes falsos': 2})
        self.assertEqual(listed['sha256'], hashlib.sha256(path.read_bytes()).hexdigest())

    def test_a_notice_that_names_two_gives_both(self):
        data = self.built(folder(self.tmp / 'raw'), notices=dof(self.tmp / 'n.json', [notice(rfcs=('AVI010101AA1', 'A&Ñ020202BB2'))]))
        self.assertIn('AVI010101AA1', data['rfc'])
        self.assertIn('A&Ñ020202BB2', data['rfc'])
        self.assertEqual((data['lists'][3]['rows'], data['lists'][3]['rfcs']), (1, 2))

    def test_an_rfc_also_on_another_list_keeps_both(self):
        data = self.built(folder(self.tmp / 'raw'), notices=dof(self.tmp / 'n.json', [notice(rfcs=('PRU850505CD2',))]))
        self.assertEqual([entry[0] for entry in data['rfc']['PRU850505CD2']], ['69-B', '49 Bis'])

    def test_a_notice_of_another_kind_stops_the_build(self):
        for title in ('Oficio 500-05-2027-1 mediante el cual se deja sin efectos el del artículo 49 Bis del Código Fiscal de la Federación.',
                      TITLE_49[:-1] + ', y se deja sin efectos.', 'Aclaración al ' + TITLE_49):
            with self.subTest(title):
                other = notice(code=5900001, title=title)
                self.refused(folder(self.tmp / 'raw'), '5900001', notices=dof(self.tmp / 'n.json', [notice(), other]))

    def test_a_table_that_is_not_the_one_expected_stops_the_build_without_printing_it(self):
        row = '<tr><td>%s</td><td>' + NAME_49 + '</td></tr>'
        for reason, body in {
            'no table': '<p>' + NAME_49 + '</p>',
            'two tables': '<table>%s%s</table>' % (HEAD_49, row % 'AVI010101AA1') * 2,
            'another header': '<table>%s</table>' % (row % 'Clave' + row % 'x' + row % 'x' + row % 'AVI010101AA1'),
            'nobody named': '<table>%s</table>' % HEAD_49,
            'a row with no RFC': '<table>%s%s%s</table>' % (HEAD_49, row % 'AVI010101AA1', row % 'CLAVE RARA'),
        }.items():
            with self.subTest(reason):
                err = self.refused(folder(self.tmp / 'raw'), '5793257', notices=dof(self.tmp / 'n.json', [notice(body=body)]))
                self.assertNotIn('IMAGINARIA', err)
                self.assertNotIn('CLAVE RARA', err)

    def test_a_table_of_another_shape_never_loses_a_taxpayer_in_silence(self):
        head = re.findall('<tr>.*?</tr>', HEAD_49)
        rows = ['<tr><td>%s</td><td>x</td></tr>' % rfc for rfc in ('AVI010101AA1', 'OTR020202BB2', 'TER030303CC3')]
        for reason, body in {
            'a header of two rows': head[:2] + rows[:2],
            'a header of one row': head[:1] + rows,
            'a row that never closes': head + [rows[0], rows[1].replace('</tr>', ''), rows[2]],
            'a table inside a cell': head + [rows[0], '<tr><td><table>%s</table></td></tr>' % rows[1], rows[2]],
        }.items():
            with self.subTest(reason):
                one = notice(body='<table>%s</table>' % ''.join(body))
                self.refused(folder(self.tmp / 'raw'), '5793257', notices=dof(self.tmp / 'n.json', [one]))

    def test_a_taxpayer_named_outside_the_table_stops_the_build(self):
        one = notice(body='<p>Y también OTR020202BB2.</p><table>%s<tr><td>AVI010101AA1</td></tr></table>' % HEAD_49)
        self.assertNotIn('OTR020202BB2', self.refused(folder(self.tmp / 'raw'), '5793257', notices=dof(self.tmp / 'n.json', [one])))

    def test_the_text_of_another_notice_stops_the_build(self):
        # The service gave one page for two codes: the second taxpayer would be lost.
        self.refused(folder(self.tmp / 'raw'), '5793257', notices=dof(self.tmp / 'n.json', [notice(number='500-05-00-00-00-2026-11111')]))

    def test_a_notice_dated_outside_the_days_read_stops_the_build(self):
        for when in ('2026-07-09', '2026-12-21', '10/07/2026'):
            with self.subTest(when):
                self.refused(folder(self.tmp / 'raw'), '5793257', notices=dof(self.tmp / 'n.json', [notice(when=when)]))

    def test_no_notices_or_no_file_stop_the_build(self):
        self.refused(folder(self.tmp / 'raw'), 'no notice', notices=dof(self.tmp / 'n.json', []))
        self.refused(folder(self.tmp / 'raw'), 'missing.json', notices=self.tmp / 'missing.json')
        cut = self.tmp / 'cut.json'
        cut.write_text('{"from": "2026-07-10", "to": "2026-', encoding='utf-8')
        self.refused(folder(self.tmp / 'raw'), 'cut.json', notices=cut)

    def test_a_notice_of_the_last_build_that_is_gone_is_refused_unless_forced(self):
        two = dof(self.tmp / 'two.json', [notice(), notice(code=5803162, when='2026-11-06', rfcs=('OTR020202BB2',))])
        self.built(folder(self.tmp / 'raw'), notices=two)
        # As many as before, but one of them is another: a count alone would not see it.
        swapped = dof(self.tmp / 'swapped.json', [notice(), notice(code=5804505, when='2026-11-20', rfcs=('TER030303CC3',))])
        self.refused(folder(self.tmp / 'raw'), '5803162', notices=swapped)
        self.assertEqual(self.built(folder(self.tmp / 'raw'), '--force', notices=swapped)['lists'][3]['notices'], [5793257, 5804505])


class AgainstTheLastBuild(Case):
    def test_older_files_than_the_last_build_are_refused_unless_forced(self):
        self.built(folder(self.tmp / 'new'))
        old = folder(self.tmp / 'old', modified={'Listado_completo_69-B.csv': 'Sat, 31 Oct 2026 16:20:34 GMT'})
        self.refused(old, 'older')
        self.assertEqual(self.built(old, '--force')['lists'][1]['modified'], '2026-10-31T10:20:34-06:00')

    def test_a_stated_date_that_goes_back_is_refused_unless_forced(self):
        self.built(folder(self.tmp / 'new'))
        back = folder(self.tmp / 'back', b69=text69b(stated='30 de septiembre de 2026'),
                      modified={'Listado_completo_69-B.csv': 'Fri, 20 Nov 2026 16:20:34 GMT'})
        self.refused(back, 'goes back')
        self.assertEqual(self.built(back, '--force')['lists'][1]['stated'], '2026-09-30')

    def test_a_list_half_as_long_as_the_last_build_is_refused(self):
        rows = [row69(RFC='AAA0%02d101AA1' % n) for n in range(1, 11)]
        self.built(folder(self.tmp / 'long', e69=text69(rows)))
        self.refused(folder(self.tmp / 'short', e69=text69(rows[:4])), 'half')

    def test_a_refresh_with_new_files_is_built(self):
        self.built(folder(self.tmp / 'first'))
        later = folder(self.tmp / 'later', e69=text69([row69(), row69(RFC='AAA010101AA1')]),
                       modified={'Exigibles.csv': 'Sat, 26 Dec 2026 02:33:50 GMT'})
        self.assertIn('AAA010101AA1', self.built(later)['rfc'])


if __name__ == '__main__':
    unittest.main()
