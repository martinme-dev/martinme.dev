"""Turn Compras MX's open-data files of published procedures into the list behind /licitaciones.

The files are "Expedientes publicados en Compras MX <year>", from
https://comprasmx.buengobierno.gob.mx/datos-abiertos. The platform hands them only to a person's
click, so this script reads copies that someone downloaded:

    python3 scripts/licitaciones/build.py <this year's file> [<last year's file>]

Each file holds the procedures published in its year. So give it last year's file too while
procedures published last year are still open: in January, that is most of them.

It keeps the procedures that still take proposals, takes out the public servant named on each row,
and writes src/data/licitaciones.json. It reads no clock, so the same files always give the same
output. If a file isn't what it expects, it says why and writes nothing. It also refuses data that
is older than the data already built, or a list less than half as long; --force builds anyway.
"""

import argparse
import csv
import hashlib
import json
import os
import re
import sys
from datetime import datetime
from pathlib import Path

REPO = Path(__file__).resolve().parents[2]
DATA = REPO / 'src' / 'data' / 'licitaciones.json'

SOURCE = 'Expedientes publicados en Compras MX'
PAGE = 'https://comprasmx.buengobierno.gob.mx/datos-abiertos'
OFFICIAL = 'https://comprasmx.buengobierno.gob.mx/'

# The header of the official file, in its order. If it differs, the file has changed.
COLUMNS = (
    'Orden de gobierno', 'Clave Ramo', 'Descripción Ramo', 'Tipo de Institución', 'Clave Institución',
    'Siglas de la Institución', 'Institución', 'Clave de la UC', 'Nombre de la UC', 'Código del expediente',
    'Referencia del expediente', 'Título del expediente', 'Compra consolidada', 'Aplica OSD',
    'Fecha Expediente', 'Tipo elemento', 'Ley', 'Tipo Procedimiento', 'Artículo de excepción',
    'Descripción excepción', 'Contrato marco', 'Número de procedimiento/proyecto', 'Referencia anuncio',
    'Nombre anuncio', 'Descripción anuncio', 'Operador anuncio', 'Correo anuncio', 'Partida específica',
    'Tipo de contratación', 'Carácter del anuncio', 'Forma de participación', 'Entidad Federativa',
    'Fecha publicación', 'Estatus procedimiento', 'Fecha apertura', 'Fecha y hora junta de aclaraciones',
    'Fecha de fallo', 'Dirección del anuncio',
)
# The statuses in which a procedure still takes proposals, and those in which it doesn't. The
# first eleven closed ones are in the file's own dictionary; EN OSD is in the file. A status in
# neither set stops the build, so a new one can't drop procedures without a word.
OPEN = {'VIGENTE', 'EN ACLARACIONES', 'EN REPREGUNTAS', 'EN ATENCIÓN DE PREGUNTAS'}
CLOSED = {
    'EN DECISIÓN DE FALLO', 'EN APERTURA', 'EN EVALUACIÓN', 'PENDIENTE DE APERTURA', 'SUSPENDIDO', 'EXPIRADO',
    'ADJUDICADO', 'ADJUDICADO PARCIAL', 'CANCELADO', 'DESIERTO', 'FINALIZADO', 'EN OSD',
}
# The file's times carry no zone. They are central Mexico's, which has kept one offset all year
# since 2022: a year's file starts at 18:00 on 31 December, which is midnight in UTC.
OFFSET = '-06:00'

NUMBER = 'Número de procedimiento/proyecto'
STATUS = 'Estatus procedimiento'
PUBLISHED = 'Fecha publicación'
CLOSES = 'Fecha apertura'
CLARIFY = 'Fecha y hora junta de aclaraciones'
LINK = 'Dirección del anuncio'
AT = '@'  # where a row came from, for messages

# The public servant who created each notice, and their address. The page needs neither, so the
# two columns are dropped, and the name and any email address are taken out of the free text that
# the page shows.
PERSON, ADDRESS = 'Operador anuncio', 'Correo anuncio'
TEXT = ('Nombre anuncio', 'Descripción anuncio', 'Institución', 'Nombre de la UC')
EMAIL = re.compile(r'[\w.+-]+@[\w-]+(?:\.[\w-]+)+')
NO_NAME, NO_MAIL = '[nombre omitido]', '[correo omitido]'


