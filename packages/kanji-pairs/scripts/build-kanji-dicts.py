#!/usr/bin/env python3
"""Build strictly non-overlapping Nōken (N5..N1) pure-Kanji dictionaries for Memoria Kanji.

Requirements enforced:
- >= 1,000 entries in EVERY single Nōken level (N5, N4, N3, N2, N1).
- Zero hiragana/katakana anywhere in kanji, romaji, or Spanish translations.
- Pure CJK ideographs only: ^[\\u4e00-\\u9fff]{1,4}$.
- Strict disjoint level assignment: level(W) = hardest_noken(ch in W).
- Clean Hepburn Romaji with macrons (ō, ū, ā, ī) keeping `ei` (sensei, eiga).
- Lazy per-level TypeScript modules: src/dictionaries/{n5,n4,n3,n2,n1}.ts + index.ts.
"""

from __future__ import annotations

import gzip
import importlib.util
import os
import random
import re
import subprocess
import sys
import unicodedata
import xml.etree.ElementTree as ET
from collections import defaultdict
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
REPO_ROOT = ROOT.parents[1]
OUT_DIR = ROOT / "src" / "dictionaries"

KANJIDIC_PATH = "/usr/share/edict/kanjidic2.xml.gz"
EDICT_PATH = "/usr/share/edict/edict"
FREEDICT_EN_ES = "/usr/share/dictd/freedict-eng-spa.dict.dz"
HUNSPELL_ES = "/usr/share/hunspell/es_ES.dic"
AP_ENG_SPA_MORF = "/usr/share/apertium/apertium-eng-spa/eng-spa.automorf.bin"
AP_ENG_SPA_BIL = "/usr/share/apertium/apertium-eng-spa/eng-spa.autobil.bin"

CJK_RE = re.compile(r"^[\u4e00-\u9fff]{1,4}$")
KANA_ANY_RE = re.compile(r"[\u3040-\u30ff\u31f0-\u31ff]")
HIRA_RE = re.compile(r"^[\u3041-\u3096ー]+$")
ROMAJI_RE = re.compile(r"^[a-zāīūēō' -]+$")
ES_CLEAN_RE = re.compile(r"^[A-Za-zÁÉÍÓÚÜÑáéíóúüñ][A-Za-zÁÉÍÓÚÜÑáéíóúüñ /,\-]{0,36}$")

LEVEL_NAMES = ["n5", "n4", "n3", "n2", "n1"]
TARGET_MAX_PER_LEVEL = {
    0: 1180,  # N5
    1: 1300,  # N4
    2: 1400,  # N3
    3: 1400,  # N2
    4: 1550,  # N1
}
MIN_PER_LEVEL = 1000

# Import reusable helpers from wordsearch build script without modifying it
ws_script = REPO_ROOT / "packages" / "wordsearch" / "scripts" / "build-lang-dicts.py"
spec = importlib.util.spec_from_file_location("ws_dict_helpers", ws_script)
assert spec and spec.loader
ws = importlib.util.module_from_spec(spec)
sys.modules["ws_dict_helpers"] = ws
spec.loader.exec_module(ws)

# Avoid printing noisy logs from imported functions
BANNED_ES = set(getattr(ws, "BANNED_ES", set())) | {
    "joder", "coño", "puta", "mierda", "polla", "verga", "cabrón", "culo",
    "pedo", "cojones", "follar", "pene", "vagina", "semen", "prostituta",
    "tetas", "ano", "chocho", "picha", "mamada", "suicidio", "violar",
    "violación", "incesto", "pornografía", "pornográfico", "nazi", "orina",
    "heces", "excremento", "diarrea", "vómito", "masturbación", "sexo",
    "sexual", "caca", "gilipollas", "zorra", "marica", "maricón",
}
BANNED_EN = set(getattr(ws, "BANNED_EN", set())) | {
    "fuck", "shit", "bitch", "ass", "asshole", "dick", "cock", "pussy",
    "cunt", "whore", "slut", "rape", "porn", "nazi", "anus", "penis",
    "vagina", "semen", "cum", "urine", "feces", "excrement", "vomit",
    "diarrhea", "incest", "masturbate", "masturbation", "prostitute",
    "brothel", "erotic", "genital", "testicle", "breast", "buttock",
    "bastard", "faggot", "nigger", "suicide", "molest", "orgasm", "sex",
}

BAD_TAG_MARKERS = (
    "(arch)", "(obs)", "(sl)", "(vulg)", "(derog)", "(obsc)", "(col)", "(hist)",
    "(go)", "(shogi)", "(mahj)", "(sumo)", "(baseb)", "(comp)", "(anat)",
    "(chem)", "(biol)", "(bot)", "(zool)", "(med)", "(Buddh)", "(Shinto)",
    "(X)", "(fam)", "(chn)", "(m-sl)", "(net-sl)", "(dated)", "(rare)",
    "(abbr)", "(id)", "(proverb)", "(hum)", "(hon)", "(pol)", "(joc)",
    "(ling)", "(math)", "(phys)", "(law)", "(mil)", "(econ)", "(finc)",
    "(music)", "(art)", "(geol)", "(astron)", "(ling)", "(gramm)", "(suf)",
    "(pref)", "(ctr)", "(prt)", "(conj)", "(int)", "(pn)", "(exp)",
)

BAD_GLOSS_SUBSTR = (
    "counter for", "surname", "given name", "place name", "female name",
    "male name", "person's name", "era name", "historical", "suffix", "prefix",
    "abbreviation", "abbrev", "onomat", "e.g.", "i.e.", "etc.", "esp.",
    "usu.", "lit.", "orig.", "cf.", "see ", "old name", "former name",
    "archaic", "obsolete", "derogatory", "vulgar", "slang", "colloquial",
    "japanese ", "shogi", "mahjong", "sumo", "kabuki", "buddhist", "shinto",
    "prefecture", "province", "district", "dynasty", "emperor", "shogun",
    "samurai", "geisha", "haiku", "kanji", "kana", "hiragana", "katakana",
    "particle", "conjunction", "interjection", "pronoun", "aux.", "dialect",
    "character", "radical", "stroke", "unit of ", "traditional ", "old ",
    "chinese ", "korean ", "edo ", "meiji ", "showa ", "taisho ", "heisei ",
    "one's ", "somebody", "something", "(used ", "variant of", "also written",
    "polite", "humble", "honorific", "pejorative", "euphem", "jocular",
    "roughly", "approx", "approx.", "kokuji", "ateji",
)

