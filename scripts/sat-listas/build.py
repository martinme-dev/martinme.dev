"""Turn four lists that the SAT publishes into the index behind /listas-sat.

Three are files, from https://www.sat.gob.mx/minisitio/DatosAbiertos/contribuyentes_publicados.html:

- article 69 of the Código Fiscal, the taxpayers with tax debts that are due (Exigibles.csv);
- article 69-B, the taxpayers presumed to invoice operations that don't exist, with what happened
  to each presumption (Listado_completo_69-B.csv);
- article 69-B Bis, the taxpayers that took on tax losses improperly (Listado_69_B_Bis_Completo.csv).

The fourth is in none of its files: article 49 Bis, the taxpayers whose invoices the SAT found
false. It names each one in a notice of its own in the Diario Oficial de la Federación (DOF), and
refresh.py saves those notices in one file.

    python3 -I scripts/sat-listas/build.py <folder> <notices.json>

The folder holds the three files and, beside each, the response headers saved with it
(<file>.headers, as refresh.py or `curl -D` writes them): the build takes the file's date from
Last-Modified and checks its bytes against Content-MD5.

It keeps only the RFC, the list, the status and the dates of each row. The names are dropped as
each row is read, and so are the numbers of the SAT's notices; from the DOF it also keeps the
notice's code, which the page links to. It writes src/data/sat-listas.json, one RFC per line. It reads no clock, so the same files always give the same output. If a file isn't
what it expects, it says why and writes nothing. It also refuses files older than those already
built, a list less than half as long, or one that has lost a notice; --force builds anyway.
"""

import argparse
import base64
import csv
import hashlib
import html
import io
import json
import os
import re
import sys
from datetime import date, timedelta, timezone
from email.utils import parsedate_to_datetime
from pathlib import Path

REPO = Path(__file__).resolve().parents[2]
DATA = REPO / 'src' / 'data' / 'sat-listas.json'
BASE = 'https://wu1agsprosta001.blob.core.windows.net/agsc-publicaciones/Datos_abiertos/'
# Central Mexico has kept one offset all year since 2022.
MEXICO = timezone(timedelta(hours=-6))

RFC = re.compile(r'[A-ZÑ&]{3,4}[0-9]{6}[A-Z0-9]{3}')
# What the SAT writes where it has no RFC. Anything else that isn't an RFC stops the build.
PLACEHOLDER = re.compile(r'X{11,13}')
# More rows than this without an RFC means the file has changed, not that a few rows are odd.
MOST_SKIPPED = 0.05
# Likewise for dates that can't be read: more than this share of a list's rows, or than the floor,
# and the format has probably changed. On 2026-11-29, 69-B had 11 in 15,126 rows.
MOST_UNREADABLE, UNREADABLE_FLOOR = 0.01, 10
# No list began before 2014, and no date can follow the file that holds it.
FIRST_DAY = date(2014, 1, 1)
MONTHS = {m: n for n, m in enumerate(('enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto',
                                      'septiembre', 'octubre', 'noviembre', 'diciembre'), 1)}
STATED = re.compile(r'Información actualizada al (\d{1,2}) de ([a-záéíóú]+) de (\d{4})', re.IGNORECASE)
A_DATE = re.compile(r'(?<!\d)(\d{1,2})[/-](\d{1,2})[/-](\d{4}|\d{2})(?!\d)')
# What may sit between two dates in one cell.
BETWEEN = re.compile(r'[\s,y-]*')

STAGES_69B = (
    ('Presunto', 'Publicación página SAT presuntos', 'Publicación DOF presuntos'),
    ('Desvirtuado', 'Publicación página SAT desvirtuados', 'Publicación DOF desvirtuados'),
    ('Definitivo', 'Publicación página SAT definitivos', 'Publicación DOF definitivos'),
    ('Sentencia favorable', 'Publicación página SAT sentencia favorable', 'Publicación DOF sentencia favorable'),
)