class BadFile(Exception):
    """The input is not what this script expects, so nothing is written."""


def clean(text):
    """Text with its control characters gone and its spaces single."""
    return ' '.join(re.sub(r'[\x00-\x1f\x7f-\x9f]', ' ', text).split())


def scrub(text, name):
    """Clean text without the public servant's name, and without any email address."""
    text = clean(text)
    # Only a full name: a short one could be part of another word.
    if len(name) >= 8 and ' ' in name and name.lower() in text.lower():
        text = re.sub(re.escape(name), NO_NAME, text, flags=re.IGNORECASE)
    return EMAIL.sub(NO_MAIL, text) if '@' in text else text


def read(path):
    """The rows of one official file, without the public servant named on each."""
    path = Path(path)
    with open(path, encoding='latin-1', newline='') as f:
        reader = csv.reader(f)
        header = tuple(next(reader, ()))
        if header != COLUMNS:
            missing = [c for c in COLUMNS if c not in header]
            new = [c for c in header if c not in COLUMNS]
            raise BadFile('%s: the columns changed (missing: %s; new: %s)' % (path.name, missing or 'none', new or 'none'))
        rows = []
        for n, fields in enumerate(reader, 2):
            at = '%s row %d' % (path.name, n)
            if len(fields) != len(COLUMNS):
                raise BadFile('%s has %d fields, not %d' % (at, len(fields), len(COLUMNS)))
            rec = dict(zip(COLUMNS, fields))
            name = clean(rec.pop(PERSON))
            del rec[ADDRESS]
            for key in TEXT:
                rec[key] = scrub(rec[key], name)
            rec[AT] = at
            rows.append(rec)
    return rows


def moment(text):
    """A date of the file, None for an empty one. ValueError when it can't be read."""
    text = text.strip()
    return datetime.strptime(text, '%Y-%m-%d %H:%M:%S') if text else None


def unreadable(at, name, text):
    return '%s: %s is %r, not a date like 2026-11-26 17:40:15' % (at, name, text.strip())


def when(rec, name, at):
    try:
        return moment(rec[name])
    except ValueError:
        raise BadFile(unreadable(at, name, rec[name])) from None


def stamp(when_):
    return when_.strftime('%Y-%m-%dT%H:%M:%S') + OFFSET


def record(rec, published, clarify, closes):
    """What the page shows of one procedure."""
    item = {'id': clean(rec[NUMBER]), 'title': clean(rec['Nombre anuncio'])}
    desc = clean(rec['Descripción anuncio'])
    if desc and desc != item['title']:
        item['desc'] = desc
    item['inst'] = clean(rec['Institución'])
    sigla = clean(rec['Siglas de la Institución'])
    if sigla and sigla != clean(rec['Clave Institución']):
        item['sigla'] = sigla
    item['unit'] = clean(rec['Nombre de la UC'])
    item['state'] = clean(rec['Entidad Federativa'])
    item['proc'] = clean(rec['Tipo Procedimiento'])
    item['kind'] = clean(rec['Tipo de contratación'])
    item['scope'] = clean(rec['Carácter del anuncio'])
    item['published'] = stamp(published)
    if clarify:
        item['clarify'] = stamp(clarify)
    item['closes'] = stamp(closes)
    item['url'] = rec[LINK].strip()
    return item


