# 林檎の経理帳

## 画面の部品

### 決まり

- 同じ役割の欄・ボタン・札・窓・一覧・エラーの文は、共通の部品（`src/components/`）か共通のスタイル（`src/styles/base.css`）を使う。画面ごとに書き写さない。
- 同じ役割の部品は、どの画面でも見た目と動きを同じにする（枠の太さと色、キーの動き、エラーを出すとき、ボタンの言葉と並び、候補の探し方など）。
- 見本（`docs/design/`）の欄・ボタンの枠・色・余白・文字の大きさが、共通の部品と違うときは、共通の部品に合わせる。見本は、画面に何をどう並べるかを決めるもの。
- 画面のファイル（`src/pages/`）のスタイルには、並べ方と幅だけを書く。欄・ボタン・札の枠・色・余白・文字の大きさは書かない。合う部品やスタイルが無ければ、先に共通の側に作ってから使う。
- 画面を作る前・直す前に、下の表と `src/components/`・`src/pages/` から、同じ役割の部品を探す。足りない動きは、新しい部品を作らずに、今ある部品に足す。
- 部品の見た目や動きを変えるときは、同じ役割の部品を使う画面を全部洗い出し、全部で変える。
- 今ある画面どうしで違いを見つけたら、どちらにそろえるかを聞く。違いを増やさない。
- わざと違えるときは、理由を要件定義（`docs/requirements/要件定義.md`）に書く。

### 役割と部品

共通の部品を足したら、この表にも足す。