# Curated preferred readings for iconic single kanjis (prevents awkward on/kun mismatches)
SINGLE_READING_OVERRIDES = {
    "一": "ichi", "二": "ni", "三": "san", "四": "yon", "五": "go",
    "六": "roku", "七": "nana", "八": "hachi", "九": "kyū", "十": "jū",
    "百": "hyaku", "千": "sen", "万": "man", "円": "en",
    "日": "hi", "月": "tsuki", "火": "hi", "水": "mizu", "木": "ki",
    "金": "kane", "土": "tsuchi", "年": "toshi", "時": "toki", "分": "fun",
    "人": "hito", "子": "ko", "女": "onna", "男": "otoko", "母": "haha",
    "父": "chichi", "友": "tomo", "目": "me", "耳": "mimi", "口": "kuchi",
    "手": "te", "足": "ashi", "山": "yama", "川": "kawa", "空": "sora",
    "雨": "ame", "雪": "yuki", "風": "kaze", "花": "hana", "海": "umi",
    "森": "mori", "林": "hayashi", "犬": "inu", "猫": "neko", "魚": "sakana",
    "鳥": "tori", "馬": "uma", "牛": "ushi", "車": "kuruma", "駅": "eki",
    "道": "michi", "店": "mise", "家": "ie", "町": "machi", "村": "mura",
    "国": "kuni", "本": "hon", "名": "na", "声": "koe", "心": "kokoro",
    "体": "karada", "力": "chikara", "色": "iro", "音": "oto", "光": "hikari",
    "星": "hoshi", "雲": "kumo", "夏": "natsu", "冬": "fuyu", "春": "haru",
    "秋": "aki", "朝": "asa", "昼": "hiru", "夜": "yoru", "今": "ima",
    "先": "saki", "後": "ato", "前": "mae", "上": "ue", "下": "shita",
    "中": "naka", "外": "soto", "左": "hidari", "右": "migi", "東": "higashi",
    "西": "nishi", "南": "minami", "北": "kita", "何": "nani", "誰": "dare",
    "石": "ishi", "鉄": "tetsu", "米": "kome", "茶": "cha", "肉": "niku",
    "酒": "sake", "紙": "kami", "糸": "ito", "竹": "take", "草": "kusa",
    "虫": "mushi", "貝": "kai", "血": "chi", "頭": "atama", "顔": "kao",
    "首": "kubi", "歯": "ha", "毛": "ke", "夢": "yume", "愛": "ai",
    "命": "inochi", "橋": "hashi", "窓": "mado", "扉": "tobira", "鍵": "kagi",
    "島": "shima", "岸": "kishi", "波": "nami", "霧": "kiri", "霜": "shimo",
    "炎": "honō", "灰": "hai", "影": "kage", "鏡": "kagami", "剣": "ken",
    "城": "shiro", "寺": "tera", "宮": "miya", "庭": "niwa", "谷": "tani",
    "泉": "izumi", "池": "ike", "湖": "mizūmi", "滝": "taki", "坂": "saka",
    "船": "fune", "翼": "tsubasa", "羽": "hane", "角": "kado", "骨": "hone",
    "皮": "kawa", "涙": "namida", "汗": "ase", "息": "iki", "歌": "uta",
    "絵": "e", "旗": "hata", "鐘": "kane", "靴": "kutsu", "服": "fuku",
    "箱": "hako", "袋": "fukuro", "皿": "sara", "針": "hari", "刀": "katana",
}

