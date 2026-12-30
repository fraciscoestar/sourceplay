#!/usr/bin/env python3
"""
Builds compact, zero-dependency TypeScript dictionary modules for Sopa de Letras:
  - packages/wordsearch/src/dictionaries/es-extra-3.ts
  - packages/wordsearch/src/dictionaries/en.ts
  - packages/wordsearch/src/dictionaries/ru.ts
  - packages/wordsearch/src/dictionaries/ja.ts

Sources (all local, offline apt packages):
  - /usr/share/hunspell/es_ES.dic + /usr/share/dict/spanish
  - /usr/share/hunspell/en_US.dic
  - /usr/share/hunspell/ru_RU.dic
  - /usr/share/dictd/freedict-eng-spa.dict.dz
  - /usr/share/dictd/freedict-spa-eng.dict.dz
  - /usr/share/dictd/freedict-eng-rus.dict.dz
  - /usr/share/edict/edict
"""

from __future__ import annotations

import gzip
import os
import random
import re
import subprocess
import unicodedata
from collections import Counter, defaultdict

SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
WS_ROOT = os.path.dirname(SCRIPT_DIR)
WORDS_TS = os.path.join(WS_ROOT, "src", "words.ts")
OUT_DIR = os.path.join(WS_ROOT, "src", "dictionaries")

ES_DIC = "/usr/share/hunspell/es_ES.dic"
ES_WORDS_TXT = "/usr/share/dict/spanish"
EN_DIC = "/usr/share/hunspell/en_US.dic"
RU_DIC = "/usr/share/hunspell/ru_RU.dic"
FD_ENG_RUS = "/usr/share/dictd/freedict-eng-rus.dict.dz"
FD_FRA_RUS = "/usr/share/dictd/freedict-fra-rus.dict.dz"
FD_ITA_RUS = "/usr/share/dictd/freedict-ita-rus.dict.dz"
EDICT_PATH = "/usr/share/edict/edict"

AP_ENG_SPA_MORF = "/usr/share/apertium/apertium-eng-spa/eng-spa.automorf.bin"
AP_ENG_SPA_BIL = "/usr/share/apertium/apertium-eng-spa/eng-spa.autobil.bin"
AP_SPA_ENG_BIL = "/usr/share/apertium/apertium-eng-spa/spa-eng.autobil.bin"
AP_FR_ES_MORF = "/usr/share/apertium/apertium-fr-es/fr-es.automorf.bin"
AP_FR_ES_BIL = "/usr/share/apertium/apertium-fr-es/fr-es.autobil.bin"
AP_ITA_SPA_MORF = "/usr/share/apertium/apertium-spa-ita/ita-spa.automorf.bin"
AP_ITA_SPA_BIL = "/usr/share/apertium/apertium-spa-ita/ita-spa.autobil.bin"

ACCENT_MAP = str.maketrans("áäàâéëèêíïìîóöòôúüùûÁÄÀÂÉËÈÊÍÏÌÎÓÖÒÔÚÜÙÛ", "aaaaeeeeiiiioooouuuuAAAAEEEEIIIIOOOOUUUU")

BANNED_EN = {
    "ass", "sex", "gay", "fag", "cum", "tit", "hoe", "xxx", "kkk", "piss", "shit",
    "fuck", "damn", "hell", "cock", "dick", "cunt", "slut", "whore", "nazi",
    "rape", "porn", "anal", "anus", "boob", "butt", "fart", "poop", "turd",
    "crap", "suck", "bitch", "bastard", "wank", "jizz", "twat", "kike", "chink",
    "nigger", "faggot", "retard", "pussy", "penis", "vagina", "sperm", "semen",
    "heroin", "cocaine", "meth", "weed", "bong", "dope", "booze", "whore",
    "orgasm", "erotic", "fetish", "incest", "brothel", "murder", "suicide",
    "hitler", "stalin", "satan", "jesus", "christ", "allah", "bible",
    "goddamm", "goddamn", "dildo", "scrotum", "nipple", "clitoris", "condom",
}

BANNED_ES = {
    "puta", "puto", "culo", "caca", "pedo", "pito", "coño", "joder", "mierda",
    "verga", "polla", "zorra", "perra", "pene", "ano", "pis", "cagar", "mear",
    "follar", "cabron", "cabrón", "pendejo", "maricon", "maricón", "porno",
    "sexo", "nazi", "sida", "tetas", "teta", "coito", "semen", "droga",
    "coca", "heroina", "heroína", "suicidio", "matar", "asesino", "diablo",
    "satanás", "satanas", "jodido", "hostia", "capullo", "gilipollas",
}

BANNED_RU_EXACT = {
    "хуй", "блядь", "сука", "жопа", "говно", "хер", "секс", "порно", "член",
    "шлюха", "дурак", "дерьмо", "нацист", "героин", "убийца", "убийство",
    "самоубийство", "дьявол", "сатана", "пизда", "ебать", "срать", "пердеть",
}
BANNED_RU_PREFIXES = ("хуй", "хуе", "бля", "ебат", "пизд", "говн", "дерьм", "шлюх", "наци", "порн", "самоуб")


def is_banned_ru(w: str) -> bool:
    return w in BANNED_RU_EXACT or w.startswith(BANNED_RU_PREFIXES)

BAD_GLOSS_MARKERS = (
    "archaic", "arch", "slang", "vulgar", "obsolete", "obs", "pejorative", "derog",
    "colloquial", "dialect", "latin", "greek", "plural", "abbr", "acronym",
    "trademark", "brand", "rare", "jocular", "taboo", "offensive", "coarse",
    "euphem", "histor", "baseball", "cricket", "law:", "biol:", "chem:", "anat:",
    "med:", "naut:", "mil:", "ling:", "gram:", "suffix", "prefix", "particle",
    "onom", "interj", "pron", "prep", "conj", "determiner", "figurative",
    "esp.", "e.g.", "i.e.", "etc.", "sb", "sth", "oneself", "somebody", "something",
    "person who", "one who", "kind of", "type of", "act of", "state of",
    "relating to", "pertaining to", "belonging to", "capable of", "used to",
    "former", "past tense", "past participle", "abbreviation", "variant of",
)


def strip_accents(s: str) -> str:
    return s.translate(ACCENT_MAP)


def norm_es(s: str) -> str:
    return strip_accents(s.strip()).upper()


def norm_ru(s: str) -> str:
    return s.strip().upper()


def capitalize_clue(s: str) -> str:
    s = s.strip()
    if not s:
        return s
    return s[0].upper() + s[1:]


def load_front_coded_words_ts() -> list[str]:
    text = open(WORDS_TS, "r", encoding="utf-8").read()
    m = re.search(r"PACKED_SPANISH_WORDS\s*=\s*`([^`]*)`", text)
    if not m:
        raise RuntimeError("Could not parse PACKED_SPANISH_WORDS from words.ts")
    words = []
    prev = ""
    for line in m.group(1).splitlines():
        if not line:
            continue
        p = int(line[0])
        w = prev[:p] + line[1:]
        words.append(w)
        prev = w
    return words


def load_hunspell_lower(path: str, script_re: re.Pattern[str]) -> set[str]:
    words: set[str] = set()
    with open(path, "r", encoding="utf-8", errors="ignore") as f:
        next(f, None)  # skip count
        for line in f:
            line = line.strip()
            if not line:
                continue
            word = line.split("/", 1)[0].strip()
            # Keep only lowercase dictionary lemmas (reject capitalized proper nouns)
            if word and word == word.lower() and script_re.match(word):
                words.add(word)
    return words


def load_plain_lower(path: str, script_re: re.Pattern[str]) -> set[str]:
    words: set[str] = set()
    with open(path, "r", encoding="utf-8", errors="ignore") as f:
        for line in f:
            word = line.strip()
            if word and word == word.lower() and script_re.match(word):
                words.add(word)
    return words


def parse_freedict(path: str) -> dict[str, list[tuple[str, str]]]:
    """Parse FreeDict .dict.dz into {headword_lower: [(pos_tag, raw_gloss_line), ...]}."""
    entries: dict[str, list[tuple[str, str]]] = {}
    with gzip.open(path, "rt", encoding="utf-8") as f:
        lines = f.read().splitlines()

    head_re = re.compile(r"^([A-Za-zÀ-ÿñÑа-яА-ЯёЁ '\-]+?)\s+/[^/]+/(?:\s+<([^>]+)>)?\s*$")
    cur_head: str | None = None
    cur_pos: str = ""
    cur_glosses: list[str] = []

    def flush() -> None:
        if cur_head and cur_glosses:
            h = cur_head.strip()
            pos_low = cur_pos.lower()
            if h and h == h.lower() and "pn" not in pos_low and "prop" not in pos_low:
                existing = entries.setdefault(h, [])
                for g in cur_glosses:
                    existing.append((pos_low, g))

    for raw in lines:
        line = raw.strip()
        if not line:
            continue
        m = head_re.match(line)
        if m:
            flush()
            cur_head = m.group(1).strip()
            cur_pos = (m.group(2) or "").strip()
            cur_glosses = []
        elif cur_head is not None:
            if line.startswith(("00-", "From ", "Copyright", "This ", "http", "FreeDict")):
                cur_head = None
                cur_pos = ""
                cur_glosses = []
                continue
            cur_glosses.append(line.replace("\u0301", ""))
    flush()
    return entries


def extract_clean_gloss_items(raw_lines: list[str]) -> list[str]:
    """Extract clean simple word/short-phrase glosses from FreeDict translation lines."""
    items: list[str] = []
    for line in raw_lines:
        # Remove leading sense numbers like "1. "
        line = re.sub(r"^\d+\.\s*", "", line).strip()
        # Skip grammar notes like "(verb)" lines starting with markers
        if line.startswith(("<", "[", "{")):
            continue
        # Remove parenthetical notes / angle tags / brackets
        cleaned = re.sub(r"\([^)]*\)|\[[^\]]*\]|<[^>]*>|\{[^}]*\}", "", line)
        # Split on comma / semicolon
        for part in re.split(r"[,;]", cleaned):
            p = part.strip().strip(".")
            p = re.sub(r"\s+", " ", p)
            if not p:
                continue
            low = p.lower()
            if any(bad in low for bad in BAD_GLOSS_MARKERS):
                continue
            if re.search(r"[0-9/\\_=+*~]", p):
                continue
            items.append(p)
    return items


# ---------------------------------------------------------------------------
# 1. Spanish curated 3-letter extra words (verified against es_ES.dic + /usr/share/dict/spanish)
# ---------------------------------------------------------------------------
ES_EXTRA_3_CANDIDATES = [
    "AJO", "ALA", "AMA", "AMO", "AÑO", "ARO", "ASA", "AVE", "AÚN",
    "BAR", "BOA", "BOL", "BUS",
    "CAE", "CAL", "COL", "CON",
    "DAN", "DAR", "DAS", "DEL", "DÍA", "DIO", "DON", "DOS", "DÚO",
    "ECO", "EGO", "EJE", "ERA",
    "FEA", "FEO", "FIN", "FUE", "FUI",
    "GAS", "GEL", "GEN", "GOL",
    "HAN", "HAS", "HAY", "HAZ", "HOY",
    "IBA", "IDA", "IDO", "IRA", "IRÁ", "IRÉ",
    "LAS", "LEE", "LEY", "LÍO", "LOS", "LUZ",
    "MAL", "MAR", "MÁS", "MES", "MÍA", "MIL", "MÍO", "MIS", "MUY",
    "OÍR", "OJO", "OLA", "OLÉ", "ORO", "OSA", "OSO",
    "PAN", "PAR", "PAZ", "PEZ", "PIE", "PON", "POR", "PÚA",
    "QUE",
    "RED", "RES", "REY", "RÍA", "RÍO", "ROL", "RON",
    "SAL", "SAN", "SEA", "SED", "SER", "SIN", "SOL", "SON", "SOY", "SUR", "SUS",
    "TAL", "TAN", "TEN", "TEZ", "TÍA", "TÍO", "TOS", "TUS",
    "UNA", "UNE", "UNO", "UÑA", "USA", "USO", "UVA",
    "VAN", "VAS", "VEN", "VEO", "VER", "VES", "VEZ", "VÍA", "VID", "VIO", "VOY", "VOZ",
    "YAK", "YEN",
    "ZAR", "ZOO",
]

# Remove archaic/obscure/noise 3-letter words so curated short extras stay everyday and rewarding
ES_EXTRA_3_SKIP = {
    "ABA", "ARA", "BOX", "BUE", "CÍA", "COR", "CUA", "DÓN", "ELE", "EME", "ENE",
    "ERE", "ESA", "ESE", "ESO", "FAN", "FAS", "FÍA", "FÍO", "GUA", "HEN", "HUY",
    "IVA", "JAZ", "JOTA", "LES", "LÍA", "LID", "LOA", "MAS", "NOS", "OCA", "ODA",
    "OÍA", "ONA", "ORA", "PÍA", "PÍO", "PRO", "PUS", "QUÉ", "RAS", "REO", "RÚA",
    "SET", "TAS", "TÍS", "TON", "TRÉ", "TÚA", "UFA", "VAL", "VED", "VEL", "VOS",
    "YEM", "YES",
}

OBSCURE_EN_3 = {
    "AIL", "AWL", "BEL", "CWM", "EKE", "ERG", "FEN", "FIE", "HEW", "ILK", "IRE",
    "KEN", "MAR", "NIB", "OAF", "ODE", "PEW", "PLY", "PUG", "QAT", "RUE", "SAP",
    "SOP", "SOT", "TAT", "URN", "VAT", "VEX", "WAN", "WEN", "WOO", "WRY", "YAW",
    "YEN", "YIN", "ZAG", "ZIG",
}

OBSCURE_RU_3 = {
    "АУЛ", "БУЙ", "КОЛ", "ОКО", "ПУД", "РОЙ", "САН", "ТЛЯ", "ЧАН", "ЯР",
}

# Clean real 2-letter Extra word sets (no abbreviations like CM/BV/BD/ДМ)
ES_EXTRA_2: list[str] = [
    "AL", "AS", "AY", "DA", "DE", "DI", "DO", "EA", "EH", "EL", "EN", "ES",
    "EX", "FA", "FE", "HA", "HE", "IR", "LA", "LE", "LO", "ME", "MI", "NI",
    "NO", "OH", "OS", "PI", "RE", "SE", "SI", "SO", "SU", "TE", "TI", "TU",
    "UN", "UY", "VA", "VE", "VI", "YA", "YO",
]

EN_CURATED_2: list[str] = [
    "AD", "AH", "AM", "AN", "AS", "AT", "AX", "BE", "BY", "DO", "EX", "GO",
    "HA", "HE", "HI", "ID", "IF", "IN", "IS", "IT", "MA", "ME", "MY", "NO",
    "OF", "OH", "OK", "ON", "OR", "OW", "OX", "PA", "PI", "SO", "TO", "UH",
    "UM", "UP", "US", "WE", "YE", "YO",
]

RU_CURATED_2: list[str] = [
    "ЁЖ", "АД", "АЖ", "АЙ", "АС", "АУ", "АХ", "БЫ", "ВО", "ВЫ", "ДА", "ДО",
    "ЕЁ", "ЕЙ", "ЕМ", "ЖЕ", "ЗА", "ИЗ", "ИМ", "ИХ", "КО", "ЛИ", "МЫ", "НА",
    "НЕ", "НИ", "НО", "НУ", "ОБ", "ОЙ", "ОН", "ОТ", "ОХ", "ПО", "СО", "ТА",
    "ТЕ", "ТО", "ТЫ", "УЖ", "УМ", "УС", "УФ", "УХ", "ФУ", "ХА", "ХИ", "ЭЙ",
    "ЭХ", "ЮГ", "ЯД", "ЯК", "ЯР",
]

# Conservative 3-letter abbreviation skip lists for full Hunspell dicts
ES_ABBR_3 = {"ABC", "ADV", "AVD", "NÚM", "NUM", "PÁG", "PAG", "TEL"}
EN_ABBR_3 = {"ABL", "ABR", "ACC", "ADJ", "ADV", "AGR", "ETC", "FIG", "INC", "LTD", "MRS", "STD"}
RU_ABBR_3 = {"АБС", "АВТ", "АРХ", "АТМ", "ГРН", "ДОП", "ЗАВ", "ЗАМ", "МЛН", "МЛД", "ОБЛ", "РУБ", "ТЫС", "ШТ"}

