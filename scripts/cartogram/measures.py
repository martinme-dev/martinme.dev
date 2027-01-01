"""INEGI 2020 indicators shared by the national and Monterrey maps. No GIS dependencies."""
from dataclasses import asdict, dataclass
from math import isfinite

# TVIVPAR omits inhabited homes without an interview. TVIVPARHAB includes them,
# VIVPAR_HAB does not. The difference adds back 109,838 homes in Nuevo León.
ALL_HOMES = 'TVIVPAR + TVIVPARHAB - VIVPAR_HAB'

GROUP_ES = {
    'Housing': 'Vivienda', 'Market': 'Mercado', 'People': 'Personas', 'Home': 'Vivienda',
    'Identity': 'Identidad', 'Age and health': 'Edad y salud', 'Education': 'Educación',
}
UNIT_ES = {'%': '%', 'years': 'años', 'per room': 'por cuarto', 'per home': 'por vivienda'}


def number(text):
    """Suppressed or unavailable cells are unknown. An unexpected token is a data error."""
    if text in ('*', 'N/D', ''):
        return None
    value = float(text)
    if not isfinite(value) or value < 0:
        raise ValueError(f'Invalid census count or average: {text!r}')
    return value


def count_of(row, name):
    if name != ALL_HOMES:
        return number(row[name])
    total, inhabited, interviewed = (number(row[c]) for c in ('TVIVPAR', 'TVIVPARHAB', 'VIVPAR_HAB'))
    return None if None in (total, inhabited, interviewed) else total + inhabited - interviewed


@dataclass(frozen=True)
class Measure:
    id: str
    numerator: str
    denominator: str | None  # None means INEGI already supplies the average.
    label: str
    label_es: str
    description: str
    description_es: str
    unit: str = '%'

    def read(self, row):
        value = number(row[self.numerator])
        if value is None or self.denominator is None:
            return value
        total = count_of(row, self.denominator)
        return round(100 * value / total, 2) if total else None

    def metadata(self, group):
        return {**asdict(self), 'group': group, 'group_es': GROUP_ES[group], 'unit_es': UNIT_ES[self.unit]}