# Curated high-frequency pure-Kanji compound overrides (N5..N1)
COMPOUND_OVERRIDES: dict[str, str] = {
    # N5 iconic
    "学校": "Escuela", "先生": "Profesor", "学生": "Estudiante", "大学": "Universidad",
    "高校": "Instituto", "中学": "Secundaria", "小学": "Primaria", "会社": "Empresa",
    "電車": "Tren eléctrico", "時間": "Tiempo", "天気": "Clima", "電話": "Teléfono",
    "新聞": "Periódico", "毎日": "Cada día", "毎週": "Cada semana", "毎月": "Cada mes",
    "毎年": "Cada año", "今年": "Este año", "去年": "Año pasado", "来年": "Próximo año",
    "今月": "Este mes", "先月": "Mes pasado", "来月": "Próximo mes",
    "今週": "Esta semana", "先週": "Semana pasada", "来週": "Próxima semana",
    "今日": "Hoy", "昨日": "Ayer", "明日": "Mañana", "午前": "Mañana (AM)",
    "午後": "Tarde (PM)", "一人": "Una persona", "二人": "Dos personas",
    "三人": "Tres personas", "大人": "Adulto", "子供": "Niño", "友達": "Amigo",
    "外国": "Extranjero", "日本語": "Japonés", "英語": "Inglés", "中国": "China",
    "日本": "Japón", "東京": "Tokio", "名前": "Nombre", "人口": "Población",
    "入口": "Entrada", "出口": "Salida", "北口": "Salida norte", "南口": "Salida sur",
    "東口": "Salida este", "西口": "Salida oeste", "左右": "Izquierda y derecha",
    "上下": "Arriba y abajo", "大小": "Tamaño", "男女": "Hombre y mujer",
    "男子": "Chico", "女子": "Chica", "父兄": "Padres", "母校": "Alma máter",
    "月曜": "Lunes", "火曜": "Martes", "水曜": "Miércoles", "木曜": "Jueves",
    "金曜": "Viernes", "土曜": "Sábado", "日曜": "Domingo",
    "一日": "Un día", "一月": "Enero", "二月": "Febrero", "三月": "Marzo",
    "四月": "Abril", "五月": "Mayo", "六月": "Junio", "七月": "Julio",
    "八月": "Agosto", "九月": "Septiembre", "十月": "Octubre", "十一月": "Noviembre",
    "十二月": "Diciembre", "十分": "Diez minutos", "半分": "Mitad",
    "千円": "Mil yenes", "万円": "Diez mil yenes", "百円": "Cien yenes",
    "水車": "Noria", "花火": "Fuegos artificiales", "火山": "Volcán", "大雨": "Lluvia fuerte",
    "本屋": "Librería", "書店": "Librería", "休む": "Descansar", "休日": "Día festivo",
    "前日": "Día anterior", "翌日": "Día siguiente", "平日": "Día laborable",
    "学年": "Año escolar", "学長": "Rector", "校長": "Director escolar",
    "社長": "Presidente", "部長": "Jefe de sección", "店長": "Gerente",
    "見学": "Visita de estudio", "入学": "Matriculación", "中学": "Secundaria",
    "白書": "Informe oficial", "白紙": "Papel en blanco", "手紙": "Carta",
    "生花": "Flor natural", "生活": "Vida diaria", "人生": "Vida humana",
    "一生": "Toda la vida", "生日": "Cumpleaños", "人気": "Popularidad",
    "空気": "Aire", "電気": "Electricidad", "元気": "Ánimo", "本気": "En serio",
    "人気": "Popularidad", "気分": "Estado de ánimo", "気持ち": "Sentimiento",
    "食事": "Comida", "食物": "Alimento", "飲食": "Comida y bebida",
    "上手": "Hábil", "下手": "Torpe", "左折": "Giro a la izquierda", "右折": "Giro a la derecha",
    "左手": "Mano izquierda", "右手": "Mano derecha", "目上": "Superior", "目下": "Subordinado",
    "自動車": "Automóvil", "自転車": "Bicicleta", "飛行機": "Avión",
    "図書館": "Biblioteca", "病院": "Hospital", "銀行": "Banco", "空港": "Aeropuerto",
    "郵便局": "Oficina postal", "大使館": "Embajada", "美術館": "Museo de arte",
    "博物館": "Museo", "体育館": "Gimnasio", "映画館": "Cine", "旅館": "Posada",
    "教室": "Aula", "会社員": "Oficinista", "銀行員": "Bancario", "店員": "Dependiente",
    "家族": "Familia", "両親": "Padres", "兄弟": "Hermanos", "姉妹": "Hermanas",
    "季節": "Estación", "世界": "Mundo", "動物": "Animal", "植物": "Planta",
    "料理": "Cocina", "野菜": "Verdura", "果物": "Fruta", "牛肉": "Carne de res",
    "豚肉": "Cerdo", "鶏肉": "Pollo", "朝食": "Desayuno", "昼食": "Almuerzo",
    "夕食": "Cena", "茶碗": "Cuenco", "紅茶": "Té negro", "緑茶": "Té verde",
    "音楽": "Música", "映画": "Película", "写真": "Fotografía", "旅行": "Viaje",
    "散歩": "Paseo", "運動": "Deporte", "仕事": "Trabajo", "勉強": "Estudio",
    "練習": "Práctica", "宿題": "Deberes", "質問": "Pregunta", "意味": "Significado",
    "言葉": "Palabra", "漢字": "Kanji", "辞書": "Diccionario", "雑誌": "Revista",
    "地図": "Mapa", "切符": "Boleto", "時計": "Reloj", "財布": "Cartera",
    "眼鏡": "Gafas", "帽子": "Sombrero", "手袋": "Guantes", "靴下": "Calcetines",
    "台所": "Cocina", "玄関": "Recibidor", "部屋": "Habitación", "浴室": "Baño",
    "公園": "Parque", "道路": "Carretera", "交差点": "Cruce", "信号": "Semáforo",
    "新幹線": "Tren bala", "地下鉄": "Metro", "住所": "Dirección", "番号": "Número",
    "誕生日": "Cumpleaños", "結婚式": "Boda", "卒業式": "Graduación",
    "経済": "Economía", "政治": "Política", "社会": "Sociedad", "文化": "Cultura",
    "歴史": "Historia", "科学": "Ciencia", "技術": "Tecnología", "環境": "Medio ambiente",
    "自然": "Naturaleza", "宇宙": "Universo", "地球": "Tierra", "太陽": "Sol",
    "経験": "Experiencia", "約束": "Promesa", "準備": "Preparación", "予定": "Plan",
    "予約": "Reserva", "説明": "Explicación", "確認": "Confirmación", "解決": "Solución",
    "成功": "Éxito", "失敗": "Fracaso", "努力": "Esfuerzo", "希望": "Esperanza",
    "自由": "Libertad", "平和": "Paz", "法律": "Ley", "権利": "Derecho",
    "義務": "Deber", "責任": "Responsabilidad", "信頼": "Confianza", "感謝": "Gratitud",
    "記憶": "Memoria", "想像": "Imaginación", "未来": "Futuro", "過去": "Pasado",
    "現在": "Presente", "現実": "Realidad", "理想": "Ideal", "芸術": "Arte",
    "建築": "Arquitectura", "文学": "Literatura", "哲学": "Filosofía", "心理": "Psicología",
    "医療": "Medicina", "研究": "Investigación", "実験": "Experimento", "発見": "Descubrimiento",
    "発明": "Invención", "貿易": "Comercio", "産業": "Industria", "農業": "Agricultura",
    "選挙": "Elección", "議会": "Parlamento", "憲法": "Constitución", "外交": "Diplomacia",
    "伝統": "Tradición", "習慣": "Costumbre", "宗教": "Religión", "象徴": "Símbolo",
    "影響": "Influencia", "原因": "Causa", "結果": "Resultado", "目的": "Objetivo",
    "条件": "Condición", "状況": "Situación", "変化": "Cambio", "発展": "Desarrollo",
    "協力": "Cooperación", "競争": "Competencia", "交渉": "Negociación", "契約": "Contrato",
    "戦略": "Estrategia", "組織": "Organización", "構造": "Estructura", "機能": "Función",
    "現象": "Fenómeno", "物質": "Materia", "重力": "Gravedad", "温度": "Temperatura",
    "気圧": "Presión", "災害": "Desastre", "地震": "Terremoto", "台風": "Tifón",
    "洪水": "Inundación", "津波": "Tsunami", "森羅": "Universo", "奇跡": "Milagro",
    "英雄": "Héroe", "冒険": "Aventura", "伝説": "Leyenda", "王国": "Reino",
    "帝国": "Imperio", "革命": "Revolución", "勝利": "Victoria", "敗北": "Derrota",
    "永遠": "Eternidad", "瞬間": "Instante", "沈黙": "Silencio", "孤独": "Soledad",
    "情熱": "Pasión", "勇気": "Coraje", "名誉": "Honor", "運命": "Destino",
    "感覚": "Sensación", "感情": "Emoción", "意識": "Conciencia", "直感": "Intuición",
    "議論": "Debate", "批評": "Crítica", "分析": "Análisis", "仮説": "Hipótesis",
    "証拠": "Evidencia", "矛盾": "Contradicción", "概念": "Concepto", "抽象": "Abstracto",
    "具体": "Concreto", "本質": "Esencia", "駅前": "Frente a la estación",
    "海水": "Agua de mar", "前髪": "Flequillo", "休養": "Descanso",
    "出来": "Resultado", "入社": "Ingreso laboral", "年半": "Medio año",
    "立話": "Charla de pie", "耳元": "Junto al oído", "不時着": "Aterrizaje forzoso",
    "夜学": "Escuela nocturna", "形勢": "Situación", "内緒": "Secreto",
    "十分": "Suficiente", "印税": "Regalías", "夕立": "Chubasco",
    "九九": "Tablas de multiplicar", "今夜": "Esta noche", "口気": "Tono de voz",
    "聞書": "Apuntes", "入室": "Entrada a sala", "間食": "Merienda",
    "先行": "Precedente", "真上": "Justo encima", "右前": "Delante a la derecha",
}

