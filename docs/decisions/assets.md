# 資産管理台帳・減価償却

## 決定

| 決定 | 理由 | 前提（コードの場所 / 見直す条件） |
|---|---|---|
| 2007年3月31日以前に取得した資産は、登録を断る | 今の定額法ではなく、旧定額法で計算する資産のため（[国税庁 No.2100](https://www.nta.go.jp/taxes/shiraberu/taxanswer/shotoku/2100.htm)） | `core/closing/assetEdit.ts` の `assetValuesRejections`（理由は `acquiredTooEarly`。境目の日付は `core/closing/depreciation.ts` の `FIRST_ACQUIRED_ON`）。需要があれば、旧定額法の計算を足すことを考える |
