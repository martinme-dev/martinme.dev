"""Tests for build.py. Run: python3 -m unittest discover -s scripts/licitaciones -v"""

import contextlib
import csv
import hashlib
import io
import json
import tempfile
import unittest
from datetime import datetime
from pathlib import Path

import build

DETAIL = 'https://comprasmx.buengobierno.gob.mx/sitiopublico/#/sitiopublico/detalle/'
FIRST = 'LA-50-GYR-050GYR001-N-1-2026'


def row(**overrides):
    """One row of the official file. Every value is made up."""
    rec = dict.fromkeys(build.COLUMNS, '')
    rec.update({
        'Orden de gobierno': 'APF',
        'Clave Institución': '050GYR',
        'Siglas de la Institución': 'IMSS',
        'Institución': 'INSTITUTO MEXICANO DEL SEGURO SOCIAL',
        'Nombre de la UC': 'COORDINACIÓN DE ABASTECIMIENTO',
        'Código del expediente': 'E-2026-00000001',
        'Tipo elemento': 'PROCEDIMIENTO DE CONTRATACIÓN',
        'Tipo Procedimiento': 'LICITACIÓN PÚBLICA',
        'Número de procedimiento/proyecto': FIRST,
        'Nombre anuncio': 'SERVICIO DE LIMPIEZA',
        'Descripción anuncio': 'SERVICIO DE LIMPIEZA DE OFICINAS EN TRES SEDES',
        'Operador anuncio': 'PERSONA DE PRUEBA',
        'Correo anuncio': 'prueba@example.org',
        'Partida específica': '35801',
        'Tipo de contratación': 'SERVICIOS',
        'Carácter del anuncio': 'NACIONAL',
        'Entidad Federativa': 'NUEVO LEÓN',
        'Fecha publicación': '2026-11-20 09:00:00',
        'Estatus procedimiento': 'VIGENTE',
        'Fecha apertura': '2026-12-04 10:00:00',
        'Fecha y hora junta de aclaraciones': '2026-11-27 10:00:00',
        'Dirección del anuncio': DETAIL + '0123456789abcdef0123456789abcdef/procedimiento',
    })
    rec.update(overrides)
    return rec


def other(number, **overrides):
    """A second procedure, with its own file and number."""
    values = {
        'Código del expediente': 'E-2026-0000%04d' % number,
        'Número de procedimiento/proyecto': 'LA-50-GYR-050GYR001-N-%d-2026' % number,
    }
    values.update(overrides)
    return row(**values)