# ---------------------------------------------------------------------------
# 2. English curated core (EN -> Spanish clue) — includes ~120 everyday 3-letter words
# ---------------------------------------------------------------------------
EN_CORE: list[tuple[str, str]] = [
    # 3-letter everyday nouns, adjectives, verbs, numbers
    ("cat", "Gato"), ("dog", "Perro"), ("sun", "Sol"), ("sea", "Mar"), ("sky", "Cielo"),
    ("ice", "Hielo"), ("tea", "Té"), ("car", "Coche"), ("bus", "Autobús"), ("bed", "Cama"),
    ("cup", "Taza"), ("hat", "Sombrero"), ("key", "Llave"), ("map", "Mapa"), ("pen", "Bolígrafo"),
    ("bag", "Bolsa"), ("box", "Caja"), ("toy", "Juguete"), ("day", "Día"), ("eye", "Ojo"),
    ("ear", "Oreja"), ("arm", "Brazo"), ("leg", "Pierna"), ("toe", "Dedo del pie"), ("lip", "Labio"),
    ("jaw", "Mandíbula"), ("rib", "Costilla"), ("hip", "Cadera"), ("fox", "Zorro"), ("owl", "Búho"),
    ("bee", "Abeja"), ("ant", "Hormiga"), ("cow", "Vaca"), ("pig", "Cerdo"), ("hen", "Gallina"),
    ("bat", "Murciélago"), ("rat", "Rata"), ("ram", "Carnero"), ("eel", "Anguila"), ("ape", "Simio"),
    ("cub", "Cachorro"), ("bug", "Bicho"), ("fly", "Mosca"), ("yak", "Yak"), ("cod", "Bacalao"),
    ("egg", "Huevo"), ("pie", "Tarta"), ("jam", "Mermelada"), ("nut", "Nuez"), ("pea", "Guisante"),
    ("fig", "Higo"), ("ham", "Jamón"), ("oat", "Avena"), ("rye", "Centeno"), ("bun", "Bollo"),
    ("red", "Rojo"), ("dry", "Seco"), ("wet", "Mojado"), ("hot", "Caliente"), ("old", "Viejo"),
    ("new", "Nuevo"), ("big", "Grande"), ("low", "Bajo"), ("far", "Lejos"), ("shy", "Tímido"),
    ("sad", "Triste"), ("mad", "Loco"), ("furious", "Furioso"), ("crooked", "Torcido"), ("fit", "En forma"), ("raw", "Crudo"), ("icy", "Helado"),
    ("war", "Guerra"), ("law", "Ley"), ("art", "Arte"), ("air", "Aire"), ("oil", "Aceite"),
    ("gas", "Gas"), ("mud", "Barro"), ("fog", "Niebla"), ("dew", "Rocío"), ("ash", "Ceniza"),
    ("oak", "Roble"), ("elm", "Olmo"), ("bay", "Bahía"), ("ivy", "Hiedra"), ("bud", "Brote"),
    ("row", "Fila"), ("way", "Camino"), ("joy", "Alegría"), ("cry", "Llorar"), ("run", "Correr"),
    ("eat", "Comer"), ("buy", "Comprar"), ("pay", "Pagar"), ("win", "Ganar"), ("try", "Intentar"),
    ("ask", "Preguntar"), ("say", "Decir"), ("see", "Ver"), ("cut", "Cortar"), ("dig", "Cavar"),
    ("mix", "Mezclar"), ("add", "Sumar"), ("fix", "Arreglar"), ("hug", "Abrazar"), ("sit", "Sentarse"),
    ("nap", "Siesta"), ("jog", "Trotar"), ("ski", "Esquiar"), ("bow", "Arco"), ("oar", "Remo"),
    ("one", "Uno"), ("two", "Dos"), ("six", "Seis"), ("ten", "Diez"), ("son", "Hijo"),
    ("dad", "Papá"), ("mom", "Mamá"), ("man", "Hombre"), ("boy", "Chico"), ("kid", "Niño"),
    ("gem", "Gema"), ("wax", "Cera"), ("web", "Telaraña"), ("net", "Red"), ("log", "Tronco"),
    ("hut", "Cabaña"), ("gym", "Gimnasio"), ("zoo", "Zoológico"), ("fan", "Abanico"), ("pan", "Sartén"),
    ("pot", "Olla"), ("jar", "Frasco"), ("lid", "Tapa"), ("rug", "Alfombra"), ("pin", "Alfiler"),
    ("fur", "Pelaje"), ("paw", "Pata"), ("fin", "Aleta"), ("tin", "Lata"), ("can", "Lata"),
    ("ink", "Tinta"), ("cap", "Gorra"), ("tie", "Corbata"), ("tub", "Bañera"), ("mug", "Tazón"),
    ("saw", "Sierra"), ("axe", "Hacha"), ("rod", "Caña"), ("toy", "Juguete"), ("van", "Furgoneta"),
    ("cab", "Taxi"), ("jet", "Avión"), ("joy", "Alegría"), ("era", "Era"), ("age", "Edad"),
    ("end", "Fin"), ("top", "Cima"), ("tip", "Punta"), ("tap", "Grifo"), ("dot", "Punto"),
    ("job", "Trabajo"), ("tax", "Impuesto"), ("fee", "Tarifa"), ("sum", "Suma"), ("sin", "Pecado"),
    ("pet", "Mascota"), ("pup", "Cachorro"), ("fog", "Niebla"), ("ray", "Rayo"), ("orb", "Orbe"),
    ("arc", "Arco"), ("pit", "Hoyo"), ("gap", "Hueco"), ("mat", "Estera"), ("mop", "Fregona"),
    ("cot", "Catrecillo"), ("dam", "Presa"), ("den", "Guarida"), ("bay", "Bahía"), ("ape", "Simio"),
    ("elm", "Olmo"), ("fir", "Abeto"), ("gin", "Ginebra"), ("hay", "Heno"), ("hop", "Salto"),
    ("kit", "Equipo"), ("lab", "Laboratorio"), ("lap", "Regazo"), ("peg", "Clavija"), ("rag", "Trapo"),
    ("rim", "Borde"), ("sap", "Savia"), ("sip", "Sorbo"), ("sob", "Sollozo"), ("tag", "Etiqueta"),
    ("tan", "Bronceado"), ("tar", "Alquitrán"), ("wig", "Peluca"), ("yam", "Ñame"), ("zip", "Cremallera"),
    # 4-10 letter everyday core (Animals, Food, Nature, Home, Family, Body, Colors, Time, Weather, Travel, Clothing, Objects, Places, Verbs, Adjectives)
    ("lion", "León"), ("bear", "Oso"), ("wolf", "Lobo"), ("deer", "Ciervo"), ("frog", "Rana"),
    ("duck", "Pato"), ("swan", "Cisne"), ("crab", "Cangrejo"), ("fish", "Pez"), ("bird", "Pájaro"),
    ("goat", "Cabra"), ("lamb", "Cordero"), ("bull", "Toro"), ("mule", "Mula"), ("hare", "Liebre"),
    ("crow", "Cuervo"), ("dove", "Paloma"), ("hawk", "Halcón"), ("wasp", "Avispa"), ("moth", "Polilla"),
    ("worm", "Gusano"), ("seal", "Foca"), ("whale", "Ballena"), ("shark", "Tiburón"), ("horse", "Caballo"),
    ("sheep", "Oveja"), ("mouse", "Ratón"), ("snake", "Serpiente"), ("eagle", "Águila"), ("goose", "Ganso"),
    ("tiger", "Tigre"), ("zebra", "Cebra"), ("panda", "Panda"), ("koala", "Koala"), ("camel", "Camello"),
    ("llama", "Llama"), ("otter", "Nutria"), ("snail", "Caracol"), ("squid", "Calamar"), ("raven", "Cuervo"),
    ("robin", "Petirrojo"), ("stork", "Cigüeña"), ("parrot", "Loro"), ("monkey", "Mono"), ("rabbit", "Conejo"),
    ("turtle", "Tortuga"), ("spider", "Araña"), ("beetle", "Escarabajo"), ("salmon", "Salmón"), ("pigeon", "Paloma"),
    ("falcon", "Halcón"), ("donkey", "Burro"), ("dolphin", "Delfín"), ("penguin", "Pingüino"), ("giraffe", "Jirafa"),
    ("chicken", "Pollo"), ("octopus", "Pulpo"), ("lobster", "Langosta"), ("squirrel", "Ardilla"), ("hedgehog", "Erizo"),
    ("elephant", "Elefante"), ("kangaroo", "Canguro"), ("butterfly", "Mariposa"), ("crocodile", "Cocodrilo"),
    # Food & drink
    ("milk", "Leche"), ("meat", "Carne"), ("rice", "Arroz"), ("soup", "Sopa"), ("salt", "Sal"),
    ("cake", "Pastel"), ("pear", "Pera"), ("plum", "Ciruela"), ("corn", "Maíz"), ("bean", "Frijol"),
    ("fish", "Pescado"), ("pork", "Cerdo"), ("beef", "Ternera"), ("herb", "Hierba"), ("mint", "Menta"),
    ("sage", "Salvia"), ("lime", "Lima"), ("kiwi", "Kiwi"), ("date", "Dátil"), ("wine", "Vino"),
    ("beer", "Cerveza"), ("cola", "Refresco"), ("bread", "Pan"), ("water", "Agua"), ("apple", "Manzana"),
    ("grape", "Uva"), ("lemon", "Limón"), ("melon", "Melón"), ("peach", "Melocotón"), ("mango", "Mango"),
    ("onion", "Cebolla"), ("pasta", "Pasta"), ("pizza", "Pizza"), ("salad", "Ensalada"), ("sugar", "Azúcar"),
    ("honey", "Miel"), ("cream", "Nata"), ("flour", "Harina"), ("sauce", "Salsa"), ("spice", "Especia"),
    ("toast", "Tostada"), ("juice", "Zumo"), ("candy", "Caramelo"), ("cookie", "Galleta"), ("cheese", "Queso"),
    ("butter", "Mantequilla"), ("banana", "Plátano"), ("cherry", "Cereza"), ("orange", "Naranja"), ("tomato", "Tomate"),
    ("potato", "Patata"), ("carrot", "Zanahoria"), ("garlic", "Ajo"), ("pepper", "Pimienta"), ("coffee", "Café"),
    ("yogurt", "Yogur"), ("noodle", "Fideo"), ("almond", "Almendra"), ("walnut", "Nuez"), ("avocado", "Aguacate"),
    ("pumpkin", "Calabaza"), ("spinach", "Espinaca"), ("lettuce", "Lechuga"), ("mushroom", "Seta"), ("sandwich", "Bocadillo"),
    ("chocolate", "Chocolate"), ("strawberry", "Fresa"), ("pineapple", "Piña"), ("cucumber", "Pepino"),
    # Nature & weather
    ("tree", "Árbol"), ("leaf", "Hoja"), ("wood", "Madera"), ("rock", "Roca"), ("sand", "Arena"),
    ("soil", "Suelo"), ("star", "Estrella"), ("moon", "Luna"), ("wind", "Viento"), ("rain", "Lluvia"),
    ("snow", "Nieve"), ("hail", "Granizo"), ("mist", "Bruma"), ("fire", "Fuego"), ("wave", "Ola"),
    ("lake", "Lago"), ("pond", "Estanque"), ("hill", "Colina"), ("cave", "Cueva"), ("peak", "Cumbre"),
    ("moss", "Musgo"), ("seed", "Semilla"), ("root", "Raíz"), ("bark", "Corteza"), ("rose", "Rosa"),
    ("lily", "Lirio"), ("fern", "Helecho"), ("pine", "Pino"), ("palm", "Palmera"), ("gold", "Oro"),
    ("iron", "Hierro"), ("lead", "Plomo"), ("zinc", "Zinc"), ("clay", "Arcilla"), ("coal", "Carbón"),
    ("cloud", "Nube"), ("storm", "Tormenta"), ("frost", "Escarcha"), ("river", "Río"), ("ocean", "Océano"),
    ("beach", "Playa"), ("coast", "Costa"), ("cliff", "Acantilado"), ("field", "Campo"), ("grass", "Césped"),
    ("plant", "Planta"), ("stone", "Piedra"), ("earth", "Tierra"), ("world", "Mundo"), ("smoke", "Humo"),
    ("flame", "Llama"), ("steam", "Vapor"), ("flood", "Inundación"), ("drought", "Sequía"), ("shadow", "Sombra"),
    ("flower", "Flor"), ("forest", "Bosque"), ("island", "Isla"), ("desert", "Desierto"), ("valley", "Valle"),
    ("meadow", "Prado"), ("jungle", "Selva"), ("branch", "Rama"), ("breeze", "Brisa"), ("spring", "Primavera"),
    ("summer", "Verano"), ("autumn", "Otoño"), ("winter", "Invierno"), ("sunset", "Atardecer"), ("silver", "Plata"),
    ("copper", "Cobre"), ("planet", "Planeta"), ("meteor", "Meteoro"), ("thunder", "Trueno"), ("rainbow", "Arcoíris"),
    ("volcano", "Volcán"), ("glacier", "Glaciar"), ("mountain", "Montaña"), ("waterfall", "Cascada"),
    # Home & objects
    ("home", "Hogar"), ("door", "Puerta"), ("wall", "Pared"), ("roof", "Techo"), ("room", "Cuarto"),
    ("hall", "Pasillo"), ("yard", "Patio"), ("bath", "Baño"), ("lamp", "Lámpara"), ("desk", "Escritorio"),
    ("sofa", "Sofá"), ("sink", "Fregadero"), ("oven", "Horno"), ("fork", "Tenedor"), ("bowl", "Cuenco"),
    ("dish", "Plato"), ("soap", "Jabón"), ("comb", "Peine"), ("lock", "Cerradura"), ("bell", "Campana"),
    ("rope", "Cuerda"), ("wire", "Cable"), ("nail", "Clavo"), ("book", "Libro"), ("page", "Página"),
    ("card", "Carta"), ("coin", "Moneda"), ("gift", "Regalo"), ("ring", "Anillo"), ("flag", "Bandera"),
    ("ball", "Pelota"), ("doll", "Muñeca"), ("kite", "Cometa"), ("drum", "Tambor"), ("harp", "Arpa"),
    ("house", "Casa"), ("floor", "Suelo"), ("stair", "Escalón"), ("shelf", "Estante"), ("table", "Mesa"),
    ("chair", "Silla"), ("couch", "Sofá"), ("glass", "Vaso"), ("plate", "Plato"), ("spoon", "Cuchara"),
    ("knife", "Cuchillo"), ("clock", "Reloj"), ("brush", "Cepillo"), ("towel", "Toalla"), ("sheet", "Sábana"),
    ("quilt", "Edredón"), ("phone", "Teléfono"), ("radio", "Radio"), ("piano", "Piano"), ("flute", "Flauta"),
    ("wheel", "Rueda"), ("chain", "Cadena"), ("paper", "Papel"), ("paint", "Pintura"), ("photo", "Foto"),
    ("stamp", "Sello"), ("purse", "Monedero"), ("watch", "Reloj de pulsera"), ("window", "Ventana"),
    ("mirror", "Espejo"), ("pillow", "Almohada"), ("carpet", "Alfombra"), ("garden", "Jardín"),
    ("garage", "Garaje"), ("bridge", "Puente"), ("castle", "Castillo"), ("palace", "Palacio"),
    ("church", "Iglesia"), ("school", "Escuela"), ("market", "Mercado"), ("harbor", "Puerto"),
    ("pencil", "Lápiz"), ("bottle", "Botella"), ("basket", "Cesta"), ("bucket", "Cubo"),
    ("hammer", "Martillo"), ("guitar", "Guitarra"), ("violin", "Violín"), ("camera", "Cámara"),
    ("screen", "Pantalla"), ("kitchen", "Cocina"), ("bedroom", "Dormitorio"), ("blanket", "Manta"),
    ("curtain", "Cortina"), ("bicycle", "Bicicleta"), ("umbrella", "Paraguas"), ("backpack", "Mochila"),
    ("scissors", "Tijeras"), ("computer", "Ordenador"), ("notebook", "Cuaderno"), ("envelope", "Sobre"),
    # People, family & body
    ("baby", "Bebé"), ("wife", "Esposa"), ("aunt", "Tía"), ("hero", "Héroe"), ("king", "Rey"),
    ("chef", "Cocinero"), ("girl", "Chica"), ("lady", "Dama"), ("twin", "Gemelo"), ("face", "Cara"),
    ("head", "Cabeza"), ("hair", "Pelo"), ("nose", "Nariz"), ("chin", "Barbilla"), ("neck", "Cuello"),
    ("hand", "Mano"), ("back", "Espalda"), ("knee", "Rodilla"), ("foot", "Pie"), ("skin", "Piel"),
    ("bone", "Hueso"), ("lung", "Pulmón"), ("nail", "Uña"), ("heel", "Talón"), ("palm", "Palma"),
    ("heart", "Corazón"), ("brain", "Cerebro"), ("mouth", "Boca"), ("tooth", "Diente"), ("chest", "Pecho"),
    ("thumb", "Pulgar"), ("elbow", "Codo"), ("ankle", "Tobillo"), ("wrist", "Muñeca"), ("blood", "Sangre"),
    ("cheek", "Mejilla"), ("smile", "Sonrisa"), ("voice", "Voz"), ("uncle", "Tío"), ("niece", "Sobrina"),
    ("queen", "Reina"), ("nurse", "Enfermera"), ("pilot", "Piloto"), ("child", "Niño"), ("friend", "Amigo"),
    ("mother", "Madre"), ("father", "Padre"), ("sister", "Hermana"), ("cousin", "Primo"), ("doctor", "Médico"),
    ("artist", "Artista"), ("writer", "Escritor"), ("farmer", "Granjero"), ("baker", "Panadero"),
    ("finger", "Dedo"), ("tongue", "Lengua"), ("throat", "Garganta"), ("muscle", "Músculo"),
    ("brother", "Hermano"), ("teacher", "Profesor"), ("student", "Estudiante"), ("soldier", "Soldado"),
    ("shoulder", "Hombro"), ("stomach", "Estómago"), ("forehead", "Frente"), ("eyebrow", "Ceja"),
    # Colors, clothing, time, travel
    ("blue", "Azul"), ("pink", "Rosa"), ("gray", "Gris"), ("gold", "Dorado"), ("coat", "Abrigo"),
    ("vest", "Chaleco"), ("sock", "Calcetín"), ("boot", "Bota"), ("shoe", "Zapato"), ("belt", "Cinturón"),
    ("gown", "Bata"), ("silk", "Seda"), ("wool", "Lana"), ("hour", "Hora"), ("week", "Semana"),
    ("year", "Año"), ("dawn", "Alba"), ("noon", "Mediodía"), ("dusk", "Ocaso"), ("road", "Carretera"),
    ("path", "Sendero"), ("city", "Ciudad"), ("town", "Pueblo"), ("port", "Puerto"), ("ship", "Barco"),
    ("boat", "Bote"), ("taxi", "Taxi"), ("tram", "Tranvía"), ("black", "Negro"), ("white", "Blanco"),
    ("green", "Verde"), ("brown", "Marrón"), ("shirt", "Camisa"), ("skirt", "Falda"), ("dress", "Vestido"),
    ("scarf", "Bufanda"), ("glove", "Guante"), ("jeans", "Vaqueros"), ("month", "Mes"), ("night", "Noche"),
    ("today", "Hoy"), ("train", "Tren"), ("plane", "Avión"), ("hotel", "Hotel"), ("river", "Río"),
    ("street", "Calle"), ("avenue", "Avenida"), ("subway", "Metro"), ("ticket", "Billete"),
    ("purple", "Morado"), ("yellow", "Amarillo"), ("orange", "Naranja"), ("jacket", "Chaqueta"),
    ("sweater", "Jersey"), ("pajamas", "Pijama"), ("morning", "Mañana"), ("evening", "Tarde"),
    ("airport", "Aeropuerto"), ("station", "Estación"), ("compass", "Brújula"), ("luggage", "Equipaje"),
    ("passport", "Pasaporte"), ("calendar", "Calendario"), ("museum", "Museo"), ("library", "Biblioteca"),
    # Common adjectives & verbs
    ("fast", "Rápido"), ("slow", "Lento"), ("loud", "Ruidoso"), ("soft", "Suave"), ("hard", "Duro"),
    ("dark", "Oscuro"), ("warm", "Cálido"), ("cool", "Fresco"), ("cold", "Frío"), ("tall", "Alto"),
    ("long", "Largo"), ("wide", "Ancho"), ("deep", "Profundo"), ("calm", "Tranquilo"), ("kind", "Amable"),
    ("safe", "Seguro"), ("free", "Libre"), ("rich", "Rico"), ("poor", "Pobre"), ("clean", "Limpio"),
    ("dirty", "Sucio"), ("empty", "Vacío"), ("heavy", "Pesado"), ("light", "Ligero"), ("sharp", "Afilado"),
    ("round", "Redondo"), ("sweet", "Dulce"), ("salty", "Salado"), ("happy", "Feliz"), ("brave", "Valiente"),
    ("quiet", "Silencioso"), ("young", "Joven"), ("bright", "Brillante"), ("strong", "Fuerte"),
    ("smooth", "Liso"), ("gentle", "Gentil"), ("simple", "Simple"), ("honest", "Honesto"),
    ("walk", "Caminar"), ("jump", "Saltar"), ("swim", "Nadar"), ("sing", "Cantar"), ("read", "Leer"),
    ("cook", "Cocinar"), ("play", "Jugar"), ("open", "Abrir"), ("shut", "Cerrar"), ("help", "Ayudar"),
    ("love", "Amar"), ("find", "Encontrar"), ("give", "Dar"), ("take", "Tomar"), ("make", "Hacer"),
    ("sleep", "Dormir"), ("dream", "Soñar"), ("dance", "Bailar"), ("laugh", "Reír"), ("smile", "Sonreír"),
    ("write", "Escribir"), ("paint", "Pintar"), ("teach", "Enseñar"), ("learn", "Aprender"), ("climb", "Escalar"),
    ("build", "Construir"), ("share", "Compartir"), ("travel", "Viajar"), ("listen", "Escuchar"),
    ("forget", "Olvidar"), ("answer", "Responder"), ("choose", "Elegir"), ("create", "Crear"),
]

