// KANA の検索（要件定義.md 3章・4章、勘定科目の初期データ.md 7章）。
// KANA は前方一致、名前は部分一致で探す。ひらがな・カタカナで打った文字は、ヘボン式のアルファベットに直して KANA と比べる。科目・補助科目（名前は name）でも摘要（名前は text）でも使えるよう、
// KANA を持つものの一覧と、名前に当たる項目のキーを受け取る。
// 候補の並びは、渡された一覧の順を保つ。

import { toHalfWidth } from './width'

// 7章で同じものとして扱うつづり。データの KANA はヘボン式で書いてあるので、ヘボン式にそろえる。
// ヘボン式にそろえると、ヘボン式で途中まで打った文字（FUTS・SH・CH など）も前方一致で当たる。
// 長いつづりから先に照合する。ヘボン式のつづりもそのまま出す項目に入れ、SHU の中の HU などを置き換えないようにする。
const SPELLINGS: readonly (readonly [string, string])[] = [
  ['SYA', 'SHA'],
  ['SYU', 'SHU'],
  ['SYO', 'SHO'],
  ['TYA', 'CHA'],
  ['TYU', 'CHU'],
  ['TYO', 'CHO'],
  ['ZYA', 'JA'],
  ['ZYU', 'JU'],
  ['ZYO', 'JO'],
  ['SHA', 'SHA'],
  ['SHU', 'SHU'],
  ['SHO', 'SHO'],
  ['SHI', 'SHI'],
  ['CHA', 'CHA'],
  ['CHU', 'CHU'],
  ['CHO', 'CHO'],
  ['CHI', 'CHI'],
  ['TSU', 'TSU'],
  ['SI', 'SHI'],
  ['TI', 'CHI'],
  ['TU', 'TSU'],
  ['HU', 'FU'],
  ['ZI', 'JI'],
  ['DU', 'ZU'],
]

// 大文字にした KANA を左から照合し、つづりをヘボン式にそろえる。
// あわせて、末尾がヘボン式でないつづりの前半（T・TY・SY・Z・D など、打っている途中）になっているときは、
// そこまでをそろえた文字にそのつづりのヘボン式を続けたもの（T なら CHI・TSU・CHA・CHU・CHO）を、続きの候補として返す。
function toHepburn(upper: string): { hepburn: string; continuations: string[] } {
  let hepburn = ''
  const continuations: string[] = []
  let index = 0
  while (index < upper.length) {
    const rest = upper.slice(index)
    for (const [from, to] of SPELLINGS) {
      if (from !== to && from.length > rest.length && from.startsWith(rest)) {
        continuations.push(hepburn + to)
      }
    }
    const spelling = SPELLINGS.find(([from]) => upper.startsWith(from, index))
    if (spelling) {
      hepburn += spelling[1]
      index += spelling[0].length
    } else {
      hepburn += upper[index]
      index += 1
    }
  }
  return { hepburn, continuations }
}

// 長音（OU・UU）を1文字にする。
// 長音は文書の例（TOUZA と TOZA、FUTSUU と FUTSU）にある OU と UU だけ。II・EI は、初期データに長音でない使い方（KARIIREKIN・TEIKI）があるので変えない。
function shortenLongVowels(kana: string): string {
  return kana.replace(/OU/g, 'O').replace(/UU/g, 'U')
}

// 大文字にし、つづりをヘボン式にそろえ、長音を1文字にする。
function normalizeKana(kana: string): string {
  return shortenLongVowels(toHepburn(kana.toUpperCase()).hepburn)
}