# For each list: its file, the lines before the header, the header in its order, the column that
# holds the status and the label shown for each status, and the columns of each dated stage. A
# status that isn't here stops the build, so a new one can't be shown wrong.
LISTS = (
    {
        'key': '69', 'file': 'Exigibles.csv', 'url': BASE + 'Documents_AGR/Exigibles.csv', 'title': None,
        'columns': ('RFC', 'RAZON SOCIAL', 'TIPO PERSONA', 'SUPUESTO', 'FECHA DE PRIMERA PUBLICACION',
                    'ENTIDAD FEDERATIVA'),
        'status': 'SUPUESTO', 'statuses': {'EXIGIBLES': 'Exigible'},
        'stages': (('Primera publicación', 'FECHA DE PRIMERA PUBLICACION', None),),
    },
    {
        'key': '69-B', 'file': 'Listado_completo_69-B.csv', 'url': BASE + 'Documents_AGAFF/Listado_completo_69-B.csv',
        'title': 'Listado completo de contribuyentes (Artículo 69-B del CFF)',
        'columns': (
            'No', 'RFC', 'Nombre del Contribuyente', 'Situación del contribuyente',
            'Número y fecha de oficio global de presunción SAT', 'Publicación página SAT presuntos',
            'Número y fecha de oficio global de presunción DOF', 'Publicación DOF presuntos',
            'Número y fecha de oficio global de contribuyentes que desvirtuaron SAT', 'Publicación página SAT desvirtuados',
            'Número y fecha de oficio global de contribuyentes que desvirtuaron DOF', 'Publicación DOF desvirtuados',
            'Número y fecha de oficio global de definitivos SAT', 'Publicación página SAT definitivos',
            'Número y fecha de oficio global de definitivos DOF', 'Publicación DOF definitivos',
            'Número y fecha de oficio global de sentencia favorable SAT', 'Publicación página SAT sentencia favorable',
            'Número y fecha de oficio global de sentencia favorable DOF', 'Publicación DOF sentencia favorable',
        ),
        'status': 'Situación del contribuyente',
        'statuses': {'Presunto': 'Presunto', 'Desvirtuado': 'Desvirtuado', 'Definitivo': 'Definitivo',
                     'Sentencia Favorable': 'Sentencia favorable'},
        'stages': STAGES_69B,
    },
    {
        'key': '69-B Bis', 'file': 'Listado_69_B_Bis_Completo.csv', 'url': BASE + 'Documents_AGGC/Listado_69_B_Bis_Completo.csv',
        'title': 'Listado completo de contribuyentes (Artículo 69-B Bis del CFF)',
        'columns': (
            'No.', 'RFC', 'Nombre del Contribuyente', 'Situación del contribuyente',
            'Número y fecha de oficio global definitivo SAT', 'Publicación página SAT definitivo',
            'Número y fecha de oficio global definitivo DOF', 'Publicación DOF definitivo',
            'Número y fecha de oficio global de sentencia favorable SAT', 'Publicación página SAT sentencia favorable',
            'Número y fecha de oficio global de sentencia favorable DOF', 'Publicación DOF sentencia favorable',
        ),
        'status': 'Situación del contribuyente',
        'statuses': {'Definitivo': 'Definitivo', 'Sentencia Favorable': 'Sentencia favorable'},
        'stages': (
            ('Definitivo', 'Publicación página SAT definitivo', 'Publicación DOF definitivo'),
            ('Sentencia favorable', 'Publicación página SAT sentencia favorable', 'Publicación DOF sentencia favorable'),
        ),
    },
)


# Article 49 Bis, fraction X. The 16 notices published to 2026-12-20 have the same title and one
# table: three rows of header, then the taxpayer. Anything else stops the build, to be read first.
NOTICE_TITLE = re.compile(r'Oficio ([\d -]+) mediante el cual se comunica el nombre y la clave en el Registro Federal de '
                          r'Contribuyentes a que se refiere la fracción X del artículo 49 Bis del Código Fiscal de la '
                          r'Federación\.?', re.IGNORECASE)
NOTICE_HEADER = 3


class BadFile(Exception):
    """The input is not what this script expects, so nothing is written."""


def dates(cell, latest):
    """A cell's dates as ISO dates, oldest first: '' for an empty cell, '?' for one that can't be read for sure.

    A cell holds one date, dd/mm/yyyy, or now and then two publications in either order. A cell
    with anything else in it (an Excel serial number, a three-digit year, a note), or with a date
    before 2014 or after `latest`, the day of the file, is not guessed at.
    """
    cell = cell.strip()
    if not cell:
        return ''
    found = set()
    for day, month, year in A_DATE.findall(cell):
        year = int(year) + (2000 if len(year) == 2 else 0)
        try:
            when = date(year, int(month), int(day))
        except ValueError:
            return '?'
        if not FIRST_DAY <= when <= latest:
            return '?'
        found.add(when.isoformat())
    if not found or not BETWEEN.fullmatch(A_DATE.sub('', cell)):
        return '?'
    return ' '.join(sorted(found))