| 役割 | 使うもの |
|---|---|
| 科目・補助科目・摘要を候補から選ぶ欄 | `CandidateInput` |
| 名前か KANA で探す処理 | `core/input` の `searchByKanaOrName` |
| 日付の欄、その下のキーの案内 | `DateInput`、`DateKeyHints` |
| 金額の欄 | `AmountInput` |
| 表の値を、押したその場で変える欄 | `InlineEditInput` |
| 表の中の欄（出納帳・振替伝票・カード・按分一括の行、補助科目を足す窓）の見た目、エラーの赤い枠 | `base.css` の `.cell-input`、`.has-error` |
| 勘定科目・補助科目・摘要の一覧の行の、追加・変更の欄（表の中の欄と同じ形）、エラーの赤い枠 | `base.css` の `.list-field`、`.has-error` |
| 表の外の入力欄（窓と設定の欄、印刷の設定、新しい帳簿、総勘定元帳・履歴の絞り込み、バックアップのメモ）、エラーの赤い枠 | `base.css` の `.fi`、`.has-error` |
| KANA の欄・数字の欄での日本語入力の扱い | `v-kana-input`、`v-number-input` |
| ボタン、消す操作の赤いボタン、実行のボタン（墨） | `base.css` の `.b`、`.b.danger`、`.b.primary` |
| 並べて表示と別ウインドウの選択・画面の一覧 | `ViewTargetMenu`、`PanePages`、`SplitMark`、`WindowMark` |
| 左右の画面・上の行・中身・キー | `BookPane`、`PaneBar`、`PageContent`、`paneKeys.ts` |
| 2つ以上のボタンから1つを選ぶ切り替え（押せない理由も） | `ChoiceSwitch` |
| 押すと開く一覧（アイコンのボタンも）と、そのキーの動き | `DropdownMenu`、`menuKeys.ts` |
| 開く一覧と小窓の枠（候補・空の欄の一覧・押すと開く一覧・表示の大きさ） | `base.css` の `.popup-frame` |
| ボタンの文字の右の下向きの印、開け閉めする行の頭の印（閉じている間は右向き） | `DropdownMark` |
| 印だけのボタン（勘定科目の行の、補助科目を開け閉めする矢印） | `base.css` の `.mark-button` |
| 前・次へ動くボタンの矢印 | `StepMark` |
| 一覧の行の並べ替え（勘定科目・補助科目、振替伝票のブックマーク） | `dragReorder.ts`、`base.css` の `.grip`、`.reorderable`、`.sorting`、`.dragging`、`.drop-line` |
| キーの印 | `base.css` の `.k` |
| 欄や説明に添える、灰色の小さい説明 | `base.css` の `.hp` |
| 画面の中を移る、リンクの見た目のボタン | `base.css` の `.link-button` |
| 新しいバージョンの知らせのボタン（薄い赤）、更新の窓 | `UpdateButton`、`UpdateDialog` |
| 事務手続の書類の説明の続き（使い方へのリンク） | `ProcedureGuide` |
| 使い方の文（文字・キーの札・薄い文字・画面へのリンクの並び） | `UsagePhraseText` |
| 札・タブを消す「×」のボタン（仕訳を検索の条件の札、出納帳の足したタブ、開いた画面のタブ） | `base.css` の `.remove-mark` |
| タブの名前と「×」を1つの枠に入れるタブ（開いた画面のタブ、出納帳のタブ）。ボタンの形のタブ（出納帳）は、選んだ色も | `base.css` の `.tab-group`、`.button-tab` |
| 中身の上の、開いた画面のタブと、その一覧（開く・閉じる・隣のタブ） | `ScreenTabs`、`screenTabs.ts` |
| 新しい帳簿を作る窓（はじめの画面の「新しい帳簿を作る」「ほかのソフトの帳簿を取り込む」） | `CreateBookDialog` |
| 確かめる窓、削除・変更を確かめる窓、そのキーの動き | `AlertDialog`、`ConfirmDialog`、`confirmDialogKeys.ts` |
| 補助科目の無い行を入れる先を聞く窓と、そのボタンの並び | `SubAccountPlacementDialog`、`subAccountPlacementChoices.ts` |
| 行の下に出すエラーの理由 | `RowAlerts` |
| 一覧のカードと、開けないときの理由・操作 | `base.css` の `.card-content`、`.card.card-error`、`.card-details`、`.card-actions` |
| 欄・行の下に出す赤い理由の文の色・大きさ・太さ | `base.css` の `.error-text` |
| 欄の角の丸み | `base.css` の `--field-radius` |
| 欄の薄く出す文字（placeholder）。何を入れるかを示す文字と、入る予定の値（薄い斜体） | `base.css` の `input::placeholder`、`.predicted-value` |
| 表の外の欄の間違いを、打っている間は出さず、欄を離れたときに出す動き。保存のボタンがある4画面で、欄を離れたときは赤い枠だけにし、理由の文はボタンを押したときに出す動き（間違い・足りない欄があってもボタンを押せる） | `typingField.ts` |
| 欄の下に赤で出す理由の文言 | `inputMessages.ts` |
| 画面の上に出す赤い知らせ | `ErrorNotice` |
| 気を付けてほしいことの黄色い案内 | `base.css` の `.yellow-notice` |
| 書き出し・保存・印刷ができなかったときの札（ヘッダーの帳簿の「保存できませんでした」も） | `ExportFailure` |
| 帳票の画面の、入力途中の行の知らせと、行を見たときの残りの件数 | `DraftVoucherNotice`、`DraftReviewNotice` |
| 出納帳の、補助科目の無い行の知らせ | `SubAccountRowsNotice` |
| 「未確定 今の時点の金額」の印と文 | `AllocationBadge`、`AllocationStatementNotice` |
| 印刷・PDF保存・CSV の書き出しの前の知らせ | `AllocationOutputNotice`、`allocationOutput.ts` |
| 年度の確定の状態の札、「閲覧のみ」の札（並べて表示の右側・別ウインドウ・ほかのパソコンで開いている帳簿） | `YearStatusBadge` |
| 押すと別の画面へ移る行（帳票と仕訳の検索）の、指マークと、マウスを乗せたときの枠 | `base.css` の `.open-row` |
| 帳簿の表 | `BookTable` |
| 表の見出しを上に残し、表の横スクロールに合わせる枠 | `StickyTable` |
| 帳簿の表の、伝票のまとまりと番号 | `VoucherGroup`、`VoucherNoButton` |
| 帳票の表の行を、キーで選んで開く動き | `rowSelection.ts` |
| 帳票（貸借対照表・損益計算書）の選択肢 | `statementChoices.ts` |
| 入力している行の、個別の按分 | `AllocateButton`、`RowAllocationLine` |
| 値の入った欄を押して入ったときに、全部選ぶ動き | `selectOnPress.ts` |
| 期間・勘定科目での絞り込み | `PeriodSelect`、`MonthRangeSelect`、`AccountFilterSelect` |
| 訂正・削除の履歴の日付の絞り込み | `HistoryDateFilterSelect` |
| 窓・一覧を、外側を押して閉じる処理 | `outsidePress.ts` |
| 日本語の変換中のキーかの判定 | `keyboard.ts` の `isComposingKey` |
| CSV の書き出し | `csvExport.ts` |
| 実行のボタン（墨） | `base.css` の `.b.execute` |
| 1つを選ぶボタンの並び | `base.css` の `.choice-group`（選んでいるものは `aria-pressed="true"`） |
| 段階の並び | `base.css` の `.step-list`・`.step-item`（済んだ段階は `.is-done`、今の段階は `.is-current`）・`.step-dot` |
| 「確認」の札、確かめて合っていた印 | `base.css` の `.check-tag`、`.ok-mark` |
| カードの中の上・下の帯、説明の段 | `base.css` の `.card-bar`（`.is-top`・`.is-end`）、`.card-note` |
| 表の行の中のプルダウン | `base.css` の `.cell-select` |
| 表の行の、折り返す欄 | `base.css` の `.wrap-cell` |
| 画面の題名 | `base.css` の `.page-title` |