# ---------------------------------------------------------------------------
# 3. Russian curated core (RU -> Spanish clue) — verified against ru_RU.dic
# ---------------------------------------------------------------------------
RU_CORE: list[tuple[str, str]] = [
    # 3-letter everyday Russian words
    ("дом", "Casa"), ("кот", "Gato"), ("лес", "Bosque"), ("мир", "Mundo"), ("сон", "Sueño"),
    ("нос", "Nariz"), ("рот", "Boca"), ("сыр", "Queso"), ("чай", "Té"), ("суп", "Sopa"),
    ("мёд", "Miel"), ("лёд", "Hielo"), ("сад", "Jardín"), ("дуб", "Roble"), ("рак", "Cangrejo"),
    ("жук", "Escarabajo"), ("кит", "Ballena"), ("лев", "León"), ("лук", "Cebolla"), ("мак", "Amapola"),
    ("рис", "Arroz"), ("сок", "Zumo"), ("мел", "Tiza"), ("мех", "Pelaje"), ("пух", "Plumón"),
    ("шар", "Globo"), ("меч", "Espada"), ("щит", "Escudo"), ("луч", "Rayo"), ("дым", "Humo"),
    ("пар", "Vapor"), ("жар", "Calor"), ("шум", "Ruido"), ("зуб", "Diente"), ("лоб", "Frente"),
    ("ухо", "Oreja"), ("шея", "Cuello"), ("век", "Siglo"), ("год", "Año"), ("час", "Hora"),
    ("миг", "Instante"), ("шаг", "Paso"), ("бег", "Carrera"), ("бой", "Combate"), ("дар", "Regalo"),
    ("вид", "Vista"), ("ряд", "Fila"), ("пол", "Suelo"), ("зал", "Salón"), ("бар", "Bar"),
    ("май", "Mayo"), ("ось", "Eje"), ("яма", "Hoyo"), ("рай", "Paraíso"), ("тон", "Tono"),
    ("код", "Código"), ("лак", "Barniz"), ("бок", "Costado"), ("ток", "Corriente"), ("ром", "Ron"),
    ("зов", "Llamada"), ("шов", "Costura"), ("фон", "Fondo"), ("вес", "Peso"), ("пёс", "Perro"),
    ("куб", "Cubo"), ("дух", "Espíritu"), ("газ", "Gas"), ("раз", "Vez"), ("сын", "Hijo"),
    ("дед", "Abuelo"), ("дно", "Fondo marino"), ("око", "Ojo"), ("оса", "Avispa"), ("еда", "Comida"),
    ("ива", "Sauce"), ("эхо", "Eco"), ("эра", "Era"), ("ода", "Oda"), ("мох", "Musgo"),
    ("рог", "Cuerno"), ("нож", "Cuchillo"), ("люк", "Escotilla"), ("боб", "Haba"), ("вал", "Ola grande"),
    ("веер", "Abanico"), ("вор", "Ladrón"), ("гол", "Gol"), ("грот", "Gruta"), ("дог", "Dogo"),
    ("ель", "Abeto"), ("залп", "Descarga"), ("кино", "Cine"), ("клоп", "Chinche"),
    ("коп", "Almiar"), ("кум", "Compadre"), ("лаз", "Paso estrecho"), ("лён", "Lino"), ("лис", "Zorro"),
    ("лом", "Palanca"), ("лот", "Lote"), ("мат", "Esterilla"), ("мир", "Paz"), ("мол", "Muelle"),
    ("мыс", "Cabo"), ("низ", "Parte baja"), ("ода", "Oda"), ("парк", "Parque"), ("пик", "Pico"),
    ("пыл", "Ardor"), ("рис", "Arroz"), ("ров", "Foso"), ("рык", "Rugido"), ("сом", "Siluro"),
    ("сор", "Basura"), ("сук", "Rama seca"), ("сыч", "Mochuelo"), ("таз", "Palangana"), ("тир", "Galería de tiro"),
    ("тур", "Gira"), ("фас", "Frente"), ("хлеб", "Pan"),
    ("хор", "Coro"), ("цех", "Taller"), ("чайка", "Gaviota"), ("чиж", "Jilguero"), ("шрам", "Cicatriz"),
    ("нос", "Nariz"),
    # Animals
    ("волк", "Lobo"), ("заяц", "Liebre"), ("лиса", "Zorro"), ("утка", "Pato"), ("гусь", "Ganso"),
    ("рыба", "Pez"), ("коза", "Cabra"), ("овца", "Oveja"), ("конь", "Caballo"), ("осёл", "Burro"),
    ("мышь", "Ratón"), ("сова", "Búho"), ("орел", "Águila"), ("орёл", "Águila"), ("слон", "Elefante"),
    ("тигр", "Tigre"), ("лось", "Alce"), ("крот", "Topo"), ("бобр", "Castor"), ("краб", "Cangrejo"),
    ("паук", "Araña"), ("муха", "Mosca"), ("зяблик", "Pinzón"), ("белка", "Ardilla"), ("кошка", "Gata"),
    ("собака", "Perro"), ("птица", "Pájaro"), ("корова", "Vaca"), ("свинья", "Cerdo"), ("курица", "Gallina"),
    ("акула", "Tiburón"), ("зебра", "Cebra"), ("панда", "Panda"), ("жираф", "Jirafa"), ("лебедь", "Cisne"),
    ("олень", "Ciervo"), ("медведь", "Oso"), ("ворона", "Cuervo"), ("голубь", "Paloma"), ("синица", "Carbonero"),
    ("пчела", "Abeja"), ("комар", "Mosquito"), ("бабочка", "Mariposa"), ("улитка", "Caracol"), ("дельфин", "Delfín"),
    ("пингвин", "Pingüino"), ("кролик", "Conejo"), ("черепаха", "Tortuga"), ("лягушка", "Rana"), ("змея", "Serpiente"),
    ("обезьяна", "Mono"), ("кенгуру", "Canguro"), ("попугай", "Loro"), ("верблюд", "Camello"), ("лошадь", "Caballo"),
    ("хомяк", "Hámster"), ("щенок", "Cachorro"), ("котёнок", "Gatito"), ("барсук", "Tejón"), ("выдра", "Nutria"),
    # Food & drink
    ("вода", "Agua"), ("мясо", "Carne"), ("соль", "Sal"), ("торт", "Tarta"), ("груша", "Pera"),
    ("слива", "Ciruela"), ("вишня", "Cereza"), ("лимон", "Limón"), ("дыня", "Melón"), ("арбуз", "Sandía"),
    ("банан", "Plátano"), ("манго", "Mango"), ("перец", "Pimienta"), ("чеснок", "Ajo"), ("горох", "Guisante"),
    ("орех", "Nuez"), ("мука", "Harina"), ("масло", "Mantequilla"), ("сахар", "Azúcar"), ("каша", "Gachas"),
    ("блин", "Crepe"), ("пирог", "Pastel"), ("булка", "Bollo"), ("соус", "Salsa"), ("вино", "Vino"),
    ("кофе", "Café"), ("квас", "Kvas"), ("молоко", "Leche"), ("яблоко", "Manzana"), ("апельсин", "Naranja"),
    ("морковь", "Zanahoria"), ("капуста", "Col"), ("огурец", "Pepino"), ("помидор", "Tomate"), ("гриб", "Seta"),
    ("ягода", "Baya"), ("клубника", "Fresa"), ("малина", "Frambuesa"), ("листья", "Hojas"), ("тыква", "Calabaza"),
    ("печенье", "Galleta"), ("шоколад", "Chocolate"), ("мороженое", "Helado"), ("завтрак", "Desayuno"),
    ("обед", "Almuerzo"), ("ужин", "Cena"), ("творог", "Requesón"), ("сметана", "Crema agria"), ("колбаса", "Salchicha"),
    ("ветчина", "Jamón"), ("макароны", "Pasta"), ("салат", "Ensalada"), ("свёкла", "Remolacha"), ("фасоль", "Judía"),
    # Nature & weather
    ("небо", "Cielo"), ("море", "Mar"), ("река", "Río"), ("озеро", "Lago"), ("гора", "Montaña"),
    ("холм", "Colina"), ("поле", "Campo"), ("луг", "Prado"), ("снег", "Nieve"), ("дождь", "Lluvia"),
    ("ветер", "Viento"), ("туча", "Nube oscura"), ("облако", "Nube"), ("гроза", "Tormenta"), ("гром", "Trueno"),
    ("туман", "Niebla"), ("иней", "Escarcha"), ("огонь", "Fuego"), ("волна", "Ola"), ("песок", "Arena"),
    ("камень", "Piedra"), ("земля", "Tierra"), ("дерево", "Árbol"), ("цветок", "Flor"), ("трава", "Hierba"),
    ("ветка", "Rama"), ("лист", "Hoja"), ("корень", "Raíz"), ("семя", "Semilla"), ("роза", "Rosa"),
    ("берёза", "Abedul"), ("сосна", "Pino"), ("клён", "Arce"), ("остров", "Isla"), ("берег", "Orilla"),
    ("пляж", "Playa"), ("долина", "Valle"), ("пещера", "Cueva"), ("пустыня", "Desierto"), ("звезда", "Estrella"),
    ("луна", "Luna"), ("солнце", "Sol"), ("планета", "Planeta"), ("радуга", "Arcoíris"), ("вулкан", "Volcán"),
    ("ручей", "Arroyo"), ("болото", "Pantano"), ("степь", "Estepa"), ("тайга", "Taiga"), ("костёр", "Hoguera"),
    ("весна", "Primavera"), ("лето", "Verano"), ("осень", "Otoño"), ("зима", "Invierno"), ("мороз", "Helada"),
    ("жара", "Calor intenso"), ("закат", "Atardecer"), ("рассвет", "Amanecer"), ("погода", "Tiempo"),
    ("золото", "Oro"), ("серебро", "Plata"), ("железо", "Hierro"), ("медь", "Cobre"), ("глина", "Arcilla"),
    # Home, furniture, objects
    ("окно", "Ventana"), ("дверь", "Puerta"), ("стена", "Pared"), ("крыша", "Techo"), ("стол", "Mesa"),
    ("стул", "Silla"), ("шкаф", "Armario"), ("полка", "Estante"), ("диван", "Sofá"), ("ковёр", "Alfombra"),
    ("лампа", "Lámpara"), ("ключ", "Llave"), ("замок", "Cerradura"), ("свеча", "Vela"), ("книга", "Libro"),
    ("лист", "Hoja de papel"), ("перо", "Pluma"), ("ручка", "Bolígrafo"), ("карта", "Mapa"), ("сумка", "Bolsa"),
    ("чашка", "Taza"), ("ложка", "Cuchara"), ("вилка", "Tenedor"), ("тарелка", "Plato"), ("миска", "Cuenco"),
    ("стакан", "Vaso"), ("бутылка", "Botella"), ("мыло", "Jabón"), ("щётка", "Cepillo"), ("ведро", "Cubo"),
    ("зеркало", "Espejo"), ("подушка", "Almohada"), ("одеяло", "Manta"), ("кровать", "Cama"), ("комната", "Habitación"),
    ("кухня", "Cocina"), ("спальня", "Dormitorio"), ("чердак", "Ático"), ("подвал", "Sótano"), ("баня", "Sauna"),
    ("лестница", "Escalera"), ("коридор", "Pasillo"), ("балкон", "Balcón"), ("забор", "Valla"), ("ворота", "Portón"),
    ("часы", "Reloj"), ("письмо", "Carta"), ("тетрадь", "Cuaderno"), ("карандаш", "Lápiz"), ("бумага", "Papel"),
    ("краска", "Pintura"), ("деньги", "Dinero"), ("монета", "Moneda"), ("подарок", "Regalo"), ("кольцо", "Anillo"),
    ("зонт", "Paraguas"), ("телефон", "Teléfono"), ("гитара", "Guitarra"), ("скрипка", "Violín"), ("флейта", "Flauta"),
    ("барабан", "Tambor"), ("пианино", "Piano"), ("мяч", "Pelota"), ("кукла", "Muñeca"), ("камера", "Cámara"),
    ("чайник", "Tetera"), ("кастрюля", "Olla"), ("молоток", "Martillo"), ("гвоздь", "Clavo"), ("верёвка", "Cuerda"),
    ("фонарь", "Linterna"), ("корзина", "Cesta"), ("рюкзак", "Mochila"), ("конверт", "Sobre"),
    # Family, people & body
    ("мама", "Mamá"), ("папа", "Papá"), ("брат", "Hermano"), ("сестра", "Hermana"), ("бабушка", "Abuela"),
    ("дедушка", "Abuelo"), ("дядя", "Tío"), ("тётя", "Tía"), ("дочь", "Hija"), ("семья", "Familia"),
    ("друг", "Amigo"), ("подруга", "Amiga"), ("человек", "Persona"), ("ребёнок", "Niño"), ("мужчина", "Hombre"),
    ("женщина", "Mujer"), ("мальчик", "Chico"), ("девочка", "Chica"), ("сосед", "Vecino"), ("гость", "Invitado"),
    ("учитель", "Profesor"), ("ученик", "Alumno"), ("врач", "Médico"), ("повар", "Cocinero"), ("пекарь", "Panadero"),
    ("пилот", "Piloto"), ("артист", "Artista"), ("художник", "Pintor"), ("музыкант", "Músico"), ("герой", "Héroe"),
    ("король", "Rey"), ("царь", "Zar"), ("рука", "Mano"), ("нога", "Pierna"), ("голова", "Cabeza"),
    ("лицо", "Cara"), ("волос", "Cabello"), ("глаз", "Ojo"), ("бровь", "Ceja"), ("щека", "Mejilla"),
    ("губа", "Labio"), ("язык", "Lengua"), ("горло", "Garganta"), ("спина", "Espalda"), ("живот", "Estómago"),
    ("палец", "Dedo"), ("колено", "Rodilla"), ("локоть", "Codo"), ("плечо", "Hombro"), ("сердце", "Corazón"),
    ("кожа", "Piel"), ("кость", "Hueso"), ("голос", "Voz"), ("улыбка", "Sonrisa"),
    # City, travel, clothing, colors, time
    ("город", "Ciudad"), ("улица", "Calle"), ("дорога", "Carretera"), ("площадь", "Plaza"), ("мост", "Puente"),
    ("школа", "Escuela"), ("рынок", "Mercado"), ("магазин", "Tienda"), ("театр", "Teatro"), ("музей", "Museo"),
    ("вокзал", "Estación"), ("порт", "Puerto"), ("башня", "Torre"), ("замок", "Castillo"), ("храм", "Templo"),
    ("банк", "Banco"), ("почта", "Correos"), ("аптека", "Farmacia"), ("кафе", "Cafetería"), ("отель", "Hotel"),
    ("поезд", "Tren"), ("самолёт", "Avión"), ("машина", "Coche"), ("автобус", "Autobús"), ("трамвай", "Tranvía"),
    ("метро", "Metro"), ("лодка", "Bote"), ("корабль", "Barco"), ("билет", "Billete"), ("багаж", "Equipaje"),
    ("паспорт", "Pasaporte"), ("компас", "Brújula"), ("пальто", "Abrigo"), ("куртка", "Chaqueta"),
    ("рубашка", "Camisa"), ("платье", "Vestido"), ("юбка", "Falda"), ("брюки", "Pantalón"), ("шапка", "Gorro"),
    ("шляпа", "Sombrero"), ("шарф", "Bufanda"), ("перчатка", "Guante"), ("носок", "Calcetín"), ("ботинок", "Zapato"),
    ("ремень", "Cinturón"), ("белый", "Blanco"), ("чёрный", "Negro"), ("красный", "Rojo"), ("синий", "Azul"),
    ("зелёный", "Verde"), ("жёлтый", "Amarillo"), ("серый", "Gris"), ("розовый", "Rosa"), ("бурый", "Pardo"),
    ("утро", "Mañana"), ("день", "Día"), ("вечер", "Tarde"), ("ночь", "Noche"), ("неделя", "Semana"),
    ("месяц", "Mes"), ("секунда", "Segundo"), ("минута", "Minuto"), ("завтра", "Mañana"), ("вчера", "Ayer"),
    ("один", "Uno"), ("три", "Tres"), ("пять", "Cinco"), ("семь", "Siete"), ("десять", "Diez"),
    # Everyday verbs & adjectives
    ("игра", "Juego"), ("песня", "Canción"), ("музыка", "Música"), ("сказка", "Cuento"), ("слово", "Palabra"),
    ("язык", "Idioma"), ("число", "Número"), ("время", "Tiempo"), ("жизнь", "Vida"), ("сила", "Fuerza"),
    ("правда", "Verdad"), ("дружба", "Amistad"), ("радость", "Alegría"), ("счастье", "Felicidad"),
    ("добро", "Bondad"), ("покой", "Calma"), ("спорт", "Deporte"), ("танец", "Baile"), ("работа", "Trabajo"),
    ("школа", "Escuela"), ("урок", "Lección"), ("оценка", "Nota"), ("свобода", "Libertad"), ("тишина", "Silencio"),
    ("большой", "Grande"), ("малый", "Pequeño"), ("новый", "Nuevo"), ("старый", "Viejo"), ("добрый", "Amable"),
    ("умный", "Inteligente"), ("тёплый", "Cálido"), ("холодный", "Frío"), ("быстрый", "Rápido"), ("тихий", "Tranquilo"),
    ("сильный", "Fuerte"), ("лёгкий", "Ligero"), ("тяжёлый", "Pesado"), ("чистый", "Limpio"), ("сладкий", "Dulce"),
    ("острый", "Afilado"), ("мягкий", "Suave"), ("твёрдый", "Duro"), ("светлый", "Luminoso"), ("тёмный", "Oscuro"),
    ("яркий", "Brillante"), ("смелый", "Valiente"), ("весёлый", "Alegre"), ("вкусный", "Sabroso"),
    ("читать", "Leer"), ("писать", "Escribir"), ("играть", "Jugar"), ("петь", "Cantar"), ("бегать", "Correr"),
    ("спать", "Dormir"), ("гулять", "Pasear"), ("готовить", "Cocinar"), ("плавать", "Nadar"), ("учиться", "Aprender"),
    ("слушать", "Escuchar"), ("говорить", "Hablar"), ("смотреть", "Mirar"), ("открыть", "Abrir"), ("закрыть", "Cerrar"),
    ("помочь", "Ayudar"), ("искать", "Buscar"), ("найти", "Encontrar"), ("думать", "Pensar"), ("любить", "Amar"),
    ("мечтать", "Soñar"), ("рисовать", "Dibujar"), ("работать", "Trabajar"), ("ехать", "Viajar"), ("идти", "Ir"),
    ("стоять", "Estar de pie"), ("сидеть", "Sentarse"), ("прыгать", "Saltar"), ("смеяться", "Reír"), ("дышать", "Respirar"),
]