def decode(raw, name):
    """The SAT writes in Windows-1252. UTF-8 is read too, should it change, so an Ñ survives either way."""
    try:
        return raw.decode('utf-8-sig')
    except UnicodeDecodeError:
        pass
    try:
        return raw.decode('cp1252')
    except UnicodeDecodeError as problem:
        raise BadFile('%s is neither UTF-8 nor Windows-1252 (%s)' % (name, problem)) from None


def mexico_time(http_date):
    """An HTTP date, such as Last-Modified, in central Mexico's time. ValueError if it isn't one."""
    try:
        return parsedate_to_datetime(http_date).astimezone(MEXICO).isoformat()
    except (TypeError, ValueError):
        raise ValueError('%r is not a date' % http_date) from None


def saved_headers(path):
    """Last-Modified and Content-MD5 from the headers saved beside a file, the last response's."""
    side = path.with_name(path.name + '.headers')
    try:
        text = side.read_text(encoding='latin-1')
    except OSError:
        raise BadFile('%s is missing: save each file with its headers (refresh.py does)' % side.name) from None
    found = {}
    for line in text.splitlines():
        name, colon, value = line.partition(':')
        if colon and not name.startswith('HTTP/'):
            found[name.strip().lower()] = value.strip()
    if 'last-modified' not in found:
        raise BadFile('%s has no Last-Modified' % side.name)
    try:
        return mexico_time(found['last-modified']), found.get('content-md5')
    except ValueError as problem:
        raise BadFile('%s: Last-Modified %s' % (side.name, problem)) from None


def stated_date(line, name):
    """The date that a list says it is current to, from its first line."""
    match = STATED.match(line)
    if not match or match.group(2).lower() not in MONTHS:
        # The line is not printed: in a file that has lost its first lines, it holds a taxpayer.
        raise BadFile('%s: its first line should start "Información actualizada al <day> de <month> de <year>"' % name)
    day, month, year = match.groups()
    try:
        return date(int(year), MONTHS[month.lower()], int(day)).isoformat()
    except ValueError:
        raise BadFile('%s: %r is not a date' % (name, match.group(0))) from None


def read(spec, path, latest):
    """One list: what it says of itself, and its rows as (RFC, status, stages) or None for a row without an RFC.

    Only the RFC, the status and the dates are copied out of each row, so no name goes further, and
    no message prints a cell: a refusal can land in a terminal, a log or a transcript.
    """
    raw = path.read_bytes()
    lines = csv.reader(io.StringIO(decode(raw, path.name), newline=''))
    stated = None
    if spec['title']:
        first, second = next(lines, ['']), next(lines, [''])
        first, second = (first or [''])[0], (second or [''])[0]
        stated = stated_date(first, path.name)
        if second != spec['title']:
            raise BadFile('%s: its second line should be %r' % (path.name, spec['title']))
    header = tuple(next(lines, ()))
    if header != spec['columns']:
        missing = [c for c in spec['columns'] if c not in header]
        new = sum(1 for c in header if c not in spec['columns'])
        raise BadFile('%s: the columns changed (missing: %s; %d not expected, not shown)' % (path.name, missing or 'none', new))
    at = {column: n for n, column in enumerate(header)}
    rows = []
    for n, fields in enumerate(lines, 2 + (2 if spec['title'] else 0)):
        if len(fields) != len(header):
            raise BadFile('%s row %d has %d fields, not %d' % (path.name, n, len(fields), len(header)))
        rfc = re.sub(r'[\s-]+', '', fields[at['RFC']]).upper()
        if not RFC.fullmatch(rfc) and not PLACEHOLDER.fullmatch(rfc):
            raise BadFile("%s row %d holds no RFC, and not the SAT's XXXXXXXXXXXX either (%d characters, not shown)"
                          % (path.name, n, len(rfc)))
        status = fields[at[spec['status']]].strip()
        if status not in spec['statuses']:
            raise BadFile('%s row %d: the status %r is new. Add it to LISTS in build.py' % (path.name, n, status))
        stages = []
        for stage, sat, dof in spec['stages']:
            pair = [dates(fields[at[sat]], latest), dates(fields[at[dof]], latest) if dof else '']
            if any(pair):
                stages.append([stage] + pair)
        rows.append((rfc, spec['statuses'][status], stages) if RFC.fullmatch(rfc) else None)
    return stated, rows