PHRASE_MAP = {
    "older brother": "Hermano mayor", "older sister": "Hermana mayor",
    "younger brother": "Hermano menor", "younger sister": "Hermana menor",
    "high school": "Instituto", "middle school": "Secundaria",
    "junior high school": "Secundaria", "elementary school": "Escuela primaria",
    "primary school": "Escuela primaria", "post office": "Oficina postal",
    "train station": "Estación de tren", "subway station": "Estación de metro",
    "police station": "Comisaría", "fire station": "Estación de bomberos",
    "living room": "Sala de estar", "dining room": "Comedor",
    "department store": "Grandes almacenes", "foreign country": "Extranjero",
    "next year": "Próximo año", "last year": "Año pasado", "this year": "Este año",
    "next month": "Próximo mes", "last month": "Mes pasado", "this month": "Este mes",
    "next week": "Próxima semana", "last week": "Semana pasada", "this week": "Esta semana",
    "every day": "Cada día", "every morning": "Cada mañana", "every night": "Cada noche",
    "every evening": "Cada tarde", "every week": "Cada semana", "every month": "Cada mes",
    "every year": "Cada año", "this morning": "Esta mañana", "this evening": "Esta tarde",
    "last night": "Anoche", "tomorrow morning": "Mañana temprano",
    "left hand": "Mano izquierda", "right hand": "Mano derecha",
    "left side": "Lado izquierdo", "right side": "Lado derecho",
    "first day": "Primer día", "half day": "Medio día", "all day": "Todo el día",
    "daytime": "Durante el día", "midnight": "Medianoche", "noon": "Mediodía",
    "sunrise": "Amanecer", "sunset": "Atardecer", "moonlight": "Luz de luna",
    "sunlight": "Luz solar", "heavy rain": "Lluvia intensa", "light rain": "Llovizna",
    "good weather": "Buen tiempo", "bad weather": "Mal tiempo",
    "hot water": "Agua caliente", "cold water": "Agua fría",
    "drinking water": "Agua potable", "tap water": "Agua del grifo",
    "one person": "Una persona", "two people": "Dos personas",
    "three people": "Tres personas", "four people": "Cuatro personas",
    "five people": "Cinco personas", "big city": "Gran ciudad",
    "small town": "Pueblo pequeño", "hometown": "Ciudad natal",
    "capital city": "Capital", "entrance fee": "Precio de entrada",
    "admission fee": "Entrada", "telephone number": "Número telefónico",
    "phone call": "Llamada", "first floor": "Primera planta",
    "second floor": "Segunda planta", "third floor": "Tercera planta",
    "ground floor": "Planta baja", "main gate": "Puerta principal",
    "front door": "Puerta principal", "back door": "Puerta trasera",
    "school year": "Año escolar", "school building": "Edificio escolar",
    "school festival": "Festival escolar", "study abroad": "Estudiar fuera",
    "part-time job": "Trabajo parcial", "summer vacation": "Vacaciones de verano",
    "winter vacation": "Vacaciones de invierno", "spring break": "Vacaciones de primavera",
    "new year": "Año nuevo", "cherry blossom": "Flor de cerezo",
    "autumn leaves": "Hojas de otoño", "flower viewing": "Contemplar flores",
    "black tea": "Té negro", "green tea": "Té verde", "fried rice": "Arroz frito",
    "white rice": "Arroz blanco", "raw fish": "Pescado crudo",
    "human being": "Ser humano", "human life": "Vida humana",
    "daily life": "Vida diaria", "real life": "Vida real",
    "free time": "Tiempo libre", "rush hour": "Hora punta",
    "public holiday": "Día festivo", "national holiday": "Festivo nacional",
    "weekend": "Fin de semana", "weekday": "Día laborable",
    "electric train": "Tren eléctrico", "bullet train": "Tren bala",
    "express train": "Tren expreso", "traffic jam": "Atasco",
    "traffic light": "Semáforo", "crosswalk": "Paso de peatones",
    "parking lot": "Aparcamiento", "gas station": "Gasolinera",
    "bus stop": "Parada de bus", "air conditioning": "Aire acondicionado",
    "washing machine": "Lavadora", "alarm clock": "Despertador",
    "cell phone": "Teléfono móvil", "mobile phone": "Móvil",
    "credit card": "Tarjeta de crédito", "business card": "Tarjeta de visita",
    "bank account": "Cuenta bancaria", "post card": "Postal",
    "art museum": "Museo de arte", "movie theater": "Cine",
    "amusement park": "Parque temático", "city hall": "Ayuntamiento",
    "police officer": "Policía", "company employee": "Oficinista",
    "office worker": "Oficinista", "high school student": "Estudiante",
    "university student": "Universitario", "college student": "Universitario",
    "foreign language": "Idioma extranjero", "native language": "Lengua materna",
    "common sense": "Sentido común", "first time": "Primera vez",
    "next time": "Próxima vez", "last time": "Última vez",
    "one time": "Una vez", "two times": "Dos veces",
    "self-confidence": "Confianza propia", "self-control": "Autocontrol",
    "side effect": "Efecto secundario", "point of view": "Punto de vista",
    "natural disaster": "Desastre natural", "global warming": "Calentamiento global",
    "human rights": "Derechos humanos", "freedom of speech": "Libertad de expresión",
    "economic growth": "Crecimiento económico", "interest rate": "Tasa de interés",
    "prime minister": "Primer ministro", "general election": "Elecciones generales",
    "foreign policy": "Política exterior", "public opinion": "Opinión pública",
    "mass media": "Medios de comunicación", "social welfare": "Bienestar social",
    "environmental protection": "Protección ambiental",
    "medical care": "Atención médica", "health insurance": "Seguro médico",
    "life insurance": "Seguro de vida", "blood pressure": "Presión arterial",
    "heart attack": "Infarto", "body temperature": "Temperatura corporal",
}