class FileCase(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.folder = Path(folder.name)
        self.out = self.folder / 'out' / 'licitaciones.json'

    def save(self, rows, columns=None, name='EXPEDIENTES_2026.CSV'):
        columns = columns or build.COLUMNS
        path = self.folder / name
        with open(path, 'w', encoding='latin-1', newline='') as f:
            writer = csv.writer(f)
            writer.writerow(columns)
            for rec in rows:
                writer.writerow([rec.get(c, '') for c in columns])
        return path

    def run_build(self, *args):
        said = io.StringIO()
        with contextlib.redirect_stdout(said), contextlib.redirect_stderr(said):
            code = build.main([str(a) for a in args] + ['--out', str(self.out)])
        return code, said.getvalue()

    def run_main(self, rows, *flags):
        code, said = self.run_build(self.save(rows), *flags)
        return code, self.out, said

    def written(self):
        return json.loads(self.out.read_text(encoding='utf-8'))


class ReadsTheOfficialFile(FileCase):
    def test_knows_the_38_columns_of_the_official_file(self):
        self.assertEqual(len(build.COLUMNS), 38)
        self.assertEqual(build.COLUMNS[0], 'Orden de gobierno')
        self.assertEqual(build.COLUMNS[21], 'Número de procedimiento/proyecto')
        self.assertEqual(build.COLUMNS[-1], 'Dirección del anuncio')

    def test_reads_accented_text_from_a_latin1_file(self):
        rows = build.read(self.save([row()]))
        self.assertEqual(rows[0]['Nombre de la UC'], 'COORDINACIÓN DE ABASTECIMIENTO')

    def test_refuses_a_file_whose_columns_changed(self):
        renamed = [c if c != 'Fecha apertura' else 'Fecha de apertura' for c in build.COLUMNS]
        with self.assertRaises(build.BadFile) as caught:
            build.read(self.save([], columns=renamed))
        self.assertIn('Fecha apertura', str(caught.exception))

    def test_refuses_a_row_with_too_few_fields(self):
        path = self.save([row()])
        with open(path, 'a', encoding='latin-1', newline='') as f:
            f.write('APF,06,HACIENDA\r\n')
        with self.assertRaises(build.BadFile) as caught:
            build.read(path)
        self.assertIn('EXPEDIENTES_2026.CSV row 3', str(caught.exception))

    def test_drops_the_public_servants_name_and_email(self):
        rows = build.read(self.save([row()]))
        self.assertNotIn('Operador anuncio', rows[0])
        self.assertNotIn('Correo anuncio', rows[0])

    def test_takes_the_public_servants_name_out_of_a_description(self):
        typed = row(**{'Descripción anuncio': 'LIMPIEZA. INFORMES CON Persona  de Prueba, EXT. 12'})
        rows = build.read(self.save([typed]))
        self.assertEqual(rows[0]['Descripción anuncio'], 'LIMPIEZA. INFORMES CON [nombre omitido], EXT. 12')

    def test_takes_the_public_servants_email_out_of_a_title(self):
        typed = row(**{'Nombre anuncio': 'LIMPIEZA (PRUEBA@EXAMPLE.ORG)'})
        rows = build.read(self.save([typed]))
        self.assertEqual(rows[0]['Nombre anuncio'], 'LIMPIEZA ([correo omitido])')

    def test_takes_any_email_address_out_of_the_text_it_keeps(self):
        typed = row(**{'Descripción anuncio': 'DUDAS A otra.persona@example.com ANTES DEL LUNES'})
        rows = build.read(self.save([typed]))
        self.assertEqual(rows[0]['Descripción anuncio'], 'DUDAS A [correo omitido] ANTES DEL LUNES')

    def test_leaves_alone_a_text_that_only_resembles_a_short_name(self):
        short = row(**{'Operador anuncio': 'ANA', 'Descripción anuncio': 'LIMPIEZA DE VENTANAS Y PERSIANAS'})
        rows = build.read(self.save([short]))
        self.assertEqual(rows[0]['Descripción anuncio'], 'LIMPIEZA DE VENTANAS Y PERSIANAS')


class CleansText(unittest.TestCase):
    def test_turns_control_characters_and_runs_of_spaces_into_one_space(self):
        self.assertEqual(build.clean('  OBRA\x81 PÚBLICA \t\n EN\x8dTRAMO  '), 'OBRA PÚBLICA EN TRAMO')


class FindsWhatIsOpen(unittest.TestCase):
    def numbers(self, rows):
        return [item['id'] for item in build.open_list(rows)[1]]

    def test_the_date_of_the_data_is_the_newest_publication(self):
        rows = [row(), other(2, **{'Fecha publicación': '2026-11-26 17:40:15'})]
        self.assertEqual(build.open_list(rows)[0], datetime(2026, 11, 26, 17, 40, 15))

    def test_keeps_a_procedure_that_is_open_and_closes_later(self):
        self.assertEqual(self.numbers([row()]), [FIRST])

    def test_keeps_every_status_that_still_takes_proposals(self):
        statuses = ['VIGENTE', 'EN ACLARACIONES', 'EN REPREGUNTAS', 'EN ATENCIÓN DE PREGUNTAS']
        rows = [other(n, **{'Estatus procedimiento': s}) for n, s in enumerate(statuses, 1)]
        self.assertEqual(len(self.numbers(rows)), 4)

    def test_leaves_out_every_status_that_no_longer_takes_proposals(self):
        statuses = ['EN DECISIÓN DE FALLO', 'EN APERTURA', 'EN EVALUACIÓN', 'PENDIENTE DE APERTURA', 'SUSPENDIDO',
                    'EXPIRADO', 'ADJUDICADO', 'ADJUDICADO PARCIAL', 'CANCELADO', 'DESIERTO', 'FINALIZADO', 'EN OSD']
        rows = [row()] + [other(n, **{'Estatus procedimiento': s}) for n, s in enumerate(statuses, 2)]
        self.assertEqual(self.numbers(rows), [FIRST])

    def test_refuses_a_status_it_has_never_seen(self):
        with self.assertRaises(build.BadFile) as caught:
            build.open_list([row(), other(2, **{'Estatus procedimiento': 'EN SUBASTA'})])
        self.assertIn("'EN SUBASTA'", str(caught.exception))
        self.assertIn('row 3', str(caught.exception))

    def test_leaves_out_a_procedure_that_closed_before_the_date_of_the_data(self):
        closed = other(2, **{'Fecha apertura': '2026-11-20 08:59:59'})
        self.assertEqual(self.numbers([row(), closed]), [FIRST])

    def test_leaves_out_a_procedure_that_closes_at_the_very_date_of_the_data(self):
        closing = other(2, **{'Fecha apertura': '2026-11-20 09:00:00'})
        self.assertEqual(self.numbers([row(), closing]), [FIRST])

    def test_leaves_out_a_draft_of_a_call_which_has_no_closing_date(self):
        draft = other(2, **{'Tipo elemento': 'PROYECTO DE CONVOCATORIA', 'Fecha apertura': ''})
        self.assertEqual(self.numbers([row(), draft]), [FIRST])

    def test_a_procedure_with_two_budget_lines_appears_once(self):
        rows = [row(), row(**{'Partida específica': '35901'})]
        self.assertEqual(self.numbers(rows), [FIRST])

    def test_the_same_row_twice_appears_once(self):
        self.assertEqual(self.numbers([row(), row()]), [FIRST])

    def test_refuses_two_rows_of_one_procedure_that_tell_different_things(self):
        changed = row(**{'Nombre anuncio': 'SERVICIO DE JARDINERÍA'})
        with self.assertRaises(build.BadFile) as caught:
            build.open_list([row(), changed])
        self.assertIn(FIRST, str(caught.exception))
        self.assertIn('row 3', str(caught.exception))

    def test_sorts_by_closing_date_and_then_by_number(self):
        rows = [
            other(3, **{'Fecha apertura': '2026-12-09 10:00:00'}),
            other(2, **{'Fecha apertura': '2026-12-01 10:00:00'}),
            other(1, **{'Fecha apertura': '2026-12-09 10:00:00'}),
        ]
        self.assertEqual(self.numbers(rows), [
            'LA-50-GYR-050GYR001-N-2-2026',
            'LA-50-GYR-050GYR001-N-1-2026',
            'LA-50-GYR-050GYR001-N-3-2026',
        ])

    def test_refuses_an_open_procedure_whose_closing_date_it_cannot_read(self):
        with self.assertRaises(build.BadFile) as caught:
            build.open_list([row(), other(2, **{'Fecha apertura': '04/12/2026 10:00'})])
        self.assertIn('Fecha apertura', str(caught.exception))
        self.assertIn('row 3', str(caught.exception))

    def test_refuses_an_open_procedure_whose_publication_date_it_cannot_read(self):
        with self.assertRaises(build.BadFile) as caught:
            build.open_list([row(**{'Fecha publicación': 'ayer'})])
        self.assertIn('Fecha publicación', str(caught.exception))

    def test_refuses_an_open_procedure_with_no_publication_date(self):
        with self.assertRaises(build.BadFile) as caught:
            build.open_list([row(), other(2, **{'Fecha publicación': ''})])
        self.assertIn('no publication date', str(caught.exception))

    def test_goes_on_past_an_unreadable_date_in_a_procedure_it_does_not_publish(self):
        awarded = other(2, **{'Estatus procedimiento': 'ADJUDICADO', 'Fecha apertura': 'sin fecha',
                              'Fecha publicación': '31/01/2026'})
        as_of, items, notes = build.open_list([row(), awarded])
        self.assertEqual([item['id'] for item in items], [FIRST])
        self.assertEqual(as_of, datetime(2026, 11, 20, 9, 0, 0))
        self.assertEqual(notes, ['1 publication date in a closed procedure could not be read, and was left out'])

    def test_has_nothing_to_note_when_every_date_reads(self):
        self.assertEqual(build.open_list([row()])[2], [])

    def test_refuses_a_link_that_leaves_the_official_site(self):
        elsewhere = row(**{'Dirección del anuncio': 'https://example.org/detalle/1'})
        with self.assertRaises(build.BadFile) as caught:
            build.open_list([elsewhere])
        self.assertIn('link', str(caught.exception))

    def test_refuses_a_link_to_a_host_that_only_starts_like_the_official_one(self):
        lookalike = row(**{'Dirección del anuncio': 'https://comprasmx.buengobierno.gob.mx.example.org/detalle/1'})
        with self.assertRaises(build.BadFile):
            build.open_list([lookalike])

    def test_refuses_a_file_with_nothing_open(self):
        with self.assertRaises(build.BadFile) as caught:
            build.open_list([row(**{'Estatus procedimiento': 'ADJUDICADO'})])
        self.assertIn('nothing is open', str(caught.exception))

    def test_refuses_a_file_with_no_publication_date(self):
        with self.assertRaises(build.BadFile):
            build.open_list([row(**{'Estatus procedimiento': 'ADJUDICADO', 'Fecha publicación': ''})])


class ShapesARecord(unittest.TestCase):
    def one(self, **overrides):
        return build.open_list([row(**overrides)])[1][0]

    def test_a_record_holds_what_the_page_shows(self):
        self.assertEqual(self.one(), {
            'id': FIRST,
            'title': 'SERVICIO DE LIMPIEZA',
            'desc': 'SERVICIO DE LIMPIEZA DE OFICINAS EN TRES SEDES',
            'inst': 'INSTITUTO MEXICANO DEL SEGURO SOCIAL',
            'sigla': 'IMSS',
            'unit': 'COORDINACIÓN DE ABASTECIMIENTO',
            'state': 'NUEVO LEÓN',
            'proc': 'LICITACIÓN PÚBLICA',
            'kind': 'SERVICIOS',
            'scope': 'NACIONAL',
            'published': '2026-11-20T09:00:00-06:00',
            'clarify': '2026-11-27T10:00:00-06:00',
            'closes': '2026-12-04T10:00:00-06:00',
            'url': DETAIL + '0123456789abcdef0123456789abcdef/procedimiento',
        })

    def test_leaves_out_a_description_that_repeats_the_title(self):
        self.assertNotIn('desc', self.one(**{'Descripción anuncio': ' SERVICIO  DE LIMPIEZA '}))

    def test_leaves_out_an_acronym_that_is_only_the_institutions_code(self):
        record = self.one(**{'Clave Institución': '067031', 'Siglas de la Institución': '067031'})
        self.assertNotIn('sigla', record)

    def test_leaves_out_a_clarification_meeting_that_has_no_date(self):
        self.assertNotIn('clarify', self.one(**{'Fecha y hora junta de aclaraciones': ''}))

    def test_cleans_the_text_it_keeps(self):
        self.assertEqual(self.one(**{'Nombre anuncio': 'SERVICIO\x81  DE LIMPIEZA'})['title'], 'SERVICIO DE LIMPIEZA')


class WritesTheFile(FileCase):
    def test_writes_the_list_with_the_date_of_the_data_and_its_source(self):
        code, out, said = self.run_main([row(), other(2, **{'Estatus procedimiento': 'ADJUDICADO'})])
        self.assertEqual(code, 0, said)
        data = self.written()
        self.assertEqual(data['as_of'], '2026-11-20T09:00:00-06:00')
        self.assertEqual([f['file'] for f in data['source']['files']], ['EXPEDIENTES_2026.CSV'])
        self.assertEqual(data['source']['files'][0]['rows'], 2)
        self.assertEqual([item['id'] for item in data['items']], [FIRST])

    def test_names_the_file_it_read_by_its_fingerprint(self):
        code, out, said = self.run_main([row()])
        source = self.folder / 'EXPEDIENTES_2026.CSV'
        fingerprint = hashlib.sha256(source.read_bytes()).hexdigest()
        self.assertEqual(self.written()['source']['files'][0]['sha256'], fingerprint)

    def test_says_how_many_are_open(self):
        code, out, said = self.run_main([row(), other(2)])
        self.assertIn('2 open', said)

    def test_says_what_it_left_out(self):
        awarded = other(2, **{'Estatus procedimiento': 'ADJUDICADO', 'Fecha publicación': '31/01/2026'})
        code, out, said = self.run_main([row(), awarded])
        self.assertEqual(code, 0, said)
        self.assertIn('1 publication date in a closed procedure could not be read', said)

    def test_says_how_many_personal_strings_it_took_out_of_the_text(self):
        typed = row(**{'Descripción anuncio': 'INFORMES CON PERSONA DE PRUEBA, prueba@example.org'})
        code, out, said = self.run_main([typed])
        self.assertIn('2 names or addresses taken out', said)

    def test_the_public_servants_name_and_email_never_reach_the_output(self):
        typed = row(**{'Descripción anuncio': 'INFORMES CON PERSONA DE PRUEBA, prueba@example.org'})
        code, out, said = self.run_main([typed])
        text = out.read_text(encoding='utf-8')
        self.assertNotIn('PERSONA DE PRUEBA', text)
        self.assertNotIn('@', text)

    def test_writes_nothing_when_the_file_is_refused(self):
        code, out, said = self.run_main([row(**{'Estatus procedimiento': 'ADJUDICADO'})])
        self.assertEqual(code, 1)
        self.assertFalse(out.exists())
        self.assertIn('nothing is open', said)

    def test_leaves_the_earlier_output_alone_when_the_file_is_refused(self):
        self.run_main([row()])
        before = self.out.read_bytes()
        code, out, said = self.run_main([row(**{'Fecha apertura': 'mañana'})])
        self.assertEqual(code, 1)
        self.assertEqual(out.read_bytes(), before)

    def test_leaves_no_half_written_file_behind(self):
        self.run_main([row()])
        self.assertEqual([p.name for p in self.out.parent.iterdir()], ['licitaciones.json'])

    def test_the_same_file_gives_the_same_bytes(self):
        code, out, said = self.run_main([other(2), row()])
        first = out.read_bytes()
        self.run_main([other(2), row()])
        self.assertEqual(out.read_bytes(), first)
        self.assertTrue(first.endswith(b'\n'))


class ReadsTwoYears(FileCase):
    """In January, procedures published last year are still open, and they are in last year's file."""

    def test_lists_what_is_open_in_either_file(self):
        last = self.save([row(**{'Fecha apertura': '2027-01-15 10:00:00'})], name='EXPEDIENTES_2026.CSV')
        new = self.save([other(2, **{'Fecha publicación': '2027-01-04 09:00:00',
                                     'Fecha apertura': '2027-01-20 10:00:00'})], name='EXPEDIENTES_2027.CSV')
        code, said = self.run_build(last, new)
        self.assertEqual(code, 0, said)
        self.assertEqual([item['id'] for item in self.written()['items']],
                         [FIRST, 'LA-50-GYR-050GYR001-N-2-2026'])

    def test_dates_the_data_by_the_newest_publication_of_all_files(self):
        last = self.save([row(**{'Fecha apertura': '2027-01-15 10:00:00'})], name='EXPEDIENTES_2026.CSV')
        new = self.save([other(2, **{'Fecha publicación': '2027-01-04 09:00:00',
                                     'Fecha apertura': '2027-01-20 10:00:00'})], name='EXPEDIENTES_2027.CSV')
        self.run_build(last, new)
        self.assertEqual(self.written()['as_of'], '2027-01-04T09:00:00-06:00')

    def test_counts_the_rows_of_each_file(self):
        last = self.save([row(**{'Fecha apertura': '2027-01-15 10:00:00'}), other(3)], name='EXPEDIENTES_2026.CSV')
        new = self.save([other(2, **{'Fecha publicación': '2027-01-04 09:00:00',
                                     'Fecha apertura': '2027-01-20 10:00:00'})], name='EXPEDIENTES_2027.CSV')
        self.run_build(last, new)
        self.assertEqual([f['rows'] for f in self.written()['source']['files']], [2, 1])

    def test_names_every_file_in_the_same_order_whatever_order_they_came_in(self):
        last = self.save([row(**{'Fecha apertura': '2027-01-15 10:00:00'})], name='EXPEDIENTES_2026.CSV')
        new = self.save([other(2, **{'Fecha publicación': '2027-01-04 09:00:00',
                                     'Fecha apertura': '2027-01-20 10:00:00'})], name='EXPEDIENTES_2027.CSV')
        self.run_build(new, last)
        one = self.out.read_bytes()
        self.run_build(last, new, '--force')
        self.assertEqual(self.out.read_bytes(), one)
        self.assertEqual([f['file'] for f in self.written()['source']['files']],
                         ['EXPEDIENTES_2026.CSV', 'EXPEDIENTES_2027.CSV'])

    def test_says_in_which_file_a_problem_is(self):
        last = self.save([row()], name='EXPEDIENTES_2026.CSV')
        new = self.save([other(2, **{'Estatus procedimiento': 'EN SUBASTA'})], name='EXPEDIENTES_2027.CSV')
        code, said = self.run_build(last, new)
        self.assertEqual(code, 1)
        self.assertIn('EXPEDIENTES_2027.CSV row 2', said)


class ComparesWithTheLastBuild(FileCase):
    def many(self, count, **overrides):
        return [other(n, **overrides) for n in range(1, count + 1)]

    def test_refuses_data_older_than_the_data_already_built(self):
        self.run_main(self.many(2, **{'Fecha publicación': '2026-11-26 17:40:15'}))
        before = self.out.read_bytes()
        code, out, said = self.run_main(self.many(2, **{'Fecha publicación': '2026-11-25 10:00:00'}))
        self.assertEqual(code, 1)
        self.assertIn('older', said)
        self.assertEqual(out.read_bytes(), before)

    def test_refuses_a_list_less_than_half_as_long_as_the_last_one(self):
        self.run_main(self.many(5))
        before = self.out.read_bytes()
        code, out, said = self.run_main(self.many(2))
        self.assertEqual(code, 1)
        self.assertIn('2 open', said)
        self.assertIn('5', said)
        self.assertEqual(out.read_bytes(), before)

    def test_takes_a_list_exactly_half_as_long(self):
        self.run_main(self.many(4))
        code, out, said = self.run_main(self.many(2))
        self.assertEqual(code, 0, said)

    def test_builds_anyway_when_told_to(self):
        self.run_main(self.many(5))
        code, out, said = self.run_main(self.many(2), '--force')
        self.assertEqual(code, 0, said)
        self.assertEqual(len(self.written()['items']), 2)

    def test_builds_over_an_earlier_output_it_cannot_read(self):
        self.out.parent.mkdir(parents=True)
        self.out.write_text('not json', encoding='utf-8')
        code, out, said = self.run_main([row()])
        self.assertEqual(code, 0, said)
        self.assertEqual(len(self.written()['items']), 1)


if __name__ == '__main__':
    unittest.main()