# ---------------------------------------------------------------------------
# 4. Japanese curated core (Kana, Spanish clue, Kanji) — 3..8 pure Hiragana or pure Katakana
# ---------------------------------------------------------------------------
JA_CORE: list[tuple[str, str, str]] = [
    # Nature & weather (Hiragana)
    ("さくら", "Flor de cerezo", "桜"), ("たいよう", "Sol", "太陽"), ("ほしぞら", "Cielo estrellado", "星空"),
    ("あらし", "Tormenta", "嵐"), ("かみなり", "Trueno", "雷"), ("つなみ", "Tsunami", "津波"),
    ("かざん", "Volcán", "火山"), ("さばく", "Desierto", "砂漠"), ("こおり", "Hielo", "氷"),
    ("ゆかた", "Yukata", "浴衣"), ("きもの", "Kimono", "着物"), ("はなび", "Fuegos artificiales", "花火"),
    ("まつり", "Festival", "祭り"), ("おんせん", "Aguas termales", "温泉"), ("あさひ", "Sol naciente", "朝日"),
    ("ゆうひ", "Atardecer", "夕日"), ("みどり", "Verde", "緑"), ("あおい", "Azul", "青い"),
    ("あかい", "Rojo", "赤い"), ("しろい", "Blanco", "白い"), ("くろい", "Negro", "黒い"),
    ("きいろ", "Amarillo", "黄色"), ("ちゃいろ", "Marrón", "茶色"), ("むらさき", "Morado", "紫"),
    ("はいいろ", "Gris", "灰色"), ("おひさま", "Sol", "お日様"), ("おつき", "Luna", "お月"),
    ("みずうみ", "Lago", "湖"), ("おがわ", "Arroyo", "小川"), ("はやし", "Arboleda", "林"),
    ("のはら", "Pradera", "野原"), ("かいがん", "Costa", "海岸"), ("ちきゅう", "Planeta Tierra", "地球"),
    ("うちゅう", "Espacio exterior", "宇宙"), ("しぜん", "Naturaleza", "自然"), ("きせつ", "Estación del año", "季節"),
    ("くもり", "Nublado", "曇り"), ("すなあらし", "Tormenta de arena", "砂嵐"), ("ひかり", "Luz", "光"),
    ("けむり", "Humo", "煙"), ("かおり", "Aroma", "香り"), ("こだま", "Eco", "木霊"),
    ("しずく", "Gota", "雫"), ("はっぱ", "Hoja", "葉っぱ"), ("きのこ", "Seta", "茸"),
    ("どんぐり", "Bellota", "団栗"), ("たんぽぽ", "Diente de león", "蒲公英"), ("ひまわり", "Girasol", "向日葵"),
    ("あじさい", "Hortensia", "紫陽花"), ("つばき", "Camelia", "椿"), ("もみじ", "Arce japonés", "紅葉"),
    # Animals (Hiragana)
    ("うさぎ", "Conejo", "兎"), ("きつね", "Zorro", "狐"), ("たぬき", "Tanuki", "狸"),
    ("ねずみ", "Ratón", "鼠"), ("さかな", "Pez", "魚"), ("くじら", "Ballena", "鯨"),
    ("いるか", "Delfín", "海豚"), ("あざらし", "Foca", "海豹"), ("すずめ", "Gorrión", "雀"),
    ("つばめ", "Golondrina", "燕"), ("からす", "Cuervo", "烏"), ("ふくろう", "Búho", "梟"),
    ("あひる", "Pato", "家鴨"), ("ひよこ", "Pollito", "雛"), ("にわとり", "Gallo", "鶏"),
    ("ひつじ", "Oveja", "羊"), ("こねこ", "Gatito", "子猫"), ("こいぬ", "Cachorro", "子犬"),
    ("とかげ", "Lagarto", "蜥蜴"), ("かえる", "Rana", "蛙"),
    ("とんぼ", "Libélula", "蜻蛉"), ("ほたる", "Luciérnaga", "蛍"), ("ちょうちょ", "Mariposa", "蝶々"),
    ("てんとう", "Mariquita", ""), ("ばった", "Saltamontes", "飛蝗"), ("すずむし", "Grillo campana", "鈴虫"),
    ("かぶとむし", "Escarabajo", "兜虫"), ("もぐら", "Topo", "土竜"),
    ("きりん", "Jirafa", "麒麟"), ("らくだ", "Camello", "駱駝"), ("いのしし", "Jabalí", "猪"),
    ("おおかみ", "Lobo", "狼"), ("こぐま", "Osezno", "子熊"), ("めだか", "Pez medaka", "目高"),
    ("うなぎ", "Anguila", "鰻"), ("まぐろ", "Atún", "鮪"), ("いわし", "Sardina", "鰯"),
    ("あさり", "Almeja", "浅蜊"), ("ほたて", "Vieira", "帆立"), ("くらげ", "Medusa", "海月"),
    # Food & drink (Hiragana)
    ("りんご", "Manzana", "林檎"), ("みかん", "Mandarina", "蜜柑"), ("いちご", "Fresa", "苺"),
    ("ぶどう", "Uva", "葡萄"), ("すいか", "Sandía", "西瓜"), ("さくらんぼ", "Cereza", "桜桃"),
    ("にんじん", "Zanahoria", "人参"), ("たまねぎ", "Cebolla", "玉ねぎ"), ("じゃがいも", "Patata", "じゃが芋"),
    ("きゅうり", "Pepino", "胡瓜"), ("だいこん", "Rábano daikon", "大根"),
    ("ごぼう", "Bardana", "牛蒡"), ("れんこん", "Raíz de loto", "蓮根"), ("たけのこ", "Brote de bambú", "筍"),
    ("ごはん", "Arroz cocido", "ご飯"), ("おにぎり", "Bola de arroz", "お握り"), ("てんぷら", "Tempura", "天ぷら"),
    ("やきとり", "Brocheta de pollo", "焼き鳥"), ("うどん", "Fideos udon", "饂飩"), ("ラーメン", "Ramen", ""),
    ("みそしる", "Sopa de miso", "味噌汁"), ("とうふ", "Tofu", "豆腐"), ("なっとう", "Natto", "納豆"),
    ("たまご", "Huevo", "卵"), ("ぎゅうにゅう", "Leche", "牛乳"), ("おちゃ", "Té verde", "お茶"),
    ("さとう", "Azúcar", "砂糖"), ("しょうゆ", "Salsa de soja", "醤油"), ("わさび", "Wasabi", "山葵"),
    ("おかし", "Dulces", "お菓子"), ("だんご", "Dango", "団子"), ("せんべい", "Galleta de arroz", "煎餅"),
    ("おもち", "Mochi", "お餅"), ("あんこ", "Pasta dulce", "餡子"), ("こむぎ", "Trigo", "小麦"),
    ("くるみ", "Nuez", "胡桃"), ("あずき", "Alubia roja", "小豆"), ("まっちゃ", "Té matcha", "抹茶"),
    ("べんとう", "Caja bento", "弁当"), ("やきそば", "Fideos salteados", "焼きそば"), ("おでん", "Oden", "おでん"),
    ("たこやき", "Takoyaki", "たこ焼き"), ("ぎょうざ", "Empanadilla gyoza", "餃子"), ("すしめし", "Arroz de sushi", "寿司飯"),
    ("あさごはん", "Desayuno", "朝ご飯"), ("ひるごはん", "Almuerzo", "昼ご飯"), ("ばんごはん", "Cena", "晩ご飯"),
    # Body & family & people (Hiragana)
    ("あたま", "Cabeza", "頭"), ("からだ", "Cuerpo", "体"), ("こころ", "Corazón", "心"),
    ("おなか", "Barriga", "お腹"), ("せなか", "Espalda", "背中"), ("おでこ", "Frente", "おでこ"),
    ("まつげ", "Pestaña", "睫毛"), ("まゆげ", "Ceja", "眉毛"), ("くちびる", "Labio", "唇"),
    ("あしゆび", "Dedo del pie", "足指"), ("てのひら", "Palma de mano", "手のひら"), ("こえだ", "Ramita", "小枝"),
    ("かぞく", "Familia", "家族"), ("おかあさん", "Madre", "お母さん"), ("おとうさん", "Padre", "お父さん"),
    ("おにいさん", "Hermano mayor", "お兄さん"), ("おねえさん", "Hermana mayor", "お姉さん"), ("いもうと", "Hermana menor", "妹"),
    ("おとうと", "Hermano menor", "弟"), ("おじいさん", "Abuelo", "お爺さん"), ("おばあさん", "Abuela", "お婆さん"),
    ("あかちゃん", "Bebé", "赤ちゃん"), ("こども", "Niño", "子供"), ("おとな", "Adulto", "大人"),
    ("ともだち", "Amigo", "友達"), ("せんせい", "Profesor", "先生"), ("がくせい", "Estudiante", "学生"),
    ("いしゃ", "Médico", "医者"), ("おとこのこ", "Chico", "男の子"), ("おんなのこ", "Chica", "女の子"),
    ("わかもの", "Joven", "若者"), ("となり", "Vecino", "隣"), ("おきゃく", "Invitado", "お客"),
    # Home, places, travel, school, daily life (Hiragana)
    ("まどぐち", "Ventanilla", "窓口"), ("だいどころ", "Cocina", "台所"),
    ("おふろ", "Baño", "お風呂"), ("げんかん", "Entrada", "玄関"), ("にわき", "Árbol de jardín", "庭木"),
    ("まくら", "Almohada", "枕"), ("ふとん", "Futón", "布団"), ("かがみ", "Espejo", "鏡"),
    ("めがね", "Gafas", "眼鏡"), ("とけい", "Reloj", "時計"), ("てがみ", "Carta", "手紙"),
    ("はさみ", "Tijeras", "鋏"), ("えんぴつ", "Lápiz", "鉛筆"), ("けしごむ", "Goma de borrar", "消しゴム"),
    ("つくえ", "Escritorio", "机"), ("ざぶとん", "Cojín", "座布団"), ("ちゃわん", "Cuenco", "茶碗"),
    ("おさら", "Plato", "お皿"), ("こばち", "Cuenco pequeño", "小鉢"), ("なべもの", "Estofado", "鍋物"),
    ("くるま", "Coche", "車"), ("でんしゃ", "Tren", "電車"), ("じてんしゃ", "Bicicleta", "自転車"),
    ("ひこうき", "Avión", "飛行機"), ("ちかてつ", "Metro", "地下鉄"), ("しんかんせん", "Tren bala", "新幹線"),
    ("こうえん", "Parque", "公園"), ("がっこう", "Escuela", "学校"), ("としょかん", "Biblioteca", "図書館"),
    ("びょういん", "Hospital", "病院"), ("ぎんこう", "Banco", "銀行"), ("えきまえ", "Frente a estación", "駅前"),
    ("じんじゃ", "Santuario", "神社"), ("おてら", "Templo", "お寺"), ("おしろ", "Castillo", "お城"),
    ("どうろ", "Carretera", "道路"), ("みなと", "Puerto", "港"), ("くうこう", "Aeropuerto", "空港"),
    ("かいだん", "Escaleras", "階段"), ("おくじょう", "Azotea", "屋上"), ("へやぎ", "Ropa de casa", "部屋着"),
    ("ぼうし", "Sombrero", "帽子"), ("くつした", "Calcetín", "靴下"), ("てぶくろ", "Guante", "手袋"),
    ("おさいふ", "Cartera", "お財布"), ("きっぷ", "Billete", "切符"), ("にもつ", "Equipaje", "荷物"),
    ("しゃしん", "Fotografía", "写真"), ("えいが", "Película", "映画"), ("おんがく", "Música", "音楽"),
    ("にほんご", "Idioma japonés", "日本語"), ("ことば", "Palabra", "言葉"), ("なまえ", "Nombre", "名前"),
    ("てちょう", "Agenda", "手帳"), ("じしょ", "Diccionario", "辞書"), ("しんぶん", "Periódico", "新聞"),
    ("ざっし", "Revista", "雑誌"), ("だいがく", "Universidad", "大学"), ("きょうしつ", "Aula", "教室"),
    ("おみやげ", "Recuerdo", "お土産"), ("りょこう", "Viaje", "旅行"), ("さんぽ", "Paseo", "散歩"),
    # Time & everyday concepts (Hiragana)
    ("あした", "Mañana", "明日"), ("きのう", "Ayer", "昨日"), ("きょう", "Hoy", "今日"),
    ("ことし", "Este año", "今年"), ("らいねん", "Próximo año", "来年"), ("きょねん", "Año pasado", "去年"),
    ("まいにち", "Cada día", "毎日"), ("やすみ", "Descanso", "休み"), ("じかん", "Tiempo", "時間"),
    ("えがお", "Sonrisa", "笑顔"), ("なみだ", "Lágrima", "涙"), ("ゆめみ", "Soñar", "夢見"),
    ("あめあがり", "Tras la lluvia", "雨上がり"), ("げんき", "Saludable", "元気"), ("しあわせ", "Felicidad", "幸せ"),
    ("だいすき", "Favorito", "大好き"), ("きれい", "Bonito", "綺麗"), ("しずか", "Tranquilo", "静か"),
    ("はやい", "Rápido", "早い"), ("おそい", "Lento", "遅い"), ("たかい", "Alto", "高い"),
    ("やすい", "Barato", "安い"), ("あつい", "Caliente", "熱い"), ("さむい", "Frío", "寒い"),
    ("すずしい", "Fresco", "涼しい"), ("あたたかい", "Cálido", "暖かい"), ("あまい", "Dulce", "甘い"),
    ("からい", "Picante", "辛い"), ("おいしい", "Delicioso", "美味しい"), ("たのしい", "Divertido", "楽しい"),
    ("うれしい", "Contento", "嬉しい"), ("やさしい", "Amable", "優しい"), ("あかるい", "Luminoso", "明るい"),
    ("くらい", "Oscuro", "暗い"), ("おおきい", "Grande", "大きい"), ("ちいさい", "Pequeño", "小さい"),
    ("ながい", "Largo", "長い"), ("みじかい", "Corto", "短い"), ("つよい", "Fuerte", "強い"),
    ("よわい", "Débil", "弱い"), ("おもい", "Pesado", "重い"), ("かるい", "Ligero", "軽い"),
    ("ひろい", "Amplio", "広い"), ("せまい", "Estrecho", "狭い"), ("ちかい", "Cercano", "近い"),
    ("とおい", "Lejano", "遠い"), ("まるい", "Redondo", "丸い"), ("ふかい", "Profundo", "深い"),
    ("あたらしい", "Nuevo", "新しい"), ("ふるい", "Viejo", "古い"),
    # Everyday Verbs (Hiragana)
    ("たべる", "Comer", "食べる"), ("はなす", "Hablar", "話す"),
    ("あそぶ", "Jugar", "遊ぶ"), ("およぐ", "Nadar", "泳ぐ"), ("はしる", "Correr", "走る"),
    ("あるく", "Caminar", "歩く"), ("うたう", "Cantar", "歌う"), ("おどる", "Bailar", "踊る"),
    ("わらう", "Reír", "笑う"), ("つくる", "Hacer", "作る"), ("まなぶ", "Aprender", "学ぶ"),
    ("おしえる", "Enseñar", "教える"), ("わかる", "Entender", "分かる"), ("わすれる", "Olvidar", "忘れる"),
    ("おぼえる", "Recordar", "覚える"), ("あける", "Abrir", "開ける"), ("しめる", "Cerrar", "閉める"),
    ("はじめる", "Empezar", "始める"), ("おわる", "Terminar", "終わる"), ("さがす", "Buscar", "探す"),
    ("みつける", "Encontrar", "見つける"), ("のぼる", "Escalar", "登る"),
    ("とどく", "Llegar", "届く"), ("えらぶ", "Elegir", "選ぶ"), ("ひらく", "Desplegar", "開く"),
    # Katakana everyday loanwords (~160 words)
    ("コーヒー", "Café", ""), ("カメラ", "Cámara", ""), ("バナナ", "Plátano", ""), ("トマト", "Tomate", ""),
    ("ホテル", "Hotel", ""), ("ピアノ", "Piano", ""), ("ギター", "Guitarra", ""), ("テレビ", "Televisión", ""),
    ("ラジオ", "Radio", ""), ("サラダ", "Ensalada", ""), ("スープ", "Sopa", ""), ("ケーキ", "Pastel", ""),
    ("チーズ", "Queso", ""), ("ミルク", "Leche", ""), ("パスタ", "Pasta", ""), ("ジュース", "Zumo", ""),
    ("サッカー", "Fútbol", ""), ("テニス", "Tenis", ""), ("アニメ", "Anime", ""), ("マンガ", "Manga", ""),
    ("ロボット", "Robot", ""), ("パソコン", "Ordenador", ""), ("タクシー", "Taxi", ""), ("テーブル", "Mesa", ""),
    ("ベッド", "Cama", ""), ("ソファ", "Sofá", ""), ("タオル", "Toalla", ""), ("スプーン", "Cuchara", ""),
    ("ナイフ", "Cuchillo", ""), ("フォーク", "Tenedor", ""), ("カップ", "Taza", ""), ("グラス", "Vaso", ""),
    ("ワイン", "Vino", ""), ("ビール", "Cerveza", ""), ("バター", "Mantequilla", ""), ("ジャム", "Mermelada", ""),
    ("レモン", "Limón", ""), ("メロン", "Melón", ""), ("マンゴー", "Mango", ""), ("オレンジ", "Naranja", ""),
    ("カレー", "Curry", ""), ("パンダ", "Panda", ""), ("コアラ", "Koala", ""),
    ("ライオン", "León", ""), ("ペンギン", "Pingüino", ""), ("カンガルー", "Canguro", ""),
    ("シャツ", "Camisa", ""), ("コート", "Abrigo", ""), ("スカート", "Falda", ""), ("ドレス", "Vestido", ""),
    ("ズボン", "Pantalón", ""), ("ベルト", "Cinturón", ""), ("ネクタイ", "Corbata", ""), ("マフラー", "Bufanda", ""),
    ("サンダル", "Sandalia", ""), ("ブーツ", "Bota", ""), ("メガネ", "Gafas", ""), ("ゲーム", "Juego", ""),
    ("ビデオ", "Vídeo", ""), ("スマホ", "Móvil", ""), ("ネット", "Internet", ""), ("メール", "Correo", ""),
    ("アプリ", "Aplicación", ""), ("データ", "Datos", ""), ("ページ", "Página", ""), ("ノート", "Cuaderno", ""),
    ("コピー", "Copia", ""), ("テスト", "Prueba", ""), ("クラス", "Clase", ""), ("チーム", "Equipo", ""),
    ("ルール", "Regla", ""), ("ゴール", "Meta", ""), ("ボール", "Pelota", ""), ("プール", "Piscina", ""),
    ("スキー", "Esquí", ""), ("ゴルフ", "Golf", ""), ("サーフィン", "Surf", ""),
    ("ドラム", "Tambor", ""), ("バイオリン", "Violín", ""), ("コンパス", "Brújula", ""), ("カード", "Tarjeta", ""),
    ("コイン", "Moneda", ""), ("バッグ", "Bolsa", ""), ("ポーチ", "Estuche", ""), ("テント", "Tienda", ""),
    ("ランプ", "Lámpara", ""), ("ライト", "Luz", ""), ("エアコン", "Aire acondicionado", ""), ("シャワー", "Ducha", ""),
    ("トイレ", "Aseo", ""), ("ミラー", "Espejo", ""), ("カーペット", "Alfombra", ""), ("カーテン", "Cortina", ""),
    ("ポスト", "Buzón", ""), ("タワー", "Torre", ""), ("カフェ", "Cafetería", ""),
    ("スーパー", "Supermercado", ""), ("デパート", "Grandes almacenes", ""), ("コンビニ", "Tienda 24h", ""),
    ("エレベータ", "Ascensor", ""), ("ホーム", "Andén", ""), ("チケット", "Billete", ""),
    ("パスポート", "Pasaporte", ""), ("スーツケース", "Maleta", ""), ("ガイド", "Guía", ""), ("マップ", "Mapa", ""),
    ("バイク", "Moto", ""), ("トラック", "Camión", ""), ("ボート", "Bote", ""), ("ロケット", "Cohete", ""),
    ("ヘリコプタ", "Helicóptero", ""), ("ピンク", "Rosa", ""), ("グレー", "Gris", ""), ("ベージュ", "Beige", ""),
    ("ゴールド", "Dorado", ""), ("シルバー", "Plateado", ""), ("アイス", "Helado", ""), ("チョコ", "Chocolate", ""),
    ("クッキー", "Galleta", ""), ("ドーナツ", "Rosquilla", ""), ("サンド", "Sándwich", ""),
    ("ソーセージ", "Salchicha", ""), ("ステーキ", "Filete", ""), ("ヨーグルト", "Yogur", ""), ("コーラ", "Cola", ""),
    ("サイダー", "Refresco", ""), ("カクテル", "Cóctel", ""), ("オリーブ", "Aceituna", ""), ("アーモンド", "Almendra", ""),
    ("ピーナツ", "Cacahuete", ""), ("キャベツ", "Repollo", ""), ("レタス", "Lechuga", ""), ("セロリ", "Apio", ""),
    ("キウイ", "Kiwi", ""), ("アボカド", "Aguacate", ""), ("パパイヤ", "Papaya", ""), ("ピーチ", "Melocotón", ""),
    ("チェリー", "Cereza", ""), ("ベリー", "Baya", ""), ("マフィン", "Magdalena", ""), ("プリン", "Flan", ""),
    ("シリアル", "Cereal", ""), ("ソース", "Salsa", ""), ("ケチャップ", "Kétchup", ""), ("スパイス", "Especia", ""),
    ("ガラス", "Cristal", ""), ("プラスチック", "Plástico", ""), ("メタル", "Metal", ""),
    ("ダイヤ", "Diamante", ""), ("リボン", "Lazo", ""), ("ボタン", "Botón", ""),
    ("ブラシ", "Cepillo", ""), ("ティッシュ", "Pañuelo", ""), ("マスク", "Mascarilla", ""), ("クリーム", "Crema", ""),
    ("シャンプー", "Champú", ""), ("パジャマ", "Pijama", ""), ("スリッパ", "Zapatilla", ""), ("エプロン", "Delantal", ""),
    ("ハンカチ", "Pañuelo", ""), ("ポケット", "Bolsillo", ""), ("ジーンズ", "Vaqueros", ""), ("セーター", "Jersey", ""),
    ("ジャケット", "Chaqueta", ""), ("パーカー", "Sudadera", ""), ("キャップ", "Gorra", ""), ("スニーカー", "Zapatillas", ""),
    ("スポーツ", "Deporte", ""), ("ダンス", "Baile", ""), ("ライブ", "Concierto", ""), ("ツアー", "Gira", ""),
    ("ニュース", "Noticias", ""), ("デザイン", "Diseño", ""), ("サイン", "Firma", ""),
    ("リスト", "Lista", ""), ("カレンダー", "Calendario", ""), ("ポスター", "Póster", ""), ("アルバム", "Álbum", ""),
    ("パズル", "Puzle", ""), ("クイズ", "Acertijo", ""), ("ジョーク", "Broma", ""), ("チャンス", "Oportunidad", ""),
    ("スタート", "Inicio", ""), ("スピード", "Velocidad", ""), ("パワー", "Poder", ""),
    ("エネルギー", "Energía", ""), ("バランス", "Equilibrio", ""), ("リズム", "Ritmo", ""), ("メロディ", "Melodía", ""),
    ("ハッピー", "Feliz", ""), ("ラッキー", "Afortunado", ""), ("シンプル", "Simple", ""), ("ユニーク", "Único", ""),
    ("サイズ", "Talla", ""), ("カラー", "Color", ""), ("タイプ", "Tipo", ""), ("セット", "Conjunto", ""),
    ("グループ", "Grupo", ""), ("メンバー", "Miembro", ""), ("リーダー", "Líder", ""), ("ゲスト", "Invitado", ""),
    ("ファン", "Seguidor", ""), ("モデル", "Modelo", ""), ("ヒーロー", "Héroe", ""), ("スター", "Estrella", ""),
    ("シェフ", "Cocinero", ""), ("パイロット", "Piloto", ""), ("ナース", "Enfermera", ""), ("サービス", "Servicio", ""),
    ("レベル", "Nivel", ""), ("ポイント", "Punto", ""), ("スコア", "Puntuación", ""), ("タイマー", "Temporizador", ""),
    ("スイッチ", "Interruptor", ""), ("ケーブル", "Cable", ""), ("プラグ", "Enchufe", ""), ("バッテリー", "Batería", ""),
    ("マイク", "Micrófono", ""), ("イヤホン", "Auricular", ""), ("モニター", "Monitor", ""), ("マウス", "Ratón", ""),
    ("ソフト", "Software", ""), ("ファイル", "Archivo", ""), ("フォルダ", "Carpeta", ""),
    ("アイコン", "Icono", ""), ("リンク", "Enlace", ""), ("ブログ", "Blog", ""), ("サイト", "Sitio web", ""),
    ("ダイヤル", "Dial", ""), ("アラーム", "Alarma", ""), ("シーツ", "Sábana", ""),
    ("スポンジ", "Esponja", ""), ("バケツ", "Cubo", ""), ("ハンマー", "Martillo", ""), ("ドリル", "Taladro", ""),
    ("ペンチ", "Alicates", ""), ("ストーブ", "Estufa", ""), ("オーブン", "Horno", ""), ("レンジ", "Microondas", ""),
    ("トースター", "Tostadora", ""), ("ミキサー", "Batidora", ""), ("ポッド", "Cápsula", ""), ("ヤカン", "Tetera", ""),
    # 2-kana Hiragana everyday words (~115)
    ("ねこ", "Gato", "猫"), ("いぬ", "Perro", "犬"), ("とり", "Pájaro", "鳥"), ("くま", "Oso", "熊"),
    ("うま", "Caballo", "馬"), ("うし", "Vaca", "牛"), ("ぶた", "Cerdo", "豚"), ("さる", "Mono", "猿"),
    ("しか", "Ciervo", "鹿"), ("とら", "Tigre", "虎"), ("へび", "Serpiente", "蛇"), ("かめ", "Tortuga", "亀"),
    ("かに", "Cangrejo", "蟹"), ("たこ", "Pulpo", "蛸"), ("いか", "Calamar", "烏賊"), ("さめ", "Tiburón", "鮫"),
    ("えび", "Gamba", "海老"), ("むし", "Insecto", "虫"), ("はち", "Abeja", "蜂"), ("あり", "Hormiga", "蟻"),
    ("つる", "Grulla", "鶴"), ("わし", "Águila", "鷲"), ("はと", "Paloma", "鳩"),
    ("やま", "Montaña", "山"), ("かわ", "Río", "川"), ("うみ", "Mar", "海"), ("そら", "Cielo", "空"),
    ("はな", "Flor", "花"), ("みず", "Agua", "水"), ("ほし", "Estrella", "星"), ("つき", "Luna", "月"),
    ("あめ", "Lluvia", "雨"), ("ゆき", "Nieve", "雪"), ("かぜ", "Viento", "風"), ("くも", "Nube", "雲"),
    ("もり", "Bosque", "森"), ("いし", "Piedra", "石"), ("すな", "Arena", "砂"), ("つち", "Tierra", "土"),
    ("いけ", "Estanque", "池"), ("たき", "Cascada", "滝"), ("しま", "Isla", "島"), ("なみ", "Ola", "波"),
    ("きり", "Niebla", "霧"), ("にじ", "Arcoíris", "虹"), ("くさ", "Hierba", "草"), ("たね", "Semilla", "種"),
    ("たけ", "Bambú", "竹"), ("まつ", "Pino", "松"), ("うめ", "Ciruelo", "梅"),
    ("みみ", "Oreja", "耳"), ("くち", "Boca", "口"), ("あし", "Pie", "足"), ("かお", "Cara", "顔"),
    ("くび", "Cuello", "首"), ("むね", "Pecho", "胸"), ("ゆび", "Dedo", "指"), ("つめ", "Uña", "爪"),
    ("ほね", "Hueso", "骨"), ("はだ", "Piel", "肌"), ("ひげ", "Barba", "髭"), ("ひざ", "Rodilla", "膝"),
    ("かた", "Hombro", "肩"), ("こし", "Cintura", "腰"), ("のど", "Garganta", "喉"),
    ("いえ", "Casa", "家"), ("へや", "Habitación", "部屋"), ("まど", "Ventana", "窓"), ("かぎ", "Llave", "鍵"),
    ("いす", "Silla", "椅子"), ("くつ", "Zapato", "靴"), ("ふく", "Ropa", "服"), ("かさ", "Paraguas", "傘"),
    ("ほん", "Libro", "本"), ("かみ", "Papel", "紙"), ("ふで", "Pincel", "筆"), ("はこ", "Caja", "箱"),
    ("かご", "Cesta", "籠"), ("さら", "Plato", "皿"), ("はし", "Palillos", "箸"), ("なべ", "Olla", "鍋"),
    ("いと", "Hilo", "糸"), ("はり", "Aguja", "針"), ("ふね", "Barco", "船"),
    ("みち", "Camino", "道"), ("えき", "Estación", "駅"), ("まち", "Ciudad", "町"), ("むら", "Aldea", "村"),
    ("みせ", "Tienda", "店"), ("にわ", "Jardín", "庭"),
    ("にく", "Carne", "肉"), ("しお", "Sal", "塩"), ("みそ", "Miso", "味噌"), ("こめ", "Arroz", "米"),
    ("まめ", "Judía", "豆"), ("なし", "Pera", "梨"), ("もも", "Melocotón", "桃"), ("くり", "Castaña", "栗"),
    ("さけ", "Sake", "酒"), ("すし", "Sushi", "寿司"),
    ("あさ", "Mañana", "朝"), ("ひる", "Mediodía", "昼"), ("よる", "Noche", "夜"),
    ("はる", "Primavera", "春"), ("なつ", "Verano", "夏"), ("あき", "Otoño", "秋"), ("ふゆ", "Invierno", "冬"),
    ("しろ", "Blanco", "白"), ("くろ", "Negro", "黒"), ("あか", "Rojo", "赤"), ("あお", "Azul", "青"),
    ("うた", "Canción", "歌"), ("ゆめ", "Sueño", "夢"), ("おと", "Sonido", "音"), ("こえ", "Voz", "声"),
    ("いろ", "Color", "色"), ("かげ", "Sombra", "影"), ("あじ", "Sabor", "味"), ("あい", "Amor", "愛"),
    ("うそ", "Mentira", "嘘"),
    ("みる", "Ver", "見る"), ("きく", "Escuchar", "聞く"), ("よむ", "Leer", "読む"), ("かく", "Escribir", "書く"),
    ("いく", "Ir", "行く"), ("くる", "Venir", "来る"), ("のむ", "Beber", "飲む"), ("かう", "Comprar", "買う"),
    ("うる", "Vender", "売る"), ("たつ", "Levantarse", "立つ"), ("ねる", "Dormir", "寝る"), ("とぶ", "Volar", "飛ぶ"),
    ("なく", "Llorar", "泣く"),
    # 2-kana Katakana everyday words (~43)
    ("パン", "Pan", ""), ("バス", "Autobús", ""), ("ペン", "Bolígrafo", ""), ("ドア", "Puerta", ""),
    ("ガス", "Gas", ""), ("ゼロ", "Cero", ""), ("ビル", "Edificio", ""), ("メモ", "Nota", ""),
    ("ゴム", "Goma", ""), ("ピザ", "Pizza", ""), ("ハム", "Jamón", ""), ("ジム", "Gimnasio", ""),
    ("キス", "Beso", ""), ("ボス", "Jefe", ""), ("ヨガ", "Yoga", ""), ("バラ", "Rosa", ""),
    ("プロ", "Profesional", ""), ("ミス", "Error", ""), ("ガム", "Chicle", ""), ("ダム", "Presa", ""),
    ("ペア", "Par", ""), ("ケア", "Cuidado", ""), ("ヘア", "Pelo", ""), ("エア", "Aire", ""),
    ("ピン", "Alfiler", ""), ("コア", "Núcleo", ""), ("ギア", "Marcha", ""), ("バー", "Bar", ""),
    ("カー", "Auto", ""), ("キー", "Llave", ""), ("エコ", "Ecológico", ""), ("デモ", "Protesta", ""),
    ("ロゴ", "Logotipo", ""), ("タブ", "Pestaña", ""), ("タグ", "Etiqueta", ""), ("ナビ", "Navegador", ""),
    ("キロ", "Kilo", ""), ("メガ", "Mega", ""), ("ギガ", "Giga", ""),
    ("ワニ", "Cocodrilo", ""), ("ゾウ", "Elefante", ""), ("リス", "Ardilla", ""), ("サイ", "Rinoceronte", ""),
]