NUM_KANJI = set("一二三四五六七八九十百千万億兆〇零")


def hira_to_hepburn(hira: str) -> str:
    raw = ws.kana_to_romaji(hira).lower()
    raw = raw.replace("’", "'").replace("ō", "o").replace("ū", "u")
    # Standard Hepburn long vowels (keep 'ei' as in sensei/eiga)
    out = raw
    # Replace vowel digraphs carefully: ou/oo -> ō, uu -> ū, aa -> ā
    out = re.sub(r"ou", "ō", out)
    out = re.sub(r"oo", "ō", out)
    out = re.sub(r"uu", "ū", out)
    out = re.sub(r"aa", "ā", out)
    # Clean double n before vowel apostrophe already handled by kana_to_romaji
    out = re.sub(r"\s+", " ", out).strip()
    return out


def clean_es(text: str) -> str:
    s = unicodedata.normalize("NFC", text).strip()
    s = re.sub(r"\([^)]*\)", "", s)
    s = re.sub(r"\[[^\]]*\]", "", s)
    s = s.split(";")[0].split("/")[0].split(",")[0].strip()
    s = re.sub(r"^[¡¿\"'«»\s]+|[.!?;:\"'«»\s]+$", "", s)
    s = re.sub(r"^(el|la|los|las)\s+", "", s, flags=re.IGNORECASE)
    s = re.sub(r"\s+", " ", s).strip()
    if not s or len(s) < 2 or len(s) > 30:
        return ""
    if KANA_ANY_RE.search(s):
        return ""
    if not ES_CLEAN_RE.match(s):
        return ""
    low = s.lower()
    if low.startswith("de ") or "mientras estando" in low:
        return ""
    for tok in re.split(r"[\s/-]+", low):
        if tok in BANNED_ES or ws.strip_accents(tok) in BANNED_ES:
            return ""
    return s[0].upper() + s[1:]


def load_hunspell_es() -> set[str]:
    valid: set[str] = set()
    with open(HUNSPELL_ES, "r", encoding="utf-8", errors="ignore") as f:
        next(f, None)
        for line in f:
            w = line.split("/", 1)[0].strip().lower()
            if w and w.isalpha():
                valid.add(w)
                valid.add(ws.strip_accents(w))
    return valid


def load_freedict_en_es() -> dict[str, str]:
    out: dict[str, str] = {}
    if not os.path.exists(FREEDICT_EN_ES):
        return out
    head_re = re.compile(r"^([A-Za-z][A-Za-z \-]{0,28})\s+/[^/]+/\s*$")
    with gzip.open(FREEDICT_EN_ES, "rt", encoding="utf-8", errors="ignore") as f:
        lines = f.read().splitlines()
    i = 0
    while i < len(lines):
        m = head_re.match(lines[i].strip())
        if not m:
            i += 1
            continue
        en = m.group(1).strip().lower()
        j = i + 1
        while j < len(lines):
            raw = lines[j].strip()
            if not raw:
                j += 1
                continue
            if head_re.match(raw):
                break
            if en not in out and "/" not in raw:
                cleaned = re.sub(r"^\d+\.\s*", "", raw)
                cleaned = re.sub(r"\([^)]*\)", "", cleaned)
                cleaned = cleaned.split(";")[0].split(",")[0].strip()
                cleaned = re.sub(r"^(el|la|los|las|un|una|unos|unas)\s+", "", cleaned, flags=re.IGNORECASE).strip()
                if cleaned and 1 <= len(cleaned.split()) <= 3 and 2 <= len(cleaned) <= 28:
                    c = clean_es(cleaned)
                    if c:
                        out[en] = c.lower()
            j += 1
        i = j
    return out


def parse_kanjidic() -> tuple[dict[str, int], dict[str, dict]]:
    """Parse kanjidic2.xml.gz into disjoint JLPT-based levels 0..4 (N5..N1)."""
    with gzip.open(KANJIDIC_PATH, "rb") as f:
        root = ET.parse(f).getroot()

    j2_list: list[tuple[int, int, str]] = []
    info: dict[str, dict] = {}
    klevel: dict[str, int] = {}

    for ch in root.findall("character"):
        lit_el = ch.find("literal")
        if lit_el is None or not lit_el.text:
            continue
        lit = lit_el.text
        if not CJK_RE.match(lit) or len(lit) != 1:
            continue

        misc = ch.find("misc")
        if misc is None:
            continue
        jlpt_el = misc.find("jlpt")
        if jlpt_el is None or not jlpt_el.text:
            continue
        jl = int(jlpt_el.text)
        grade = int(misc.find("grade").text) if misc.find("grade") is not None else 9
        freq = int(misc.find("freq").text) if misc.find("freq") is not None else 9999

        rm = ch.find("reading_meaning")
        if rm is None:
            continue
        rg = rm.find("rmgroup")
        if rg is None:
            continue

        es_meanings = [
            m.text.strip()
            for m in rg.findall("meaning")
            if m.attrib.get("m_lang") == "es" and m.text
        ]
        on_readings = [
            r.text.strip()
            for r in rg.findall("reading")
            if r.attrib.get("r_type") == "ja_on" and r.text
        ]
        kun_readings = [
            r.text.strip()
            for r in rg.findall("reading")
            if r.attrib.get("r_type") == "ja_kun" and r.text
        ]

        if not es_meanings:
            continue

        info[lit] = {
            "grade": grade,
            "freq": freq,
            "es": es_meanings,
            "on": on_readings,
            "kun": kun_readings,
        }

        if jl == 4:
            klevel[lit] = 0  # N5
        elif jl == 3:
            klevel[lit] = 1  # N4
        elif jl == 2:
            j2_list.append((grade, freq, lit))
        elif jl == 1:
            klevel[lit] = 4  # N1

    j2_list.sort()
    mid = len(j2_list) // 2
    for _, _, lit in j2_list[:mid]:
        klevel[lit] = 2  # N3
    for _, _, lit in j2_list[mid:]:
        klevel[lit] = 3  # N2

    return klevel, info