## テスト

### 書くもの

- 計算・入力の読み取り・保存形式（`core/`）: 正しい結果、境界の値、断る値を確かめる。
- 帳簿の保存・取り消し・履歴（`src/stores/`）: 成功と、代表的な失敗を確かめる。
- 画面（`src/pages/`）: 主な操作が、計算と保存までつながることを確かめる。
- 直した不具合: 直す前なら失敗するテストを1つ書く。今あるテストで見つかるなら足さない。

### 書かないもの

- 下の層で確かめた条件の、画面での繰り返し。画面では代表の1つだけにする。
- 共通の部品の動き（esc・return・候補の選び方など）の、画面ごとの繰り返し。部品のテストに1回だけ書く。
- 色・余白・位置などの見た目。`try-in-browser` スキルで確かめる。
- 文言だけの変更、無くした機能が無いことだけを確かめるテスト。

### 足す前に

- 同じ失敗を見つけるテストが無いかを探す。あれば足さずに、そのテストを直す。
- 仕様を変えたら、古い仕様のテストは消すか書き換える。

### 実行するとき

- 作業の途中: 関係するテストのファイルだけを実行する。
- 作業の終わり: 全体を1回だけ実行する。そのあとコードを変えたら、もう1回実行する。
- レビュー・確認の担当: 同じコードの全体の結果があれば、それを使い、実行し直さない。
- 文書だけの変更: 手元では実行しない。CI に任せる（draft PR では動かず、レビュー可能にしたときに動く）。

## takt が draft PR を作ったあと

PR を受け取ったセッションが、次の順でおこなう。takt の中の作業者はおこなわない。

1. PR の本文を整形する。
2. `try-in-browser` スキルで、変えた画面を実際に操作して試す。見つけた問題を直して push し、結果の表を PR のコメントに残す。
3. コードレビュー（`pr-review-tier` スキル）をおこなう。2で直した分も対象に入れる。

- 2を飛ばして3へ進まない。takt のスキルに「整形のあとにコードレビュー」と書いてあっても、間に2を入れる。
- 画面に関係しない PR（文書・CI・Rust だけなど）では、2をおこなわない。
- Chrome を使えないとき（クラウドのセッションなど）は、2の項目を「未確認」として結果の表に書き、ユーザーに伝えてから3へ進む。
- 3の指摘で画面を直したときは、直した所を2と同じように試し直す。