# ---------------------------------------------------------------------------
# Transliteration helpers
# ---------------------------------------------------------------------------
RU_MAP = {
    "а": "a", "б": "b", "в": "v", "г": "g", "д": "d", "е": "e", "ё": "yo",
    "ж": "zh", "з": "z", "и": "i", "й": "y", "к": "k", "л": "l", "м": "m",
    "н": "n", "о": "o", "п": "p", "р": "r", "с": "s", "т": "t", "у": "u",
    "ф": "f", "х": "kh", "ц": "ts", "ч": "ch", "ш": "sh", "щ": "shch",
    "ъ": "", "ы": "y", "ь": "'", "э": "e", "ю": "yu", "я": "ya",
}
RU_VOWELS = set("аеёиоуыэюя")


def ru_translit(word: str) -> str:
    w = word.lower()
    out: list[str] = []
    for i, ch in enumerate(w):
        if ch == "е" and (i == 0 or w[i - 1] in RU_VOWELS or w[i - 1] in "ьъ"):
            out.append("ye")
        else:
            out.append(RU_MAP.get(ch, ch))
    return "".join(out)


def kata_to_hira(s: str) -> str:
    res = []
    for ch in s:
        code = ord(ch)
        if 0x30A1 <= code <= 0x30F6:
            res.append(chr(code - 0x60))
        else:
            res.append(ch)
    return "".join(res)


KANA_DIGRAPHS = {
    "きゃ": "kya", "きゅ": "kyu", "きょ": "kyo",
    "しゃ": "sha", "しゅ": "shu", "しょ": "sho",
    "ちゃ": "cha", "ちゅ": "chu", "ちょ": "cho",
    "にゃ": "nya", "にゅ": "nyu", "にょ": "nyo",
    "ひゃ": "hya", "ひゅ": "hyu", "ひょ": "hyo",
    "みゃ": "mya", "みゅ": "myu", "みょ": "myo",
    "りゃ": "rya", "りゅ": "ryu", "りょ": "ryo",
    "ぎゃ": "gya", "ぎゅ": "gyu", "ぎょ": "gyo",
    "じゃ": "ja",  "じゅ": "ju",  "じょ": "jo",
    "びゃ": "bya", "びゅ": "byu", "びょ": "byo",
    "ぴゃ": "pya", "ぴゅ": "pyu", "ぴょ": "pyo",
    "ふぁ": "fa",  "ふぃ": "fi",  "ふぇ": "fe",  "ふぉ": "fo",
    "てぃ": "ti",  "でぃ": "di",  "とぅ": "tu",  "どぅ": "du",
    "うぃ": "wi",  "うぇ": "we",  "うぉ": "wo",
    "しぇ": "she", "じぇ": "je",  "ちぇ": "che",
    "つぁ": "tsa", "つぃ": "tsi", "つぇ": "tse", "つぉ": "tso",
    "ヴぁ": "va",  "ヴぃ": "vi",  "ヴぇ": "ve",  "ヴぉ": "vo",
}