// ひらがなの1文字と、ヘボン式のつづり。データの KANA に合わせ、「ん」はいつも N にする（SHINBUN）。
const HIRAGANA_SPELLINGS: Readonly<Record<string, string>> = {
  あ: 'A', い: 'I', う: 'U', え: 'E', お: 'O',
  か: 'KA', き: 'KI', く: 'KU', け: 'KE', こ: 'KO',
  さ: 'SA', し: 'SHI', す: 'SU', せ: 'SE', そ: 'SO',
  た: 'TA', ち: 'CHI', つ: 'TSU', て: 'TE', と: 'TO',
  な: 'NA', に: 'NI', ぬ: 'NU', ね: 'NE', の: 'NO',
  は: 'HA', ひ: 'HI', ふ: 'FU', へ: 'HE', ほ: 'HO',
  ま: 'MA', み: 'MI', む: 'MU', め: 'ME', も: 'MO',
  や: 'YA', ゆ: 'YU', よ: 'YO',
  ら: 'RA', り: 'RI', る: 'RU', れ: 'RE', ろ: 'RO',
  わ: 'WA', ゐ: 'I', ゑ: 'E', を: 'O', ん: 'N',
  が: 'GA', ぎ: 'GI', ぐ: 'GU', げ: 'GE', ご: 'GO',
  ざ: 'ZA', じ: 'JI', ず: 'ZU', ぜ: 'ZE', ぞ: 'ZO',
  だ: 'DA', ぢ: 'JI', づ: 'ZU', で: 'DE', ど: 'DO',
  ば: 'BA', び: 'BI', ぶ: 'BU', べ: 'BE', ぼ: 'BO',
  ぱ: 'PA', ぴ: 'PI', ぷ: 'PU', ぺ: 'PE', ぽ: 'PO',
  ぁ: 'A', ぃ: 'I', ぅ: 'U', ぇ: 'E', ぉ: 'O',
  ゃ: 'YA', ゅ: 'YU', ょ: 'YO', ゎ: 'WA', ゔ: 'VU',
}

// 拗音（きゃ・しゅ・ちょ など）の、小さい「ゃ・ゅ・ょ」の母音。
const SMALL_Y_VOWELS: Readonly<Record<string, string>> = { ゃ: 'A', ゅ: 'U', ょ: 'O' }

// カタカナをひらがなにそろえる（ひらがなとカタカナを同じものとして比べるため）。長音の「ー」と半角カタカナは、そのままにする。
function toHiragana(text: string): string {
  return text.replace(/[ァ-ヶ]/g, (letter) => String.fromCharCode(letter.charCodeAt(0) - 0x60))
}

// 拗音の1つ目の文字（い段）のつづりに、小さい「ゃ・ゅ・ょ」の母音を続ける。し・ち・じ・ぢ は Y を入れない（SHA・CHA・JA）。
function contractedSpelling(spelling: string, vowel: string): string {
  const consonants = spelling.slice(0, -1)
  return consonants === 'SH' || consonants === 'CH' || consonants === 'J' ? consonants + vowel : `${consonants}Y${vowel}`
}

// ひらがなを、ヘボン式のアルファベットに直す（KANA と比べるため）。ひらがなでない文字は、そのまま残す。
// 促音（っ）は次の子音を重ね（ZAPPI）、CH の前では T にする（MATCHA）。長音の「ー」は、長音を1文字にする決まりに合わせて除く。
// 次の文字が無い促音（打っている途中）は、何も足さない。
function hiraganaToHepburn(text: string): string {
  let hepburn = ''
  let isDoubling = false
  let index = 0
  while (index < text.length) {
    const letter = text[index]
    if (letter === 'っ') {
      isDoubling = true
      index += 1
      continue
    }
    if (letter === 'ー') {
      index += 1
      continue
    }
    const base = HIRAGANA_SPELLINGS[letter]
    const smallVowel = SMALL_Y_VOWELS[text[index + 1]]
    const isContracted = base !== undefined && base.length > 1 && base.endsWith('I') && smallVowel !== undefined
    const spelling = isContracted ? contractedSpelling(base, smallVowel) : (base ?? letter)
    if (isDoubling && base !== undefined) hepburn += spelling.startsWith('CH') ? 'T' : spelling[0]
    isDoubling = false
    hepburn += spelling
    index += isContracted ? 2 : 1
  }
  return hepburn
}

// 全角の英数字を半角に直す。入力にも、比べる相手（KANA・名前）にも同じ処理をかけ、
// 全角で入っている名前（「１月分家賃」など）を全角で打っても半角で打っても当たるようにする。
// 英数字以外（半角カタカナ・記号など）は、名前の部分一致の結果を変えないよう、そのままにする。
const FULL_WIDTH_ALPHANUMERIC_PATTERN = /[０-９Ａ-Ｚａ-ｚ]/g