def pick_single_reading(lit: str, entry: dict) -> str:
    if lit in SINGLE_READING_OVERRIDES:
        return SINGLE_READING_OVERRIDES[lit]
    # Prefer bare kun reading (no '.' okurigana, no '-') if short
    bare_kuns = [
        k for k in entry["kun"]
        if "." not in k and "-" not in k and HIRA_RE.match(k) and 1 <= len(k) <= 4
    ]
    # Otherwise prefer ja_on (converted from katakana to hiragana first)
    ons = [
        ws.kata_to_hira(o) for o in entry["on"]
        if not o.startswith("-") and not o.endswith("-")
    ]
    ons = [o for o in ons if HIRA_RE.match(o)]
    if ons:
        r = hira_to_hepburn(ons[0])
        if ROMAJI_RE.match(r):
            return r
    if bare_kuns:
        r = hira_to_hepburn(bare_kuns[0])
        if ROMAJI_RE.match(r):
            return r
    # Fallback: strip '.' okurigana from first kun
    for k in entry["kun"]:
        stem = k.replace("-", "").split(".")[0]
        if HIRA_RE.match(stem):
            r = hira_to_hepburn(stem)
            if ROMAJI_RE.match(r):
                return r
    return ""


ALLOWED_CAP_WORDS = {
    "January", "February", "March", "April", "May", "June",
    "July", "August", "September", "October", "November", "December",
    "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday",
    "English", "Japanese", "Chinese", "China", "Japan",
    "East", "West", "North", "South", "New",
}

AP_SPA_ENG_MORF = "/usr/share/apertium/apertium-eng-spa/spa-eng.automorf.bin"


def parse_edict_candidates(klevel: dict[str, int]) -> dict[int, list[dict]]:
    """Extract clean pure-CJK 2..4 char compounds partitioned strictly by max kanji level."""
    by_level: dict[int, dict[str, dict]] = {i: {} for i in range(5)}
    gloss_re = re.compile(r"^([^\s]+)\s+\[([^\]]+)\]\s+/(.+)/\s*$")
    sense_clean_re = re.compile(r"^\([^)]*\)\s*")

    with open(EDICT_PATH, "r", encoding="euc-jp", errors="ignore") as f:
        for line in f:
            m = gloss_re.match(line.strip())
            if not m:
                continue
            word, reading, gloss_body = m.groups()
            if not (2 <= len(word) <= 4):
                continue
            if not CJK_RE.match(word):
                continue
            if not HIRA_RE.match(reading):
                continue
            if not all(ch in klevel for ch in word):
                continue

            is_common = "(P)" in gloss_body
            first_chunk = gloss_body.split("/")[0]
            if any(tag in first_chunk for tag in BAD_TAG_MARKERS) and not is_common:
                continue
            low_body = first_chunk.lower()
            if any(sub in low_body for sub in BAD_GLOSS_SUBSTR):
                continue

            # Extract up to 3 clean English senses, blocking proper nouns
            senses = [s.strip() for s in gloss_body.split("/") if s.strip() and s.strip() != "(P)"]
            en_list: list[str] = []
            for s in senses[:6]:
                if any(tag in s for tag in BAD_TAG_MARKERS):
                    continue
                s_clean = s
                while True:
                    ns = sense_clean_re.sub("", s_clean).strip()
                    if ns == s_clean:
                        break
                    s_clean = ns
                s_clean = re.sub(r"\([^)]*\)", "", s_clean).strip()
                s_clean = re.sub(r"^to\s+", "", s_clean, flags=re.IGNORECASE).strip()
                s_clean = re.sub(r"^(a|an|the)\s+", "", s_clean, flags=re.IGNORECASE).strip()
                if not s_clean or len(s_clean) > 30:
                    continue
                if s_clean[0].isupper():
                    first_tok = re.split(r"[\s'-]+", s_clean)[0]
                    if first_tok not in ALLOWED_CAP_WORDS:
                        continue
                low = s_clean.lower()
                if any(sub in low for sub in BAD_GLOSS_SUBSTR):
                    continue
                if not re.match(r"^[A-Za-z][A-Za-z \-']+$", s_clean):
                    continue
                if any(w in BANNED_EN for w in re.split(r"[\s'-]+", low)):
                    continue
                if low not in en_list:
                    en_list.append(low)
                if len(en_list) >= 3:
                    break

            if not en_list and word not in COMPOUND_OVERRIDES:
                continue

            en_gloss = en_list[0] if en_list else ""
            romaji = hira_to_hepburn(reading)
            if not romaji or not ROMAJI_RE.match(romaji) or len(romaji) > 22:
                continue

            lvl = max(klevel[ch] for ch in word)
            is_num_combo = sum(1 for ch in word if ch in NUM_KANJI) >= max(1, len(word) - 1) and all(
                ch in NUM_KANJI or ch in "日月年時分秒人名円百千万回個番度位階歳" for ch in word
            )
            words_in_en = en_gloss.count(" ") + 1 if en_gloss else 1
            score = (
                (200 if word in COMPOUND_OVERRIDES else 0)
                + (120 if is_common else 0)
                + (40 if len(word) == 2 else 22 if len(word) == 3 else 0)
                + (30 if words_in_en == 1 else 15 if words_in_en == 2 else 0)
                - (80 if is_num_combo else 0)
            )
            existing = by_level[lvl].get(word)
            if existing is None or score > existing["score"]:
                by_level[lvl][word] = {
                    "kanji": word,
                    "romaji": romaji,
                    "en": en_gloss,
                    "en_list": en_list,
                    "is_common": is_common,
                    "is_num": is_num_combo,
                    "score": score,
                }

    out: dict[int, list[dict]] = {}
    for lvl in range(5):
        items = list(by_level[lvl].values())
        items.sort(key=lambda x: (-x["score"], len(x["kanji"]), x["kanji"]))
        out[lvl] = items
    return out


def validate_es_tokens_batch(tokens: set[str], es_valid: set[str]) -> set[str]:
    """Return subset of Spanish tokens confirmed by spa-eng.automorf.bin or Hunspell."""
    confirmed: set[str] = set()
    to_check: list[str] = []
    for t in sorted(tokens):
        if t in es_valid or ws.strip_accents(t) in es_valid:
            confirmed.add(t)
        else:
            to_check.append(t)
    if to_check and os.path.exists(AP_SPA_ENG_MORF):
        try:
            out = ws.run_lt_proc(AP_SPA_ENG_MORF, "\n".join(to_check) + "\n", bilingual=False)
            tok_re = re.compile(r"\^([^^$]+)\$")
            for m in tok_re.findall(out):
                parts = m.split("/")
                surf = parts[0].strip().lower()
                if any(not ana.startswith("*") for ana in parts[1:]):
                    confirmed.add(surf)
        except Exception:
            pass
    return confirmed