KANA_MONO = {
    "あ": "a", "い": "i", "う": "u", "え": "e", "お": "o",
    "か": "ka", "き": "ki", "く": "ku", "け": "ke", "こ": "ko",
    "さ": "sa", "し": "shi", "す": "su", "せ": "se", "そ": "so",
    "た": "ta", "ち": "chi", "つ": "tsu", "て": "te", "と": "to",
    "な": "na", "に": "ni", "ぬ": "nu", "ね": "ne", "の": "no",
    "は": "ha", "ひ": "hi", "ふ": "fu", "へ": "he", "ほ": "ho",
    "ま": "ma", "み": "mi", "む": "mu", "め": "me", "も": "mo",
    "や": "ya", "ゆ": "yu", "よ": "yo",
    "ら": "ra", "り": "ri", "る": "ru", "れ": "re", "ろ": "ro",
    "わ": "wa", "ゐ": "wi", "ゑ": "we", "を": "o", "ん": "n",
    "が": "ga", "ぎ": "gi", "ぐ": "gu", "げ": "ge", "ご": "go",
    "ざ": "za", "じ": "ji", "ず": "zu", "ぜ": "ze", "ぞ": "zo",
    "だ": "da", "ぢ": "ji", "づ": "zu", "で": "de", "ど": "do",
    "ば": "ba", "び": "bi", "ぶ": "bu", "べ": "be", "ぼ": "bo",
    "ぱ": "pa", "ぴ": "pi", "ぷ": "pu", "ぺ": "pe", "ぽ": "po",
    "ゔ": "vu", "ヴ": "vu",
    "ぁ": "a", "ぃ": "i", "ぅ": "u", "ぇ": "e", "ぉ": "o",
    "ゃ": "ya", "ゅ": "yu", "ょ": "yo",
}

MACRON_MAP = {"a": "ā", "i": "ī", "u": "ū", "e": "ē", "o": "ō"}


def kana_to_romaji(kana: str) -> str:
    h = kata_to_hira(unicodedata.normalize("NFC", kana))
    out: list[str] = []
    i = 0
    geminate = False
    while i < len(h):
        ch = h[i]
        if ch == "っ":
            geminate = True
            i += 1
            continue
        if ch == "ー":
            if out and out[-1]:
                last_ch = out[-1][-1]
                if last_ch in MACRON_MAP:
                    out[-1] = out[-1][:-1] + MACRON_MAP[last_ch]
            i += 1
            continue
        tok = None
        if i + 1 < len(h) and h[i:i + 2] in KANA_DIGRAPHS:
            tok = KANA_DIGRAPHS[h[i:i + 2]]
            i += 2
        else:
            tok = KANA_MONO.get(ch, ch)
            i += 1
        if ch == "ん":
            nxt = h[i] if i < len(h) else ""
            if nxt and nxt in "あいうえおやゆよ":
                tok = "n'"
            else:
                tok = "n"
        elif geminate and tok and tok[0].isalpha():
            if tok.startswith("ch"):
                tok = "t" + tok
            else:
                tok = tok[0] + tok
            geminate = False
        else:
            geminate = False
        out.append(tok)
    return "".join(out)


def build_filler_string(words: list[str], allowed_chars: set[str] | None = None, target_len: int = 120) -> str:
    counts: Counter[str] = Counter()
    for w in words:
        for ch in w:
            if allowed_chars is not None and ch not in allowed_chars:
                continue
            counts[ch] += 1
    if not counts:
        return ""
    total = sum(counts.values())
    chars: list[str] = []
    for ch, cnt in counts.most_common():
        copies = max(1, round((cnt / total) * target_len))
        chars.extend([ch] * copies)
    # Guarantee every seen allowed char appears cleanly without crazy bloat
    return "".join(chars)


def ts_escape(s: str) -> str:
    return s.replace("\\", "\\\\").replace("`", "\\`").replace("${", "\\${")


RU_NOUN_IY_OY = {
    "музей", "ручей", "гений", "сарай", "лицей", "трамвай", "хоккей", "воробей",
    "соловей", "муравей", "случай", "обычай", "урожай", "каравай", "попугай",
    "герой", "строй", "покой", "конвой", "поцелуй", "улей", "юбилей", "злодей",
    "чародей", "иней", "змей", "клей", "слой", "зной", "рой", "бой", "чай",
    "май", "рай", "край", "лай", "пай", "чайка", "жребий", "кальций", "натрий",
    "калий", "литий", "магний", "гелий", "радий", "уран", "опий", "алюминий",
    "санаторий", "сценарий", "пролетарий", "планетарий", "комментарий",
}

ES_NOUN_INFINITIVES = {"poder", "ser", "placer", "amanecer", "atardecer", "deber", "saber"}
ES_VERB_RE = re.compile(r"(ar|er|ir|arse|erse|irse)$")
RU_VERB_RE = re.compile(r"(ть|ти|чь|ться)$")
RU_ADJ_RE = re.compile(r"(ый|ий|ой)$")
POS_PRIORITY = {"n": 0, "adj": 1, "v": 2, "adv": 3}
APT_TAG_TO_POS = {"n": "n", "adj": "adj", "vblex": "v", "adv": "adv"}


def norm_apt_pos(tags: list[str]) -> str | None:
    if not tags:
        return None
    if "np" in tags or "prn" in tags or "det" in tags or "pr" in tags or "cnjcoo" in tags or "cnjsub" in tags or "ij" in tags:
        return None
    return APT_TAG_TO_POS.get(tags[0])


def run_lt_proc(bin_path: str, stdin_text: str, bilingual: bool = False) -> str:
    cmd = ["lt-proc", "-b", bin_path] if bilingual else ["lt-proc", bin_path]
    proc = subprocess.run(cmd, input=stdin_text, text=True, capture_output=True, check=True)
    return proc.stdout


def apertium_lookup_es(
    morf_bin: str,
    bil_bin: str,
    words: list[str],
    es_valid_lower: set[str],
    es_re: re.Pattern[str],
) -> dict[tuple[str, str], list[str]]:
    """Use Apertium automorf + autobil to map (src_lemma, pos) -> [clean_es_lemmas]."""
    uniq = sorted(set(w for w in words if w and " " not in w))
    if not uniq:
        return {}

    morf_out = run_lt_proc(morf_bin, "\n".join(uniq) + "\n", bilingual=False)
    token_re = re.compile(r"\^([^^$]+)\$")
    tag_re = re.compile(r"<([^>]+)>")

    bil_queries: dict[str, tuple[str, str]] = {}  # query_str -> (lemma, pos)
    for line in morf_out.splitlines():
        for tok in token_re.findall(line):
            parts = tok.split("/")
            surface = parts[0].lower()
            for ana in parts[1:]:
                if ana.startswith("*") or "#" in ana or "+" in ana:
                    continue
                lemma = ana.split("<", 1)[0].strip().lower()
                if not lemma or " " in lemma or lemma != surface:
                    continue
                tags = tag_re.findall(ana)
                pos = norm_apt_pos(tags)
                if not pos:
                    continue
                # Strip number/case tags for bilingual lookup while keeping gender/inf
                kept_tags = [t for t in tags if t not in ("sg", "pl", "sp", "p1", "p2", "p3", "pres", "past", "pri", "pii", "fti", "cni", "pp", "ger", "pprs", "imp", "subj", "sint", "comp", "sup", "subs", "ind", "def")]
                # Keep at most first 2 tags (pos + gender or inf)
                if pos == "v":
                    q_tags = ["vblex", "inf"] if "inf" in kept_tags else ["vblex"]
                elif pos == "n":
                    if "m" in kept_tags:
                        q_tags = ["n", "m"]
                    elif "f" in kept_tags:
                        q_tags = ["n", "f"]
                    elif "mf" in kept_tags:
                        q_tags = ["n", "mf"]
                    else:
                        q_tags = ["n"]
                elif pos == "adj":
                    if "m" in kept_tags and morf_bin != AP_ENG_SPA_MORF:
                        q_tags = ["adj", "m"]
                    elif "f" in kept_tags and morf_bin != AP_ENG_SPA_MORF:
                        q_tags = ["adj", "f"]
                    elif "mf" in kept_tags and morf_bin != AP_ENG_SPA_MORF:
                        q_tags = ["adj", "mf"]
                    else:
                        q_tags = ["adj"]
                else:
                    q_tags = [tags[0]]
                q = f"^{lemma}{''.join(f'<{t}>' for t in q_tags)}$"
                bil_queries[q] = (lemma, pos)
                # Also add bare <pos> query for eng/fr compatibility
                bare_q = f"^{lemma}<{tags[0]}>$"
                bil_queries.setdefault(bare_q, (lemma, pos))

    if not bil_queries:
        return {}

    query_list = list(bil_queries.keys())
    bil_out = run_lt_proc(bil_bin, "\n".join(query_list) + "\n", bilingual=True)
    result: dict[tuple[str, str], list[str]] = defaultdict(list)

    for tok in token_re.findall(bil_out):
        parts = tok.split("/")
        src_ana = parts[0]
        src_lemma = src_ana.split("<", 1)[0].strip().lower()
        src_tags = tag_re.findall(src_ana)
        pos = norm_apt_pos(src_tags)
        if not pos:
            continue
        for tgt in parts[1:]:
            if not tgt or tgt.startswith(("@", "*", "#")) or "#" in tgt or "+" in tgt:
                continue
            es_lemma = tgt.split("<", 1)[0].strip().lower()
            if not es_re.match(es_lemma):
                continue
            if es_lemma in BANNED_ES or strip_accents(es_lemma) in BANNED_ES:
                continue
            if es_lemma not in es_valid_lower and strip_accents(es_lemma) not in es_valid_lower:
                continue
            tgt_tags = tag_re.findall(tgt)
            tgt_pos = norm_apt_pos(tgt_tags)
            if tgt_pos != pos:
                continue
            arr = result[(src_lemma, pos)]
            if es_lemma not in arr:
                arr.append(es_lemma)

    return result


def apertium_spa_to_eng_set(es_words: list[str]) -> set[tuple[str, str]]:
    """Return set of (es_lemma, en_lemma) confirmed by spa-eng.autobil.bin."""
    uniq = sorted(set(es_words))
    queries = []
    for w in uniq:
        queries.append(f"^{w}<n><m>$")
        queries.append(f"^{w}<n><f>$")
        queries.append(f"^{w}<adj>$")
        queries.append(f"^{w}<vblex>$")
        queries.append(f"^{w}<adv>$")
    out = run_lt_proc(AP_SPA_ENG_BIL, "\n".join(queries) + "\n", bilingual=True)
    token_re = re.compile(r"\^([^^$]+)\$")
    pairs: set[tuple[str, str]] = set()
    for tok in token_re.findall(out):
        parts = tok.split("/")
        es_l = parts[0].split("<", 1)[0].strip().lower()
        for tgt in parts[1:]:
            if tgt.startswith(("@", "*", "#")) or "#" in tgt or "+" in tgt:
                continue
            en_l = tgt.split("<", 1)[0].strip().lower()
            if en_l and " " not in en_l:
                pairs.add((es_l, en_l))
    return pairs


def ru_matches_pos(ru_word: str, pos: str) -> bool:
    if pos == "v":
        return bool(RU_VERB_RE.search(ru_word))
    if pos == "adj":
        return len(ru_word) >= 5 and bool(RU_ADJ_RE.search(ru_word)) and ru_word not in RU_NOUN_IY_OY
    if pos == "n":
        if RU_VERB_RE.search(ru_word) and ru_word not in ("мать", "путь", "сеть", "нить", "печь", "ночь", "дочь", "речь", "вещь", "смерть", "месть", "честь", "часть", "власть", "кости", "грудь", "медь", "кровать", "тетрадь", "печать", "память", "площадь", "радость", "новость", "скорость", "молодость", "крепость", "слабость", "ярость", "жадность", "гордость", "нежность", "верность", "хитрость", "честность", "смелость"):
            return False
        if len(ru_word) >= 5 and RU_ADJ_RE.search(ru_word) and ru_word not in RU_NOUN_IY_OY:
            return False
        return True
    return False


# ---------------------------------------------------------------------------
# Full-dictionary packing & Hunspell affix helpers
# ---------------------------------------------------------------------------
ES_AFF = "/usr/share/hunspell/es_ES.aff"
EN_AFF = "/usr/share/hunspell/en_US.aff"
RU_AFF = "/usr/share/hunspell/ru_RU.aff"
WORDLE_ES_BUILDER = os.path.join(WS_ROOT, "..", "wordle", "scripts", "build-spanish-dict.mjs")

ES_KEPT_FLAGS = set("DGSERIX")
EN_KEPT_PFX_FLAGS = set("AIUCEFK")
EN_KEPT_SFX_FLAGS = set("VNXHYGJDTRZSPBL")
EN_KEPT_FLAGS = EN_KEPT_PFX_FLAGS | EN_KEPT_SFX_FLAGS
RU_KEPT_FLAGS = set("ABDEFGHIJKLMNOPQRSTUVWXYZ")


def to_base36(n: int) -> str:
    if n == 0:
        return "0"
    digits = "0123456789abcdefghijklmnopqrstuvwxyz"
    out = []
    while n > 0:
        out.append(digits[n % 36])
        n //= 36
    return "".join(reversed(out))


def front_code_simple(words: list[str] | set[str]) -> str:
    sorted_words = sorted(set(words))
    out: list[str] = []
    prev = ""
    for w in sorted_words:
        k = 0
        lim = min(len(prev), len(w), 61)
        while k < lim and prev[k] == w[k]:
            k += 1
        out.append(chr(48 + k) + w[k:])
        prev = w
    return "\n".join(out)


def front_code_with_flags(stems: dict[str, str]) -> tuple[list[str], str]:
    # Sort flag sets by frequency so the most common ones get 1-char base36 indices
    freq: dict[str, int] = defaultdict(int)
    for fl in stems.values():
        if fl:
            freq[fl] += 1
    flag_sets = [fl for fl, _ in sorted(freq.items(), key=lambda kv: (-kv[1], kv[0]))]
    flag_idx = {fl: to_base36(i) for i, fl in enumerate(flag_sets)}

    out: list[str] = []
    prev = ""
    for w in sorted(stems.keys()):
        k = 0
        lim = min(len(prev), len(w), 61)
        while k < lim and prev[k] == w[k]:
            k += 1
        fl = stems[w]
        if fl:
            out.append(f"{chr(48 + k)}{w[k:]}\t{flag_idx[fl]}")
        else:
            out.append(f"{chr(48 + k)}{w[k:]}")
        prev = w
    return flag_sets, "\n".join(out)


def parse_hunspell_aff(
    aff_path: str,
    kept_sfx: set[str],
    kept_pfx: set[str],
    valid_affix_re: re.Pattern[str],
) -> tuple[list[str], list[str]]:
    sfx_cross: dict[str, str] = {}
    pfx_cross: dict[str, str] = {}
    sfx_rules: list[str] = []
    pfx_rules: list[str] = []
    seen_sfx: set[str] = set()
    seen_pfx: set[str] = set()

    with open(aff_path, encoding="utf-8", errors="ignore") as f:
        for raw in f:
            line = raw.strip()
            if not line or line.startswith("#"):
                continue
            parts = line.split()
            kind = parts[0]
            if kind not in ("SFX", "PFX"):
                continue
            if len(parts) == 4 and parts[2] in ("Y", "N"):
                if kind == "SFX":
                    sfx_cross[parts[1]] = "1" if parts[2] == "Y" else "0"
                else:
                    pfx_cross[parts[1]] = "1" if parts[2] == "Y" else "0"
                continue
            if len(parts) < 5:
                continue
            flag, strip, add, cond = parts[1], parts[2], parts[3], parts[4]
            if "/" in add:
                continue
            if kind == "SFX" and flag not in kept_sfx:
                continue
            if kind == "PFX" and flag not in kept_pfx:
                continue
            if strip == "0":
                strip = ""
            if add == "0":
                add = ""
            if (strip and not valid_affix_re.match(strip)) or (add and not valid_affix_re.match(add)):
                continue
            cross = sfx_cross.get(flag, "0") if kind == "SFX" else pfx_cross.get(flag, "0")
            entry = f"{flag}\t{strip.upper()}\t{add.upper()}\t{cond.upper()}\t{cross}"
            if kind == "SFX":
                if entry not in seen_sfx:
                    seen_sfx.add(entry)
                    sfx_rules.append(entry)
            else:
                if entry not in seen_pfx:
                    seen_pfx.add(entry)
                    pfx_rules.append(entry)
    return sfx_rules, pfx_rules


def load_wordle_es_filters() -> tuple[re.Pattern[str], set[str]]:
    with open(WORDLE_ES_BUILDER, encoding="utf-8") as f:
        txt = f.read()
    m_re = re.search(r"const VALID_ES_DOUBLE_VOWEL_RE = /([^;]+)/;", txt)
    m_bl = re.search(r"const ANGLICISM_BLOCKLIST = new Set\(\[([\s\S]*?)\]\);", txt)
    if not m_re or not m_bl:
        raise RuntimeError("Could not parse anglicism filters from wordle build-spanish-dict.mjs")
    dv_re = re.compile(m_re.group(1))
    blocklist = set(re.findall(r"'([^']+)'", m_bl.group(1)))
    return dv_re, blocklist


def write_string_array_ts(path: str, header_comment: str, export_name: str, words: list[str]) -> None:
    with open(path, "w", encoding="utf-8") as f:
        f.write("// Auto-generated by packages/wordsearch/scripts/build-lang-dicts.py\n")
        f.write(f"// {header_comment}\n")
        f.write(f"export const {export_name}: readonly string[] = [\n")
        for i in range(0, len(words), 12):
            chunk = ", ".join(f"'{w}'" for w in words[i:i + 12])
            f.write(f"  {chunk},\n")
        f.write("];\n")