def named(notice):
    """The RFC that a notice of article 49 Bis names. It holds names too, so no message prints a cell."""
    where = 'the DOF notice %s' % notice['code']
    title = NOTICE_TITLE.fullmatch(' '.join(notice['title'].split()))
    if not title:
        raise BadFile('%s is of another kind. Read it, and teach build.py what it means' % where)
    text = html.unescape(re.sub(r'<[^>]+>', ' ', notice['html'])).upper()
    if re.sub(r'\D', '', title[1]) not in re.sub(r'\D', '', text):
        raise BadFile("%s came with the text of another: the number of its title isn't in it" % where)
    tables = re.findall(r'(?is)<table\b.*?</table>', notice['html'])
    rows = [[' '.join(html.unescape(re.sub(r'<[^>]+>', ' ', cell)).split())
             for cell in re.findall(r'(?is)<t[dh]\b[^>]*>(.*?)</t[dh]>', row)]
            for row in re.findall(r'(?is)<tr\b.*?</tr>', tables[0])] if len(tables) == 1 else []
    if len(rows) <= NOTICE_HEADER or rows[0][:1] != ['R.F.C.']:
        raise BadFile("%s doesn't hold the one table that names the taxpayer" % where)
    found = [re.sub(r'[\s-]+', '', (row or [''])[0]).upper() for row in rows[NOTICE_HEADER:]]
    if not all(RFC.fullmatch(rfc) for rfc in found):
        raise BadFile('%s has a row that starts with no RFC (not shown)' % where)
    left = set(RFC.findall(text)) - set(found)
    if left:
        raise BadFile('%s names %d RFC outside the rows read: has its table changed?' % (where, len(left)))
    return found


def add_notices(path, index):
    """Article 49 Bis: adds each taxpayer named to the index, and gives what the list says of itself."""
    path = Path(path)
    try:
        raw = path.read_bytes()
        saved = json.loads(raw)
        first, last, notices = saved['from'], saved['to'], saved['notices']
    except (OSError, ValueError, KeyError, TypeError) as problem:
        raise BadFile("%s, the DOF's notices, can't be read (%s): refresh.py writes it"
                      % (path.name, type(problem).__name__)) from None
    if not notices:
        raise BadFile('%s holds no notice of article 49 Bis, and there were 16 by 2026-12-20' % path.name)
    rfcs = []
    for notice in notices:
        # ISO dates sort as text, so the shape is checked first.
        if not re.fullmatch(r'\d{4}-\d\d-\d\d', notice['date']) or not first <= notice['date'] <= last:
            raise BadFile('the DOF notice %s is not dated from %s to %s' % (notice['code'], first, last))
        for rfc in named(notice):
            index.setdefault(rfc, []).append(
                ['49 Bis', 'Comprobantes falsos', [['Publicación', '', notice['date']]], notice['code']])
            rfcs.append(rfc)
    return {
        'key': '49 Bis', 'file': 'the DOF notices', 'url': 'https://sidof.segob.gob.mx/datos_abiertos', 'modified': None,
        'stated': last, 'sha256': hashlib.sha256(raw).hexdigest(), 'rows': len(notices), 'rfcs': len(set(rfcs)),
        'skipped': 0, 'unreadable': 0, 'statuses': {'Comprobantes falsos': len(rfcs)},
        'notices': [notice['code'] for notice in notices],
    }