def apertium_batch_phrases(phrases: list[str], es_valid: set[str]) -> dict[str, str]:
    """Translate short English words/phrases via Apertium using '.' sentence terminators."""
    seen: set[str] = set()
    uniq: list[str] = []
    for p in phrases:
        if p and p not in seen:
            seen.add(p)
            uniq.append(p)
    if not uniq:
        return {}
    raw_pairs: list[tuple[str, str]] = []
    all_toks: set[str] = set()
    chunk_size = 400
    for start in range(0, len(uniq), chunk_size):
        chunk = uniq[start : start + chunk_size]
        inp = "".join(f"{p}.\n" for p in chunk)
        try:
            proc = subprocess.run(
                ["apertium", "-u", "eng-spa"],
                input=inp,
                text=True,
                capture_output=True,
                check=True,
                timeout=60,
            )
        except Exception:
            continue
        out_lines = proc.stdout.splitlines()
        if len(out_lines) != len(chunk):
            segments = [seg.strip() for seg in proc.stdout.split(".") if seg.strip()]
            if len(segments) != len(chunk):
                continue
            out_lines = segments
        for src, tgt in zip(chunk, out_lines):
            if any(ch in tgt for ch in ("*", "@", "#", "/", "\\")):
                continue
            cand = clean_es(tgt.rstrip("."))
            if not cand:
                continue
            # Reject untranslated English strings unless recognized in Hunspell Spanish
            if cand.lower() == src.lower() and ws.strip_accents(cand.lower()) not in es_valid:
                continue
            toks = [t for t in re.split(r"[\s-]+", cand.lower()) if len(t) >= 2]
            if not toks:
                continue
            all_toks.update(toks)
            raw_pairs.append((src, cand))

    confirmed = validate_es_tokens_batch(all_toks, es_valid)
    result: dict[str, str] = {}
    for src, cand in raw_pairs:
        toks = [t for t in re.split(r"[\s-]+", cand.lower()) if len(t) >= 2]
        if toks and all(t in confirmed for t in toks):
            result[src] = cand
    return result


