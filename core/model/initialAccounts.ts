// 新しい帳簿に初めから入っている科目（勘定科目の初期データ.md 4章・8章）。
import { CATEGORIES } from './chart'
import type { CategoryKey, FormLineKey, RoleKey, Side, TotalKey } from './chart'
import type { Account } from './format'

type InitialAccountRow = {
  category: CategoryKey
  name: string
  kana: string
  side: Side
  // 表の「集計先」に書いてある科目だけ持つ。空の科目は区分の集計先になる。
  total?: TotalKey
  role?: RoleKey
  // 確定申告の欄（8章の表）。損益の科目だけ持つ。
  formLine?: FormLineKey
  // 表にあとから足した科目だけ持つ、決まった ID。並び順で付く番号を、ほかの科目からずらさないため。
  fixedId?: string
}

// 4章の表を、表の並び順のまま写したもの。ID は、決まった ID（fixedId）のない行に、この並び順で k_001 から付く。
const INITIAL_ACCOUNT_ROWS: readonly InitialAccountRow[] = [
  // 資産の部
  { category: 'cash', name: '現金', kana: 'GENKIN', side: 'debit' },
  { category: 'cash', name: '小口現金', kana: 'KOGUCHIGENKIN', side: 'debit' },
  { category: 'cash', name: '当座預金', kana: 'TOUZAYOKIN', side: 'debit' },
  { category: 'cash', name: '普通預金', kana: 'FUTSUUYOKIN', side: 'debit' },
  { category: 'cash', name: '定期積立', kana: 'TEIKITSUMITATE', side: 'debit' },
  { category: 'cash', name: '定期預金', kana: 'TEIKIYOKIN', side: 'debit' },
  { category: 'cash', name: 'その他の預金', kana: 'SONOTANOYOKIN', side: 'debit' },
  { category: 'otherCurrent', name: '受取手形', kana: 'UKETORITEGATA', side: 'debit' },
  { category: 'otherCurrent', name: '売掛金', kana: 'URIKAKEKIN', side: 'debit' },
  { category: 'otherCurrent', name: '有価証券', kana: 'YUUKASHOUKEN', side: 'debit' },
  { category: 'otherCurrent', name: '商品', kana: 'SHOUHIN', side: 'debit' },
  { category: 'otherCurrent', name: '製品', kana: 'SEIHIN', side: 'debit' },
  { category: 'otherCurrent', name: '仕掛品', kana: 'SHIKAKARIHIN', side: 'debit' },
  { category: 'otherCurrent', name: '原材料', kana: 'GENZAIRYOU', side: 'debit' },
  { category: 'otherCurrent', name: '貯蔵品', kana: 'CHOZOUHIN', side: 'debit' },
  { category: 'otherCurrent', name: '前渡金', kana: 'MAEWATASHIKIN', side: 'debit' },
  { category: 'otherCurrent', name: '短期貸付金', kana: 'TANKIKASHITSUKEKIN', side: 'debit' },
  { category: 'otherCurrent', name: 'その他貸付金', kana: 'SONOTAKASHITSUKEKIN', side: 'debit' },
  { category: 'otherCurrent', name: '立替金', kana: 'TATEKAEKIN', side: 'debit' },
  { category: 'otherCurrent', name: '未収入金', kana: 'MISHUUNYUUKIN', side: 'debit' },
  { category: 'otherCurrent', name: '仮払金', kana: 'KARIBARAIKIN', side: 'debit' },
  { category: 'otherCurrent', name: '前払費用', kana: 'MAEBARAIHIYOU', side: 'debit' },
  { category: 'otherCurrent', name: '不渡手形', kana: 'FUWATARITEGATA', side: 'debit' },
  { category: 'otherCurrent', name: '貸倒引当金', kana: 'KASHIDAOREHIKIATEKIN', side: 'credit' },
  { category: 'otherCurrent', name: '仮払消費税等', kana: 'KARIBARAISHOUHIZEITOU', side: 'debit' },
  { category: 'otherCurrent', name: '事業主貸', kana: 'JIGYOUNUSHIKASHI', side: 'debit', role: 'ownerDraw' },
  { category: 'tangible', name: '建物', kana: 'TATEMONO', side: 'debit' },
  { category: 'tangible', name: '付属設備', kana: 'FUZOKUSETSUBI', side: 'debit' },
  { category: 'tangible', name: '構築物', kana: 'KOUCHIKUBUTSU', side: 'debit' },
  { category: 'tangible', name: '機械装置', kana: 'KIKAISOUCHI', side: 'debit' },
  { category: 'tangible', name: '車両運搬具', kana: 'SHARYOUUNPANGU', side: 'debit' },
  { category: 'tangible', name: '工具器具備品', kana: 'KOUGUKIGUBIHIN', side: 'debit' },
  { category: 'tangible', name: '一括償却資産', kana: 'IKKATSUSHOUKYAKUSHISAN', side: 'debit' },
  { category: 'tangible', name: '土地', kana: 'TOCHI', side: 'debit' },
  { category: 'tangible', name: '建設仮勘定', kana: 'KENSETSUKARIKANJOU', side: 'debit' },
  { category: 'tangible', name: '減価償却累計額', kana: 'GENKASHOUKYAKURUIKEIGAKU', side: 'credit', role: 'accumulatedDepreciation' },
  { category: 'intangible', name: '電話加入権', kana: 'DENWAKANYUUKEN', side: 'debit' },
  { category: 'investment', name: '出資金', kana: 'SHUSSHIKIN', side: 'debit' },
  { category: 'investment', name: '投資有価証券', kana: 'TOUSHIYUUKASHOUKEN', side: 'debit' },
  { category: 'investment', name: '保証金', kana: 'HOSHOUKIN', side: 'debit' },
  { category: 'investment', name: '保険積立金', kana: 'HOKENTSUMITATEKIN', side: 'debit' },
  { category: 'investment', name: '敷金', kana: 'SHIKIKIN', side: 'debit' },
  { category: 'investment', name: '長期前払費用', kana: 'CHOUKIMAEBARAIHIYOU', side: 'debit' },
  { category: 'deferred', name: '開業費', kana: 'KAIGYOUHI', side: 'debit' },
  // 負債の部・純資産の部
  { category: 'currentLiab', name: '支払手形', kana: 'SHIHARAITEGATA', side: 'credit' },
  { category: 'currentLiab', name: '買掛金', kana: 'KAIKAKEKIN', side: 'credit' },
  { category: 'currentLiab', name: '短期借入金', kana: 'TANKIKARIIREKIN', side: 'credit' },
  { category: 'currentLiab', name: '未払金', kana: 'MIBARAIKIN', side: 'credit', role: 'unpaid' },
  { category: 'currentLiab', name: '前受金', kana: 'MAEUKEKIN', side: 'credit' },
  { category: 'currentLiab', name: '預り金', kana: 'AZUKARIKIN', side: 'credit' },
  { category: 'currentLiab', name: '預り社会保険料', kana: 'AZUKARISHAKAIHOKENRYOU', side: 'credit' },
  { category: 'currentLiab', name: '仮受金', kana: 'KARIUKEKIN', side: 'credit' },
  { category: 'currentLiab', name: '未払費用', kana: 'MIBARAIHIYOU', side: 'credit' },
  { category: 'currentLiab', name: '割引手形', kana: 'WARIBIKITEGATA', side: 'credit' },
  { category: 'currentLiab', name: '預り保証金', kana: 'AZUKARIHOSHOUKIN', side: 'credit' },
  { category: 'currentLiab', name: '未払消費税等', kana: 'MIBARAISHOUHIZEITOU', side: 'credit' },
  { category: 'currentLiab', name: '仮受消費税等', kana: 'KARIUKESHOUHIZEITOU', side: 'credit' },
  { category: 'currentLiab', name: '事業主借', kana: 'JIGYOUNUSHIKARI', side: 'credit', role: 'ownerLoan' },
  { category: 'fixedLiab', name: '長期借入金', kana: 'CHOUKIKARIIREKIN', side: 'credit' },
  { category: 'allowance', name: '退職給与引当金', kana: 'TAISHOKUKYUUYOHIKIATEKIN', side: 'credit' },
  { category: 'equity', name: '元入金', kana: 'MOTOIREKIN', side: 'credit', role: 'capital' },
  // 損益
  { category: 'sales', name: '売上高', kana: 'URIAGEDAKA', side: 'credit', formLine: 'sales' },
  { category: 'sales', name: '売上値引', kana: 'URIAGENEBIKI', side: 'debit', formLine: 'sales' },
  { category: 'sales', name: '売上戻し', kana: 'URIAGEMODOSHI', side: 'debit', formLine: 'sales' },
  { category: 'purchases', name: '期首商品棚卸高', kana: 'KISHUSHOUHINTANAOROSHIDAKA', side: 'debit', total: 'openingStock', formLine: 'openingStock' },
  { category: 'purchases', name: '期首製品棚卸高', kana: 'KISHUSEIHINTANAOROSHIDAKA', side: 'debit', total: 'openingStock', formLine: 'openingStock' },
  { category: 'purchases', name: '商品仕入高', kana: 'SHOUHINSHIIREDAKA', side: 'debit', formLine: 'purchase' },
  { category: 'purchases', name: '仕入値引', kana: 'SHIIRENEBIKI', side: 'credit', formLine: 'purchase' },
  { category: 'purchases', name: '仕入戻し', kana: 'SHIIREMODOSHI', side: 'credit', formLine: 'purchase' },
  { category: 'purchases', name: '期末商品棚卸高', kana: 'KIMATSUSHOUHINTANAOROSHIDAKA', side: 'credit', total: 'closingStock', formLine: 'closingStock' },
  { category: 'purchases', name: '期末製品棚卸高', kana: 'KIMATSUSEIHINTANAOROSHIDAKA', side: 'credit', total: 'closingStock', formLine: 'closingStock' },
  { category: 'sga', name: '給料手当', kana: 'KYUURYOUTEATE', side: 'debit', formLine: 'wages' },
  { category: 'sga', name: '賞与手当', kana: 'SHOUYOTEATE', side: 'debit', formLine: 'wages' },
  { category: 'sga', name: '退職金', kana: 'TAISHOKUKIN', side: 'debit', formLine: 'wages' },
  { category: 'sga', name: '雑給', kana: 'ZAKKYUU', side: 'debit', formLine: 'wages' },
  { category: 'sga', name: '法定福利費', kana: 'HOUTEIFUKURIHI', side: 'debit', formLine: 'welfare' },
  { category: 'sga', name: '福利厚生費', kana: 'FUKURIKOUSEIHI', side: 'debit', formLine: 'welfare' },
  { category: 'sga', name: '広告宣伝費', kana: 'KOUKOKUSENDENHI', side: 'debit', formLine: 'advertising' },
  { category: 'sga', name: '運賃', kana: 'UNCHIN', side: 'debit', formLine: 'shipping' },
  { category: 'sga', name: '荷造包装費', kana: 'NIZUKURIHOUSOUHI', side: 'debit', formLine: 'shipping' },
  { category: 'sga', name: '旅費交通費', kana: 'RYOHIKOUTSUUHI', side: 'debit', formLine: 'travel' },
  { category: 'sga', name: '燃料費', kana: 'NENRYOUHI', side: 'debit', formLine: 'supplies' },
  { category: 'sga', name: '通信費', kana: 'TSUUSHINHI', side: 'debit', formLine: 'communication' },
  { category: 'sga', name: '水道光熱費', kana: 'SUIDOUKOUNETSUHI', side: 'debit', formLine: 'utilities' },
  { category: 'sga', name: '租税公課', kana: 'SOZEIKOUKA', side: 'debit', formLine: 'taxes' },
  { category: 'sga', name: '接待交際費', kana: 'SETTAIKOUSAIHI', side: 'debit', formLine: 'entertainment' },
  { category: 'sga', name: '消耗品費', kana: 'SHOUMOUHINHI', side: 'debit', formLine: 'supplies' },
  { category: 'sga', name: '事務用品費', kana: 'JIMUYOUHINHI', side: 'debit', formLine: 'supplies' },
  { category: 'sga', name: '賃借料', kana: 'CHINSHAKURYOU', side: 'debit', formLine: 'blank' },
  { category: 'sga', name: '修繕費', kana: 'SHUUZENHI', side: 'debit', formLine: 'repairs' },
  { category: 'sga', name: '保険料', kana: 'HOKENRYOU', side: 'debit', formLine: 'insurance' },
  { category: 'sga', name: '支払手数料', kana: 'SHIHARAITESUURYOU', side: 'debit', formLine: 'blank' },
  { category: 'sga', name: '減価償却費', kana: 'GENKASHOUKYAKUHI', side: 'debit', role: 'depreciation', formLine: 'depreciation' },
  { category: 'sga', name: '地代家賃', kana: 'CHIDAIYACHIN', side: 'debit', formLine: 'rent' },
  { category: 'sga', name: '会議費', kana: 'KAIGIHI', side: 'debit', formLine: 'blank' },
  { category: 'sga', name: '諸会費', kana: 'SHOKAIHI', side: 'debit', formLine: 'taxes' },
  { category: 'sga', name: '新聞図書費', kana: 'SHINBUNTOSHOHI', side: 'debit', formLine: 'blank' },
  { category: 'sga', name: '外注費', kana: 'GAICHUUHI', side: 'debit', formLine: 'outsourcing', fixedId: 'k_112' },
  { category: 'sga', name: '雑費', kana: 'ZAPPI', side: 'debit', formLine: 'misc' },
  { category: 'nonOpIncome', name: '雑収入', kana: 'ZATSUSHUUNYUU', side: 'credit', formLine: 'otherIncome' },
  { category: 'nonOpIncome', name: '貸倒引当金戻入', kana: 'KASHIDAOREHIKIATEKINMODOSHIIRE', side: 'credit', total: 'reversal', formLine: 'reversal' },
  { category: 'nonOpExpense', name: '支払利息', kana: 'SHIHARAIRISOKU', side: 'debit', formLine: 'interest' },
  { category: 'nonOpExpense', name: '手形売却損', kana: 'TEGATABAIKYAKUSON', side: 'debit', formLine: 'interest' },
  { category: 'nonOpExpense', name: '雑損失', kana: 'ZATSUSONSHITSU', side: 'debit', formLine: 'blank' },
  { category: 'nonOpExpense', name: '貸倒損失', kana: 'KASHIDAORESONSHITSU', side: 'debit', formLine: 'badDebt' },
  { category: 'nonOpExpense', name: '長期前払費用償却', kana: 'CHOUKIMAEBARAIHIYOUSHOUKYAKU', side: 'debit', formLine: 'depreciation' },
  { category: 'nonOpExpense', name: '繰延資産償却', kana: 'KURINOBESHISANSHOUKYAKU', side: 'debit', formLine: 'depreciation' },
  { category: 'nonOpExpense', name: '貸倒引当金繰入', kana: 'KASHIDAOREHIKIATEKINKURIIRE', side: 'debit', total: 'provision', formLine: 'provision' },
  { category: 'extraIncome', name: '固定資産売却益', kana: 'KOTEISHISANBAIKYAKUEKI', side: 'credit', formLine: 'none' },
  { category: 'extraLoss', name: '固定資産売却損', kana: 'KOTEISHISANBAIKYAKUSON', side: 'debit', formLine: 'none' },
  { category: 'extraLoss', name: '固定資産除却損', kana: 'KOTEISHISANJOKYAKUSON', side: 'debit', formLine: 'blank' },
  { category: 'other', name: '専従者給与', kana: 'SENJUUSHAKYUUYO', side: 'debit', formLine: 'familyWages' },
]