function toHalfWidthAlphanumeric(text: string): string {
  return toHalfWidth(text, FULL_WIDTH_ALPHANUMERIC_PATTERN)
}

// 名前を比べる形にそろえる。全角の英数字を半角にし、カタカナをひらがなにする。
function normalizeName(name: string): string {
  return toHiragana(toHalfWidthAlphanumeric(name))
}

// 入力の前処理。前後の空白（全角の空白を含む）を除き、名前と比べる形（name）と、KANA と比べる形（kana。ひらがな・カタカナをヘボン式に直したもの）を作る。
// 候補を探す・全部が一致するか・含むか、の3つが同じ前処理を使う。
// isKanaCompared は、KANA と比べるか。文字があるのに KANA と比べる形が空になる入力（「ー」「っ」だけなど）は、
// どの KANA にも当たってしまうので、名前だけで比べる。空の入力は、今までどおり KANA とも比べる（候補を全部出す）。
function prepareQuery(query: string): { name: string; kana: string; isKanaCompared: boolean } {
  const name = normalizeName(query.trim())
  const kana = hiraganaToHepburn(name)
  return { name, kana, isKanaCompared: kana !== '' || name === '' }
}

// 名前か KANA が、入力と全部一致するか（仕訳の検索で、科目の条件にするかを決める）。
// 名前は全角の英数字を半角に、カタカナをひらがなにそろえて比べ、KANA は7章のつづりと長音をそろえて比べる。KANA が空の項目は、KANA では一致させない。
export function isKanaOrNameEqual<K extends PropertyKey, T extends { kana: string } & Record<K, string>>(item: T, nameKey: K, query: string): boolean {
  const prepared = prepareQuery(query)
  if (prepared.name === '') return false
  if (normalizeName(item[nameKey]) === prepared.name) return true
  const kana = toHalfWidthAlphanumeric(item.kana)
  return prepared.isKanaCompared && kana !== '' && normalizeKana(kana) === normalizeKana(prepared.kana)
}

// 名前か KANA に、入力を含むか（仕訳の検索の言葉の条件）。比べ方は isKanaOrNameEqual と同じ。
export function isKanaOrNameIncluding<K extends PropertyKey, T extends { kana: string } & Record<K, string>>(item: T, nameKey: K, query: string): boolean {
  const prepared = prepareQuery(query)
  if (prepared.name === '') return false
  if (normalizeName(item[nameKey]).includes(prepared.name)) return true
  const kana = toHalfWidthAlphanumeric(item.kana)
  return prepared.isKanaCompared && kana !== '' && normalizeKana(kana).includes(normalizeKana(prepared.kana))
}

// 文の中に、入力を含むか（仕訳の検索で、摘要に言葉を含むか）。全角の英数字は半角にそろえて比べる。
export function isTextIncluding(text: string, query: string): boolean {
  const preparedQuery = toHalfWidthAlphanumeric(query.trim())
  return preparedQuery !== '' && toHalfWidthAlphanumeric(text).includes(preparedQuery)
}

export function searchByKanaOrName<K extends PropertyKey, T extends { kana: string } & Record<K, string>>(
  items: readonly T[],
  nameKey: K,
  query: string,
): T[] {
  const prepared = prepareQuery(query)
  const { hepburn, continuations } = toHepburn(prepared.kana.toUpperCase())
  const kanaPrefixes = [hepburn, ...continuations].map(shortenLongVowels)
  return items.filter((item) => {
    const normalizedKana = normalizeKana(toHalfWidthAlphanumeric(item.kana))
    const isKanaMatched = prepared.isKanaCompared && kanaPrefixes.some((prefix) => normalizedKana.startsWith(prefix))
    return isKanaMatched || normalizeName(item[nameKey]).includes(prepared.name)
  })
}

// KANA として登録できる文字か（半角の英字と数字だけ。空も通す。勘定科目の初期データ.md 7章、要件定義.md 5.8）。
// 勘定科目・補助科目と摘要の KANA の決まり。
export function isKanaInput(kana: string): boolean {
  return /^[0-9A-Za-z]*$/.test(kana)
}