def build_es_full(es_core_4_10: list[str], es_plain: set[str], en_all_lower: set[str]) -> tuple[int, int]:
    dv_re, blocklist = load_wordle_es_filters()
    es_word_re = re.compile(r"^[a-záéíóúüñ]{1,14}$")
    es_core_upper = {w.upper() for w in es_core_4_10}
    es_core_norm = {norm_es(w) for w in es_core_4_10}

    stems: dict[str, str] = {}
    rejected_anglicisms = 0
    with open(ES_DIC, encoding="utf-8", errors="ignore") as f:
        next(f, None)
        for raw in f:
            line = raw.strip()
            if not line:
                continue
            parts = line.split("/")
            w = parts[0].split("\t")[0]
            fl = parts[1].split("\t")[0] if len(parts) > 1 else ""
            if not es_word_re.match(w):
                continue
            kept = "".join(sorted({c for c in fl if c in ES_KEPT_FLAGS}))
            if len(w) < 3 and not kept:
                continue
            u = w.upper()
            n = norm_es(u)
            if len(w) == 3 and (u in ES_ABBR_3 or n in ES_ABBR_3):
                continue
            if u in blocklist or n in blocklist:
                rejected_anglicisms += 1
                continue
            if ("EE" in n or "OO" in n) and not dv_re.search(u) and not dv_re.search(n):
                rejected_anglicisms += 1
                continue
            if w.isascii() and w in en_all_lower and w not in es_plain and u not in es_core_upper and n not in es_core_norm:
                rejected_anglicisms += 1
                continue
            if u in stems:
                stems[u] = "".join(sorted(set(stems[u] + kept)))
            else:
                stems[u] = kept

    # Guarantee every curated SPANISH_WORDS lemma is present
    for w in es_core_4_10:
        u = w.upper()
        if u not in stems:
            stems[u] = ""

    sfx_rules, _ = parse_hunspell_aff(ES_AFF, ES_KEPT_FLAGS, set(), re.compile(r"^[a-záéíóúüñ]+$"))
    flag_sets, lemmas_packed = front_code_with_flags(stems)
    out_path = os.path.join(OUT_DIR, "es-full.ts")
    with open(out_path, "w", encoding="utf-8") as f:
        f.write("// Auto-generated by packages/wordsearch/scripts/build-lang-dicts.py\n")
        f.write(f"// Full Spanish Hunspell stems ({len(stems)} stems, {len(sfx_rules)} SFX rules, 3-14 chars, {rejected_anglicisms} anglicisms/invalid double-vowels filtered)\n")
        f.write(f"export const ES_FULL_FLAG_SETS: string[] = {repr(flag_sets).replace(chr(39), chr(34))};\n")
        f.write(f"export const ES_FULL_LEMMAS_PACKED = `{ts_escape(lemmas_packed)}`;\n")
        f.write(f"export const ES_FULL_SFX_RULES_PACKED = `{ts_escape(chr(10).join(sfx_rules))}`;\n")
    print(f"ES full: {len(stems)} stems, {len(flag_sets)} flag sets, {len(sfx_rules)} SFX rules ({rejected_anglicisms} filtered) -> {out_path}")
    return len(stems), len(sfx_rules)


def build_en_full(en_targets_3_14: list[str]) -> tuple[int, int, int]:
    en_word_re = re.compile(r"^[a-z]{2,14}$")
    stems: dict[str, str] = {}
    with open(EN_DIC, encoding="utf-8", errors="ignore") as f:
        next(f, None)
        for raw in f:
            line = raw.strip()
            if not line:
                continue
            parts = line.split("/")
            w = parts[0].split("\t")[0]
            fl = parts[1].split("\t")[0] if len(parts) > 1 else ""
            if "!" in fl or "c" in fl:
                continue
            if not en_word_re.match(w) or w in BANNED_EN:
                continue
            kept = "".join(sorted({c for c in fl if c in EN_KEPT_FLAGS}))
            if len(w) < 3 and not kept:
                continue
            u = w.upper()
            if len(u) == 3 and u in EN_ABBR_3:
                continue
            if u in stems:
                stems[u] = "".join(sorted(set(stems[u] + kept)))
            else:
                stems[u] = kept

    for w in en_targets_3_14:
        u = w.upper()
        if 3 <= len(u) <= 14 and u not in stems:
            stems[u] = ""

    sfx_rules, pfx_rules = parse_hunspell_aff(EN_AFF, EN_KEPT_SFX_FLAGS, EN_KEPT_PFX_FLAGS, re.compile(r"^[a-z]+$"))
    flag_sets, lemmas_packed = front_code_with_flags(stems)
    out_path = os.path.join(OUT_DIR, "en-full.ts")
    with open(out_path, "w", encoding="utf-8") as f:
        f.write("// Auto-generated by packages/wordsearch/scripts/build-lang-dicts.py\n")
        f.write(f"// Full English Hunspell stems ({len(stems)} stems, {len(sfx_rules)} SFX rules, {len(pfx_rules)} PFX rules, 3-14 chars)\n")
        f.write(f"export const EN_FULL_FLAG_SETS: string[] = {repr(flag_sets).replace(chr(39), chr(34))};\n")
        f.write(f"export const EN_FULL_LEMMAS_PACKED = `{ts_escape(lemmas_packed)}`;\n")
        f.write(f"export const EN_FULL_SFX_RULES_PACKED = `{ts_escape(chr(10).join(sfx_rules))}`;\n")
        f.write(f"export const EN_FULL_PFX_RULES_PACKED = `{ts_escape(chr(10).join(pfx_rules))}`;\n")
    print(f"EN full: {len(stems)} stems, {len(flag_sets)} flag sets, {len(sfx_rules)} SFX, {len(pfx_rules)} PFX -> {out_path}")
    return len(stems), len(sfx_rules), len(pfx_rules)


def build_ru_full(ru_targets_3_14: list[str]) -> tuple[int, int]:
    ru_word_re = re.compile(r"^[а-яё]{2,14}$")
    stems: dict[str, str] = {}
    with open(RU_DIC, encoding="utf-8", errors="ignore") as f:
        next(f, None)
        for raw in f:
            line = raw.strip()
            if not line:
                continue
            parts = line.split("/")
            w = parts[0].split("\t")[0]
            fl = parts[1].split("\t")[0] if len(parts) > 1 else ""
            if not ru_word_re.match(w) or is_banned_ru(w):
                continue
            kept = "".join(sorted({c for c in fl if c in RU_KEPT_FLAGS}))
            if len(w) < 3 and not kept:
                continue
            u = w.upper()
            if len(u) == 3 and u in RU_ABBR_3:
                continue
            if u in stems:
                stems[u] = "".join(sorted(set(stems[u] + kept)))
            else:
                stems[u] = kept

    for w in ru_targets_3_14:
        u = w.upper()
        if 3 <= len(u) <= 14 and u not in stems:
            stems[u] = ""

    sfx_rules, _ = parse_hunspell_aff(RU_AFF, RU_KEPT_FLAGS, set(), re.compile(r"^[а-яё]+$"))
    flag_sets, lemmas_packed = front_code_with_flags(stems)
    out_path = os.path.join(OUT_DIR, "ru-full.ts")
    with open(out_path, "w", encoding="utf-8") as f:
        f.write("// Auto-generated by packages/wordsearch/scripts/build-lang-dicts.py\n")
        f.write(f"// Full Russian Hunspell stems ({len(stems)} stems, {len(sfx_rules)} SFX rules, 3-14 chars, Ё preserved)\n")
        f.write(f"export const RU_FULL_FLAG_SETS: string[] = {repr(flag_sets).replace(chr(39), chr(34))};\n")
        f.write(f"export const RU_FULL_LEMMAS_PACKED = `{ts_escape(lemmas_packed)}`;\n")
        f.write(f"export const RU_FULL_SFX_RULES_PACKED = `{ts_escape(chr(10).join(sfx_rules))}`;\n")
    print(f"RU full: {len(stems)} stems, {len(flag_sets)} flag sets, {len(sfx_rules)} SFX rules -> {out_path}")
    return len(stems), len(sfx_rules)


def build_ja_full(edict_text: str, hira_targets_2_14: list[str], kata_targets_2_14: list[str]) -> tuple[int, int]:
    hira_2_14_re = re.compile(r"^[\u3041-\u3096]{2,14}$")
    kata_2_14_re = re.compile(r"^[\u30A1-\u30FA\u30FC]{2,14}$")
    hira_full: set[str] = set()
    kata_full: set[str] = set()

    for line in edict_text.splitlines():
        if "/" not in line:
            continue
        head = line.split("/", 1)[0].strip()
        m = re.search(r"\[([^\]]+)\]", head)
        kana = unicodedata.normalize("NFC", m.group(1).strip() if m else head.split()[0].strip())
        if hira_2_14_re.match(kana):
            hira_full.add(kana)
        elif kata_2_14_re.match(kana):
            kata_full.add(kana)

    for w in hira_targets_2_14:
        if hira_2_14_re.match(w):
            hira_full.add(w)
    for w in kata_targets_2_14:
        if kata_2_14_re.match(w):
            kata_full.add(w)

    hira_packed = front_code_simple(hira_full)
    kata_packed = front_code_simple(kata_full)

    hira_path = os.path.join(OUT_DIR, "ja-hira-full.ts")
    with open(hira_path, "w", encoding="utf-8") as f:
        f.write("// Auto-generated by packages/wordsearch/scripts/build-lang-dicts.py\n")
        f.write(f"// {len(hira_full)} full EDICT Hiragana entries (2-14 chars)\n")
        f.write(f"export const JA_HIRA_FULL_PACKED = `{ts_escape(hira_packed)}`;\n")

    kata_path = os.path.join(OUT_DIR, "ja-kata-full.ts")
    with open(kata_path, "w", encoding="utf-8") as f:
        f.write("// Auto-generated by packages/wordsearch/scripts/build-lang-dicts.py\n")
        f.write(f"// {len(kata_full)} full EDICT Katakana entries (2-14 chars)\n")
        f.write(f"export const JA_KATA_FULL_PACKED = `{ts_escape(kata_packed)}`;\n")

    print(f"JA Hira full: {len(hira_full)} words -> {hira_path}")
    print(f"JA Kata full: {len(kata_full)} words -> {kata_path}")
    return len(hira_full), len(kata_full)