def build_all() -> None:
    print("1. Parsing kanjidic2.xml.gz...")
    klevel, kinfo = parse_kanjidic()
    print(f"   Loaded {len(klevel)} graded kanjis.")

    print("2. Loading Spanish Hunspell + FreeDict EN->ES...")
    es_valid = load_hunspell_es()
    freedict = load_freedict_en_es()
    en_core: dict[str, str] = {}
    if hasattr(ws, "EN_CORE"):
        src_core = ws.EN_CORE
        if isinstance(src_core, dict):
            for k, v in src_core.items():
                if isinstance(k, str) and isinstance(v, str):
                    en_core[k.lower()] = v.lower()
        elif isinstance(src_core, (list, tuple)):
            for pair in src_core:
                if isinstance(pair, (list, tuple)) and len(pair) >= 2:
                    en_core[str(pair[0]).lower()] = str(pair[1]).lower()
    print(f"   es_valid={len(es_valid)}, freedict={len(freedict)}, en_core={len(en_core)}")

    print("3. Parsing EDICT pure-Kanji compounds...")
    candidates = parse_edict_candidates(klevel)
    for lvl in range(5):
        print(f"   {LEVEL_NAMES[lvl].upper()}: {len(candidates[lvl])} candidate compounds")

    # Collect top single-word English glosses across all senses for POS-matched lt-proc
    single_en_words: set[str] = set()
    for lvl in range(5):
        pool_limit = 4500
        for item in candidates[lvl][:pool_limit]:
            if item["kanji"] in COMPOUND_OVERRIDES:
                continue
            for en in item["en_list"]:
                if en in PHRASE_MAP:
                    continue
                if " " not in en and "-" not in en:
                    single_en_words.add(en)

    print(f"4. Running lt-proc bilingual lookup for {len(single_en_words)} single words...")
    es_re = re.compile(r"^[a-záéíóúüñ]{2,24}$")
    apt_single = ws.apertium_lookup_es(AP_ENG_SPA_MORF, AP_ENG_SPA_BIL, sorted(single_en_words), es_valid, es_re)

    def resolve_single_en(en: str) -> str:
        if en in en_core:
            c = clean_es(en_core[en])
            if c and (c.lower() in es_valid or ws.strip_accents(c.lower()) in es_valid):
                return c
        for pos in ("n", "adj", "v", "adv"):
            arr = apt_single.get((en, pos))
            if arr:
                for cand_es in arr:
                    c = clean_es(cand_es)
                    if c:
                        return c
        if en in freedict:
            c = clean_es(freedict[en])
            if c:
                toks = [t for t in re.split(r"[\s-]+", c.lower()) if len(t) >= 3]
                if toks and all(t in es_valid or ws.strip_accents(t) in es_valid for t in toks):
                    return c
        return ""

    # Prioritize unresolved single words AND phrases strictly in order N5 -> N4 -> N3 -> N2 -> N1
    to_translate: list[str] = []
    seen_tr: set[str] = set()
    for lvl in range(5):
        limit = TARGET_MAX_PER_LEVEL[lvl] + 450
        for item in candidates[lvl][:limit]:
            k = item["kanji"]
            if k in COMPOUND_OVERRIDES:
                continue
            already = False
            for en in item["en_list"]:
                if en in PHRASE_MAP:
                    already = True
                    break
                if " " not in en and "-" not in en and resolve_single_en(en):
                    already = True
                    break
            if already:
                continue
            for en in item["en_list"]:
                if en not in seen_tr:
                    seen_tr.add(en)
                    to_translate.append(en)
                    if len(to_translate) >= 3800:
                        break
            if len(to_translate) >= 3800:
                break
        if len(to_translate) >= 3800:
            break

    print(f"5. Running sentence-delimited Apertium (N5-first) on {len(to_translate)} terms...")
    apt_phrases = apertium_batch_phrases(to_translate, es_valid)
    print(f"   Resolved {len(apt_phrases)} clean Spanish terms.")

    print("6. Assembling disjoint N5..N1 dictionaries...")
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    global_seen_kanji: set[str] = set()
    final_counts: dict[str, int] = {}
    samples: dict[str, list[tuple[str, str, str]]] = {}

    for lvl in range(5):
        lvl_name = LEVEL_NAMES[lvl]
        entries: list[tuple[str, str, str]] = []
        target_cap = TARGET_MAX_PER_LEVEL[lvl]

        # 6a. Add ALL single-character kanjis of this Nōken level first
        single_chars = sorted(
            [ch for ch, lv in klevel.items() if lv == lvl],
            key=lambda c: (kinfo[c]["freq"], kinfo[c]["grade"], c),
        )
        for ch in single_chars:
            romaji = pick_single_reading(ch, kinfo[ch])
            es = ""
            for raw_m in kinfo[ch]["es"]:
                cand = clean_es(raw_m)
                if cand:
                    es = cand
                    break
            if not romaji or not es or not ROMAJI_RE.match(romaji):
                continue
            if ch in global_seen_kanji:
                continue
            global_seen_kanji.add(ch)
            entries.append((ch, romaji, es))

        single_added = len(entries)

        # 6b. Add curated + common pure-Kanji compounds (strictly capped numeric combos on N5)
        num_count = 0
        num_cap = 65 if lvl == 0 else 80
        for item in candidates[lvl]:
            if len(entries) >= target_cap:
                break
            k = item["kanji"]
            if k in global_seen_kanji:
                continue
            if item["is_num"] and num_count >= num_cap and k not in COMPOUND_OVERRIDES:
                continue

            es = ""
            if k in COMPOUND_OVERRIDES:
                es = COMPOUND_OVERRIDES[k]
            else:
                for en in item["en_list"]:
                    if en in PHRASE_MAP:
                        es = PHRASE_MAP[en]
                        break
                    if " " not in en and "-" not in en:
                        cand_s = resolve_single_en(en)
                        if cand_s:
                            es = cand_s
                            break
                    cand_p = apt_phrases.get(en, "")
                    if cand_p:
                        es = cand_p
                        break

            es = clean_es(es)
            if not es:
                continue
            romaji = item["romaji"]
            if not romaji or not ROMAJI_RE.match(romaji):
                continue
            if KANA_ANY_RE.search(k) or KANA_ANY_RE.search(romaji) or KANA_ANY_RE.search(es):
                continue

            global_seen_kanji.add(k)
            entries.append((k, romaji, es))
            if item["is_num"]:
                num_count += 1

        # Assertions!
        assert len(entries) >= MIN_PER_LEVEL, (
            f"{lvl_name.upper()} has only {len(entries)} entries (< {MIN_PER_LEVEL})!"
        )
        for k, r, e in entries:
            assert CJK_RE.match(k), f"Invalid kanji: {k}"
            assert ROMAJI_RE.match(r), f"Invalid romaji: {k} -> {r}"
            assert not KANA_ANY_RE.search(k + r + e), f"Kana leaked in {k}|{r}|{e}"
            assert "|" not in k and "|" not in r and "|" not in e and "\n" not in (k + r + e)

        packed = "\n".join(f"{k}|{r}|{e}" for k, r, e in entries)
        ts_path = OUT_DIR / f"{lvl_name}.ts"
        ts_content = (
            f"// Auto-generated by scripts/build-kanji-dicts.py — Nōken {lvl_name.upper()}\n"
            f"// Total: {len(entries)} pure-Kanji entries ({single_added} single + {len(entries) - single_added} compounds)\n"
            f"export const PACKED = `{ws.ts_escape(packed)}`;\n"
        )
        ts_path.write_text(ts_content, encoding="utf-8")
        final_counts[lvl_name.upper()] = len(entries)

        rng = random.Random(42 + lvl)
        samples[lvl_name.upper()] = rng.sample(entries, min(20, len(entries)))
        print(f"   {lvl_name.upper()}: wrote {len(entries)} entries ({single_added} single, {len(entries) - single_added} compounds) -> {ts_path.name}")

    # Emit lazy loader index.ts
    index_ts = """export type NokenLevel = 'n5' | 'n4' | 'n3' | 'n2' | 'n1';

export const NOKEN_ORDER: readonly NokenLevel[] = ['n5', 'n4', 'n3', 'n2', 'n1'];

export interface KanjiEntry {
  kanji: string;
  romaji: string;
  es: string;
}

export interface NokenMeta {
  key: NokenLevel;
  label: string;
  sub: string;
  count: number;
}

export const NOKEN_META: Record<NokenLevel, NokenMeta> = {
  n5: { key: 'n5', label: 'N5', sub: 'Básico · """ + str(final_counts["N5"]) + """ entradas', count: """ + str(final_counts["N5"]) + """ },
  n4: { key: 'n4', label: 'N4', sub: 'Elemental · """ + str(final_counts["N4"]) + """ entradas', count: """ + str(final_counts["N4"]) + """ },
  n3: { key: 'n3', label: 'N3', sub: 'Intermedio · """ + str(final_counts["N3"]) + """ entradas', count: """ + str(final_counts["N3"]) + """ },
  n2: { key: 'n2', label: 'N2', sub: 'Avanzado · """ + str(final_counts["N2"]) + """ entradas', count: """ + str(final_counts["N2"]) + """ },
  n1: { key: 'n1', label: 'N1', sub: 'Superior · """ + str(final_counts["N1"]) + """ entradas', count: """ + str(final_counts["N1"]) + """ },
};

const cache = new Map<NokenLevel, KanjiEntry[]>();

export function parsePackedDict(packed: string): KanjiEntry[] {
  const lines = packed.split('\\n');
  const out: KanjiEntry[] = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (!line) continue;
    const p1 = line.indexOf('|');
    if (p1 < 0) continue;
    const p2 = line.indexOf('|', p1 + 1);
    if (p2 < 0) continue;
    out.push({
      kanji: line.slice(0, p1),
      romaji: line.slice(p1 + 1, p2),
      es: line.slice(p2 + 1),
    });
  }
  return out;
}

export async function loadNokenDict(level: NokenLevel): Promise<KanjiEntry[]> {
  const cached = cache.get(level);
  if (cached) return cached;

  let mod: { PACKED: string };
  switch (level) {
    case 'n5':
      mod = await import('./n5');
      break;
    case 'n4':
      mod = await import('./n4');
      break;
    case 'n3':
      mod = await import('./n3');
      break;
    case 'n2':
      mod = await import('./n2');
      break;
    case 'n1':
      mod = await import('./n1');
      break;
  }
  const parsed = parsePackedDict(mod.PACKED);
  cache.set(level, parsed);
  return parsed;
}
"""
    (OUT_DIR / "index.ts").write_text(index_ts, encoding="utf-8")

    print("\n=== QUALITY SAMPLES (20 random per Nōken) ===")
    for lvl_label, smp in samples.items():
        print(f"\n--- {lvl_label} ({final_counts[lvl_label]}) ---")
        print(", ".join(f"{k}({r}:{e})" for k, r, e in smp))


if __name__ == "__main__":
    build_all()