const TOTAL_BY_CATEGORY = new Map<CategoryKey, TotalKey>(
  CATEGORIES.map((category) => [category.key, category.total]),
)

function categoryTotal(category: CategoryKey): TotalKey {
  const total = TOTAL_BY_CATEGORY.get(category)
  if (total === undefined) throw new Error(`区分 ${category} の集計先がない`)
  return total
}

// 新しい帳簿の科目の一覧（office.json の accounts に入れる形）。
// 呼んだ側が書き換えても中のデータが変わらないよう、呼ぶたびに新しく作る。
export function createInitialAccounts(): Account[] {
  let sequence = 0
  return INITIAL_ACCOUNT_ROWS.map((row) => {
    if (row.fixedId === undefined) sequence += 1
    return {
      id: row.fixedId ?? `k_${String(sequence).padStart(3, '0')}`,
      name: row.name,
      kana: row.kana,
      category: row.category,
      side: row.side,
      total: row.total ?? categoryTotal(row.category),
      role: row.role ?? null,
      formLine: row.formLine ?? null,
      visible: true,
      subAccounts: [],
    }
  })
}

const INITIAL_ACCOUNT_IDS: ReadonlySet<string> = new Set(createInitialAccounts().map((account) => account.id))

// 最初から入っている勘定科目か。名前を変えていても、ID で見分ける（あとから足した勘定科目の ID は createId で作る）
export function isInitialAccount(id: string): boolean {
  return INITIAL_ACCOUNT_IDS.has(id)
}
