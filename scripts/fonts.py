"""Rebuild the site fonts with fonttools[woff] 4.67.0. No network or build hook.

python3 -I scripts/fonts.py --check
python3 -I scripts/fonts.py --out /a/new/folder
Review the new pair before copying them into src/assets/fonts.
"""

import argparse
from io import BytesIO
from pathlib import Path

from fontTools import subset
from fontTools.ttLib import TTFont

ROOT = Path(__file__).resolve().parents[1]
FONTS = ROOT / 'src/assets/fonts'
# Keep Latin together for kerning across accents. Only Greek and Cyrillic
# use the original files. Keep every optical size and weight.
COMMON = 'U+0000-036F, U+0500-10FFFF'
OTHER = 'U+0370-04FF'


def covers(code, ranges):
    for span in ranges.split(', '):
        low, high = span.removeprefix('U+').split('-')
        if int(low, 16) <= code <= int(high, 16):
            return True
    return False


def rename(font):
    # Preserve the original copyright, trademark, license and attribution.
    # Rename the family, variable instances and PostScript names together.
    for name in font['name'].names:
        if name.nameID in (0, 7, 13, 14):
            continue
        text = name.toUnicode()
        value = (text.replace('Source Serif 4 Variable', 'MMe Serif')
                 .replace('SourceSerif4Variable', 'MMeSerif').replace('SourceSerif4', 'MMeSerif'))
        if 'Source' in value:
            raise ValueError('Check the new font names')
        if value != text:
            name.string = value.encode(name.getEncoding())


def smaller(source):
    font = TTFont(source, recalcTimestamp=False)
    chars = font.getBestCmap().keys()
    if any(covers(code, COMMON) == covers(code, OTHER) for code in chars):
        raise ValueError('Each character must belong to one range')
    keep = {code for code in chars if covers(code, COMMON)}
    options = subset.Options()
    # Include the tabular and lining figures used in the tables.
    options.layout_features += ['tnum', 'lnum']
    options.name_IDs = ['*']
    options.name_legacy = True
    options.name_languages = ['*']
    options.recalc_timestamp = False
    cut = subset.Subsetter(options=options)
    cut.populate(unicodes=keep)
    cut.subset(font)
    rename(font)
    stream = BytesIO()
    font.save(stream)
    if set(TTFont(stream).getBestCmap()) != keep:
        raise ValueError('Lost a character on export')
    return stream.getvalue()


def check_tables(new, old):
    # The Brotli encoder may differ. Compare all decompressed tables.
    a, b = TTFont(BytesIO(new)), TTFont(old)
    keys = set(a.reader.keys())
    if keys != set(b.reader.keys()) or any(a.reader[k] != b.reader[k] for k in keys):
        raise ValueError(f'Regenerate {old.name}')


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument('--check', action='store_true')
    mode.add_argument('--out', type=Path)
    args = parser.parse_args()
    css = (ROOT / 'src/styles/global.css').read_text()
    for ranges in (COMMON, OTHER):
        if css.count('unicode-range: ' + ranges + ';') != 2:
            raise ValueError('Check the ranges in global.css')
    if args.out:
        args.out.mkdir()
    for style in ('roman', 'italic'):
        source = FONTS / f'source-serif-{style}.woff2'
        filename = f'mme-serif-{style}.woff2'
        data = smaller(source)
        if args.check:
            check_tables(data, FONTS / filename)
        else:
            (args.out / filename).write_bytes(data)
        print(style, source.stat().st_size, '->', len(data), 'bytes')


if __name__ == '__main__':
    main()