def open_list(rows):
    """The date of the data, the procedures that still take proposals (soonest first), and notes.

    The date of the data is the newest publication in the files. A procedure is open when its
    status says so and its opening of proposals comes after that date. A procedure that is
    published here has to read cleanly. One that isn't may hold a date that can't be read: the
    same row would come back in every later file, and it must not stop every later build.
    """
    newest = None
    unread = 0
    candidates = []
    for n, rec in enumerate(rows, 2):
        at = rec.get(AT, 'row %d' % n)
        status = rec[STATUS]
        if status not in OPEN and status not in CLOSED:
            raise BadFile('%s: the status %r is new. Add it to OPEN or to CLOSED in build.py' % (at, status))
        try:
            published = moment(rec[PUBLISHED])
        except ValueError:
            if status in OPEN:
                raise BadFile(unreadable(at, PUBLISHED, rec[PUBLISHED])) from None
            unread += 1
            continue
        if published and (newest is None or published > newest):
            newest = published
        if status in OPEN:
            candidates.append((at, rec, published))
    if newest is None:
        raise BadFile('no row has a publication date')

    items, first = {}, {}
    for at, rec, published in candidates:
        clarify, closes = when(rec, CLARIFY, at), when(rec, CLOSES, at)
        if not closes or closes <= newest:
            continue
        if not published:
            raise BadFile('%s: an open procedure has no publication date' % at)
        if not rec[LINK].startswith(OFFICIAL):
            raise BadFile('%s: the link leaves the official site: %r' % (at, rec[LINK]))
        # A procedure has one row per budget line. They must agree in all that the page shows.
        number, item = rec[NUMBER], record(rec, published, clarify, closes)
        if items.setdefault(number, item) != item:
            raise BadFile('%s: the procedure %s differs from its row at %s' % (at, number, first[number]))
        first.setdefault(number, at)
    if not items:
        raise BadFile('nothing is open as of %s' % stamp(newest))

    notes = []
    if unread == 1:
        notes.append('1 publication date in a closed procedure could not be read, and was left out')
    elif unread:
        notes.append('%d publication dates in closed procedures could not be read, and were left out' % unread)
    return newest, sorted(items.values(), key=lambda item: (item['closes'], item['id'])), notes


def sha256(path):
    digest = hashlib.sha256()
    with open(path, 'rb') as f:
        for block in iter(lambda: f.read(1 << 20), b''):
            digest.update(block)
    return digest.hexdigest()


def previous(out):
    """The date and the length of the list already built, or None."""
    try:
        data = json.loads(Path(out).read_text(encoding='utf-8'))
        return data['as_of'], len(data['items'])
    except (OSError, ValueError, KeyError, TypeError):
        return None


def compare(before, as_of, count):
    """Refuse a build that goes back in time, or that loses most of the list."""
    if not before:
        return
    if as_of < before[0]:
        raise BadFile('this data is older (%s) than the data already built (%s). --force builds anyway' % (as_of, before[0]))
    if count * 2 < before[1]:
        raise BadFile("only %d open procedures, against %d in the last build: is a year's file missing? "
                      '--force builds anyway' % (count, before[1]))


def dump(head, items):
    """JSON with one procedure per line, so a refresh shows in git as the lines that changed."""
    lines = [json.dumps(item, ensure_ascii=False, separators=(',', ':')) for item in items]
    opening = json.dumps(head, ensure_ascii=False, indent=1)[:-2]
    return opening + ',\n "items": [\n  ' + ',\n  '.join(lines) + '\n ]\n}\n'


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__.split('\n')[0])
    parser.add_argument('files', type=Path, nargs='+', help="the official file of this year, and last year's while it holds open procedures")
    parser.add_argument('--out', type=Path, default=DATA, help='where to write (default: %(default)s)')
    parser.add_argument('--force', action='store_true', help='build even if the data is older or the list much shorter than the last build')
    args = parser.parse_args(argv)
    files = sorted(args.files, key=lambda path: path.name)
    try:
        rows, sources = [], []
        for path in files:
            some = read(path)
            rows += some
            sources.append({'file': path.name, 'sha256': sha256(path), 'rows': len(some)})
        as_of, items, notes = open_list(rows)
        head = {'as_of': stamp(as_of), 'source': {'name': SOURCE, 'page': PAGE, 'files': sources}}
        if not args.force:
            compare(previous(args.out), head['as_of'], len(items))
    except BadFile as problem:
        print('Refused: %s. Nothing was written.' % problem, file=sys.stderr)
        return 1
    text = dump(head, items)
    args.out.parent.mkdir(parents=True, exist_ok=True)
    half = args.out.with_name(args.out.name + '.tmp')
    half.write_text(text, encoding='utf-8')
    os.replace(half, args.out)  # all of the file or none of it
    print('%d open procedures as of %s, from %d rows in %d file%s, written to %s'
          % (len(items), head['as_of'], len(rows), len(files), '' if len(files) == 1 else 's', args.out))
    for note in notes:
        print(note)
    taken = text.count(NO_NAME) + text.count(NO_MAIL)
    if taken:
        print('%d names or addresses taken out of the text' % taken)
    return 0


if __name__ == '__main__':
    sys.exit(main())