def main() -> None:
    os.makedirs(OUT_DIR, exist_ok=True)
    print("Loading reference dictionaries...")
    es_core_4_10 = load_front_coded_words_ts()
    es_core_norm_map = {norm_es(w): w for w in es_core_4_10}
    es_hunspell = load_hunspell_lower(ES_DIC, re.compile(r"^[a-záéíóúüñ]+$"))
    es_plain = load_plain_lower(ES_WORDS_TXT, re.compile(r"^[a-záéíóúüñ]+$"))
    es_valid_lower = es_hunspell | es_plain

    en_hunspell = load_hunspell_lower(EN_DIC, re.compile(r"^[a-z]{3,10}$"))
    ru_hunspell = load_hunspell_lower(RU_DIC, re.compile(r"^[а-яё]{3,10}$"))

    # Build unambiguous e -> ё restoration map from ru_RU.dic
    e_to_yo: dict[str, str] = {}
    for w in ru_hunspell:
        if "ё" in w:
            folded = w.replace("ё", "е")
            if folded not in ru_hunspell:
                e_to_yo[folded] = w

    def restore_yo(w: str) -> str:
        return e_to_yo.get(w, w)

    es_re = re.compile(r"^[a-záéíóúüñ]{2,18}$")
    en_re = re.compile(r"^[a-z]{3,10}$")
    ru_re = re.compile(r"^[а-яё]{3,10}$")

    # ------------------------------------------------------------------
    # 1. Build clean ES 2-letter extra list (3-14 come from es-full.ts)
    # ------------------------------------------------------------------
    es_extra_2 = sorted({w.upper() for w in ES_EXTRA_2 if len(w) == 2})
    es2_path = os.path.join(OUT_DIR, "es-extra-2.ts")
    write_string_array_ts(
        es2_path,
        f"{len(es_extra_2)} clean everyday 2-letter Spanish extra words (no abbreviations)",
        "SPANISH_EXTRA_2",
        es_extra_2,
    )
    print(f"ES extra 2-letter: {len(es_extra_2)} words -> {es2_path}")

    en_all_lower = load_hunspell_lower(EN_DIC, re.compile(r"^[a-z]+$"))
    build_es_full(es_core_4_10, es_plain, en_all_lower)

    # ------------------------------------------------------------------
    # Load FreeDict Russian pairs & run Apertium POS-tagged lookups
    # ------------------------------------------------------------------
    print("Parsing FreeDict EN/FR/IT -> RU...")
    fd_eng_rus = parse_freedict(FD_ENG_RUS)
    fd_fra_rus = parse_freedict(FD_FRA_RUS)
    fd_ita_rus = parse_freedict(FD_ITA_RUS)

    # Collect EDICT Sense-1 candidate English words so EN lookup covers both EN_DIC and EDICT
    print("Scanning EDICT (P) entries...")
    hira_re = re.compile(r"^[\u3041-\u3096]{2,8}$")
    kata_re = re.compile(r"^[\u30A1-\u30FA\u30FC]{2,8}$")
    edict_re = re.compile(r"^(\S+?)(?:\s+\[([^\]]+)\])?\s+/(.+)/$")
    skip_pos = (
        "(sl)", "(arch)", "(obs)", "(vulg)", "(X)", "(derog)", "(abbr)", "(id)",
        "(proverb)", "(pol)", "(hum)", "(hon)", "(pn)", "(pref)", "(suf)", "(prt)",
        "(conj)", "(int)", "(ctr)", "(exp)", "(aux", "(col)", "(obsc)", "(on-mim)",
    )
    edict_candidates: list[tuple[str, str, str, str, bool]] = []  # (kana, kanji, pos, primary_en, is_single_sense)
    with open(EDICT_PATH, "rb") as f:
        edict_text = f.read().decode("euc-jp", errors="ignore")

    for line in edict_text.splitlines():
        if "(P)" not in line or any(tag in line for tag in skip_pos):
            continue
        m = edict_re.match(line)
        if not m:
            continue
        head = m.group(1)
        reading_field = m.group(2)
        gloss_raw = m.group(3)
        if "(P)" not in gloss_raw:
            continue
        # Reject kana-only common adverbs/expressions with weird glosses unless n/adj/v
        # Extract sense 1 only (stop before "(2)")
        s1_raw = gloss_raw.split("(2)", 1)[0]
        is_single = "(2)" not in gloss_raw
        is_noun = bool(re.search(r"\(n(?:,|\))", s1_raw))
        is_verb = bool(re.search(r"\(v[15][a-z]*(?:,|\))", s1_raw))
        is_adj = bool(re.search(r"\((?:adj-i|adj-na)(?:,|\))", s1_raw))
        if is_verb and not is_noun:
            pos = "v"
        elif is_adj and not is_noun:
            pos = "adj"
        elif is_noun and not is_verb:
            pos = "n"
        else:
            continue
        if reading_field:
            kana = unicodedata.normalize("NFC", reading_field.strip())
            kanji = head.strip()
        else:
            kana = unicodedata.normalize("NFC", head.strip())
            kanji = ""
        if not (hira_re.match(kana) or kata_re.match(kana)):
            continue
        # Extract first clean English gloss from sense 1
        s1_clean = re.sub(r"\([^)]*\)|\{[^}]*\}", "", s1_raw)
        parts = [p.strip() for p in s1_clean.split("/") if p.strip() and p.strip() != "P"]
        if not parts:
            continue
        p0 = parts[0].lower()
        if pos == "v":
            if p0.startswith("to ") and len(p0.split()) == 2:
                en_w = p0[3:].strip()
            else:
                continue
        else:
            if p0.startswith("to ") or " " in p0:
                continue
            en_w = p0
        if not en_re.match(en_w) or en_w in BANNED_EN or en_w not in en_hunspell:
            continue
        if kata_re.match(kana) and kanji and any("\u4e00" <= c <= "\u9fff" for c in kanji):
            kanji = ""
        edict_candidates.append((kana, kanji, pos, en_w, is_single))

    print("Running Apertium lt-proc bilingual lookups (eng-spa, fr-es, ita-spa)...")
    en_all_words = sorted(en_hunspell | set(fd_eng_rus.keys()) | {x[3] for x in edict_candidates})
    apt_en_es = apertium_lookup_es(AP_ENG_SPA_MORF, AP_ENG_SPA_BIL, en_all_words, es_valid_lower, es_re)
    apt_fr_es = apertium_lookup_es(AP_FR_ES_MORF, AP_FR_ES_BIL, list(fd_fra_rus.keys()), es_valid_lower, es_re)
    apt_it_es = apertium_lookup_es(AP_ITA_SPA_MORF, AP_ITA_SPA_BIL, list(fd_ita_rus.keys()), es_valid_lower, es_re)

    # Confirm reverse spa-eng pairs for extra high confidence on EN
    candidate_es_for_rev = sorted({es_l for es_list in apt_en_es.values() for es_l in es_list})
    spa_eng_confirmed = apertium_spa_to_eng_set(candidate_es_for_rev)

    print(f"Apertium hits: EN->ES {len(apt_en_es)}, FR->ES {len(apt_fr_es)}, IT->ES {len(apt_it_es)}, SPA->EN confirmed {len(spa_eng_confirmed)}")

    # ------------------------------------------------------------------
    # 2. Build EN dictionary (EN_CORE + Apertium eng-spa) — target >= 2,704
    # ------------------------------------------------------------------
    en_entries: dict[str, tuple[str, str, bool]] = {}
    for w, clue in EN_CORE:
        lw = w.lower()
        if not en_re.match(lw) or lw in BANNED_EN:
            continue
        up = lw.upper()
        if up not in en_entries:
            en_entries[up] = (up, capitalize_clue(clue), True)

    en_bridge_items: list[tuple[str, str, bool]] = []
    for en_w in sorted(en_hunspell):
        up = en_w.upper()
        if up in en_entries or en_w in BANNED_EN or not en_re.match(en_w):
            continue
        # Try POS priority: n > adj > v > adv
        chosen_es: str | None = None
        chosen_recip = False
        chosen_in_es_core = False
        for pos in ("n", "adj", "v", "adv"):
            es_list = apt_en_es.get((en_w, pos))
            if not es_list:
                continue
            # Prefer reciprocal confirmed pair and everyday SPANISH_WORDS lemma
            recip_list = [e for e in es_list if (e, en_w) in spa_eng_confirmed]
            if not recip_list:
                continue
            core_list = [e for e in recip_list if norm_es(e) in es_core_norm_map]
            if core_list:
                chosen_es = core_list[0]
                chosen_recip = True
                chosen_in_es_core = True
                break
            if len(recip_list) == 1:
                chosen_es = recip_list[0]
                chosen_recip = True
                break
            if not chosen_es:
                chosen_es = recip_list[0]
                chosen_recip = True
        if chosen_es and chosen_recip and len(chosen_es) <= 20:
            en_entries[up] = (up, capitalize_clue(chosen_es), chosen_in_es_core)
            en_bridge_items.append((up, capitalize_clue(chosen_es), chosen_in_es_core))

    # Sanity-check EN critical overrides
    assert en_entries["MAD"][1] == "Loco", f"Expected MAD->Loco, got {en_entries['MAD']}"
    assert en_entries["FURIOUS"][1] == "Furioso", f"Expected FURIOUS->Furioso, got {en_entries['FURIOUS']}"
    assert en_entries["CROOKED"][1] == "Torcido", f"Expected CROOKED->Torcido, got {en_entries['CROOKED']}"

    en_list = sorted(en_entries.values(), key=lambda x: x[0])
    en_targets = [x for x in en_list if x[2] and (len(x[0]) != 3 or x[0] not in OBSCURE_EN_3)]
    en_curated_2 = sorted({w.upper() for w in EN_CURATED_2 if len(w) == 2})
    en_filler = build_filler_string([x[0] for x in en_targets], set("ABCDEFGHIJKLMNOPQRSTUVWXYZ"), 110)
    en_packed = "\n".join(f"{d}|{c}" for d, c, _ in en_targets)
    en_path = os.path.join(OUT_DIR, "en.ts")
    with open(en_path, "w", encoding="utf-8") as f:
        f.write("// Auto-generated by packages/wordsearch/scripts/build-lang-dicts.py\n")
        f.write(f"// {len(en_targets)} curated English targets, {len(en_curated_2)} clean 2-letter words\n")
        f.write(f"export const EN_FILLER_CHARS = '{en_filler}';\n")
        f.write(f"export const EN_TARGETS_PACKED = `{ts_escape(en_packed)}`;\n")
        f.write("export const EN_CURATED_2: readonly string[] = [\n")
        for i in range(0, len(en_curated_2), 12):
            chunk = ", ".join(f"'{w}'" for w in en_curated_2[i:i + 12])
            f.write(f"  {chunk},\n")
        f.write("];\n")
    print(f"EN: {len(en_targets)} targets, {len(en_curated_2)} clean 2-letter (+{len(en_bridge_items)} Apertium reciprocal) -> {en_path}")

    build_en_full([x[0] for x in en_targets if 3 <= len(x[0]) <= 14])

    # ------------------------------------------------------------------
    # 3. Build RU dictionary (RU_CORE + 3-language corroborated Apertium bridges, preserving Ё!)
    # ------------------------------------------------------------------
    ru_entries: dict[str, tuple[str, str, bool, str]] = {}  # gridWord (with Ё) -> (display, clue, isTarget, reading)
    ru_core_allow_inflected = {"мороженое", "часы", "листья", "деньги", "брюки"}

    def add_ru(word_lower: str, clue: str, is_target: bool, require_hunspell: bool = True) -> bool:
        w = restore_yo(word_lower.strip().lower().replace("\u0301", ""))
        if not ru_re.match(w) or is_banned_ru(w):
            return False
        if require_hunspell and w not in ru_hunspell:
            return False
        gw = norm_ru(w)
        if gw in ru_entries:
            return False
        disp = w.upper()
        reading = ru_translit(w)
        ru_entries[gw] = (disp, capitalize_clue(clue), is_target, reading)
        return True

    ru_rejected = []
    seen_ru_core: set[str] = set()
    for w, clue in RU_CORE:
        gw = norm_ru(restore_yo(w.lower()))
        if gw in seen_ru_core:
            continue
        seen_ru_core.add(gw)
        need_hs = w.lower() not in ru_core_allow_inflected
        if not add_ru(w, clue, True, require_hunspell=need_hs):
            ru_rejected.append((w, clue))

    # Collect (ru_word, es_clue) votes from EN, FR, IT bridges with strict POS matching
    ru_votes: dict[str, dict[str, set[str]]] = defaultdict(lambda: defaultdict(set))  # ru -> es -> {src_lang}
    ru_single_clean: dict[str, list[tuple[str, str, str]]] = defaultdict(list)  # ru -> [(es, pos, src)]

    def collect_ru_bridge(
        src_lang: str,
        fd_map: dict[str, list[tuple[str, str]]],
        apt_map: dict[tuple[str, str], list[str]],
    ) -> None:
        for src_w, tag_lines in fd_map.items():
            if src_lang == "en" and src_w in BANNED_EN:
                continue
            if " " in src_w or len(src_w) < 2:
                continue
            raw_pos = tag_lines[0][0]
            raw_lines = [g for _, g in tag_lines]
            # Limit to concise entries (avoid giant polysemous verbs/prepositions)
            if len(raw_lines) > 3:
                continue
            is_single_line = len(raw_lines) == 1
            glosses = extract_clean_gloss_items(raw_lines)
            if not glosses:
                continue
            # Filter FreeDict glosses to clean single lowercase Cyrillic words in ru_RU.dic
            ru_cands: list[str] = []
            for g in glosses[:3]:
                lg = restore_yo(g.lower().replace("\u0301", ""))
                if ru_re.match(lg) and lg in ru_hunspell and not is_banned_ru(lg):
                    if lg not in ru_cands:
                        ru_cands.append(lg)
            if not ru_cands:
                continue

            # Determine allowed POSes from FreeDict headword tag when available
            fd_pos_filter: set[str] | None = None
            if raw_pos:
                if "v" in raw_pos and "n" not in raw_pos and "adv" not in raw_pos:
                    fd_pos_filter = {"v"}
                elif "adj" in raw_pos and "n" not in raw_pos:
                    fd_pos_filter = {"adj"}
                elif raw_pos.startswith("n") or "<n" in raw_pos or ", n" in raw_pos:
                    fd_pos_filter = {"n"}

            for pos in ("n", "adj", "v"):
                if fd_pos_filter is not None and pos not in fd_pos_filter:
                    continue
                es_list = apt_map.get((src_w, pos))
                if not es_list:
                    continue
                # Pick best Spanish gloss (prefer exact SPANISH_WORDS lemma)
                es_filtered = [
                    e for e in es_list
                    if (pos != "v" or ES_VERB_RE.search(e))
                    and (pos != "n" or not (ES_VERB_RE.search(e) and len(e) >= 6 and e not in ES_NOUN_INFINITIVES))
                ]
                if not es_filtered:
                    continue
                core_es = [e for e in es_filtered if norm_es(e) in es_core_norm_map]
                es_pick = core_es[0] if core_es else es_filtered[0]
                if len(es_pick) > 20:
                    continue

                for ru_w in ru_cands[:2]:
                    if not ru_matches_pos(ru_w, pos):
                        continue
                    ru_votes[ru_w][es_pick].add(src_lang)
                    if is_single_line and len(glosses) == 1 and len(es_list) <= 2:
                        ru_single_clean[ru_w].append((es_pick, pos, src_lang))
                    elif len(raw_lines) == 2 and len(es_filtered) == 1 and ru_w == ru_cands[0]:
                        # FreeDict FRA/ITA often place a short prose note on line 2 after the main translation
                        first_line_glosses = extract_clean_gloss_items([raw_lines[0]])
                        if len(first_line_glosses) == 1 and restore_yo(first_line_glosses[0].lower().replace("\u0301", "")) == ru_w:
                            ru_single_clean[ru_w].append((es_pick, pos, src_lang))
                    elif src_lang == "fr" and len(ru_cands) == 1 and len(es_filtered) == 1 and not any(l.startswith("1.") for l in raw_lines):
                        ru_single_clean[ru_w].append((es_pick, pos, src_lang))
                    break

    collect_ru_bridge("en", fd_eng_rus, apt_en_es)
    collect_ru_bridge("fr", fd_fra_rus, apt_fr_es)
    collect_ru_bridge("it", fd_ita_rus, apt_it_es)

    # Fix known English dish/plate polysemy override
    ru_entries["БЛЮДО"] = ("БЛЮДО", "Plato", True, "blyudo")

    # Tier 1: corroborated by 2+ independent languages (gold accuracy!)
    ru_bridge_items: list[tuple[str, str, bool, str, str]] = []
    for ru_w in sorted(ru_votes.keys()):
        if norm_ru(ru_w) in ru_entries:
            continue
        es_scores = sorted(ru_votes[ru_w].items(), key=lambda kv: (-len(kv[1]), 0 if norm_es(kv[0]) in es_core_norm_map else 1, kv[0]))
        best_es, langs = es_scores[0]
        if len(langs) >= 2:
            if add_ru(ru_w, best_es, True, require_hunspell=True):
                ru_bridge_items.append((ru_w.upper(), capitalize_clue(best_es), True, ru_translit(ru_w), "+".join(sorted(langs))))

    # Tier 2: clean single-sense POS-matched entries where Spanish gloss is in SPANISH_WORDS
    for ru_w in sorted(ru_single_clean.keys()):
        if norm_ru(ru_w) in ru_entries:
            continue
        cands = ru_single_clean[ru_w]
        cands_sorted = sorted(cands, key=lambda x: (0 if norm_es(x[0]) in es_core_norm_map else 1, POS_PRIORITY[x[1]], x[2]))
        es_pick, _, src = cands_sorted[0]
        is_core_es = norm_es(es_pick) in es_core_norm_map
        if is_core_es and add_ru(ru_w, es_pick, True, require_hunspell=True):
            ru_bridge_items.append((ru_w.upper(), capitalize_clue(es_pick), True, ru_translit(ru_w), src))

    # Tier 3: remaining clean single-sense POS-matched entries as Extra words
    for ru_w in sorted(ru_single_clean.keys()):
        if norm_ru(ru_w) in ru_entries:
            continue
        cands = ru_single_clean[ru_w]
        cands_sorted = sorted(cands, key=lambda x: (POS_PRIORITY[x[1]], x[2]))
        es_pick, _, src = cands_sorted[0]
        if add_ru(ru_w, es_pick, False, require_hunspell=True):
            ru_bridge_items.append((ru_w.upper(), capitalize_clue(es_pick), False, ru_translit(ru_w), src))

    ru_list = sorted(ru_entries.values(), key=lambda x: norm_ru(x[0]))
    ru_targets = [x for x in ru_list if x[2] and (len(x[0]) != 3 or x[0] not in OBSCURE_RU_3)]
    ru_curated_2 = sorted({w.upper() for w in RU_CURATED_2 if len(w) == 2})
    ru_allowed = set("АБВГДЕЁЖЗИЙКЛМНОПРСТУФХЦЧШЩЫЬЭЮЯ")
    ru_filler = build_filler_string([norm_ru(x[0]) for x in ru_targets], ru_allowed, 140)
    ru_packed = "\n".join(f"{d}|{c}|{rd}" for d, c, _, rd in ru_targets)
    ru_path = os.path.join(OUT_DIR, "ru.ts")
    with open(ru_path, "w", encoding="utf-8") as f:
        f.write("// Auto-generated by packages/wordsearch/scripts/build-lang-dicts.py\n")
        f.write(f"// {len(ru_targets)} curated Russian targets, {len(ru_curated_2)} clean 2-letter words (Ё preserved)\n")
        f.write(f"export const RU_FILLER_CHARS = '{ru_filler}';\n")
        f.write(f"export const RU_TARGETS_PACKED = `{ts_escape(ru_packed)}`;\n")
        f.write("export const RU_CURATED_2: readonly string[] = [\n")
        for i in range(0, len(ru_curated_2), 10):
            chunk = ", ".join(f"'{w}'" for w in ru_curated_2[i:i + 10])
            f.write(f"  {chunk},\n")
        f.write("];\n")
    yo_count = sum(1 for x in ru_targets if "Ё" in x[0])
    print(f"RU: {len(ru_targets)} targets, {len(ru_curated_2)} clean 2-letter, {yo_count} with Ё (+{len(ru_bridge_items)} bridged, {len(ru_rejected)} core rejected) -> {ru_path}")
    if ru_rejected:
        print("  RU rejected core:", ru_rejected[:20])

    build_ru_full([x[0] for x in ru_targets if 3 <= len(x[0]) <= 14])

    # ------------------------------------------------------------------
    # 4. Build JA dictionary (JA_CORE + EDICT (P) Sense-1 via Apertium eng-spa) — target >= 1,653
    # ------------------------------------------------------------------
    ja_entries: dict[str, tuple[str, str, bool, str, str]] = {}

    def is_valid_kana(k: str) -> bool:
        return bool(hira_re.match(k) or kata_re.match(k))

    ja_rejected = []
    for item in JA_CORE:
        kana = unicodedata.normalize("NFC", item[0].strip())
        clue = item[1].strip()
        kanji = item[2].strip() if len(item) >= 3 else ""
        if not is_valid_kana(kana):
            ja_rejected.append((kana, clue))
            continue
        if kana in ja_entries:
            continue
        reading = kana_to_romaji(kana)
        ja_entries[kana] = (kana, capitalize_clue(clue), True, reading, kanji)

    ja_bridge_items: list[tuple[str, str, bool, str, str]] = []
    for kana, kanji, pos, en_w, is_single in edict_candidates:
        if kana in ja_entries:
            continue
        es_list = apt_en_es.get((en_w, pos))
        if not es_list:
            continue
        es_filtered = [
            e for e in es_list
            if len(e) <= 20
            and (pos != "v" or ES_VERB_RE.search(e))
            and (pos != "n" or not (ES_VERB_RE.search(e) and len(e) >= 6 and e not in ES_NOUN_INFINITIVES))
        ]
        if not es_filtered:
            continue
        # Prefer reciprocal SPA<->EN confirmed translation, then SPANISH_WORDS lemma
        recip = [e for e in es_filtered if (e, en_w) in spa_eng_confirmed]
        pool = recip if recip else (es_filtered if is_single else [])
        if not pool:
            continue
        core_es = [e for e in pool if norm_es(e) in es_core_norm_map]
        es_pick = core_es[0] if core_es else pool[0]
        is_target = bool(is_single and recip and norm_es(es_pick) in es_core_norm_map)
        reading = kana_to_romaji(kana)
        ja_entries[kana] = (kana, capitalize_clue(es_pick), is_target, reading, kanji)
        ja_bridge_items.append((kana, capitalize_clue(es_pick), is_target, reading, kanji))

    ja_list = sorted(ja_entries.values(), key=lambda x: x[0])
    ja_targets = [x for x in ja_list if x[2]]
    hira_strict_re = re.compile(r"^[\u3041-\u3096]+$")
    kata_strict_re = re.compile(r"^[\u30A1-\u30FA\u30FC]+$")
    ja_hira_targets = [x for x in ja_targets if hira_strict_re.match(x[0])]
    ja_kata_targets = [x for x in ja_targets if kata_strict_re.match(x[0])]
    hira_2_count = sum(1 for x in ja_hira_targets if len(x[0]) == 2)
    kata_2_count = sum(1 for x in ja_kata_targets if len(x[0]) == 2)

    hira_small = set("ぁぃぅぇぉっゃゅょゎ")
    kata_small = set("ァィゥェォッャュョヮヵヶー")
    ja_hira_allowed = {
        ch for ch in "".join(x[0] for x in ja_hira_targets)
        if ch not in hira_small and "\u3041" <= ch <= "\u3096"
    }
    ja_kata_allowed = {
        ch for ch in "".join(x[0] for x in ja_kata_targets)
        if ch not in kata_small and "\u30A1" <= ch <= "\u30FA"
    }
    ja_hira_filler = build_filler_string([x[0] for x in ja_hira_targets], ja_hira_allowed, 140)
    ja_kata_filler = build_filler_string([x[0] for x in ja_kata_targets], ja_kata_allowed, 140)

    ja_hira_packed = "\n".join(
        f"{d}|{c}|{rd}|{kj}" if kj else f"{d}|{c}|{rd}"
        for d, c, _, rd, kj in ja_hira_targets
    )
    ja_kata_packed = "\n".join(
        f"{d}|{c}|{rd}"
        for d, c, _, rd, _ in ja_kata_targets
    )

    ja_path = os.path.join(OUT_DIR, "ja.ts")
    with open(ja_path, "w", encoding="utf-8") as f:
        f.write("// Auto-generated by packages/wordsearch/scripts/build-lang-dicts.py\n")
        f.write(
            f"// {len(ja_hira_targets)} Hiragana targets ({hira_2_count} 2-kana), "
            f"{len(ja_kata_targets)} Katakana targets ({kata_2_count} 2-kana)\n"
        )
        f.write(f"export const JA_HIRA_FILLER_CHARS = '{ja_hira_filler}';\n")
        f.write(f"export const JA_KATA_FILLER_CHARS = '{ja_kata_filler}';\n")
        f.write(f"export const JA_HIRA_TARGETS_PACKED = `{ts_escape(ja_hira_packed)}`;\n")
        f.write(f"export const JA_KATA_TARGETS_PACKED = `{ts_escape(ja_kata_packed)}`;\n")
    print(
        f"JA: {len(ja_hira_targets)} Hiragana targets ({hira_2_count} 2-kana), "
        f"{len(ja_kata_targets)} Katakana targets ({kata_2_count} 2-kana), "
        f"+{len(ja_bridge_items)} bridged, {len(ja_rejected)} core rejected -> {ja_path}"
    )

    build_ja_full(
        edict_text,
        [x[0] for x in ja_hira_targets if 2 <= len(x[0]) <= 14],
        [x[0] for x in ja_kata_targets if 2 <= len(x[0]) <= 14],
    )

    # 30-entry random audits for each language
    rng = random.Random(2026)
    print("\n--- 30 Random EN Apertium bridged samples ---")
    for x in rng.sample(en_bridge_items, min(30, len(en_bridge_items))):
        print(f"  {x[0]} -> {x[1]} (target={x[2]})")
    print("\n--- 30 Random RU Apertium bridged samples ---")
    for x in rng.sample(ru_bridge_items, min(30, len(ru_bridge_items))):
        print(f"  {x[0]} ({x[3]}) -> {x[1]} [via {x[4]}, target={x[2]}]")
    print("\n--- 30 Random JA EDICT+Apertium bridged samples ---")
    for x in rng.sample(ja_bridge_items, min(30, len(ja_bridge_items))):
        print(f"  {x[0]} [{x[4]}] ({x[3]}) -> {x[1]} (target={x[2]})")


if __name__ == "__main__":
    main()