EMPTY = Measure(
    'empty', 'VIVPAR_DES', ALL_HOMES,
    'Empty homes', 'Viviendas deshabitadas',
    'Share of private homes that are uninhabited',
    'Porcentaje de viviendas particulares deshabitadas',
)
TEMPORARY = Measure(
    'temporary', 'VIVPAR_UT', ALL_HOMES,
    'Homes for occasional use', 'Viviendas de uso temporal',
    'Share of private homes used only part of the time',
    'Porcentaje de viviendas particulares de uso temporal',
)
CROWDING = Measure(
    'crowding', 'PRO_OCUP_C', None,
    'People per room', 'Personas por cuarto',
    'Average occupants per room in occupied homes',
    'Promedio de ocupantes por cuarto en viviendas habitadas',
    unit='per room',
)
HOUSEHOLD = Measure(
    'household', 'PROM_OCUP', None,
    'People per home', 'Personas por vivienda',
    'Average occupants per occupied home',
    'Promedio de ocupantes por vivienda habitada',
    unit='per home',
)
CAR = Measure(
    'car', 'VPH_AUTOM', 'VIVPARH_CV',
    'Homes with a car', 'Viviendas con automóvil o camioneta',
    'Share of occupied homes with a car or pickup truck',
    'Porcentaje de viviendas habitadas con automóvil o camioneta',
)
COMPUTER = Measure(
    'computer', 'VPH_PC', 'VIVPARH_CV',
    'Homes with a computer', 'Viviendas con computadora',
    'Share of occupied homes with a computer, laptop, or tablet',
    'Porcentaje de viviendas habitadas con computadora, laptop o tablet',
)
INTERNET = Measure(
    'internet', 'VPH_INTER', 'VIVPARH_CV',
    'Homes with internet', 'Viviendas con internet',
    'Share of occupied homes with internet access',
    'Porcentaje de viviendas habitadas con acceso a internet',
)
FORMAL = Measure(
    'formal', 'PDER_IMSS', 'POBTOT',
    'Covered by IMSS', 'Afiliación al IMSS',
    'Share of people affiliated with IMSS, the social security institute that mainly covers formal private-sector workers and their families',
    'Porcentaje de personas afiliadas al IMSS, sobre todo trabajadores formales del sector privado y sus familias',
)
HIGHSCHOOL = Measure(
    'highschool', 'P18YM_PB', 'P_18YMAS',
    'Adults with high school or more', 'Adultos con educación posbásica',
    'Share of people aged 18+ whose schooling reaches at least some high school, teacher training, technical school, or beyond',
    'Porcentaje de personas de 18 años o más con al menos un grado de preparatoria, normal, carrera técnica o estudios superiores',
)
SCHOOLING = Measure(
    'schooling', 'GRAPROES', None,
    'Average years of schooling', 'Años promedio de escolaridad',
    'Average grades completed by people aged 15+ (INEGI excludes those who did not state them)',
    'Grado promedio de escolaridad de la población de 15 años o más (el INEGI excluye los casos sin especificar)',
    unit='years',
)
CHILDREN = Measure(
    'children', 'POB0_14', 'POBTOT',
    'Children under 15', 'Menores de 15 años',
    'Share of people aged 0 to 14',
    'Porcentaje de personas de 0 a 14 años',
)
AGE65 = Measure(
    'age65', 'POB65_MAS', 'POBTOT',
    'Aged 65 and over', 'Personas de 65 años y más',
    'Share of people aged 65 or older',
    'Porcentaje de personas de 65 años o más',
)
UNINSURED = Measure(
    'uninsured', 'PSINDER', 'POBTOT',
    'No health coverage', 'Sin afiliación a servicios de salud',
    'Share of people not affiliated with any public or private health service',
    'Porcentaje de personas no afiliadas a ningún servicio de salud público o privado',
)
HLI = Measure(
    'hli', 'P3YM_HLI', 'P_3YMAS',
    'Indigenous-language speakers', 'Hablantes de lengua indígena',
    'Share of people aged 3+ who speak an Indigenous language',
    'Porcentaje de personas de 3 años o más que hablan una lengua indígena',
)
AFRO = Measure(
    'afro', 'POB_AFRO', 'POBTOT',
    'Afro-Mexican', 'Población afromexicana',
    'Share of people who consider themselves Afro-Mexican or Afro-descendant',
    'Porcentaje de personas que se reconocen afromexicanas o afrodescendientes',
)
DISABILITY = Measure(
    'disability', 'PCON_DISC', 'POBTOT',
    'Living with a disability', 'Población con discapacidad',
    'Share of people with a lot of difficulty, or unable, to see, hear, walk, remember, care for themselves, or communicate',
    'Porcentaje de personas con mucha dificultad o imposibilidad para ver, oír, caminar, recordar, cuidar de sí mismas o comunicarse',
)
ILLITERACY = Measure(
    'illiteracy', 'P15YM_AN', 'P_15YMAS',
    'Cannot read or write', 'Analfabetismo',
    'Share of people aged 15+ who cannot read and write a short note',
    'Porcentaje de personas de 15 años y más que no saben leer ni escribir un recado',
)
NO_ELECTRICITY = Measure(
    'no_electricity', 'VPH_S_ELEC', 'VIVPARH_CV',
    'Homes without electricity', 'Viviendas sin energía eléctrica',
    'Share of occupied homes without electric power',
    'Porcentaje de viviendas habitadas que no disponen de energía eléctrica',
)
NO_ICT = Measure(
    'no_ict', 'VPH_SINTIC', 'VIVPARH_CV',
    'Homes without any communication technology', 'Viviendas sin tecnologías de la información y la comunicación',
    'Share of occupied homes with no radio, TV, computer, phone line, cell phone, or internet',
    'Porcentaje de viviendas habitadas sin radio, TV, computadora, teléfono, celular ni internet',
)


# The grouping and order belong to each map. The definition travels with the measure.
def catalog(groups):
    return [(group, m) for group, measures in groups.items() for m in measures]


MEXICO = catalog({
    'Market': (FORMAL, CAR, COMPUTER, HIGHSCHOOL),
    'Identity': (HLI, AFRO),
    'Age and health': (AGE65, UNINSURED, DISABILITY),
    'Education': (ILLITERACY, SCHOOLING),
    'Home': (INTERNET, NO_ELECTRICITY, NO_ICT),
})

MONTERREY = catalog({
    'Housing': (EMPTY, TEMPORARY, CROWDING, HOUSEHOLD),
    'Market': (CAR, COMPUTER, INTERNET, FORMAL),
    'People': (HIGHSCHOOL, SCHOOLING, CHILDREN, AGE65, UNINSURED),
})