def build(folder, notices):
    """The index of the three lists in a folder, and of the DOF's notices of article 49 Bis."""
    lists, index = [], {}
    for spec in LISTS:
        path = Path(folder) / spec['file']
        if not path.is_file():
            raise BadFile('%s is missing from %s' % (spec['file'], folder))
        modified, md5 = saved_headers(path)
        raw = path.read_bytes()
        if md5 and base64.b64encode(hashlib.md5(raw).digest()).decode() != md5:
            raise BadFile("%s doesn't match the MD5 that the SAT sent with it" % spec['file'])
        stated, rows = read(spec, path, date.fromisoformat(modified[:10]))
        if not rows:
            raise BadFile('%s has no rows' % spec['file'])
        kept = [row for row in rows if row]
        skipped = len(rows) - len(kept)
        if skipped > MOST_SKIPPED * len(rows):
            raise BadFile('%s: %d of %d rows have no RFC (the SAT writes XXXXXXXXXXXX)' % (spec['file'], skipped, len(rows)))
        statuses, unreadable = {}, 0
        for rfc, status, stages in kept:
            entry = [spec['key'], status, stages]
            entries = index.setdefault(rfc, [])
            if entry not in entries:
                entries.append(entry)
            statuses[status] = statuses.get(status, 0) + 1
            unreadable += sum(stage[1:].count('?') for stage in stages)
        if unreadable > max(UNREADABLE_FLOOR, MOST_UNREADABLE * len(rows)):
            raise BadFile('%s: %d dates are unreadable, too many for %d rows: has the format of its dates changed?'
                          % (spec['file'], unreadable, len(rows)))
        lists.append({
            'key': spec['key'], 'file': spec['file'], 'url': spec['url'], 'modified': modified, 'stated': stated,
            'sha256': hashlib.sha256(raw).hexdigest(), 'rows': len(rows), 'rfcs': len({row[0] for row in kept}),
            'skipped': skipped, 'unreadable': unreadable, 'statuses': dict(sorted(statuses.items())),
        })
    lists.append(add_notices(notices, index))
    return lists, index


def previous(out):
    """The lists already built, by key, or {}."""
    try:
        return {item['key']: item for item in json.loads(Path(out).read_text(encoding='utf-8'))['lists']}
    except (OSError, ValueError, KeyError, TypeError):
        return {}


def compare(before, lists):
    """Refuse a build that goes back in time, or that loses most of a list."""
    for item in lists:
        old = before.get(item['key'])
        if not old:
            continue
        gone = sorted(set(old.get('notices', ())) - set(item.get('notices', ())))
        if gone:
            raise BadFile('%s of the last build are missing: %s. The DOF takes none back. --force builds anyway'
                          % (item['file'], ', '.join(map(str, gone))))
        if item['modified'] and old['modified'] and item['modified'] < old['modified']:
            raise BadFile('%s is older (%s) than the one already built (%s). --force builds anyway'
                          % (item['file'], item['modified'], old['modified']))
        if item['stated'] and old.get('stated') and item['stated'] < old['stated']:
            raise BadFile('%s goes back: it is current to %s, and the one already built to %s. --force builds anyway'
                          % (item['file'], item['stated'], old['stated']))
        if item['rfcs'] * 2 < old['rfcs']:
            raise BadFile('%s has %d RFC, under half of the %d in the last build: is it the whole list? '
                          '--force builds anyway' % (item['file'], item['rfcs'], old['rfcs']))


def dump(lists, index):
    """JSON with one RFC per line, so a refresh shows in git as the lines that changed."""
    head = json.dumps({'lists': lists}, ensure_ascii=False, indent=1)[:-2]
    lines = ['  %s: %s' % (json.dumps(rfc, ensure_ascii=False), json.dumps(index[rfc], ensure_ascii=False, separators=(',', ':')))
             for rfc in sorted(index)]
    return head + ',\n "rfc": {\n' + ',\n'.join(lines) + '\n }\n}\n'


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__.split('\n')[0])
    parser.add_argument('folder', type=Path, help='the folder with the three files and their .headers')
    parser.add_argument('notices', type=Path, help="the file with the DOF's notices of article 49 Bis")
    parser.add_argument('--out', type=Path, default=DATA, help='where to write (default: %(default)s)')
    parser.add_argument('--force', action='store_true', help='build even if a file is older or a list much shorter than the last build')
    args = parser.parse_args(argv)
    try:
        lists, index = build(args.folder, args.notices)
        if not args.force:
            compare(previous(args.out), lists)
    except BadFile as problem:
        print('Refused: %s. Nothing was written.' % problem, file=sys.stderr)
        return 1
    text = dump(lists, index)
    args.out.parent.mkdir(parents=True, exist_ok=True)
    half = args.out.with_name(args.out.name + '.tmp')
    half.write_text(text, encoding='utf-8')
    os.replace(half, args.out)  # all of the file or none of it
    print('%d RFC written to %s (%d KB)' % (len(index), args.out, len(text.encode('utf-8')) // 1024))
    for item in lists:
        print('  %-8s %5d rows, %5d RFC, %d without an RFC, %d unreadable dates; %s%s'
              % (item['key'], item['rows'], item['rfcs'], item['skipped'], item['unreadable'],
                 'file of %s' % item['modified'] if item['modified'] else item['file'],
                 ', current to %s' % item['stated'] if item['stated'] else ''))
    return 0


if __name__ == '__main__':
    sys.exit(main())
